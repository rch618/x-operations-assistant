"use strict";
globalThis.XOpsAgyPicker=(initial,t,changed=()=>{})=>{
  const node=(tag,text="")=>Object.assign(document.createElement(tag),{textContent:text});
  const root=node("div");
  root.className="ops-stack agy-picker";
  root.style.cssText="display:grid;gap:8px;min-width:0;padding:8px 0";
  const card=node("div"),account=node("strong"),actions=node("div"),warning=node("small");
  card.style.cssText="display:grid;gap:5px;background:#319bde12;border:1px solid #319bde40;border-radius:9px;padding:8px;font-size:12px;overflow-wrap:anywhere";
  actions.style.cssText="display:flex;align-items:center;gap:6px;flex-wrap:wrap";
  const reload=node("button",t("刷新账号","Refresh account")),change=node("button"),cancel=node("button",t("取消","Cancel"));
  for(const b of [change,reload,cancel]) {
    b.type="button";b.style.cssText="font-size:12px;border:1px solid #319bde55;background:#319bde14;color:inherit;padding:3px 7px;border-radius:6px";
  }
  actions.append(change,reload,cancel);
  card.append(node("span",t("CLI 登录账号 · 本机共用","CLI account · Shared on this computer")),account,warning,actions);
  root.append(card);
  let email,confirming=false,authBusy=false;
  function clearConfirmation() {
    confirming=false;
    warning.hidden=cancel.hidden=true;
    change.hidden=typeof email!=="string";
    change.textContent=email?t("切换账号","Switch account"):t("登录 Google","Sign in");
  }
  clearConfirmation();
  async function checkAccount(switching=false) {
    if(authBusy||pending&&switching)return;
    authBusy=true;
    const expected=email;
    email=undefined;
    clearConfirmation();
    reload.disabled=true;
    account.textContent=switching?t("请在 Google 页面完成登录…","Complete Google sign-in…"):t("查询中…","Checking…");
    try {
      const result=await chrome.runtime.sendMessage({type:"xops:comments:agy-"+(switching?"switch":"account"),
        id:crypto.randomUUID(),...(switching?{confirmed:true,expected}:{})});
      if(typeof result?.email!=="string")throw Error(result?.error||t("请更新本机连接程序。","Update the native host."));
      email=result.email;
      account.textContent=email||t("尚未登录","Signed out");
    }catch(e){account.textContent=e.message;}
    finally {authBusy=false;reload.disabled=false;clearConfirmation();}
    if(switching&&email)void refresh(false);
  }
  cancel.onclick=clearConfirmation;
  reload.onclick=e=>{if(e.isTrusted)void checkAccount();};
  change.onclick=e=>{
    if(!e.isTrusted||authBusy||typeof email!=="string")return;
    if(pending){warning.hidden=false;warning.textContent=t("请等待当前操作完成。","Wait for the current operation.");return;}
    if(confirming||!email)return void checkAccount(true);
    confirming=true;
    warning.hidden=cancel.hidden=false;
    warning.textContent=t("将退出上方账号，影响共用此 CLI 的应用。请在 Google 选择新账号，取消授权后需重新登录。","Signs out this CLI for all apps using it. Choose another Google account. Cancelling requires signing in again.");
    change.textContent=t("确认退出并换号","Sign out and switch");
  };
  const model=node("select"),effort=node("select"),read=node("button",t("刷新 CLI 模型","Refresh CLI models"));
  for(const [title,el] of [[t("模型","Model"),model],[t("思考强度","Effort"),effort]]) {
    const row=node("label",title);
    row.style.cssText="display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:10px";
    el.setAttribute("aria-label",title);
    el.style.cssText="min-width:0;width:100%;font:inherit;padding:5px;border:1px solid #7797b566;border-radius:6px;background:transparent;color:inherit";
    row.append(el);
    root.append(row);
  }
  model.id="ca-agy-model";effort.id="ca-agy-effort";
  read.type="button";
  const status=node("small");
  status.setAttribute("role","status");
  status.style.cssText="line-height:1.55;font-size:12px;overflow-wrap:anywhere";
  const tools=node("div"),test=node("button",t("测试文字生成","Test generation"));
  tools.style.cssText="display:grid;grid-template-columns:1fr 1fr;gap:6px";
  test.type="button";
  test.title=t("仅发送固定测试词，会消耗少量额度","Uses a short test prompt and a small amount of quota");
  tools.append(read,test);
  root.append(tools,status);
  const levels=["none","low","medium","high","xhigh","max"];
  const labels=t(["关闭","低","中","高","超高","最高"],["None","Low","Medium","High","Extra high","Max"]);
  const follow=t("跟随 CLI","CLI default");
  const saved=initial.provider==="agy"?initial:{};
  let models=[],pending=false,selection={model:saved.model||"",effort:saved.effort||""};
  function selectEffort(preferred) {
    const rows=models.filter(m=>m.family===model.value);
    const choices=levels.filter(level=>rows.some(r=>r.effort===level));
    effort.replaceChildren();
    if(!choices.length) effort.add(new Option(follow,""));
    for(const level of choices) effort.add(new Option(labels[levels.indexOf(level)],level));
    effort.disabled=choices.length===0;
    if(choices.includes(preferred)) effort.value=preferred;
    else if(choices.length) effort.value=choices.includes("medium")?"medium":choices[0];
    const row=rows.find(r=>r.effort===effort.value);
    selection={model:row?.id||"",effort:row?.effort||""};
  }
  function render() {
    const current=selection;
    const list=new Map(models.map(m=>[m.family,m.name]));
    model.replaceChildren(new Option(follow,""));
    for(const [id,name] of list)model.add(new Option(name,id));
    let savedRow=models.find(m=>m.id===current.model);
    if(current.model && !savedRow) {
      savedRow={id:current.model,family:current.model,name:current.model,effort:current.effort};
      models.push(savedRow);
      model.add(new Option(current.model+t("（已保存）"," (saved)"),current.model));
    }
    model.value=savedRow?.family||"";
    selectEffort(current.effort||savedRow?.effort);
  }
  async function refresh(withAccount=true) {
    if(pending)return;
    if(withAccount)void checkAccount();
    pending=true;
    read.disabled=true;
    status.textContent=t("正在读取 agy models…","Reading agy models…");
    try {
      const result=await chrome.runtime.sendMessage({type:"xops:comments:check",provider:"agy",id:crypto.randomUUID()});
      if(!result?.models?.length)throw Error(result?.error||t("无法读取模型","Models unavailable"));
      models=result.models;
      const count=new Set(models.map(row=>row.family)).size;
      render();
      status.textContent=t("已读取 "+count+" 组模型，尚未测试生成。",count+" model groups loaded. Generation untested.");
    }catch(e){status.textContent=e.message;}
    finally {pending=false;read.disabled=false;}
  }
  model.onchange=()=>{selectEffort(effort.value);changed();};
  effort.onchange=()=>{selectEffort(effort.value);changed();};
  read.onclick=e=>{if(e.isTrusted)void refresh();};
  test.onclick=async e=>{
    if(!e.isTrusted||pending||authBusy)return;
    pending=true;
    read.disabled=test.disabled=model.disabled=effort.disabled=true;
    status.textContent=t("正在测试固定文字，不会发送原帖…","Testing without post content…");
    try {
      const data=await chrome.runtime.sendMessage({type:"xops:comments:agy-test",id:crypto.randomUUID(),...selection});
      status.textContent=data?.ok?t("文字生成通过","Text generation works"):data?.error||t("未连接","Not connected");
    }catch(error){status.textContent=error.message;}
    finally {pending=false;read.disabled=test.disabled=model.disabled=false;effort.disabled=effort.options.length<2;}
  };
  render();
  return {root,refresh,settings:()=>({...selection})};
};
