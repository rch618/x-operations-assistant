"use strict";

(() => {
  const E = globalThis.XCommentEngine;
  const reviewKey = "xOpsReplyReviewV1";
  const inProgress = new Map();
  const agyErrors={
    auth:"无法确认 CLI 登录状态，请刷新账号或在终端运行 agy login。",
    changed:"账号已变化，请刷新后重新确认。",
    denied:"Google 拒绝了本次生成（403）。请在 agy 中查看账号权限或申诉提示，模型列表可用不代表能生成。",
    missing:"未找到 agy.exe，请先安装官方 Antigravity CLI。",
    host:"未连接到 Antigravity。请检查本机连接程序和扩展 ID。",
    login:"请在终端运行 agy 完成 Google 登录，然后刷新模型。",
    model:"模型或思考强度不可用，请刷新模型列表后重新选择。",
    quota:"Antigravity 额度不足或请求过于频繁，请稍后重试。",
    catalog:"未读取到模型名称，请检查 agy models。",
    timeout:"Antigravity 超时，请稍后重试。",
    cancel:"已取消生成。",failed:"Antigravity 未返回文字，请检查 CLI 登录和网络。"
  };
  function askCli(input,key) {
    return new Promise((resolve,reject)=>{
      const port=chrome.runtime.connectNative("io.github.xops.assistant_agy");
      let done=false;
      const finish=data=>{
        if(done)return;
        done=true;
        inProgress.delete(key);
        port.disconnect();
        if(data?.error)reject(Error(agyErrors[data.error]||agyErrors.failed));
        else resolve(data);
      };
      inProgress.set(key,{abort:()=>finish({error:"cancel"})});
      port.onDisconnect.addListener(()=>{void chrome.runtime.lastError;finish({error:"host"});});
      port.onMessage.addListener(finish);
      port.postMessage(input);
    });
  }
  const studio = chrome.runtime.getURL("studio/index.html");
  const entry = chrome.runtime.getURL("popup.html");
  const allowed = url => /^https:\/\/(?:x|twitter)\.com\/(?!messages(?:[/?#]|$)|i\/(?:chat|messages)|settings|account|login)/i.test(url);
  async function enqueue(message, candidatesOnly=false) {
    const {form} = message;
    const options = E.parse(message.options);
    if (!form?.text || (!candidatesOnly && !form.reply?.trim()) || form.reply.length>2000 || !options) throw Error("请先选择一条候选回复。");
    const row = { text:form.text.slice(0,8000),author:String(form.author||"").slice(0,80),
      url:String(form.url||"").slice(0,600),idea:String(form.idea||"").slice(0,240),tone:"casual",
      reply:form.reply.trim(),options,approved:false,id:crypto.randomUUID(),revision:crypto.randomUUID() };
    return navigator.locks.request(reviewKey,async ()=>{
      const data=(await chrome.storage.local.get(reviewKey))[reviewKey]||{drafts:[],phrases:[]};
      const found=data.drafts.find(d=>d.url===row.url && d.text===row.text && d.reply===row.reply && !d.approved &&
        (!candidatesOnly || JSON.stringify(d.options)===JSON.stringify(options)));
      if (found) return {saved:true};
      if (data.drafts.length>=60) throw Error("待审列表已满，请先整理。");
      data.drafts.unshift(row);
      await chrome.storage.local.set({[reviewKey]:data});
      return {saved:true};
    });
  }
  const chatUrl="https://x.com/i/grok";
  // One explicit request owns a fresh frame or background tab. Never reuse a user's chat.
  const chats=new Map();
  const onGrok=url=>/^https:\/\/x\.com\/i\/grok(?:[/?#]|$)/.test(url||"");
  function finish(job,result,keepTab=false) {
    if (job.done) return;
    job.done=true;
    clearTimeout(job.timer);
    if (chats.get(job.tab)===job) chats.delete(job.tab);
    delete job.prompt;
    inProgress.delete(job.key);
    job.resolve(result);
    if (job.tab!=null && !job.embedded && !keepTab && !job.keepTab) releaseTab(job.tab);
  }
  function releaseTab(id) {
    chrome.tabs.get(id).then(tab=>{
      if (!tab.active && !tab.pinned && !tab.pendingUrl && (onGrok(tab.url) || tab.url==="about:blank"))
        return chrome.tabs.remove(id);
    }).catch(()=>{});
  }
  const tellSource=(job,type)=>chrome.tabs.sendMessage(job.source,{type:"xops:grok:"+type,id:job.id},
    {documentId:job.document,frameId:0}).catch(()=>null);
  function deadline(job,ms,error) {
    clearTimeout(job.timer);
    job.timer=setTimeout(()=>finish(job,{error}),ms);
  }
  function waitForReplies(job) {
    deadline(job,E.grokWaitMs(job.started)+5000,"Grok 生成超时，未自动重试。");
  }
  async function openBackground(job) {
    if (job.done) return;
    const tab=await chrome.tabs.create({url:"about:blank",active:false,...(job.window!=null?{windowId:job.window}:{})});
    if (job.done) return releaseTab(tab.id);
    if (job.embedded) chats.delete(job.source);
    job.embedded=false;
    job.tab=tab.id;
    job.stage="opening";
    chats.set(tab.id,job);
    deadline(job,26000,"后台 Grok 页面未加载完成。请检查 X 登录和网络，未提交提问。");
    await chrome.tabs.update(tab.id,{url:chatUrl,active:false});
  }
  function failToOpen(job) {
    if (["opening","switching"].includes(job.stage)) finish(job,{error:"无法加载后台 Grok，未提交提问。"});
  }
  // Retire the frame before starting a second document. Once a permit is
  // requested, the operation is never replayed, even on timeout or navigation.
  async function fallback(job) {
    if (job.done || !job.embedded || !["opening","preparing"].includes(job.stage)) return;
    job.stage="switching";
    delete job.chatDocument;
    deadline(job,10000,"原帖未响应，已停止切换，未提交提问。");
    const valid=await tellSource(job,"background");
    if (job.done) return;
    if (!valid?.ok) return finish(job,{error:"原帖或回复框已变化，未提交提问。"});
    await openBackground(job).catch(()=>failToOpen(job));
  }
  chrome.tabs.onActivated?.addListener(({tabId})=>{
    const job=chats.get(tabId);
    if (!job || job.embedded) return;
    // Once sent, viewing the response must not discard it or later close the tab.
    job.keepTab=true;
    if (job.stage!=="generating" && job.stage!=="finishing")
      finish(job,{error:"已切换到 Grok 标签，未自动提交提问。"},true);
  });
  chrome.tabs.onRemoved?.addListener(id=>{
    const job=chats.get(id);
    if (job) finish(job,{error:"Grok 标签已关闭。"},true);
    for (const pending of chats.values()) {
      if (pending.source===id) finish(pending,{error:"原帖已关闭。"});
    }
  });
  async function openChat(message,sender,fromStudio,key) {
    if (!sender.documentId || !/^[0-9a-f-]{36}$/.test(message.id||"") ||
        (!fromStudio && (!sender.tab?.id || sender.frameId!==0 || onGrok(sender.url)))) return;
    if (inProgress.has(key)) return {error:"正在生成，请稍候。"};
    const controller=new AbortController();
    inProgress.set(key,controller);
    try {
      const settings=await E.read();
      const template=settings.templates.find(item=>item.id===message.template);
      const {form}=message;
      if (settings.provider!=="xgrok" || !template || !form?.text?.trim() || (!fromStudio && !settings.enabled))
        throw Error("请保存 X Grok 设置后重新选择原帖和模板。");
      if (controller.signal.aborted) return {error:"已取消。"};
      const embedded=!fromStudio && settings.embeddedGrok && sender.url.startsWith("https://x.com/");
      if (embedded && chats.has(sender.tab.id)) throw Error("本页已有生成任务，请稍候。");
      const prompt=E.manualPrompt(form,template,settings.count,settings.language);
      return await new Promise(resolve=>{
        const job={key,tab:embedded?sender.tab.id:null,source:fromStudio?null:sender.tab.id,
          window:sender.tab?.windowId,document:sender.documentId,
          embedded,temporary:settings.temporary,id:message.id,resolve,prompt,count:settings.count,stage:"opening"};
        if (fromStudio) job.queue={text:form.text.slice(0,8000),author:String(form.author||"").slice(0,80),
          url:String(form.url||"").slice(0,600),idea:String(form.idea||"").slice(0,240),reply:""};
        const cancel=()=>finish(job,{error:"已取消。"});
        controller.signal.addEventListener("abort",cancel,{once:true});
        if (controller.signal.aborted) return cancel();
        if (!embedded) {
          openBackground(job).catch(()=>failToOpen(job));
          return;
        }
        chats.set(job.tab,job);
        job.timer=setTimeout(()=>fallback(job),5000);
        tellSource(job,"mount").then(ready=>{
          if (!ready?.ok && job.embedded && job.stage==="opening") finish(job,{error:"回复框已变化，未加载 Grok。"});
        });
      });
    } finally {inProgress.delete(key);}
  }
  async function handleChat(message,sender) {
    const job=chats.get(sender.tab?.id);
    if (!job || !sender.documentId || !onGrok(sender.url)) return;
    if (job.embedded ? !(sender.frameId>0) : sender.frameId!==0) return;
    if (!job.embedded && sender.tab.active) {
      job.keepTab=true;
      if (job.stage!=="generating" && job.stage!=="finishing") {
        finish(job,{error:"Grok 标签已接管，未自动提交提问。"},true);return;
      }
    }
    if (message.type==="xops:comments:web-take") {
      if (job.stage!=="opening" || sender.url!==chatUrl) return;
      if (job.embedded && message.instance!=="xops-"+job.id) return;
      job.chatDocument=sender.documentId;
      job.stage="preparing";
      deadline(job,21000,"Grok 页面未能准备好提问框，未提交提问。");
      return {prompt:job.prompt,count:job.count,temporary:job.temporary};
    }
    if (job.chatDocument!==sender.documentId) return;
    if (message.type==="xops:comments:web-drop") {
      if (message.noEditor===true && job.embedded && job.stage==="preparing") {
        await fallback(job);
        return {ok:true};
      }
      finish(job,{error:String(message.error||"Grok 未返回结果。").slice(0,150)});
      return {ok:true};
    }
    if (message.type==="xops:comments:web-permit") {
      if (job.stage!=="preparing" || sender.url!==chatUrl) return;
      job.stage="checking";
      delete job.prompt;
      if (job.source) {
        const current=await tellSource(job,"check");
        if (!current?.ok) {finish(job,{error:"原帖或模板已经变化，未提交提问。"});return;}
      }
      const activeTab=await chrome.tabs.get(job.tab).catch(()=>null);
      if (job.done) return;
      if (!activeTab || activeTab.pendingUrl || (!job.embedded && (activeTab.active || activeTab.url!==chatUrl))) {
        finish(job,{error:"Grok 页面已变化，未提交提问。"},true);
        return;
      }
      job.stage="generating";
      job.started=Date.now();
      waitForReplies(job);
      return {ok:true};
    }
    if (job.stage!=="generating") return;
    if (message.type==="xops:comments:web-alive") return {ok:true};
    if (message.type==="xops:comments:web-progress") {
      const replies=E.parse(message.replies)?.slice(0,job.count);
      if (!replies || replies.length<=(job.received||0)) return;
      job.received=replies.length;
      waitForReplies(job);
      if (!job.source) return {ok:true};
      await chrome.tabs.sendMessage(job.source,{type:"xops:grok:progress",id:job.id,replies},
        {documentId:job.document,frameId:0}).catch(()=>null);
      return {ok:true};
    }
    if (message.type!=="xops:comments:web-return") return;
    job.stage="finishing";
    const replies=E.parse(message.replies)?.slice(0,job.count);
    if (!replies) {finish(job,{error:"未能识别 Grok 候选。"});return;}
    if (job.queue) {
      try {await enqueue({form:job.queue,options:replies},true);}
      catch {finish(job,{replies,notSaved:true});return;}
    }
    finish(job,{replies});
    return {ok:true};
  }
  async function run(message,sender) {
    const fromPage=allowed(sender.url);
    const fromStudio=sender.url.split(/[?#]/,1)[0]===studio;
    const runId=(sender.documentId||sender.tab?.id)+":"+message.id;
    if (message.type==="xops:comments:web-open" && (fromPage || fromStudio)) return openChat(message,sender,fromStudio,runId);
    if (message.type.startsWith("xops:comments:web-")) return handleChat(message,sender);
    if (message.type==="xops:comments:grok") {
      if (!fromPage && !fromStudio) return;
      // This opens a blank Grok workspace. The user controls paste and send.
      await chrome.tabs.create({url:"https://x.com/i/grok",active:fromPage});
      return {ok:true};
    }
    if (message.type==="xops:comments:studio") {
      if (!fromPage) return;
      const panel=["ai","supporters","desk"].includes(message.panel)?message.panel:"reply";
      if (chrome.runtime.getManifest().action.default_popup==="popup.html" && ["supporters","desk"].includes(panel)) return {ok:false};
      if (panel==="supporters" && /^https:\/\/x\.com\/\w{1,15}\/status\/\d+$/.test(message.url))
        await chrome.storage.session.set({["xOpsStarFocus."+sender.tab.id]:{url:message.url,at:Date.now()}});
      if (chrome.runtime.getManifest().action.default_popup !== "popup.html") {
        const url = new URL(studio);
        url.hash = panel;
        url.searchParams.set("tab",String(sender.tab.id));
        await chrome.tabs.create({url:url.href,windowId:sender.tab.windowId});
        return {ok:true};
      }
      const key = "xOpsPopup." + sender.tab.id;
      await chrome.storage.session.set({[key]:{panel,at:Date.now()}});
      try {
        await chrome.action.openPopup({windowId:sender.tab.windowId});
        return {ok:true};
      } catch {
        return {error:"请点击浏览器工具栏里的「X 运营助手」打开设置。"};
      }
    }
    if (message.type==="xops:comments:save" && fromPage) return enqueue(message);
    if (!fromStudio && !fromPage) return;
    if (message.type==="xops:comments:cancel") {
      inProgress.get(runId)?.abort();
      return {ok:true};
    }
    if(E.providers.agy && (fromStudio || sender.frameId===0) &&
      ["xops:comments:agy-account","xops:comments:agy-switch"].includes(message.type)) {
      if(inProgress.has("agy-login"))throw Error("正在切换账号，完成 Google 授权后请刷新。");
      if(message.type==="xops:comments:agy-account")return askCli({action:"account"},runId);
      if(message.confirmed!==true || typeof message.expected!=="string")throw Error("请先确认切换账号。");
      return askCli({action:"switch",confirmed:true,expected:message.expected},"agy-login");
    }
    if(message.type==="xops:comments:agy-test" && E.providers.agy && (fromStudio || sender.frameId===0)) {
      if(inProgress.has("agy-login"))throw Error("请先完成 Google 授权。");
      const input={action:"text",prompt:"Reply with only XOPS_READY",model:message.model,effort:message.effort};
      const result=await askCli(input,runId);
      if(!result.text?.includes("XOPS_READY")) throw Error("CLI 已返回文字，但未匹配测试词。");
      return {ok:true};
    }
    const probe=message.type==="xops:comments:check" && (fromStudio ||
      (fromPage && sender.frameId===0 && message.provider==="agy"));
    if (!probe && message.type!=="xops:comments:generate") return;
    const settings=await E.read();
    const providerId=probe ? message.provider : settings.provider;
    const provider=E.service(providerId,probe?message.baseUrl:settings.baseUrl);
    if(provider?.cli) {
      if(inProgress.has("agy-login"))throw Error("请先完成 Google 授权。");
      if(inProgress.has(runId)) throw Error("正在生成，请稍候。");
      if(probe) {
        const data=await askCli({action:"models"},runId);
        if(!Array.isArray(data.models)||!data.models.length)throw Error(agyErrors.catalog);
        return {ok:true,models:data.models};
      }
      if(message.provider!==settings.provider || settings.model!==message.model ||
        settings.effort!==message.effort || (!settings.enabled && fromPage) ||
        (fromPage && sender.frameId!==0))throw Error("服务已变更，请重新打开评论模板。");
      const template=settings.templates.find(t=>t.id===message.template);
      if(!template || !message.form?.text)throw Error("缺少原帖或模板。");
      const prompt=E.manualPrompt(message.form,template,settings.count,settings.language);
      const data=await askCli({action:"text",prompt,model:settings.model,effort:settings.effort},runId);
      const text=typeof data.text==="string"?data.text.trim():"";
      const replies=E.parse(text) || E.parse(text.split(/\r?\n/).map(row=>row.trim().replace(/^\d+[.)、]\s*/,"")).filter(Boolean));
      if(!replies) throw Error("没有收到文字候选，请重新生成。");
      return {replies:replies.slice(0,settings.count)};
    }
    if (!probe && settings.baseUrl!==(message.baseUrl||"")) throw Error("服务地址已变更，请重开模板核对。");
    if (!provider?.url || (!probe && (!settings.model || settings.provider!==message.provider ||
        settings.model!==message.model || (!settings.enabled && fromPage))))
      throw Error("配置已更改，请重新打开模板并核对服务。");
    if (!await chrome.permissions.contains({origins:[E.origin(provider)]})) throw Error("请在 AI 评论的生成服务里允许访问所选服务。");
    const template=settings.templates.find(t=>t.id===message.template);
    if (!probe && (!message.form?.text || !template)) throw Error("请重新选择评论模板。");
    const auth=E.credentialKey(providerId,provider.url);
    const probeKey=probe && typeof message.token==="string" ? message.token.trim().slice(0,512) : "";
    const token=probeKey || await XCommentKeys.read(auth);
    if (!provider.local && !token) throw Error("请在 AI 评论的生成服务里填写并保存 API Key。");
    const task=probe ? null : E.task(message.form,template,settings.count,settings.language);
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),probe ? 15000 : 90000);
    inProgress.set(runId,controller);
    try {
      const response=await fetch(provider.url+(probe?"/models":"/chat/completions"),{
        method:probe?"GET":"POST",signal:controller.signal,credentials:"omit",redirect:"error",cache:"no-store",
        headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},
        body:probe?undefined:JSON.stringify({model:settings.model,stream:false,messages:[
          {role:"system",content:task.instruction+" 写作要求："+task.style},
          {role:"user",content:JSON.stringify({post:task.post,context:task.context,perspective:task.perspective})}
        ]})
      });
      if ([401,403].includes(response.status)) {
        if (provider.local && !token) throw Error("本机服务拒绝访问，请检查地址或填写 API Key 后重试。");
        throw Error("密钥无效或没有访问权限，请检查所选服务和 API Key。");
      }
      if (response.status===429) throw Error("服务限流或额度不足，请检查额度后稍后再试。");
      if (!response.ok) throw Error("模型服务返回 HTTP "+response.status+"，请检查模型和访问权限。");
      const data=await response.json().catch(()=>null);
      if (probe) {
        if (!Array.isArray(data?.data)) throw Error("服务未返回模型列表，可以手动填写模型名称。");
        const models=[...new Set(data.data.map(m=>m?.id).filter(id=>typeof id==="string" &&
          id.trim() && id.length<=120 && !/[\x00-\x1f]/.test(id)))].slice(0,500);
        return {ok:true,models};
      }
      if (!data) throw Error("服务未返回有效的 JSON，请检查模型配置。");
      const replies=E.parse(data.choices?.[0]?.message?.content);
      if (!replies) throw Error("模型未返回可识别的候选列表。请调整提示词。");
      return {replies:replies.slice(0,settings.count)};
    } finally { clearTimeout(timer); inProgress.delete(runId); }
  }
  chrome.runtime.onMessage.addListener((message,sender,reply)=>{
    if (!message?.type?.startsWith("xops:comments:") || sender.id!==chrome.runtime.id ||
      !sender.url || (sender.url.split(/[?#]/,1)[0]!==studio && sender.url!==entry && !allowed(sender.url))) return;
    run(message,sender).then(value=>reply(value||{error:"无效的请求。"}),error=>{
      reply({error:error.name==="AbortError"?"生成已取消或超时。":error instanceof TypeError?"模型连接失败，请检查本机服务或网络。":error.message});
    });
    return true;
  });
})();
