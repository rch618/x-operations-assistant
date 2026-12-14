"use strict";

// Enhance only the bitmap already displayed by X. Keep the native carousel and its controls.
(() => {
  if (location.origin !== "https://x.com") return;
  const clamp = (v,min,max) => Math.max(min,Math.min(max,v));
  const route = () => /^\/(?:\w{1,15}|i\/web)\/status\/\d+\/photo\/[1-9]\d*\/?$/i.test(location.pathname);
  let enabled = false, current, frame;

  function verified() {
    const link = document.querySelector('[data-testid="AppTabBar_Profile_Link"]')?.href;
    const name = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]')?.innerText
      ?.match(/(?:^|\s)@(\w{1,15})(?=\s|$)/)?.[1]?.toLowerCase();
    if (link && !/^https:\/\/(?:x|twitter)\.com\/__XOPS_ACCOUNT__\/?$/i.test(link)) return false;
    return name ? name === "__XOPS_ACCOUNT__" : !!link;
  }

  function photo() {
    let best, area = 0;
    for (const img of document.querySelectorAll('[role="dialog"] img[src*="pbs.twimg.com/media/"]')) {
      const url = img.currentSrc || img.src;
      if (!/^https:\/\/pbs\.twimg\.com\/media\//.test(url) || !img.naturalWidth ||
          img.closest('article,video,[hidden],[aria-hidden="true"],[contenteditable="true"],[data-testid="tweetTextarea_0"]')) continue;
      // X sometimes renders the photo as a background beside a transparent img.
      let target = img;
      if (!img.checkVisibility({visibilityProperty:true,opacityProperty:true})) {
        const path = url.split("?")[0];
        target = [...img.parentElement.children].find(node => node !== img &&
          node.checkVisibility({visibilityProperty:true,opacityProperty:true}) && getComputedStyle(node).backgroundImage.includes(path));
        if (!target) continue;
      }
      const r = target === current?.target ? current.rect : target.getBoundingClientRect();
      const visible = Math.max(0,Math.min(innerWidth,r.right)-Math.max(0,r.left)) *
        Math.max(0,Math.min(innerHeight,r.bottom)-Math.max(0,r.top));
      if (visible > area) { best = {target,img,url,rect:r,path:location.pathname}; area = visible; }
    }
    return best;
  }

  function attach(state) {
    const {target,img,rect} = state;
    const dialog = target.closest('[role="dialog"]');
    const controller = new AbortController();
    const meter = document.createElement("div");
    meter.dataset.xopsPhotoMeter = "";
    meter.setAttribute("role","status");
    const cx = rect.left + rect.width/2, cy = rect.top + rect.height/2;
    meter.style.cssText = "position:fixed;z-index:2147483600;pointer-events:none;transform:translateX(-50%);padding:6px 12px;" +
      "border-radius:20px;background:#081421dc;color:#fff;font:12px/1.5 system-ui;white-space:nowrap;left:" +
      cx+"px;top:"+(Math.min(innerHeight,rect.bottom)-45)+"px";
    document.body.append(meter);
    const styled = target.hasAttribute("style");
    const previous = ["scale","translate","transform-origin","clip-path","cursor","transition"].map(name =>
      [name,target.style.getPropertyValue(name),target.style.getPropertyPriority(name)]);
    const fit = Math.min(rect.width/img.naturalWidth,rect.height/img.naturalHeight);
    const w = img.naturalWidth*fit, h = img.naturalHeight*fit;
    const tall = h/w >= 2 && rect.width > w+1;
    const initial = tall ? Math.min(16,rect.width/w) : 1;
    let zoom = initial, x = 0, y = tall ? (h*zoom-rect.height)/2 : 0, drag;
    function draw() {
      const dx = Math.max(0,(w*zoom-rect.width)/2), dy = Math.max(0,(h*zoom-rect.height)/2);
      x = clamp(x,-dx,dx);
      y = clamp(y,-dy,dy);
      const horizontal = rect.width*(zoom-1)/2, vertical = rect.height*(zoom-1)/2;
      const clip = [vertical-y,horizontal+x,vertical+y,horizontal-x].map(v=>Math.max(0,v/zoom)+"px").join(" ");
      Object.assign(target.style,{transition:"none",transformOrigin:"center",scale:String(zoom),
        translate:x+"px "+y+"px",clipPath:"inset("+clip+")",cursor:drag ? "grabbing" : zoom>1 ? "grab" : "zoom-in"});
      meter.textContent = Math.round(zoom*100)+"%　"+(tall ? "滚动长图 · Shift + 滚轮缩放" : "滚轮缩放")+" · 双击复位";
    }
    const within = event => {
      if (!enabled || !route() || state.path !== location.pathname || !verified()) return false;
      const el = event.target;
      if (el.closest('video,input,textarea,[contenteditable="true"],[role="textbox"],article')) return false;
      if (el !== target && el !== img && !el.contains(target) && el.parentElement !== img.parentElement) return false;
      const button = el.closest('button,[role="button"],a');
      return (!button || button.contains(target)) && event.clientX >= rect.left && event.clientX <= rect.right &&
        event.clientY >= rect.top && event.clientY <= rect.bottom;
    };
    const listen = (name,handler) => dialog.addEventListener(name,handler,{capture:true,passive:false,signal:controller.signal});
    listen("wheel",event => {
      if (!within(event) || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      const delta = (event.deltaY || event.deltaX)*(event.deltaMode===1 ? 16 : event.deltaMode===2 ? rect.height : 1);
      if (tall && !event.shiftKey) y -= delta;
      else {
        const next = clamp(zoom*Math.exp(clamp(-delta*.002,-.7,.7)),1,Math.max(8,initial*2));
        const px = event.clientX-cx, py = event.clientY-cy;
        x = px-(px-x)*next/zoom;
        y = py-(py-y)*next/zoom;
        zoom = next;
      }
      draw();
    });
    listen("dblclick",event => {
      if (!within(event)) return;
      event.preventDefault();
      event.stopPropagation();
      zoom = initial;
      x = 0;
      y = tall ? (h*zoom-rect.height)/2 : 0;
      draw();
    });
    listen("pointerdown",event => {
      if (event.button || event.pointerType !== "mouse" || zoom<=1 || !within(event)) return;
      event.preventDefault();
      event.stopPropagation();
      drag = {id:event.pointerId,x:event.clientX-x,y:event.clientY-y};
      target.setPointerCapture(drag.id);
      draw();
    });
    listen("pointermove",event => {
      if (drag?.id !== event.pointerId) return;
      event.stopPropagation();
      x = event.clientX-drag.x;
      y = event.clientY-drag.y;
      draw();
    });
    listen("lostpointercapture",event => {
      if (drag?.id === event.pointerId) { drag = null; draw(); }
    });
    state.remove = () => {
      controller.abort();
      if (drag && target.hasPointerCapture(drag.id)) target.releasePointerCapture(drag.id);
      for (const args of previous) target.style.setProperty(...args);
      if (!styled && !target.style.length) target.removeAttribute("style");
      meter.remove();
    };
    draw();
  }

  function clear() {
    current?.remove();
    current = null;
  }
  function schedule() {
    if (!enabled || !route()) { clear(); return; }
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const next = enabled && route() && verified() && photo();
      if (next && next.target === current?.target && next.url === current.url && next.path === current.path) return;
      clear();
      if (next) {
        next.rect = next.target.getBoundingClientRect();
        attach(current = next);
      }
    });
  }
  const observer = new MutationObserver(schedule);
  function configure(feed) {
    enabled = !!feed?.enabled && feed.reading !== false && feed.photoZoom !== false;
    observer.disconnect();
    if (enabled) observer.observe(document.body,{subtree:true,childList:true,characterData:true,
      attributeFilter:["src","srcset","href","hidden","aria-hidden","class","style","role"]});
    schedule();
  }
  document.addEventListener("load",event => { if (event.target instanceof HTMLImageElement) schedule(); },true);
  window.addEventListener("resize",()=>{ clear(); schedule(); });
  window.addEventListener("pagehide",clear);
  window.addEventListener("pageshow",schedule);
  window.addEventListener("popstate",schedule);
  window.navigation?.addEventListener("navigatesuccess",schedule);
  chrome.storage.onChanged.addListener((changes,area) => {
    if (area === "local" && changes.xOpsFeed) configure(changes.xOpsFeed.newValue);
  });
  chrome.storage.local.get("xOpsFeed").then(data=>configure(data.xOpsFeed)).catch(clear);
})();
