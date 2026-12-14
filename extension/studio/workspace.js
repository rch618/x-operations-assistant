"use strict";
(() => {
  if (!window.frameElement) return;
  const lang=localStorage.getItem("xmpStudioLocale")==="en"?"en":"zh";
  const t=(zh,en)=>lang==="en"?en:zh;
  document.documentElement.lang=lang==="en"?"en":"zh-CN";
  const tabId=Number(new URLSearchParams(location.search).get("tab"))||null;
  const titles={ai:t("AI 评论","AI replies"),reply:t("回复审核","Review replies"),feed:t("筛选与导出","Filter and export")};
  const root=id=>document.getElementById("ops-"+id);
  const message=document.getElementById("message");
  const handlers=new Map();
  const api={
    compact:true,lang,t,
    notify(text="") {
      message.hidden=!text;
      message.textContent=text;
    },
    receive(kind,handler) { handlers.set(kind,handler); },
    async send(kind,data) {
      if(kind!=="reply") return;
      show("reply");
      try {await handlers.get(kind)(data);} catch(err) {api.notify(err.message);}
    }
  };
  let formSlot,active,feedReady=false;
  XReplies.mount(root("reply"),api);
  const form=document.getElementById("reply-studio");
  function show(id) {
    if(!Object.hasOwn(titles,id)) return;
    if(id==="feed" && !feedReady) {
      XFeed.mount(root(id),api,()=>tabId);
      feedReady=true;
    }
    if(id==="ai" && !formSlot) {
      formSlot=document.createComment("reply-settings");
      form.before(formSlot);
      root(id).append(form);
    } else if(id!=="ai" && formSlot) {
      formSlot.replaceWith(form);
      formSlot=null;
    }
    if(active!==id) api.notify();
    active=id;
    for(const key of Object.keys(titles)) root(key).hidden=key!==id;
    window.scrollTo(0,0);
    window.frameElement.dispatchEvent(new CustomEvent("workspace-view",{detail:{id,title:titles[id]}}));
  }
  window.XPopupWorkspace={show,beforeReload:()=>confirm(t("切换语言将重新加载，请先保存表单。","Switching languages reloads this page. Save your changes first."))};
  window.frameElement.dispatchEvent(new CustomEvent("workspace-ready"));
})();
