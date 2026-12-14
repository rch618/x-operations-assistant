"use strict";
(() => {
const log=text=>void chrome.storage.session.set({xopsProgress:{text,at:Date.now()}});
const showError=err=>log(err.message);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const isCode=code=>/^\d{4,5}\.[a-f0-9]{48}$/.test(code) && +code.split(".")[0]>=1024 && +code.split(".")[0]<=65535;
const endpoint=code=>"http://127.0.0.1:"+code.replace(".","/");
const validDraft=url=>/^https:\/\/x\.com\/compose\/articles\/edit\/\d+\/?$/.test(url);
async function until(test,seconds,message) {
  const limit=Date.now()+seconds*1000;
  do {
    const value=await test();
    if(value) return value;
    await sleep(600);
  } while(Date.now()<limit);
  throw Error(message);
}
let busy=false;
async function run(code,egoTab) {
  if(!isCode(code)) throw Error("连接码无效或已使用。");
  const request=async (action,body)=>{
    const res=await fetch(endpoint(code)+"/"+action,{method:"POST",body,redirect:"error",
      credentials:"omit",cache:"no-store",signal:AbortSignal.timeout(30000)});
    if(!res.ok) throw Error("交稿连接已失效。");
    return res;
  };
  const meta=await (await request("claim")).json();
  if(meta.browser==="ego" && Number.isInteger(egoTab)) meta.tabId=egoTab;
  else if(meta.browser==="ego" || egoTab!=null) throw Error("browser_mismatch");
  const event=(stage,extra={})=>request("result",JSON.stringify({stage,...extra}));
  if(busy) return event("workbench_busy");
  busy=true;
  try {
    if(await globalThis.xopsAgentPaused()) return event("agent_paused");
    if(meta.reload) {
      await event("reloading");
      chrome.runtime.reload();
      return;
    }
    if(meta.channel) void globalThis.xopsConnect(meta.channel);
    await navigator.locks.request("xops.agent.workbench",{ifAvailable:true},async lock=>{
      if(!lock) return event("workbench_busy");
      const reserved=await navigator.locks.request("xops.agent.policy",async()=>{
        if((await chrome.storage.session.get("xopsSchedule")).xopsSchedule || await globalThis.xopsAgentPaused())return false;
        await chrome.storage.session.remove("xopsApproval");
        return true;
      });
      if(!reserved)return event("workbench_busy");
      const record={at:Date.now(),browser:meta.browser==="ego"?"EGO":"Chrome",verify:!!meta.verify};
      await chrome.storage.session.set({xopsTask:record,xopsProgress:null});
      try {
        await deliver(meta,async(stage,extra)=>{
          const result=await event(stage,extra);
          if(stage==="draft_reopened") record.ok=true;
          return result;
        },request);
      } finally {
        await chrome.storage.session.remove("xopsTask");
        const {xopsRecent=[]}=await chrome.storage.local.get("xopsRecent");
        await chrome.storage.local.set({xopsRecent:[{...record,ok:!!record.ok},...xopsRecent.slice(0,4)]});
      }
    });
  } finally {busy=false;}
}

async function deliver(meta,event,request) {
  const jobId=crypto.randomUUID();
  const key="xops.direct."+meta.key;
  const previous=(await chrome.storage.local.get(key))[key];
  const fresh=!!previous && Date.now()-previous.at<86400000;
  const linked=fresh && validDraft(previous.url);
  const resume=linked && (meta.resume || meta.verify || previous.pending===true);
  const at=resume?previous.at:Date.now();
  let url=resume?previous.url:"",tab,documentKey,retries=0,failure="not_ready",checkpoint=previous?.checkpoint;
  const opened=new Set();
  const note=t=>opened.add(t.id);
  chrome.tabs.onCreated.addListener(note);
  const createdWindows=new Set();
  let detached=0;
  const windowCreated=w=>createdWindows.add(w.id);
  const tabDetached=id=>{if(id===tab?.id) detached++;};
  chrome.windows.onCreated.addListener(windowCreated);
  chrome.tabs.onDetached.addListener(tabDetached);
  async function samePage() {
    const current=await chrome.tabs.get(tab.id);
    if(detached || current.windowId!==tab.windowId) throw Error("workspace_moved");
    return current;
  }
  const report=(stage,data={})=>event(stage,{draftUrl:url,tabId:tab?.id,windowId:tab?.windowId,
    observedNewTabs:opened.size,observedNewWindows:createdWindows.size,tabDetaches:detached,...data});
  const send=async(action,data={})=>{
    if(url) await ensureOriginal(url);
    else await samePage();
    const res=await chrome.tabs.sendMessage(tab.id,{type:"xops:direct",action,jobId,...data});
    if(!res?.ok) throw Error(res?.error || "文章助手未就绪");
    return res;
  };
  const save=async(pending=true)=>{
    await chrome.storage.local.set({[key]:{at,url,pending,checkpoint,tabId:tab.id,windowId:tab.windowId}});
  };
  const mark=async value=>{
    checkpoint=value;
    await save();
    await report("checkpoint",{step:value?.kind||"complete"});
  };
  const retry=async(step,error)=>{
    retries++;
    log("自动恢复 · "+step);
    await report("retry",{attempt:retries,step,reason:error.message.slice(0,120)});
    await sleep(1250);
  };
  const inspect=async()=> (await send("layout",{url})).layout;
  const correct=layout=>layout.length===meta.expected.length && layout.every((item,i)=>
    !item.marker && item.type===meta.expected[i] && item.section===meta.sections[i]);
  const rendered=layout=>{
    if(!correct(layout)) return false;
    const posts=layout.filter(x=>x.type==="TWEET");
    return !meta.document || (posts.length===meta.document.posts.length &&
      posts.every((row,i)=>row.postId===meta.document.posts[i].id));
  };
  async function ensureOriginal(url) {
    const current=await samePage();
    if(current.pinned || current.pendingUrl || current.url!==url) throw Error("workspace_changed");
  }
  async function ready(draft,old) {
    await until(async()=>{
      const page=await samePage();
      if(page.url?.startsWith("https://x.com/i/flow/login")) {
        failure="login_required";
        throw Error("请先登录 X。");
      }
      const probe=await chrome.tabs.sendMessage(tab.id,{type:"xmp-studio:probe"}).catch(()=>null);
      if(!probe?.article || old && old===probe.documentKey) return false;
      if(probe.identified && !probe.target) {
        failure="wrong_account";
        throw Error("当前账号与 @__XOPS_ACCOUNT__ 不符，已停止。");
      }
      if(!probe.target || probe.busy || !(draft?probe.editor && page.url===draft:probe.ready)) return false;
      documentKey=probe.documentKey;
      return true;
    },105,"未找到可用的 X 文章编辑器或撰写按钮。");
  }
  async function openWorkbench() {
    const saved=(await chrome.storage.session.get("xopsWorkspace")).xopsWorkspace;
    const assigned=meta.browser==="ego"?null:(await chrome.storage.local.get("xopsBoundTab")).xopsBoundTab;
    if(assigned && Date.now()-assigned.at<60000) {
      failure="no_workspace";
      await until(async()=>{
        const page=await chrome.tabs.get(assigned.id).catch(()=>null);
        return page && !page.pinned && !page.pendingUrl && page.url===assigned.url && page.status==="complete";
      },35,"指定的 X 文章标签页尚未加载完成，未切换其他页面。");
      failure="not_ready";
    }
    const dest=url || "https://x.com/compose/articles";
    const all=await chrome.tabs.query({url:["https://x.com/compose/articles*"]});
    const eligible=all.filter(page=>!page.pinned && !page.pendingUrl && page.status==="complete");
    const list=eligible.filter(page=>/^https:\/\/x\.com\/compose\/articles\/?(?:\?.*)?$/.test(page.url));
    const bound=assigned && eligible.find(page=>page.id===assigned.id && page.url===assigned.url && Date.now()-assigned.at<900000);
    const managed=saved && eligible.find(page=>page.id===saved.id && page.url===saved.url);
    const exact=url && eligible.filter(page=>page.url===url);
    const original=resume && Number.isInteger(previous.tabId) && await chrome.tabs.get(previous.tabId).catch(()=>null);
    const pinnedToJob=original && (meta.browser!=="ego" || original.id===meta.tabId ||
      original.url===url);
    const requiredId=pinnedToJob ? previous.tabId : meta.tabId;
    if(pinnedToJob && Number.isInteger(meta.tabId) && meta.tabId!==requiredId) {
      failure="no_workspace";
      throw Error("workspace_changed");
    }
    const allowed=[bound,managed,...(exact||[]),...list].filter(Boolean);
    if(Number.isInteger(requiredId)) {
      tab=allowed.find(t=>t.id===requiredId && (!pinnedToJob ||
        (t.windowId===previous.windowId && (t.url===url || list.includes(t)))));
    } else {
      tab=bound || (exact?.length===1 && exact[0]) || (list.length===1 && list[0]) || managed;
    }
    if(!tab && meta.browser==="chrome" && !resume && !Number.isInteger(requiredId) && !list.length && !managed && !assigned) {
      const created=await chrome.tabs.create({url:dest,active:false});
      tab=created;
      await report("tabs",{browser:"chrome",reused:false,version:chrome.runtime.getManifest().version});
      await ready(null,null);
      return;
    }
    if(!tab) {
      failure="no_workspace";
      throw Error("没有可用工作页。请在现有标签中进入 X 文章列表，再点插件里的「使用当前页」。");
    }
    const oldDoc=await chrome.tabs.sendMessage(tab.id,{type:"xmp-studio:probe"}).catch(()=>null);
    if(oldDoc?.identified && !oldDoc.target) {failure="wrong_account"; throw Error("账号不符，未操作。");}
    if(oldDoc?.busy || oldDoc?.userEdited) {failure="workbench_busy"; throw Error("页面有手工编辑或正在上传，请先处理。");}
    if(validDraft(tab.url)) {
      const guard=await chrome.tabs.sendMessage(tab.id,{type:"xops:direct",action:"tabGuard",url:tab.url}).catch(()=>null);
      if(guard?.userEdited || (!guard?.safe && !bound) ||
          (tab===managed && tab!==bound && guard?.documentKey!==saved.documentKey && tab.url!==url)) {
        failure="workbench_busy";
        throw Error("当前草稿可能正在编辑，请在 X 文章列表重新指定工作页。");
      }
    }
    await chrome.storage.local.remove("xopsBoundTab");
    await report("tabs",{browser:meta.browser||"chrome",reused:true,version:chrome.runtime.getManifest().version});
    await ensureOriginal(tab.url);
    if(dest===tab.url) await chrome.tabs.reload(tab.id);
    else await chrome.tabs.update(tab.id,{url:dest});
    await ready(url,oldDoc?.documentKey);
    if(validDraft(url)) await chrome.storage.session.set({xopsWorkspace:{id:tab.id,url,documentKey}});
  }
  async function visibleTask(action) {
    let waiting=false;
    await until(async()=>{
      const page=await samePage();
      if(page.active && !(await send("visibility")).hidden) return true;
      if(!waiting) {
        waiting=true;
        await report("progress",{step:"waiting_for_visibility"});
        log("请让原窗口中的 X 文章页保持可见，任务将在原页继续");
      }
      return false;
    },300,"原标签页不可见，已保留草稿。");
    if(waiting) await report("progress",{step:"visibility_restored"});
    return action();
  }
  async function reopen() {
    if(!validDraft(url)) throw Error("尚未确认草稿地址。");
    await until(async()=>{
      const guard=await send("tabGuard",{url});
      if(guard.userEdited || guard.documentKey!==documentKey) throw Error("草稿已由你修改或切换，已暂停。");
      return guard.safe;
    },16,"编辑器仍在处理，请检查原稿。");
    await ensureOriginal(url);
    await chrome.tabs.reload(tab.id);
    await ready(url,documentKey);
    await chrome.storage.session.set({xopsWorkspace:{id:tab.id,url,documentKey}});
    await sleep(2200);
  }
  async function verify() {
    failure="verification_failed";
    let layout,checks;
    for(let i=0;i<10;i++) {
      layout=await inspect();
      checks=(await send("verify",{url})).checks;
      if(checks[0] && rendered(layout)) break;
      await sleep(850);
    }
    await report("layout",{layout:{layout}});
    await report("draft_check",{checks});
    const completeLayout=checks[0] && rendered(layout);
    const count=layout.filter(x=>["video","gif"].includes(x.type)).length;
    if(count) {
      failure="playback_failed";
      let ok=false;
      for(let n=0;n<3 && !ok;n++) {
        if(n) await retry("playback",Error("playback_incomplete"));
        await sleep(600);
        const {playback}=await visibleTask(()=>send("playback",{url}));
        await report("playback",{playback});
        ok=playback.length===count && playback.every(item=>item.passed);
      }
      if(!ok && completeLayout) throw Error("媒体已保存，播放验收未通过。请保持该页面在前台后重新核对。");
      if(ok) log("播放验收通过 · "+count+" 个媒体");
    }
    failure="verification_failed";
    if(!completeLayout) throw Error("草稿重开后组件数量或位置不符。");
    log("重开核对通过 · "+layout.length+" 个组件 · 自动重试 "+retries+" 次");
    await chrome.storage.session.set({xopsWorkspace:{id:tab.id,url,documentKey}});
    if(!meta.verify) {
      checkpoint=null;
      await save(false);
      await send("resume",{url,videos:[]});
    }
    await samePage();
    await report("verified",{retries,components:layout.length,playback:count,version:chrome.runtime.getManifest().version});
    await report("draft_reopened");
    if(!meta.verify) {
      await chrome.storage.session.set({xopsApproval:{url,jobId,tabId:tab.id,title:meta.title,expires:Date.now()+1800000}});
    }
  }
  const kindOf=b=>({latex:"LATEX",link:"LINK",post:"TWEET"}[b.kind]||b.kind);
  const types=(layout,kind)=>layout.filter(x=>x.type===kind).length;
  async function recover() {
    await send("resume",{url,videos:[]});
    let layout=await inspect();
    if(meta.resume && meta.document?.posts.length===1 && correct(layout) && layout.some(row=>row.emptyPost)) {
      await sleep(5000);
      layout=await inspect();
      const missing=layout.find(row=>row.emptyPost);
      if(missing && correct(layout)) {
        const {marker}=meta.document.posts[0];
        await send("restorePostSlot",{title:meta.title,index:missing.i,marker});
        layout=await inspect();
        await report("progress",{step:"post_slot_restored"});
      }
    }
    for(const b of meta.blocks) {
      const kind=kindOf(b);
      const slots=meta.blocks.filter(x=>x.kind===b.kind && layout.some(v=>v.marker===x.marker));
      if(!slots.length || !slots.includes(b)) continue;
      const planned=meta.expected.filter(x=>x===kind).length;
      if(types(layout,kind)+slots.length<=planned) continue;
      if(planned!==1 || types(layout,kind)!==1) throw Error("已存在同类型组件，无法唯一定位，已停止重复插入。");
      await send("reposition",{kind,marker:b.marker});
      layout=await inspect();
      if(layout.some(x=>x.marker===b.marker)) throw Error("move_failed");
    }
    if(meta.photo && meta.images===1 && types(layout,"image")===1) {
      const pos=meta.expected.indexOf("image"),item=layout.find(x=>x.type==="image");
      if(meta.photo.slot && layout.some(x=>x.marker===meta.photo.slot)) {
        await send("reposition",{kind:"image",marker:meta.photo.slot});
        layout=await inspect();
      } else if(layout.indexOf(item)!==pos || item.section!==meta.sections[pos]) {
        await send("repositionPhoto",{photo:meta.photo});
        layout=await inspect();
      }
    }
    await report("progress",{step:"reconciled",remaining:layout.filter(x=>x.marker).length});
    return layout;
  }
  async function upload(index,video,blob) {
    if(blob.size!==video.size) throw Error("媒体传输不完整。");
    log("正在插入 · "+video.name);
    const size=512*1024;
    for(let offset=0;offset<blob.size;offset+=size) {
      const data=await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result.split(",")[1]);
        reader.onerror=()=>reject(reader.error);
        reader.readAsDataURL(blob.slice(offset,offset+size));
      });
      await send("chunk",{index,offset,data});
    }
    const kind=video.type==="video/mp4"?"video":video.type==="image/gif"?"gif":"image";
    for(let n=0;;n++) {
      try {
        await send("prepareVideo");
        await mark({kind,marker:video.marker,stage:"selecting"});
        await send("attach",{index});
        break;
      } catch(err) {
        if(n>=2 || !/^(picker_not_ready|editor_busy)$/.test(err.message)) throw err;
        await retry("media_picker",err);
      }
    }
    if(kind==="video") await report("video_selected");
    const done=await until(async()=>{
      const check=kind==="gif" ? await visibleTask(()=>send("check")) : await send("check");
      return check.ready && check;
    },kind==="gif"?390:100,"媒体上传仍在处理中。");
    if(done.placement) await report("progress",{step:"gif_placed",...done.placement});
    await mark(null);
  }
  async function complete(recovering) {
    let layout=recovering?await recover():await inspect();
    const pending=meta.blocks.filter(b=>layout.some(x=>x.marker===b.marker));
    const videoCount=types(layout,"video");
    let extra=Math.max(0,videoCount-(meta.videos.filter(v=>v.marker && v.type==="video/mp4" && !pending.some(b=>b.marker===v.marker)).length));
    const videos=meta.videos.filter(v=>v.marker ? pending.some(b=>b.marker===v.marker) : extra--<=0);
    if(recovering) await send("plan",{videos});
    if(correct(layout)) return;
    for(const b of pending.filter(b=>b.kind==="table")) await send("component",{block:b});
    for(const [i,v] of videos.entries()) {
      const blob=await (await request("video/"+meta.videos.indexOf(v))).blob();
      await upload(i,v,blob);
    }
    for(const b of pending.filter(b=>["link","latex","post"].includes(b.kind)).reverse()) {
      log(b.kind==="post"?"正在插入引用帖":b.kind==="latex"?"正在插入公式":"正在插入链接预览");
      await mark({kind:b.kind,marker:b.marker});
      await send("component",{block:b});
      await mark(null);
    }
    layout=await inspect();
    if(meta.document) {
      let index=videos.length;
      for(const photo of meta.document.photos) {
        if(!layout.some(item=>item.marker===photo.marker)) continue;
        const data=meta.source.slice(photo.offset,photo.offset+photo.length).split(",")[1];
        await send("photo",{photo,images:types(layout,"image")+1});
        await upload(index++,photo,new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:photo.type}));
        layout=await inspect();
      }
    }
    if(meta.photo && meta.photo.offset>=0 && types(layout,"image")===meta.images-1) {
      const photo={...meta.photo};
      if(photo.slot && layout.some(x=>x.marker===photo.slot)) photo.marker=photo.slot;
      const data=meta.source.slice(photo.offset,photo.offset+photo.length).split(",")[1];
      await send("photo",{photo,images:meta.images});
      await upload(videos.length,photo,new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:photo.type}));
      layout=await inspect();
    }
    if(!correct(layout)) throw Error("layout_mismatch");
  }
  try {
    if(!/^[a-f0-9]{64}$/.test(meta.key) || !meta.source || !Array.isArray(meta.videos) || meta.videos.length>4)
      throw Error("稿件清单无效。");
    if((meta.verify || meta.resume) && !linked || !resume && fresh) {
      failure="duplicate";
      url=previous?.url||"";
      throw Error("未取得可恢复的原稿或稿件已经交付，请先核对 X 草稿箱。");
    }
    log("正在核对 @__XOPS_ACCOUNT__ · "+meta.expected.length+" 个组件");
    await openWorkbench();
    if(meta.verify) {
      await sleep(1600);
      return await verify();
    }
    if(!resume) {
      failure="import_failed";
      await save();
      const photo=meta.photo;
      const source=photo?.slot ? meta.source.slice(0,photo.start)+"\n"+photo.slot+"\n"+meta.source.slice(photo.end) : meta.source;
      const result=await chrome.tabs.sendMessage(tab.id,{type:"xmp-studio:import",jobId,name:meta.name,
        source:meta.document?meta.title:source,document:meta.document,videos:meta.videos});
      if(validDraft(result?.draftUrl)) {
        url=result.draftUrl;
        await save();
        await chrome.storage.session.set({xopsWorkspace:{id:tab.id,url,documentKey}});
        await report("draft_created");
      }
      if(!result?.ok) throw Error(result?.error||"图文导入中断。");
      if(result.engine==="builtin") await report("progress",{step:"builtin_markdown"});
      await report("dispatched");
      log("正在导入 Markdown 和图片");
      await until(async()=>{
        const state=await send("status");
        if(!url && validDraft(state.url)) {
          url=state.url;
          await save();
          await chrome.storage.session.set({xopsWorkspace:{id:tab.id,url,documentKey}});
          await report("draft_created");
        }
        return url && state.ready;
      },120,"未确认图文已保存，请核对当前页面。");
    } else {
      log("已定位原稿，核对断点");
      await report("resume",{step:checkpoint?.kind||"layout"});
    }
    failure="media_unconfirmed";
    await sleep(2000);
    for(let pass=0;;pass++) {
      try {
        await complete(resume || pass>0);
        await send("review");
        await report("progress",{step:"editor_verified",retries});
        await sleep(3500);
        log("正在重开同一草稿并验收");
        await reopen();
        await verify();
        return;
      } catch(err) {
        if(pass>=2 || failure==="playback_failed" || !/^(component_timeout|move_failed|picker_not_ready|dialog_not_ready|menu_option_missing|media_button_missing|dialog_missing|editor_busy|layout_mismatch|草稿重开后|missing_image|component_missing|photo_ambiguous)/.test(err.message)) throw err;
        await retry("same_draft",err);
        if(failure!=="verification_failed") {
          await sleep(2600);
          await reopen();
        }
        failure="media_unconfirmed";
      }
    }
  } catch(err) {
    if(url) {
      try {await report("layout",{layout:{layout:await inspect(),error:err.message.slice(0,130)}});} catch {}
    }
    await report("progress",{step:"stopped",reason:err.message.slice(0,120)}).catch(()=>{});
    await report(failure).catch(()=>{});
    throw err;
  } finally {
    chrome.tabs.onCreated.removeListener(note);
    chrome.tabs.onDetached.removeListener(tabDetached);
    chrome.windows.onCreated.removeListener(windowCreated);
  }
}
globalThis.runXopsJob=async (code,egoTab)=>{
  try {await run(code,egoTab);} catch(error) {showError(error);}
};
})();
