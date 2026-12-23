"use strict";

(() => {
  const css = document.createElement("style");
  const host = document.createElement("div");
  host.dataset.xopsOutline="true";
  const shadow=host.attachShadow({mode:"closed"});
  const sheet=document.createElement("style");
  sheet.textContent=[
    ":host{all:initial;color-scheme:light dark;font:13px/1.55 system-ui,sans-serif}",
    ".rail,.quick{position:fixed;z-index:10003;box-shadow:0 4px 22px #00142726;border:1px solid #829eac57;border-radius:16px;background:light-dark(white,#182431);color:light-dark(#15202b,#ebf2fa)}",
    ".rail{bottom:64px;right:16px;padding:5px;max-width:min(282px,80vw)}.quick{padding:4px 11px}",
    "button{background:none;color:inherit;font:inherit;cursor:pointer;border:none;text-align:left;padding:6px 10px;border-radius:12px}",
    ".rail>button{display:inline-flex;align-items:center;gap:6px}.rail svg{width:17px;height:17px;color:light-dark(#076ba7,#83d3ff);pointer-events:none}",
    "button:hover,button[aria-current=true]{background:#219af929;color:light-dark(#0568ab,#85d3ff)}",
    "nav{max-height:50vh;overflow:auto;min-width:185px}nav button{display:block;width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}b{color:light-dark(#0a689d,#83d3ff)}"
  ].join("");
  const rail=document.createElement("div");rail.className="rail";
  const quick=document.createElement("button");quick.className="quick";quick.type="button";
  const toggle=document.createElement("button");toggle.type="button";
  const progressLabel=document.createTextNode("");
  toggle.append(globalThis.XOpsIcons?.make("list") ?? "☰",progressLabel);
  const nav=document.createElement("nav"); nav.setAttribute("aria-label","长文目录");
  shadow.append(sheet,rail,quick);rail.append(toggle,nav);
  rail.hidden=nav.hidden=quick.hidden=true;
  let settings={}, activeDoc, sections=[], timer, previousPath="", word="";
  function eligible(passive=false){
    return settings.enabled && (passive ? XOpsAccount.current() : XOpsAccount.read()) === "__XOPS_ACCOUNT__" &&
      !/^\/(?:i\/(?:chat|messages|flow|oauth)|login|settings|account|messages|compose(?!\/articles\/edit\/\d+))(?:\/|$)/i.test(location.pathname);
  }
  function progress(){
    if(!activeDoc||rail.hidden)return;
    const rect=activeDoc.getBoundingClientRect();
    const fraction=Math.min(1,Math.max(0,(innerHeight-rect.top)/Math.max(rect.height,1)));
    const text="目录 · "+Math.round(fraction*100)+"%";
    if(progressLabel.data!==text)progressLabel.data=text;
    if(nav.hidden)return;
    let selected=sections.findLastIndex(el=>el.getBoundingClientRect().top<120);
    for(const [index,btn] of Array.from(nav.children).entries())btn.setAttribute("aria-current",String(index===Math.max(0,selected)));
  }
  toggle.onclick=()=>{nav.hidden=!nav.hidden;toggle.setAttribute("aria-expanded",String(!nav.hidden));progress();};
  const title=el=>el.innerText.trim().slice(0,140);
  function refresh(){
    timer=null;
    if(!eligible(true)){
      css.remove();host.remove();activeDoc=null;sections=[];nav.replaceChildren();quick.hidden=rail.hidden=nav.hidden=true;
      return;
    }
    const rules=(settings.hidePost?'[data-testid="SideNav_NewTweet_Button"]{display:none!important}':'')+
      (settings.compact?'@media(min-width:1020px){nav[role=navigation] a[data-testid^=AppTabBar_] [dir=ltr]:has(>span:only-child),nav[aria-label] a[data-testid^=AppTabBar_] div[dir=auto]:has(>span:only-child){max-width:0;overflow:hidden;margin:0!important}nav[aria-label] a[data-testid^=AppTabBar_]:is(:hover,:focus-visible) div[dir]{max-width:230px}}':'');
    if(css.textContent!==rules)css.textContent=rules;
    if(!css.isConnected)document.head.append(css);
    if(!host.isConnected)document.body.append(host);
    if(previousPath!==location.pathname){previousPath=location.pathname;nav.hidden=quick.hidden=true;}
    activeDoc=settings.outline===false?null:document.querySelector(documentSelector);
    if (!activeDoc || !activeDoc.getClientRects().length){rail.hidden=true;return;}
    const list=Array.from(activeDoc.querySelectorAll("h1,h2,h3,h4,[role=heading]")).filter(el=>el.getClientRects().length&&title(el)).slice(0,150);
    rail.hidden=!list.length;
    if(!list.length)return;
    if(list.length!==sections.length || list.some((el,i)=>el!==sections[i]||nav.children[i]?.textContent!==title(el))){
      sections=list;
      nav.replaceChildren(...list.map(el=>{
        const b=document.createElement("button");b.type="button";b.textContent=title(el);b.title=title(el);
        if(el.matches("h3,h4"))b.style.paddingLeft="25px";
        b.onclick=()=>el.scrollIntoView({behavior:"smooth",block:"center"});
        return b;
      }));
    }
    progress();
  }
  function schedule(){ if(!timer)timer=setTimeout(refresh,230); }
  const documentSelector='[data-testid="twitterArticleReadView"],[data-testid="twitterArticleRichTextView"],[data-testid="articleBody"],.public-DraftEditor-content[contenteditable="true"]:has(h2,h3)';
  const observer=new MutationObserver(records=>{
    if (activeDoc || previousPath!==location.pathname || !host.isConnected) return schedule();
    if (timer || settings.outline===false) return;
    for (const record of records) {
      if (record.type!=="childList") continue;
      for (const child of record.addedNodes) {
        if (child.nodeType===1 && (child.matches(documentSelector) || child.querySelector(documentSelector) ||
          child.closest(".public-DraftEditor-content"))) return schedule();
      }
    }
  });
  window.navigation?.addEventListener("navigatesuccess",()=>{if(settings.enabled)schedule();});
  XOpsAccount.onChange(()=>{if(settings.enabled)schedule();});
  function apply(next){
    settings=next||{};observer.disconnect();
    quick.hidden=true;
    if(settings.enabled)observer.observe(document.body,{childList:true,subtree:true,attributeFilter:["href"]});
    refresh();
  }
  document.addEventListener("pointerup",ev=>{
    if(ev.target===host)return;
    quick.hidden=true;
    if(!ev.isTrusted||!settings.quick||!eligible()||!ev.target.closest('article [data-testid="tweetText"]')||
      ev.target.closest('[role="dialog"],[contenteditable=true]'))return;
    const selection=getSelection();
    const range=selection?.rangeCount?selection.getRangeAt(0):null;
    if(!range||!ev.target.closest('[data-testid="tweetText"]').contains(range.commonAncestorContainer))return;
    word=selection.toString().trim();
    if(!word||word.length>60||/[\r\n,，]/.test(word))return;
    const rect=range.getBoundingClientRect();
    quick.textContent="折叠含「"+word.slice(0,12)+(word.length>12?"…":"")+"」的帖子";
    quick.hidden=false;
    quick.style.left=Math.min(innerWidth-quick.offsetWidth-8,Math.max(8,rect.left))+"px";
    quick.style.top=Math.max(5,rect.top-42)+"px";
  });
  quick.onclick=async event=>{
    if (!event.isTrusted||!eligible()||!word)return;
    const feed=(await chrome.storage.local.get("xOpsFeed")).xOpsFeed||{};
    if(!feed.enabled||!feed.quick||!eligible())return;
    const keywords=[...new Set([...(feed.keywords||[]),word])];
    if(keywords.length>40||keywords.join("\n").length>600){quick.textContent="词库已满，请先整理";return;}
    await chrome.storage.local.set({xOpsFeed:{...feed,keywords,fold:true}});
    quick.hidden=true;
  };
  window.addEventListener("scroll",progress,{passive:true,capture:true});
  window.addEventListener("resize",schedule);
  chrome.storage.onChanged.addListener((changes,area)=>{if(area==="local"&&changes.xOpsFeed)apply(changes.xOpsFeed.newValue);});
  chrome.storage.local.get("xOpsFeed").then(data=>apply(data.xOpsFeed)).catch(()=>{});
})();
