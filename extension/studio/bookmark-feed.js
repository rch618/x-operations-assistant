"use strict";
(() => {
  const recordsKey="xOpsReadingFolders.v1", colorsKey="xOpsFolderColorsV1", prefsKey="xOpsBookmarkFeedV1";
  const keys=[recordsKey,colorsKey,prefsKey,"xOpsFeed"];
  const ignored='[role="dialog"],[hidden],[aria-hidden=true],aside,[data-testid="sidebarColumn"],[data-testid="placementTracking"],[data-xops-collapsed]';
  const assigned=new Map(), cards=new Map(), used=new Set();
  let pool=[], every=20, revision=0, timer=0, seen=0, cursor=0;
  function permitted() {
    if (!/^https:\/\/(?:x|twitter)\.com$/.test(location.origin) || !/^\/home\/?$/.test(location.pathname)) return false;
    const profile=document.querySelector('[data-testid="AppTabBar_Profile_Link"]')?.getAttribute("href");
    const current=document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]')?.textContent?.match(/@(\w{1,15})\b/)?.[1]?.toLowerCase();
    if (current && current!=="__XOPS_ACCOUNT__") return false;
    return profile ? /^\/__XOPS_ACCOUNT__\/?$/i.test(profile) : current==="__XOPS_ACCOUNT__";
  }
  function clear() {
    for (const card of cards.values()) card.remove();
    cards.clear();
    assigned.clear();
    used.clear();
    seen=cursor=0;
  }
  function render(bookmark) {
    const host=document.createElement("div");
    host.setAttribute("data-xops-bookmark-feed","");
    // Keep the private folder name, excerpt and link outside the page's DOM.
    const root=host.attachShadow({mode:"closed"});
    const style=document.createElement("style");
    style.textContent=":host{display:block;color:inherit;font:14px/1.5 system-ui;margin:10px 16px}section{padding:11px 14px;background:color-mix(in srgb,var(--tint) 8%,transparent);border:1px solid color-mix(in srgb,var(--tint) 38%,transparent);border-radius:15px}header{display:flex;align-items:center;gap:7px;font-size:12px}i{width:9px;height:9px;background:var(--tint);border-radius:50%;flex:none}strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}button{font:inherit;color:inherit;background:none;border:0;cursor:pointer;margin-inline-start:auto;white-space:nowrap;padding:4px;opacity:.72}button:hover{text-decoration:underline}a{display:block;color:inherit;text-decoration:none;margin-top:4px;overflow-wrap:anywhere}a:hover{text-decoration:underline}b{color:#168bce;margin-inline-end:6px}";
    const section=document.createElement("section");
    section.style.setProperty("--tint",bookmark.color);
    const header=document.createElement("header"), title=document.createElement("strong"), skip=document.createElement("button");
    title.textContent="本地书签回看 · "+bookmark.folder;
    skip.type="button";
    skip.textContent="本次收起";
    skip.onclick=()=>{section.hidden=true;};
    header.append(document.createElement("i"),title,skip);
    const link=document.createElement("a"), author=document.createElement("b");
    link.target="_blank";
    link.rel="noopener noreferrer";
    link.href=bookmark.url;
    author.textContent="@"+bookmark.author;
    link.append(author,bookmark.title||"查看原帖");
    section.append(header,link);
    root.append(style,section);
    return host;
  }
  function sync() {
    timer=0;
    if (cards.size && globalThis.xOpsFeedOverlay?.()) return;
    observer.disconnect();
    if (!pool.length || !document.body) {clear();return;}
    try {
      if (!permitted()) {clear();return;}
      const timeline=new Map(), active=new Set();
      for (const article of document.querySelectorAll('main article[data-testid="tweet"]')) {
        if (article.closest(ignored) || !article.checkVisibility({visibilityProperty:true,opacityProperty:true})) continue;
        const href=article.querySelector('a[href*="/status/"] time')?.closest("a")?.pathname;
        const id=/^\/\w{1,15}\/status\/(\d+)\/?$/.exec(href)?.[1];
        if (id && !timeline.has(id)) timeline.set(id,article);
      }
      for (const [id,article] of timeline) {
        // A virtualized post may be detached and attached again several times.
        if (!assigned.has(id)) {
          let item=null;
          if (++seen%every===0) {
            while (cursor<pool.length) {
              const next=pool[cursor++];
              if (timeline.has(next.id) || assigned.has(next.id) || used.has(next.id)) continue;
              used.add(next.id);
              item=next;
              break;
            }
          }
          assigned.set(id,item);
        }
        const item=assigned.get(id);
        if (!item || timeline.has(item.id)) continue;
        active.add(id);
        if (!cards.has(id)) cards.set(id,render(item));
        const card=cards.get(id);
        if (article.nextElementSibling!==card) article.after(card);
      }
      for (const [id,card] of cards) if (!active.has(id)) {
        card.remove();
        cards.delete(id);
      }
    } finally {
      observer.observe(document.body,{childList:true,subtree:true,characterData:true,attributeFilter:["href","hidden","aria-hidden","inert","data-xops-collapsed"]});
    }
  }
  function schedule() {if (pool.length && !timer) timer=setTimeout(sync,180);}
  const observer=new MutationObserver(schedule);
  async function configure() {
    const stamp=++revision;
    const data=await chrome.storage.local.get(keys).catch(()=>({}));
    if (revision!==stamp) return;
    clearTimeout(timer);
    observer.disconnect();
    clear();
    pool=[];
    const prefs=data[prefsKey], feed=data.xOpsFeed, colors=data[colorsKey];
    if (feed?.enabled===true && feed.reading!==false && prefs?.enabled===true && Array.isArray(prefs.folders) &&
        Number.isInteger(prefs.every) && prefs.every>=1 && prefs.every<=100 && Array.isArray(data[recordsKey])) {
      every=prefs.every;
      const folders=new Set(prefs.folders);
      for (const entry of data[recordsKey].slice(0,1500)) {
        const link=/^https:\/\/x\.com\/(\w{1,15})\/status\/(\d+)$/.exec(entry?.url);
        if (!link || typeof entry.folder!=="string" || !folders.has(entry.folder) || typeof entry.title!=="string") continue;
        const color=colors && Object.hasOwn(colors,entry.folder) ? colors[entry.folder] : null;
        pool.push({id:link[2],author:link[1],url:entry.url,title:entry.title.slice(0,120),folder:entry.folder.slice(0,36),
          color:typeof color==="string"&&/^#[\da-f]{6}$/i.test(color)?color:"#56c9b6"});
      }
    }
    sync();
  }
  chrome.storage.onChanged.addListener((changes,area)=>{
    if (area==="local" && keys.some(key=>Object.hasOwn(changes,key))) configure();
  });
  addEventListener("popstate",schedule);
  window.navigation?.addEventListener("navigatesuccess",schedule);
  addEventListener("pageshow",schedule);
  configure();
})();
