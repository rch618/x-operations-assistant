"use strict";
(() => {
  const $=id=>document.getElementById(id);
  const t=(zh,en)=>document.documentElement.lang==="en"?en:zh;
  const names={reply:t("发送回复","Send replies"),publish:t("发布文章","Publish article"),schedule:t("定时发布","Schedule"),
    follow:t("关注、取关","Follow / unfollow"),delete:t("删除内容","Delete content"),dm:t("读取私信","Read DMs")};
  const modes={once:t("单次授权","Ask once"),allow:t("允许","Allow"),off:t("关闭","Off")};
  const hints={
    reply:t("打开 X 的回复框，选择候选或写好文字后再核对。仅处理这条回复。","Fill one X reply with text before reviewing it."),
    publish:t("在原稿页核对 Agent 已验收的文章。交稿不会自动发布。","Review a verified article on its original tab. Delivery never publishes."),
    schedule:t("使用已验收草稿，需同时开启发布权限。保持浏览器和原稿页打开。改稿、刷新、重启、暂停或修改权限会使计划失效。逾期 1 分钟不补发。","Keep the verified draft tab open and publishing enabled. Edits, reloads, restarts, pause or permission changes invalidate the schedule. No catch-up past one minute."),
    follow:t("请打开目标用户主页，自动识别关注或取关。取关需在 X 最后确认。","Open the target profile. Confirm unfollowing on X."),
    delete:t("请打开自己的单条帖子。操作会打开 X 删除确认框，最后一步由你完成。","Open one of your posts. Confirm deletion on X."),
    dm:t("只在本弹窗显示当前会话最近 20 条已加载的文字，不保存、不交给 AI。","Show up to 20 loaded messages here only. No storage or AI.")
  };
  const results={read:t("已读取","Read"),requested:t("已请求，请在 X 核对","Requested · Check X"),confirm:t("请在 X 完成确认","Confirm on X"),
    scheduled:t("已设定","Scheduled"),cancelled:t("已取消","Cancelled"),failed:t("未执行，请核对","Not executed"),skipped:t("条件变化，已跳过","Skipped"),unknown:t("结果未知，请核对","Unknown · Check X")};
  const call=data=>chrome.runtime.sendMessage({type:"xops:control",...data});
  const notice=text=>{$("agent-status").textContent=text;};
  const status=text=>{$("xops-state").textContent=text;};
  const dialog=$("agent-dialog");
  let state,approval,timer,saving=false;
  function confirmAction(question,detail,label) {
    $("agent-question").textContent=question;
    $("agent-detail").textContent=detail;
    $("agent-accept").textContent=label;
    dialog.returnValue="";
    dialog.showModal();
    $("agent-cancel").focus();
    return new Promise(resolve=>dialog.onclose=()=>resolve(dialog.returnValue==="yes"));
  }
  $("agent-cancel").onclick=()=>dialog.close();
  $("agent-accept").onclick=e=>{if(e.isTrusted && document.hasFocus()) dialog.close("yes");};

  for(const [key,name] of Object.entries(names)) {
    const row=document.createElement("div");
    row.className="agent-rule";
    row.dataset.rule=key;
    const label=document.createElement("button");
    label.className="agent-open";
    label.type="button";
    label.textContent=name;
    label.title=hints[key];
    label.setAttribute("aria-controls","agent-action");
    label.setAttribute("aria-expanded","false");
    label.onclick=e=>{if(e.isTrusted&&state)openAction(key);};
    const group=document.createElement("div");
    group.setAttribute("role","group");
    group.setAttribute("aria-label",name);
    for(const [mode,text] of Object.entries(modes)) {
      const btn=document.createElement("button");
      btn.type="button";
      btn.dataset.mode=mode;
      btn.disabled=true;
      btn.textContent=text;
      btn.title=name+" · "+text;
      btn.onclick=async e=>{
        if(!e.isTrusted || saving || !state || state.rules[key]===mode) return;
        const revision=state.revision;
        if(mode==="allow") {
          const detail=key==="publish"
            ?t("点「发布这篇文章」后将直接请求公开发布，不再二次确认。交稿仍只存草稿。","Clicking Publish will request publication without a second prompt. Delivery still saves drafts only.")
            :hints[key]+"\n"+t("核对后点执行将跳过插件的二次确认。","Run without a second extension prompt after review.");
          if(!await confirmAction(t("持续允许","Always allow")+" · "+name+"？","@__XOPS_ACCOUNT__\n"+detail+"\n"+t("设置保存在本机，直到你更改。","Stored on this device until changed."),t("确认允许","Allow"))) return;
        }
        await change({action:"set",revision,key,mode});
      };
      group.append(btn);
    }
    row.append(label,group);
    $("agent-rules").append(row);
  }
  function draw(next) {
    if(state && next.revision!==state.revision)closeAction();
    if(state && next.revision!==state.revision && dialog.open) dialog.close();
    state=next;
    for(const row of $("agent-rules").children) {
      for(const btn of row.querySelectorAll("[data-mode]")) {
        btn.disabled=false;
        btn.setAttribute("aria-pressed",String(btn.dataset.mode===state.rules[row.dataset.rule]));
      }
    }
    $("agent-pause").disabled=false;
    $("agent-pause").textContent=state.paused?t("恢复接单","Resume"):t("暂停接单","Pause intake");
    $("agent-pause").title=t("暂停新操作，取消定时任务，不中断进行中的交稿","Pause new actions and cancel scheduled publication");
    $("xops-submit").disabled=state.paused;
    updateReview();
  }
  async function change(update) {
    if(saving) return;
    saving=true;
    try {
      if(plan&&!await confirmAction(t("同时取消定时发布？","Cancel scheduled publication?"),plan.title+"\n"+new Date(plan.at).toLocaleString(),t("取消计划并继续","Cancel schedule and proceed")))return;
      const res=await call(update);
      if(res?.state) draw(res.state);
      notice(res?.ok?t("已保存至本机","Saved locally"):t("未保存，请重试","Not saved. Retry"));
      await refresh();
    } catch {notice(t("保存失败，请重试","Save failed"));}
    finally {saving=false;}
  }
  $("agent-pause").onclick=e=>{
    if(e.isTrusted && state) void change({action:"pause",paused:!state.paused,revision:state.revision});
  };
  let selected,prepared,plan,serialAction=0;
  const box=$("agent-action"),check=$("action-check"),run=$("action-run"),preview=$("action-preview"),time=$("action-at");
  function clearPreview() {
    ++serialAction;
    prepared=null;
    preview.textContent="";
    run.hidden=true;
    check.disabled=false;
  }
  function closeAction() {
    clearPreview();
    selected=null;
    box.hidden=true;
    for(const label of document.querySelectorAll(".agent-open"))label.setAttribute("aria-expanded","false");
  }
  function openAction(key) {
    const same=selected===key;
    closeAction();
    if(same)return;
    selected=key;
    box.hidden=false;
    document.querySelector('[data-rule="'+key+'"] .agent-open').setAttribute("aria-expanded","true");
    $("action-name").textContent=names[key]+" · "+modes[state.rules[key]];
    $("action-hint").textContent=hints[key];
    $("action-time").hidden=key!=="schedule";
    const disabled=state.paused||state.rules[key]==="off"||(key==="schedule"&&state.rules.publish==="off");
    check.hidden=disabled||key==="publish";
    if(disabled)preview.textContent=state.paused?t("请先恢复接单。","Resume intake first."):t("请先开启对应权限。","Enable the required permission first.");
    else if(key==="publish"){
      if(!$("xops-review").hidden){
        $("xops-review").open=true;
        $("xops-review").scrollIntoView({block:"nearest"});
        closeAction();return;
      }
      preview.textContent=t("暂无有效的已验收草稿。","No verified draft available.");
    }else if(key==="schedule"){
      const date=new Date(Date.now()+10*60000);
      time.value=new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
    }
    box.scrollIntoView({block:"nearest"});
  }
  $("action-close").onclick=closeAction;
  time.oninput=clearPreview;
  document.addEventListener("visibilitychange",()=>{if(document.hidden)closeAction();});
  document.querySelector("nav").addEventListener("click",closeAction);
  $("agent-links").addEventListener("click",closeAction);
  const operation=data=>chrome.runtime.sendMessage({type:"xops:operation",...data});
  check.onclick=async e=>{
    if(!e.isTrusted||!selected||check.disabled)return;
    clearPreview();
    const ticket=serialAction;
    const data={key:selected,revision:state.revision};
    if(selected==="schedule")data.at=new Date(time.value).getTime();
    check.disabled=true;
    preview.textContent=t("正在核对…","Checking…");
    try{
      const res=await operation({...data,phase:"preview"});
      if(ticket!==serialAction)return;
      if(!res?.ok){preview.textContent=res?.error||t("核对失败","Check failed");return;}
      const detail=["@__XOPS_ACCOUNT__ → "+res.target,res.preview,data.at?new Date(data.at).toLocaleString():""].filter(Boolean).join("\n");
      prepared={data,detail,...res};
      preview.textContent=detail;
      run.hidden=false;
      run.textContent=selected==="delete"?t("打开删除确认","Review deletion"):selected==="schedule"?t("设定发布时间","Schedule publication"):
        selected==="follow"&&res.verb==="取消关注"?t("打开取关确认","Review unfollow"):selected==="follow"?t("关注","Follow"):names[selected];
    }catch{preview.textContent=t("连接中断，请重新核对。","Disconnected. Try again.");}
    finally{if(ticket===serialAction){check.disabled=false;box.scrollIntoView({block:"nearest"});}}
  };
  run.onclick=async e=>{
    if(!e.isTrusted||!document.hasFocus()||!prepared||run.disabled)return;
    const current=prepared;
    if(current.once&&!await confirmAction(current.verb+"？",current.detail,t("单次授权","Authorize once")))return;
    if(current!==prepared)return;
    clearPreview();
    const ticket=serialAction;
    check.disabled=true;
    try{
      const res=await operation({...current.data,phase:"execute",token:current.token,confirmed:current.once});
      if(ticket!==serialAction)return;
      preview.textContent=res?.ok?(res.messages?.join("\n\n")||results[res.status]):res?.error||t("未执行","Not executed");
      preview.scrollTop=0;
    }catch{preview.textContent=t("结果未知，请先在 X 核对。","Unknown result. Check X first.");}
    finally{if(ticket===serialAction){check.disabled=false;box.scrollIntoView({block:"nearest"});}}
  };
  $("plan-cancel").onclick=async e=>{
    if(!e.isTrusted||!plan)return;
    const res=await operation({phase:"cancel",id:plan.id}).catch(()=>null);
    notice(res?.ok?results.cancelled:t("请核对计划","Check schedule"));
  };
  function updateReview() {
    clearTimeout(timer);
    const mode=state?.rules.publish;
    const available=mode && mode!=="off" && !state.paused && approval?.expires>Date.now();
    $("xops-review").hidden=!available;
    if(!available) {
      $("xops-review").open=false;
      $("agent-title").textContent="";
      return;
    }
    timer=setTimeout(updateReview,Math.max(1,approval.expires-Date.now()));
    $("agent-title").textContent=approval.title;
    $("xops-confirm").textContent=mode==="allow"?t("发布这篇文章","Publish article"):t("核对并单次授权","Review and authorize once");
  }
  $("xops-confirm").onclick=async e=>{
    if(!e.isTrusted || !document.hasFocus() || !approval || !state || saving) return;
    const prior=approval, revision=state.revision;
    const button=$("xops-confirm");
    button.disabled=true;
    try {
      const [tab]=await chrome.tabs.query({currentWindow:true,active:true});
      if(tab?.id!==prior.tabId || tab.url!==prior.url) return status(t("请先回到这篇文章的草稿页","Return to this draft first"));
      const ask=(action,extra)=>chrome.runtime.sendMessage({type:"xops:approval",action,jobId:prior.jobId,revision,...extra});
      const review=await ask("review");
      if(!review?.ok || review.url!==prior.url || review.mode!==state.rules.publish || revision!==state.revision)
        return status(t("草稿或权限已变化，请重新核对","Draft or permission changed. Review again."));
      const confirmed=review.mode==="once" && await confirmAction(t("授权 @__XOPS_ACCOUNT__ 公开发布这篇文章？","Publish this article as @__XOPS_ACCOUNT__?"),
        [prior.title,prior.url,review.excerpt,t("仅本篇有效，60 秒后失效。","Only this draft, valid for 60 seconds.")].join("\n\n"),t("授权一次并发布","Publish once"));
      if(!confirmed && review.mode!=="allow") return;
      const result=await ask("authorize",{confirmed,token:review.token});
      status(result?.ok?t("已请求发布，请在 X 核对","Publication requested. Check X."):t("未能确认发布，请核对原稿","Check the original draft"));
    } catch {status(t("请求中断，请在 X 核对","Interrupted. Check X."));}
    finally {button.disabled=false;}
  };
  const history=$("agent-history");
  $("agent-log").onclick=()=>{
    history.hidden=!history.hidden;
    $("agent-log").setAttribute("aria-expanded",String(!history.hidden));
    if(!history.hidden) history.scrollIntoView({block:"nearest"});
  };
  let serial=0,wasRunning=false;
  async function refresh() {
    const n=++serial;
    const [{xopsTask:task,xopsProgress:progress,xopsApproval:pending,xopsWorkspace:workspace,xopsSchedule:scheduled},
      {xopsBoundTab:bound,xopsRecent:recent=[],xopsActions:actions=[]}]=await Promise.all([
        chrome.storage.session.get(["xopsTask","xopsProgress","xopsApproval","xopsWorkspace","xopsSchedule"]),
        chrome.storage.local.get(["xopsBoundTab","xopsRecent","xopsActions"])
      ]);
    const saved=workspace||bound;
    const tab=saved && await chrome.tabs.get(saved.id).catch(()=>null);
    if(n!==serial || !state) return;
    const attached=tab && tab.url===saved.url && !tab.pendingUrl;
    const badge=$("agent-state");
    badge.textContent=state.paused?t("已暂停","Paused"):task?task.browser+t(" 交稿中"," active"):
      attached?t("已绑定工作页","Tab ready"):t("等待任务","Idle");
    badge.dataset.status=state.paused?"paused":task||attached?"ready":"idle";
    if(scheduled)status(t("定时发布待执行 · 暂停接收新稿","Scheduled · New drafts on hold"));
    else if(task) status(progress?.text||t("正在接收交稿","Receiving delivery"));
    else if(plan)status(pending?t("可重新排期 · 请核对原稿","Review to reschedule"):t("计划已结束 · 查看最近任务","Schedule ended · Check recent tasks"));
    else if(!approval && pending && pending.expires>Date.now()) status(t("草稿已验收","Draft verified"));
    else if(wasRunning) status(progress?.text||t("交稿已结束","Delivery ended"));
    wasRunning=!!task;
    if(approval?.jobId!==pending?.jobId) {
      if(approval && dialog.open) dialog.close();
      $("xops-review").open=false;
    }
    approval=pending;
    plan=scheduled;
    $("agent-plan").hidden=!plan;
    $("agent-plan").firstElementChild.textContent=plan?new Date(plan.at).toLocaleString()+" · "+plan.title:"";
    updateReview();
    history.replaceChildren();
    if(!recent.length&&!actions.length) history.textContent=t("暂无任务","No tasks yet");
    for(const entry of [...recent,...actions].sort((a,b)=>b.at-a.at).slice(0,20)) {
      const row=document.createElement("div");
      if(entry.key){
        row.textContent=[new Date(entry.at).toLocaleString(),names[entry.key],results[entry.status]].join(" · ");
        history.append(row);continue;
      }
      row.textContent=[new Date(entry.at).toLocaleString([], {month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}),entry.browser,
        entry.verify?t("复核","Recheck"):t("交稿","Delivery"),entry.ok?t("验收通过","Verified"):t("未通过","Incomplete")].join(" · ");
      history.append(row);
    }
  }
  async function load() {
    try {
      const response=await call({action:"read"});
      if(!response?.ok) throw Error("Unavailable");
      draw(response.state);
      await refresh();
    } catch {notice(t("后台未连接，请重新打开","Reopen to reconnect"));}
  }
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area==="local" && changes["xops.agent.__XOPS_ACCOUNT__.v1"]) void load();
    else if(Object.keys(changes).some(k=>["xopsTask","xopsProgress","xopsApproval","xopsWorkspace","xopsRecent","xopsBoundTab","xopsActions","xopsSchedule"].includes(k))) void refresh();
  });
  void load();
})();
