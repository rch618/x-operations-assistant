"use strict";

window.XCommentStudio = (() => {
  const E = XCommentEngine;
  async function mount(root, t, hooks) {
    const config = await E.read();
    const field = id => root.querySelector("#ca-" + id);
    const local = t("本地规则仅供起草。自定义提示词用于模型生成和智能体任务。","Offline suggestions use rules. Custom prompts apply to models and agent tasks.");
    root.innerHTML = '<section class="ops-panel ops-stack"><div class="ops-row"><h2>'+t("AI 评论","AI replies")+'</h2><label><input type="checkbox" id="ca-enabled"> '+t("在 X 回复框旁显示","Show in X reply boxes")+'</label></div>'+
      '<div class="ops-grid"><label>'+t("评论模板","Preset")+'<select id="ca-template"></select></label><label>'+t("候选数量","Candidates")+'<input type="number" min="1" max="20" id="ca-count"></label></div>'+
      '<div class="ops-row"><button type="button" class="accent" id="ca-generate">'+t("按模板起草","Draft with preset")+'</button><button type="button" id="ca-copy">'+t("复制智能体指令","Copy agent prompt")+'</button><button type="button" id="ca-grok" hidden>'+t("复制并打开 Grok","Copy & open Grok")+'</button><button type="button" id="ca-config">'+t("模板与服务设置","Presets & models")+'</button></div>'+
      '<div id="ca-details" class="ops-stack" hidden>'+
      '<div id="ca-tabs" hidden><button type="button" id="ca-writing-tab">'+t("写作模板","Presets")+'</button><button type="button" id="ca-service-tab">'+t("生成服务","Connection")+' <span id="ca-service-name"></span></button></div>'+
      '<div id="ca-writing" class="ops-stack">'+
      '<label class="ca-rename">'+t("模板名称","Name")+'<input id="ca-name" maxlength="32"></label>'+
      '<label class="ca-prompt-label"><span>'+t("写作要求","Instructions")+'<small id="ca-length"></small></span><textarea id="ca-prompt" rows="5" maxlength="1200"></textarea></label>'+
      '<div class="ops-row ca-controls"><button id="ca-add" type="button">'+t("新增模板","Add")+'</button><button id="ca-remove" type="button">'+t("移除模板","Remove")+'</button><button id="ca-revert" type="button">'+t("还原本条","Reset one")+'</button><button id="ca-reset" type="button">'+t("恢复内置模板","Restore built-ins")+'</button></div>'+
      '<small class="ops-muted">'+t("自动带入原帖、上文和你的想法。条数跟随候选数量。","Post, context and your perspective are included. Count follows the setting above.")+'</small></div>'+
      '<div id="ca-service" class="ops-stack"><label>'+t("生成服务","Provider")+'<select id="ca-provider"></select></label>'+
      '<label class="ca-language">'+t("回复语言","Reply language")+'<select id="ca-language"><option value="auto">'+t("按模板","Preset")+'</option><option value="zh">简体中文</option><option value="en">English</option><option value="ja">日本語</option></select></label>'+
      '<div id="ca-web-prefs">'+
      '<label>'+t("优先在原帖内生成","Prefer in-tab generation")+'<input id="ca-embed" type="checkbox" role="switch"></label>'+
      '<label>'+t("仅用临时对话","Require temporary chat")+'<input id="ca-temp" type="checkbox" role="switch"></label>'+
      '<label>'+t("点候选填入空白回复框","Fill an empty reply on selection")+'<input id="ca-quick" type="checkbox" role="switch"></label>'+
      '<small class="ops-muted">'+t("原帖内无法加载时，提问前自动切到后台标签页。关闭此项直接使用后台。无法确认临时模式时不提交。","If the embedded page fails to load before submission, a background tab is used. Turn this off to use a background tab directly. Required temporary mode must be verified.")+'</small></div>'+
      '<div id="ca-models" class="ops-stack" hidden>'+
      '<label>'+t("地址 · Base URL","Base URL")+'<input id="ca-base" type="url" maxlength="300" spellcheck="false" autocomplete="off"></label>'+
      '<label id="ca-auth"><span id="ca-key-label">API Key</span><input id="ca-token" maxlength="512" type="password" autocomplete="off" spellcheck="false"></label>'+
      '<div class="ops-row"><button type="button" id="ca-check">'+t("检查连接并读取模型","Check & list models")+'</button><button id="ca-clear" type="button">'+t("清除密钥","Forget key")+'</button></div>'+
      '<label id="ca-available" hidden>'+t("可用模型","Available models")+'<select id="ca-catalog"></select></label>'+
      '<label>'+t("模型名称","Model")+'<input id="ca-model" maxlength="120" autocomplete="off" placeholder="'+t("从列表选择或手动填写","Select or type a model ID")+'"></label></div>'+
      '<div id="ca-summary"><strong id="ca-connection" role="status"></strong><small class="ops-muted" id="ca-help"></small>'+
      '<button id="ca-ready" type="button" hidden>'+t("检查当前页登录","Check this tab")+'</button>'+
      '<button id="ca-web" type="button" hidden>'+t("打开 X 上的 Grok","Open Grok on X")+'</button></div></div></div>'+
      '<div class="ops-row"><button type="button" id="ca-save">'+t("保存评论设置","Save preferences")+'</button><span class="ops-muted" id="ca-state" role="status"></span></div></section>';
    const status = text => { field("state").textContent = text; };
    const wrap = fn => async () => { try {await fn();} catch(err){status(err.message);} };
    let current = config.templates.find(row=>row.id===config.selected) || config.templates[0], runId, serial=0;
    const pending = () => status(t("修改尚未保存","Unsaved changes"));
    const length = () => { field("length").textContent=field("prompt").value.length+" / 1200"; };
    const builtin = () => E.defaults.find(row=>row.id===current.id);
    function panel(selected) {
      for (const id of ["writing","service"]) {
        field(id).hidden=id!==selected;
        field(id+"-tab").setAttribute("aria-pressed",String(id===selected));
      }
      if (root.closest("#ops-ai")) window.scrollTo(0,0);
    }
    const template=field("template");
    const embedded = document.documentElement.hasAttribute("data-embedded");
    const presets = document.createElement("div");
    if (embedded) {
      presets.id = "presets";
      field("writing").prepend(presets);
      field("tabs").hidden=false;
      for (const id of ["writing","service"]) field(id+"-tab").onclick=()=>panel(id);
      panel("writing");
      field("save").classList.add("accent");
      field("enabled").setAttribute("role","switch");
      field("enabled").onchange=wrap(async()=>{
        const saved = await E.read();
        await chrome.storage.local.set({[E.key]:{...saved,enabled:field("enabled").checked}});
        status(t("显示偏好已保存。","Display preference saved."));
      });
    }
    function paintPresets() {
      if (!embedded) return;
      presets.replaceChildren(...config.templates.map(row=>{
        const button=document.createElement("button");
        button.type="button";
        const name=document.createElement("span");
        name.textContent=row.name;
        button.append(XOpsIcons.make(/^[0-5]$/.test(row.id) ? "preset-"+row.id : "custom"),name);
        button.title=row.prompt;
        button.setAttribute("aria-pressed",String(row.id===current.id));
        button.onclick=()=>switchTo(row);
        return button;
      }));
    }
    function switchTo(next) {
      current=next;
      template.replaceChildren(...config.templates.map(row=>new Option(row.name,row.id)));
      template.value=current.id;
      paintPresets();
      field("name").value=current.name;
      field("prompt").value=current.prompt;
      length();
      field("revert").disabled=!builtin();
      field("remove").disabled=config.templates.length===1;
      field("add").disabled=config.templates.length>=20;
      ++serial;
    }
    switchTo(current);
    field("enabled").checked=config.enabled;
    field("count").value=config.count;
    field("language").value=config.language;
    field("embed").checked=config.embeddedGrok;
    field("temp").checked=config.temporary;
    field("quick").checked=config.quickFill;
    for (const id of ["embed","temp","quick","language"]) field(id).onchange=()=>{pending();++serial;};
    template.onchange=()=>switchTo(config.templates.find(row=>row.id===template.value));
    field("name").oninput=()=>{
      current.name=field("name").value.trim(); pending(); ++serial;
      template.selectedOptions[0].textContent=current.name;
      paintPresets();
    };
    field("prompt").oninput=()=>{current.prompt=field("prompt").value.trim();length();pending();++serial;};
    field("count").oninput=()=>{pending();++serial;};
    field("revert").onclick=()=>{
      if (!builtin()) return;
      Object.assign(current,builtin());
      switchTo(current); pending();
    };
    field("add").onclick=()=>{
      const row={id:crypto.randomUUID(),name:t("自定义评论","Custom reply"),prompt:current.prompt};
      config.templates.push(row); switchTo(row); pending(); field("name").select();
    };
    field("remove").onclick=()=>{
      if (config.templates.length<=1) return;
      config.templates=config.templates.filter(row=>row!==current);
      switchTo(config.templates[0]); status(t("保存设置后生效。","Save to apply."));
    };
    field("reset").onclick=()=>{
      const custom=config.templates.filter(row=>!E.defaults.some(x=>x.id===row.id));
      if (custom.length+E.defaults.length>20) return status(t("恢复需要 6 个空位，请先整理自定义模板。","Free six slots to restore all presets."));
      if (!confirm(t("还原六个内置模板？自定义模板会保留。","Restore all six built-ins? Custom presets will be kept."))) return;
      config.templates=E.defaults.map(row=>({...row})).concat(custom);
      switchTo(config.templates[0]); status(t("保存设置后生效。","Save to apply."));
    };
    if (embedded) {
      field("details").hidden=false;
      field("config").onclick=()=>window.XPopupWorkspace.show("ai");
    } else field("config").onclick=()=>{field("details").hidden=!field("details").hidden;};
    const providers=field("provider");
    const agy=E.providers.agy && globalThis.XOpsAgyPicker?.(config,t,()=>pending());
    if(agy)field("models").before(agy.root);
    for (const [id,value] of Object.entries(E.providers)) providers.add(new Option(value.name,id));
    providers.value=config.provider;
    let probeEpoch=0;
    const connection=(message,kind="idle")=>{
      field("connection").textContent=message;
      field("connection").dataset.status=kind;
    };
    let activeKey, keyRevision=0;
    function updateKeyField() {
      const revision=++keyRevision;
      const id=providers.value, provider=E.providers[id];
      let key;
      if (provider.url) {
        try {key=E.credentialKey(id,field("base").value);}
        catch { /* The address may still be incomplete. */ }
      }
      if (activeKey!==key) field("token").value="";
      activeKey=key;
      field("auth").hidden=!provider.url;
      field("key-label").textContent=provider.local?t("API Key（可选）","API Key (optional)"):"API Key";
      field("token").placeholder=provider.local?t("无需密钥时留空","Leave blank if not required"):t("保存后在本机保留","Saved on this device");
      field("clear").hidden=true;
      if (key) XCommentKeys.status(key).then(state=>{
        if (revision!==keyRevision || state==="empty") return;
        field("token").placeholder=state==="saved" ?
          t("已保存在本机，留空沿用","Saved locally. Leave blank to keep.") :
          t("临时密钥，点保存后在本机保留","Temporary key. Save to keep it.");
        field("clear").hidden=false;
      }).catch(err=>{if (revision===keyRevision) status(err.message);});
    }
    function resetProbe() {
      ++probeEpoch;
      field("check").disabled=false;
      field("available").hidden=true;
      field("catalog").replaceChildren();
      connection(t("尚未检查连接","Not checked"));
    }
    function showProvider() {
      ++serial;
      const id=providers.value, value=E.providers[id];
      const manual=id==="manual", web=id==="xgrok";
      resetProbe();
      field("token").value="";
      field("models").hidden=!value.url;
      if(agy) {
        agy.root.style.display=value.cli?"grid":"none";
        if(value.cli) void agy.refresh();
      }
      field("base").value=(id===config.provider && config.baseUrl) || value.url || "";
      updateKeyField();
      field("model").value=id===config.provider ? config.model : value.model||"";
      const prefs=field("web-prefs");
      field("ready").hidden=!web;
      prefs.hidden=!web && !value.local;
      for (const child of prefs.children) child.hidden=!web && !child.contains(field("quick"));
      if (value.local) field("models").after(prefs);
      else field("models").before(prefs);
      field("language").parentElement.hidden=id==="offline";
      field("web").hidden=!manual;
      field("grok").hidden=!manual;
      field("generate").textContent=web?t("用 X Grok 生成","Generate with X Grok"):t("按模板起草","Draft with preset");
      field("web").textContent=web?t("打开 Grok 查看登录","Open Grok to check sign-in"):t("打开 X 上的 Grok","Open Grok on X");
      field("generate").hidden=manual;
      if (value.url) field("available").before(field("connection"));
      else field("summary").prepend(field("connection"));
      field("service-name").textContent=manual?t("手动交接","Manual"):id==="offline"?t("离线","Offline"):value.name.split(" · ")[0];
      if (value.url) {
        field("help").textContent=t("保存后，密钥按服务和地址加密保存在本机，更新后仍可用。","Keys are encrypted locally per service and URL and kept across updates. ")+(value.local ?
          t("选模板立即生成，代理可能转发请求并计费。","Choosing a preset starts generation. Proxy fees may apply.") :
          t("检查只读取模型列表。生成前需确认，可能产生费用。","Checks only list models. Generation requires confirmation and may incur fees."));
      } else if(value.cli) {
        connection(t("使用本机 agy 登录 · 纯文字","Local agy sign-in · Text only"),"manual");
        field("help").textContent=t("选择模型后显示支持的思考强度。选模板会把文字交给 Google 生成候选并消耗额度。","Effort follows available model variants. Google processes the text and uses account quota.");
      } else if (web) {
        connection(t("使用 X 网页登录 · 无需 API Key","Use X sign-in · No API key"),"manual");
        field("help").textContent=t("在回复框点「AI 生成」，选模板即向 Grok 提问，候选显示在原帖旁。会消耗额度，提问可能留在历史中。X 限制网页自动化，有停号风险。","Choose a preset to ask Grok. Only you can post a reply. Questions can use quota and remain in history. X restricts web automation and may suspend accounts.");
      } else {
        connection(manual ? t("手动交接 · 无需 API Key","Manual · No API key") : t("离线规则 · 无需连接","Offline rules"),"manual");
        field("help").textContent=manual ?
          t("在 X 回复框选模板，点「复制并打开 Grok」。自行粘贴发送，再回原帖导入候选。网页登录不会自动连接 API。","Pick a preset in an X reply, copy and open Grok, then paste and send it yourself. Return to import the results.") : local;
      }
      status("");
    }
    showProvider();
    providers.onchange=()=>{showProvider();pending();};
    field("base").oninput=()=>{resetProbe();updateKeyField();pending();++serial;};
    field("token").oninput=()=>{resetProbe();pending();++serial;};
    field("model").oninput=()=>{field("catalog").value=field("model").value.trim();pending();++serial;};
    field("catalog").onchange=()=>{
      if (!field("catalog").value) return;
      field("model").value=field("catalog").value;
      ++serial; pending();
    };
    field("clear").onclick=wrap(async()=>{
      const key=activeKey;
      if (!key) return;
      await XCommentKeys.clear(key);
      if (activeKey!==key) return;
      resetProbe();
      field("token").value="";
      updateKeyField();
      status(t("已清除此地址的密钥。","Key removed for this address."));
    });
    async function authorize(provider) {
      const granted=await chrome.permissions.request({origins:[E.origin(provider)]});
      if (!granted) throw Error(t("未获该服务访问权限。","Host access not granted."));
    }
    const openGrok=async()=>{
      const result=await chrome.runtime.sendMessage({type:"xops:comments:grok"});
      if (!result?.ok) throw Error(t("请手动打开 X 的 Grok 页面。","Open Grok on X manually."));
      status(t("已在新标签页打开 Grok，未发送内容。","Grok opened in a new tab. Nothing sent."));
    };
    field("ready").onclick=wrap(async()=>{
      const tab=Number(new URLSearchParams(location.search).get("tab"));
      const ready=tab>0 && await chrome.tabs.sendMessage(tab,{type:"xops:grok:ready"},{frameId:0}).catch(()=>null);
      if (providers.value!=="xgrok") return;
      connection(!ready?.ok?t("请打开 @__XOPS_ACCOUNT__ 的 X 主页并刷新","Open the X home tab for @__XOPS_ACCOUNT__ and refresh"):
        ready.link?t("@__XOPS_ACCOUNT__ · 已看到 Grok 入口，未测试额度","@__XOPS_ACCOUNT__ · Grok link found, quota untested"):
          t("@__XOPS_ACCOUNT__ · 未看到 Grok 入口","@__XOPS_ACCOUNT__ · Grok link not visible"),ready?.ok&&ready.link?"ok":"manual");
    });
    field("web").onclick=wrap(openGrok);
    function settings() {
      if (!field("count").checkValidity() || !field("count").value) throw Error(t("请填写 1 到 20 的整数。","Use 1–20."));
      if (config.templates.some(row=>!row.name||!row.prompt)) throw Error(t("模板名称和要求不能为空。","Fill the preset name and prompt."));
      const baseUrl=E.service(providers.value,field("base").value).url||"";
      return E.config({baseUrl:baseUrl===E.providers[providers.value].url?"":baseUrl,templates:config.templates,selected:current.id,provider:providers.value,model:field("model").value,
        ...(providers.value==="agy"?agy.settings():{}),
        language:field("language").value,embeddedGrok:field("embed").checked,temporary:field("temp").checked,quickFill:field("quick").checked,
        count:field("count").value, enabled:field("enabled").checked});
    }
    field("save").onclick=wrap(async()=>{
      const next=settings(), provider=E.providers[next.provider];
      if (provider.url) {
        if (!next.model) {
          if (embedded && root.closest("#ops-ai")) panel("service");
          throw Error(t("请先选择或填写模型名称。","Select or enter a model name."));
        }
        const key=E.credentialKey(next.provider,next.baseUrl);
        const token=field("token").value.trim();
        const epoch=probeEpoch;
        await authorize(provider);
        if (epoch!==probeEpoch || key!==activeKey) return;
        const saved=await XCommentKeys.save(key,token);
        if (epoch!==probeEpoch || key!==activeKey) return;
        if (!provider.local && !saved) throw Error(t("请填入 API Key 后保存。","Enter an API key to save."));
        field("token").value="";
        updateKeyField();
      }
      await chrome.storage.local.set({[E.key]:next});
      Object.assign(config,next);
      switchTo(next.templates.find(row=>row.id===next.selected));
      status(t("已保存。","Saved."));
    });
    field("check").onclick=async()=>{
      const id=providers.value, provider=E.providers[id];
      if (!provider?.url) return;
      resetProbe();
      const epoch=probeEpoch;
      field("check").disabled=true;
      const token=field("token").value.trim();
      connection(t("正在读取模型列表…","Loading models…"));
      try {
        const baseUrl=E.service(id,field("base").value).url;
        if (E.credentialKey(id,baseUrl)!==activeKey) throw Error(t("服务地址已变更，请重新输入密钥。","Service URL changed. Re-enter your key."));
        await authorize(provider);
        if (epoch!==probeEpoch) return;
        const result=await chrome.runtime.sendMessage({type:"xops:comments:check",id:crypto.randomUUID(),provider:id,baseUrl,token});
        if (epoch!==probeEpoch) return;
        if (!result?.ok) throw Error(result?.error||t("未收到模型列表。","No model list."));
        const models=result.models;
        const catalog=field("catalog");
        catalog.add(new Option(t("选择模型","Select model"),""));
        for (const name of models) catalog.add(new Option(name,name));
        field("available").hidden=!models.length;
        if (models.length===1 && !field("model").value.trim()) field("model").value=models[0];
        if (models.includes(field("model").value.trim())) catalog.value=field("model").value.trim();
        connection(models.length?t("已读取 "+models.length+" 个模型，尚未测试生成。",models.length+" models found. Generation untested."):
          t("服务可达，未列出可用模型。","Connected. No models listed."),"ok");
      } catch (error) {
        if (epoch===probeEpoch) connection(error.message,"error");
      } finally {
        if (epoch===probeEpoch) field("check").disabled=false;
      }
    };
    const getTask=()=>E.task(hooks.form(),current,settings().count,field("language").value);
    async function copyTask(open) {
      if (!hooks.requireSource()) return;
      await navigator.clipboard.writeText(E.manualPrompt(hooks.form(),current,settings().count,field("language").value));
      if (open) await openGrok();
      else status(t("任务已复制，未发送。","Task copied, not sent."));
    }
    field("copy").onclick=wrap(()=>copyTask(false));
    field("grok").onclick=wrap(()=>copyTask(true));
    const generate=field("generate");
    const idleTitle=()=>providers.value==="xgrok"?t("用 X Grok 生成","Generate with X Grok"):t("按模板起草","Draft with preset");
    generate.onclick=wrap(async()=>{
      if (runId) {
        ++serial;
        chrome.runtime.sendMessage({type:"xops:comments:cancel",id:runId}).catch(()=>{});
        runId=null;
        generate.textContent=idleTitle();
        status(t("已取消。","Cancelled."));
        return;
      }
      if (!hooks.requireSource()) return;
      const next=settings(), provider=E.providers[next.provider];
      const webMode=next.provider==="xgrok";
      if (!provider.url && !provider.cli && !webMode) {
        if (next.provider==="manual") {await copyTask(false);return;}
        if (!E.defaults.some(t=>t.id===current.id)) throw Error(t("自定义模板请用模型或复制任务。","Use a model or copy the task for custom prompts."));
        hooks.receive(E.ideas(hooks.form(),current,next.count));
        status(t("本地规则候选 · 待审核","Offline suggestions · Review required"));
        return;
      }
      const previous=await E.read();
      if (field("token").value.trim() || JSON.stringify(next)!==JSON.stringify({...previous,selected:current.id})) throw Error(t("请先保存评论设置。","Save your preferences first."));
      if (!webMode && !provider.local && !confirm(t("将原帖、上文、你的想法和写作要求发给 "+provider.name+" 生成候选，可能计费。继续吗？","Send the post, context, your idea and instructions to "+provider.name+"? Fees may apply."))) return;
      if (webMode && !await hooks.preserveReply()) return;
      if (runId) return;
      const id=runId=crypto.randomUUID(), before=hooks.revision(), epoch=++serial;
      generate.textContent=t("取消生成","Cancel");
      status(t("正在生成…","Generating…"));
      try {
        const result=await chrome.runtime.sendMessage({type:webMode?"xops:comments:web-open":"xops:comments:generate",id,template:current.id,provider:next.provider,model:next.model,effort:next.effort,baseUrl:next.baseUrl,form:hooks.form()});
        if (epoch!==serial || before!==hooks.revision()) { if(runId===id)status(t("内容已变化，已忽略旧结果。","Stale result ignored.")); return; }
        if (result?.error || !E.parse(result)) throw Error(result?.error||t("未收到候选。","No suggestions."));
        hooks.receive(E.parse(result));
        status(result.notSaved?t("已生成，待审队列未保存。","Generated. Queue not saved."):t("已生成，待审核。","Ready for review."));
      } finally { if (runId===id) {runId=null;generate.textContent=idleTitle();} }
    });
    return getTask;
  }
  return {mount};
})();
