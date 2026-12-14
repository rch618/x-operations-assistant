"use strict";
(async()=>{
  const el=id=>document.getElementById(id);
  const status=text=>{el("xops-state").textContent=text;};
  const storage=await chrome.storage.session.get(["xopsProgress","xopsTask"]);
  const manifest=chrome.runtime.getManifest();
  const upgrade=manifest.background.service_worker==="launch.js" && Number(manifest.version.split(".")[1])<9 && manifest.version.startsWith("2.");
  const entry=location.pathname==="/studio/agent-link.html";
  const list="https://x.com/compose/articles";
  let pairing;
  try {
    const data=await (await fetch(chrome.runtime.getURL("studio/agent-pair.json"),{cache:"no-store"})).json();
    if(data.until>Date.now() && /^\d{4,5}\.[a-f0-9]{48}$/.test(data.channel)) pairing=data.channel;
  } catch {}
  async function check() {
    const route="http://127.0.0.1:"+pairing.replace(".","/")+"/status";
    const res=await fetch(route,{method:"POST",redirect:"error",credentials:"omit",cache:"no-store",signal:AbortSignal.timeout(3000)});
    if(!res.ok) throw Error("请核对扩展与本机连接是否对应");
    return (await res.text())==="connected";
  }
  if(upgrade) {
    el("xops-bind").textContent="启用单页交稿";
    status("请在 X 文章列表启用");
  } else if(pairing) status("本机正在等待 · 请选择当前页");
  else if(storage.xopsTask && storage.xopsProgress) status(storage.xopsProgress.text);
  async function bind() {
    if(pairing && !await chrome.permissions.contains({origins:["http://127.0.0.1/*"]})) {
      if(!await chrome.permissions.request({origins:["http://127.0.0.1/*"]})) return status("未允许连接本机");
    }
    const [tab]=await chrome.tabs.query({currentWindow:true,active:true});
    const thisPage=entry && self===top && tab && tab.id===(await chrome.tabs.getCurrent())?.id && (!tab.url || tab.url===location.href);
    if(!tab || tab.pinned || !thisPage && !/^https:\/\/x\.com\/compose\/articles\/?(?:\?.*)?$/.test(tab.url)) {
      status("请在当前页打开 X 文章列表后再试");
      return false;
    }
    if(pairing) {
      status("正在核对本机连接…");
      try {await check();} catch(e) {status("本机未响应 · "+e.message);return false;}
    }
    const settings={xopsBoundTab:{id:tab.id,url:thisPage?list:tab.url,at:Date.now()}};
    if(pairing) settings.xopsAgentChannel=pairing;
    await chrome.storage.local.set(settings);
    await chrome.storage.session.remove("xopsWorkspace");
    if(upgrade) {
      if(thisPage) history.replaceState(null,"",location.pathname);
      if(thisPage) await chrome.storage.local.set({xopsInitTab:{id:tab.id,at:Date.now()}});
      chrome.runtime.reload();
      return false;
    }
    if(pairing) {
      const response=await chrome.runtime.sendMessage({type:"xops:pair",channel:pairing});
      if(!response?.ok) throw Error("扩展后台未启用，请重新加载");
      for(let attempt=0;attempt<8;attempt++) {
        await new Promise(resolve=>setTimeout(resolve,250));
        if(await check()) {
          status("已连接 · 原页交稿");
          if(thisPage) location.replace(list);
          return true;
        }
      }
      throw Error("后台尚未连接，请重新加载扩展");
    }
    if(thisPage) { location.replace(list);return true; }
    el("xops-receive").hidden=false;
    status("已绑定 · 可输入连接码");
    return true;
  }
  el("xops-bind").onclick=()=>bind().catch(e=>status(e.message));
  el("xops-submit").onclick=async()=>{
    const code=el("xops-code").value.trim();
    if(!/^\d{4,5}\.[a-f0-9]{48}$/.test(code)) return status("连接码格式有误");
    const res=await chrome.runtime.sendMessage({type:"xops:job",code});
    if(res?.ok) {el("xops-code").value="";status("已交给本机助手");}
  };
  // A local agent must be waiting, and the user opens this extension-only URL in the chosen tab.
  if(entry && self===top && location.hash==="#connect" && pairing && !document.referrer &&
      await chrome.permissions.contains({origins:["http://127.0.0.1/*"]})) {
    el("xops-bind").disabled=true;
    try {await bind();} catch(e) {status(e.message);}
    finally {el("xops-bind").disabled=false;}
    return;
  }
})();
