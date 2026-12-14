"use strict";
(() => {
  const valid=s=>/^\d{4,5}\.[a-f0-9]{48}$/.test(s);
  const policyKey="xops.agent.__XOPS_ACCOUNT__.v1";
  const defaults={reply:"off",publish:"off",schedule:"off",follow:"off",delete:"off",dm:"off"};
  const modes=["off","once","allow"];
  const exclusive=fn=>navigator.locks.request("xops.agent.policy",fn);
  async function policy() {
    const stored=(await chrome.storage.local.get(policyKey))[policyKey];
    if(stored===undefined) return {paused:false,revision:"initial",rules:{...defaults}};
    const rules={};
    for(const key of Object.keys(defaults)) {
      const mode=stored?.rules?.[key];
      rules[key]=!stored.connectedRules && key!=="publish" && mode==="allow" ? defaults[key] : modes.includes(mode)?mode:"off";
    }
    return {paused:stored?.paused!==false,revision:stored?.revision,rules};
  }
  globalThis.xopsAgentPaused=async()=> (await policy()).paused;
  let review;
  async function control(message) {
    const state=await policy();
    if(message.action==="read") return {ok:true,state};
    if(message.revision!==state.revision) return {ok:false,state};
    if(message.action==="pause" && typeof message.paused==="boolean") state.paused=message.paused;
    else if(message.action==="set" && Object.hasOwn(defaults,message.key) && modes.includes(message.mode))
      state.rules[message.key]=message.mode;
    else return {ok:false,state};
    state.connectedRules=true;
    review=operation=null;
    state.revision=crypto.randomUUID();
    await chrome.storage.local.set({[policyKey]:state});
    if((await chrome.storage.session.get("xopsSchedule")).xopsSchedule)await cancelSchedule("cancelled");
    return {ok:true,state};
  }
  async function publish(message) {
    const state=await policy();
    const mode=state.rules.publish;
    if(state.paused || mode==="off" || message.revision!==state.revision) return {ok:false};
    const a=(await chrome.storage.session.get("xopsApproval")).xopsApproval;
    if(!a || message.jobId!==a.jobId || !(a.expires>Date.now())) return {ok:false};
    const tab=await chrome.tabs.get(a.tabId);
    if(tab.url!==a.url || !tab.active || tab.pendingUrl) return {ok:false};
    const send=()=>chrome.tabs.sendMessage(a.tabId,{type:"xops:direct",action:message.action,jobId:a.jobId,url:a.url});
    if(message.action==="review") {
      review=null;
      const result=await send();
      if(!result?.ok || result.url!==a.url) return {ok:false};
      review={...a,revision:state.revision,token:crypto.randomUUID(),until:Date.now()+60000};
      return {...result,mode,token:review.token};
    }
    // Only a fresh, explicitly requested publication may consume the reviewed draft.
    if(!review || review.token!==message.token || review.revision!==state.revision ||
        review.jobId!==a.jobId || review.tabId!==a.tabId || review.url!==a.url ||
        Date.now()>=review.until || (mode==="once" && message.confirmed!==true)) return {ok:false};
    review=null;
    await chrome.storage.session.remove("xopsApproval");
    const result=await send().catch(()=>null);
    await record("publish",result?.ok?"requested":"unknown");
    return result||{ok:false};
  }
  let operation;
  const alarmName="xops.article.publish";
  const assert=(condition,message)=>{if(!condition)throw Error(message);};
  async function record(key,status) {
    const {xopsActions=[]}=await chrome.storage.local.get("xopsActions");
    await chrome.storage.local.set({xopsActions:[{at:Date.now(),key,status},...xopsActions.slice(0,19)]});
  }
  async function cancelSchedule(status) {
    const {xopsSchedule:task,xopsApproval:other}=await chrome.storage.session.get(["xopsSchedule","xopsApproval"]);
    await chrome.storage.session.remove("xopsSchedule");
    await chrome.alarms.clear(alarmName);
    if(status==="cancelled"&&!other&&task?.expires>Date.now()){
      const tab=await chrome.tabs.get(task.tabId).catch(()=>null);
      if(tab?.url===task.url&&!tab.pendingUrl&&!tab.discarded){
        const {jobId,url,tabId,title,expires}=task;
        await chrome.storage.session.set({xopsApproval:{jobId,url,tabId,title,expires}});
      }
    }
    await record("schedule",status);
  }
  const post=(tabId,payload)=>chrome.tabs.sendMessage(tabId,payload,{frameId:0});
  async function action(message) {
    const state=await policy();
    if(message.phase==="cancel") {
      const {xopsSchedule:task}=await chrome.storage.session.get("xopsSchedule");
      assert(task&&task.id===message.id,"计划已变更。");
      await cancelSchedule("cancelled");
      return {ok:true,status:"cancelled"};
    }
    const key=message.key;
    assert(["reply","follow","delete","dm","schedule"].includes(key),"不支持的操作。");
    const schedule=key==="schedule";
    assert(!state.paused&&state.revision===message.revision,"任务已暂停或权限已改变。");
    assert(state.rules[key]!=="off"&&(!schedule||state.rules.publish!=="off"),"操作已关闭，请先设置权限。");
    const once=state.rules[key]==="once"||(schedule&&state.rules.publish==="once");
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    assert(tab?.id&&!tab.pendingUrl&&tab.url?.startsWith("https://x.com/"),"请先打开对应的 X 页面。");
    const {xopsApproval:draft,xopsSchedule:plan,xopsTask:busy}=await chrome.storage.session.get(["xopsApproval","xopsSchedule","xopsTask"]);
    if(schedule) {
      assert(!plan&&!busy&&draft&&draft.tabId===tab.id&&draft.url===tab.url&&draft.expires>Date.now(),"请先打开已验收的文章草稿，且不能有其他计划。");
      assert(Number.isSafeInteger(message.at)&&message.at>Date.now()+30000,"时间过近。请至少提前 1 分钟设置当地时间。");
    }
    const direct=(name,extra={})=>post(tab.id,{type:"xops:direct",action:name,jobId:draft.jobId,url:tab.url,...extra});
    const page=(phase,token)=>post(tab.id,{type:"xops:page-operation",key,phase,token,url:tab.url});
    if(message.phase==="preview") {
      operation=review=null;
      const token=crypto.randomUUID();
      const view=schedule?await direct("review"):await page("preview",token);
      assert(view?.ok&&(!schedule||view.url===tab.url),view?.error||"无法核对目标。");
      operation={key,token,tabId:tab.id,url:tab.url,jobId:draft?.jobId,at:message.at,revision:state.revision,until:Date.now()+60000};
      return {ok:true,token,once,verb:schedule?"定时发布":view.verb,target:schedule?draft.title:view.target,
        preview:schedule?view.excerpt:view.preview};
    }
    const item=operation;
    operation=null;
    assert(message.phase==="execute"&&item&&item.key===key&&item.token===message.token&&item.tabId===tab.id&&
      item.url===tab.url&&item.revision===state.revision&&item.until>Date.now()&&(!once||message.confirmed===true)&&
      (!schedule||(item.at===message.at&&item.jobId===draft.jobId)),"授权过期或目标已变化。");
    if(schedule) {
      const task={id:crypto.randomUUID(),at:item.at,jobId:draft.jobId,title:draft.title,url:tab.url,tabId:tab.id,expires:draft.expires,revision:state.revision};
      const armed=await direct("arm",{token:task.id,at:task.at});
      assert(armed?.ok&&armed.armed,"无法锁定稿件，请重新核对。");
      await chrome.storage.session.set({xopsSchedule:task});
      try {
        await chrome.alarms.create(alarmName,{when:task.at});
        await chrome.storage.session.remove("xopsApproval");
      } catch(e) {await cancelSchedule("failed");throw e;}
      await record(key,"scheduled");
      return {ok:true,status:"scheduled"};
    }
    const response=await page("execute",item.token).catch(()=>null);
    await record(key,response?.ok?response.status:response?"failed":"unknown");
    return response||{ok:false,error:"页面连接中断，操作结果未知，请在 X 核对，勿重复执行。"};
  }
  async function fire() {
    const {xopsSchedule:task,xopsTask:busy}=await chrome.storage.session.get(["xopsSchedule","xopsTask"]);
    if(!task)return;
    if(Date.now()<task.at)return chrome.alarms.create(alarmName,{when:task.at});
    const state=await policy();
    const tab=await chrome.tabs.get(task.tabId).catch(()=>null);
    if(state.paused||busy||state.revision!==task.revision||state.rules.publish==="off"||state.rules.schedule==="off"||
      tab?.url!==task.url||tab.pendingUrl||tab.discarded||Date.now()-task.at>=60000)return cancelSchedule("skipped");
    await chrome.storage.session.remove("xopsSchedule");
    const response=await post(task.tabId,{type:"xops:direct",action:"scheduled",url:task.url,jobId:task.jobId,token:task.id}).catch(()=>null);
    await record("schedule",response?.ok?"requested":response?"failed":"unknown");
  }
  if(chrome.alarms) {
    chrome.alarms.onAlarm.addListener(a=>{if(a.name===alarmName)void exclusive(fire);});
    const invalidate=id=>exclusive(async()=>{
      const {xopsSchedule:task}=await chrome.storage.session.get("xopsSchedule");
      if(task?.tabId===id)await cancelSchedule("skipped");
    });
    chrome.tabs.onRemoved.addListener(id=>void invalidate(id));
    chrome.tabs.onUpdated.addListener((id,change)=>{if(change.status==="loading"||change.url)void invalidate(id);});
  }
  let active="";
  async function listen(channel) {
    if(!valid(channel) || channel===active) return;
    active=channel;
    await chrome.storage.local.set({xopsAgentChannel:channel});
    let misses=0;
    while(active===channel) {
      try {
        await chrome.runtime.getPlatformInfo();
        const response=await fetch("http://127.0.0.1:"+channel.replace(".","/"),{method:"POST",redirect:"error",credentials:"omit",cache:"no-store",signal:AbortSignal.timeout(25000)});
        if(!response.ok) break;
        const code=await response.text();
        misses=0;
        if(valid(code)) void consume(code);
      } catch {
        if(++misses>2) break;
        await new Promise(resolve=>setTimeout(resolve,1000));
      }
    }
    if(active===channel) {
      active="";
      await chrome.storage.local.remove("xopsAgentChannel");
    }
  }
  async function consume(code) {
    return globalThis.runXopsJob(code);
  }
  const tickets=new Map();
  function egoRequest(message,sender,respond) {
    if(sender.id!==chrome.runtime.id || !sender.tab || sender.frameId!==0 ||
       !/^https:\/\/x\.com\/compose\/articles(?:\/edit\/\d+)?\/?$/.test(sender.url||"") ||
       !/^xops:ego:(?:prepare|accept)$/.test(message?.type||"") ||
       !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(message.nonce)) return;
    const key=message.nonce;
    const tabId=sender.tab.id;
    if(message.type==="xops:ego:prepare") {
      (async()=>{
        const file=chrome.runtime.getURL("studio/agent-ego-"+key+".json");
        const invite=await (await fetch(file,{cache:"no-store"})).json();
        if(!valid(invite.code) || !Number.isFinite(invite.until) || invite.until<Date.now() ||
            invite.until>Date.now()+61000 || tickets.has(key)) return {ok:false};
        tickets.set(key,{...invite,tabId,doc:sender.documentId});
        setTimeout(()=>tickets.delete(key),60000);
        return {ok:true};
      })().then(respond,()=>respond({ok:false}));
      return true;
    }
    const ticket=tickets.get(key);
    if(!ticket || ticket.tabId!==tabId || ticket.doc!==sender.documentId || ticket.until<Date.now()) {
      respond({ok:false});
      return;
    }
    tickets.delete(key);
    respond({ok:true});
    void globalThis.runXopsJob(ticket.code,tabId);
  }
  chrome.runtime.onMessage.addListener(egoRequest);
  chrome.runtime.onMessage.addListener((message,sender,respond)=>{
    if(sender.id!==chrome.runtime.id || !(sender.url||"").startsWith(chrome.runtime.getURL(""))) return;
    if(message?.type==="xops:control" && sender.url===chrome.runtime.getURL("popup.html")) {
      exclusive(()=>control(message)).then(respond,()=>respond({ok:false}));
      return true;
    }
    if(message?.type==="xops:operation" && sender.url===chrome.runtime.getURL("popup.html")) {
      exclusive(()=>action(message)).then(respond,e=>respond({ok:false,error:/receiving end|connection|port closed/i.test(e.message)?"请刷新 X 页面后再试。":e.message}));
      return true;
    }
    if(message?.type==="xops:approval" && sender.url===chrome.runtime.getURL("popup.html") &&
        ["review","authorize"].includes(message.action)) {
      exclusive(()=>publish(message)).then(respond,()=>respond({ok:false}));
      return true;
    }
    if(message?.type==="xops:pair" && valid(message.channel)) {
      void listen(message.channel);
      respond({ok:true});
      return;
    }
    if(message?.type==="xops:job" && valid(message.code)) {
      consume(message.code).catch(()=>{});
      respond({ok:true});
    }
  });
  globalThis.xopsConnect=listen;
  (async()=>{
    const {xopsAgentChannel:value,xopsInitTab:init}=await chrome.storage.local.get(["xopsAgentChannel","xopsInitTab"]);
    if(init) {
      await chrome.storage.local.remove("xopsInitTab");
      if(Number.isInteger(init.id) && Date.now()-init.at<45000) {
        const current=await chrome.tabs.get(init.id).catch(()=>null);
        if(current && [chrome.runtime.getURL("studio/agent-link.html"),chrome.runtime.getURL("studio/agent-link.html#connect")].includes(current.url) && !current.pinned && !current.pendingUrl)
          await chrome.tabs.update(init.id,{url:"https://x.com/compose/articles"}).catch(()=>{});
      }
    }
    if(valid(value)) await listen(value);
  })();
})();
