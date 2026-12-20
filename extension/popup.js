"use strict";

(async () => {
  const $ = id => document.getElementById(id);
  const en = localStorage.getItem("xmpStudioLocale") === "en";
  const t = (zh, english) => en ? english : zh;
  const language = en ? "en" : "zh-CN";
  const format = number => number == null ? "—" : number.toLocaleString(language, { maximumFractionDigits: 1 });
  const item = (tag, text, className = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = className;
    return el;
  };
  if (en) {
    document.documentElement.lang = language;
    document.querySelectorAll("[data-en]").forEach(el => { el.textContent = el.dataset.en; });
    document.querySelector("h1").textContent = "X Operations";
    $("lang").textContent = "中文";
  }
  // Apply after localization so translated labels keep their icons.
  for (const slot of document.querySelectorAll("[data-icon]")) slot.replaceWith(XOpsIcons.make(slot.dataset.icon));
  for (const label of document.querySelectorAll("[data-prepend]")) label.prepend(XOpsIcons.make(label.dataset.prepend));
  $("version").textContent = "v" + chrome.runtime.getManifest().version;
  $("account").textContent = t("目标账号 · @__XOPS_ACCOUNT__", "Target · @__XOPS_ACCOUNT__");
  const [tab] = await chrome.tabs.query({active:true, currentWindow:true});
  const frame = $("studio");
  const main = document.querySelector("main");
  const themeKey="xOpsPopupTheme";
  const themeButton=$("theme");
  $("version").title=t("查看本次更新","What's new");
  function paintTheme(){
    const light=localStorage.getItem(themeKey)==="light";
    for(const doc of [document,frame.contentDocument]) doc?.documentElement?.toggleAttribute("data-xops-light",light);
    themeButton.title=light?t("切换到深色","Use dark theme"):t("切换到浅色","Use light theme");
    themeButton.setAttribute("aria-label",themeButton.title);
  }
  themeButton.onclick=()=>{
    localStorage.setItem(themeKey,localStorage.getItem(themeKey)==="light"?"dark":"light");
    paintTheme();
  };
  frame.addEventListener("load",paintTheme);
  paintTheme();
  const tabs = [...document.querySelectorAll("[data-panel]")];
  const trail = [];
  const tools = new Set([...document.querySelectorAll("[data-to]")].map(b => b.dataset.to));
  tools.add("ai");
  let route = "home", studioReady = false;
  let refreshTimer, refreshing = false;
  function display(id) {
    const embedded = tools.has(id);
    const panel = embedded ? "workspace" : id;
    for (const section of main.children) section.hidden = section.id !== panel;
    main.classList.toggle("in-studio", embedded);
    const selected = id === "tags" ? "reader" : id === "traffic" ? (trail.at(-1) === "top" ? "top" : "reader") :
      id === "ai" ? "ai" : embedded ? (trail.find(key => ["home","top","reader"].includes(key)) || "home") : id;
    for (const b of tabs) b.setAttribute("aria-pressed", String(b.dataset.panel === selected));
    main.scrollTop = 0;
    $("review").hidden = id !== "ai";
    clearTimeout(refreshTimer);
    if (id === "top") refresh();
  }
  function open(id, replace = false) {
    if (route !== id && !replace) trail.push(route);
    route = id;
    display(id);
    if (!tools.has(id)) return;
    if (studioReady) {
      frame.contentWindow.XPopupWorkspace.show(id);
    } else if (!frame.hasAttribute("src")) {
      const url = new URL(chrome.runtime.getURL("studio/index.html"));
      url.searchParams.set("embed", "1");
      if (tab?.id != null) url.searchParams.set("tab", String(tab.id));
      url.hash = id;
      frame.src = url.href;
    }
  }
  // Keep one same-origin frame alive so filter and review edits survive panel changes.
  frame.addEventListener("workspace-reading", () => open("reader"));
  frame.addEventListener("workspace-ready", () => {
    paintTheme();
    studioReady = true;
    $("loading").hidden = true;
    if (tools.has(route)) frame.contentWindow.XPopupWorkspace.show(route);
  });
  frame.addEventListener("workspace-view", ({detail}) => {
    if (!studioReady || !tools.has(route) || !tools.has(detail.id)) return;
    if (route !== detail.id) {
      trail.push(route);
      route = detail.id;
      display(route);
    }
    frame.title = detail.title;
    $("title").replaceChildren(XOpsIcons.make(detail.id==="reply" ? "review" : detail.id),detail.title);
  });
  $("lang").onclick = async () => {
    if (studioReady && !await frame.contentWindow.XPopupWorkspace.beforeReload()) return;
    sessionStorage.setItem("xOpsLanguagePanel",route);
    localStorage.setItem("xmpStudioLocale", en ? "zh" : "en");
    location.reload();
  };
  $("back").onclick = () => open(trail.pop() || "home", true);
  $("open-filter").onclick = () => {
    const reveal=()=>requestAnimationFrame(()=>{
      if (route!=="feed") return;
      const box=frame.contentDocument.getElementById("feed-advanced");
      if (box) {box.open=true;box.scrollIntoView({block:"start"});}
    });
    if (!studioReady) frame.addEventListener("workspace-ready",reveal,{once:true});
    open("feed");
    if (studioReady) reveal();
  };
  $("open-tags").onclick = () => open("tags");
  $("tags-back").onclick = () => open(trail.pop() || "reader",true);
  $("traffic-back").onclick = () => open(trail.pop() || "reader", true);
  for (const button of document.querySelectorAll("[data-browse]")) button.onclick = () => open("traffic");
  for (const button of document.querySelectorAll("[data-to]")) button.onclick = () => open(button.dataset.to);
  for (const button of tabs) button.onclick = () => {
    trail.length = 0;
    open(button.dataset.panel, true);
  };
  const {limitsKey, colorsKey, floorKey} = XTrafficSettings;
  const lensKey = XPeople.lens.PREFS;
  const data = await chrome.storage.local.get([lensKey,XOpsLeaderboard.key,"xOpsFeed", "xOpsReplyReviewV1", limitsKey, colorsKey, floorKey, XOpsIcons.iconKey]);
  let authorMode=XOpsLeaderboard.normalize(data[XOpsLeaderboard.key]).authorMode;
  function counts(data) {
    if ("xOpsReplyReviewV1" in data) {
      const pending = data.xOpsReplyReviewV1?.drafts?.filter(row => !row.approved).length || 0;
      $("pending").textContent = pending ? String(pending) : "";
    }
  }
  counts(data);
  const traffic = XTrafficSettings.mount(data, t, format);
  async function locate(url) {
    let result;
    try { result = await chrome.tabs.sendMessage(tab.id,{type:"xops:locate",url}); } catch {}
    $("board-status").textContent = result?.ok
      ? t("正在当前 X 页面定位原帖。","Locating the post in this X tab.")
      : t("原帖已离开当前列表，请在 X 页面手动滚动后重试。","Scroll the post back into the X timeline and try again.");
  }
  function updatePost(button, {post, rate}, index) {
    if (!traffic.visible(rate)) rate=null;
    const icon = rate == null ? null : traffic.icon(rate);
    const color = rate == null ? null : traffic.color(rate);
    const signature = JSON.stringify([index,post.author,post.displayName,authorMode,post.text,format(rate),icon?.dataset.xopsIcon,color,
      post.views,post.likes,post.reposts,post.replies,post.flow]);
    if (button.signature === signature) return;
    button.signature = signature;
    const row = item("span", "", "row");
    const author=item("strong","");
    XOpsLeaderboard.renderAuthor(author,post,authorMode);
    row.append(item("span", String(index + 1).padStart(2, "0"), "muted"),author);
    if (rate != null) {
      const speed = item("span", XOpsLeaderboard.rateText(rate) + "/h", "speed");
      speed.prepend(icon);
      speed.style.color = post.flow?.stale ? "#8899a6" : color;
      row.append(speed);
    }
    const stats = [[t("浏览","Views"),post.views], [t("赞","Likes"),post.likes], [t("转帖","Reposts"),post.reposts], [t("回复","Replies"),post.replies]];
    button.replaceChildren(row, item("span", post.text || t("媒体帖","Media post"), "excerpt"),
      item("span", stats.map(([key,value]) => key + " " + format(value)).join("  ·  "), "muted"));
    if (post.flow) button.append(item("span",XOpsLeaderboard.describe(post.flow,en).line,"muted"));
  }
  async function refresh(manual = false) {
    clearTimeout(refreshTimer);
    if (route !== "top" || refreshing) return;
    refreshing = true;
    if (manual) $("read").disabled = true;
    const list = $("list");
    if (!list.firstChild) $("total").textContent = t("读取中…", "Reading…");
    let page;
    try {
      if (tab?.id != null) page = await chrome.tabs.sendMessage(tab.id, {type:"xops:visible",listOnly:true});
    } catch { /* Inactive content scripts and unrelated tabs return no data. */ }
    refreshing = false;
    $("read").disabled = false;
    if (route !== "top") return;
    if (!document.hidden) refreshTimer = setTimeout(refresh,1000 - Date.now() % 1000);
    if (!page?.url || page.account?.toLowerCase() !== "__XOPS_ACCOUNT__") {
      $("total").textContent = t("页面热榜", "Top posts");
      list.textContent = page && page.account?.toLowerCase() !== "__XOPS_ACCOUNT__"
        ? t("请先确认当前 X 账号为 @__XOPS_ACCOUNT__。", "Check that X is signed in as @__XOPS_ACCOUNT__.")
        : t("请在 X 时间线或帖子页打开。刚安装时，请先刷新 X 页面。", "Open on a timeline or post. Refresh X once after installation.");
      return;
    }
    const ranked = page.posts.filter(p => /^https:\/\/x\.com\/\w{1,15}\/status\/\d+$/.test(p.url)).map(post => {
      const rate = post.flow?.velocity ?? null;
      return {post, rate};
    }).sort((a,b) => (b.rate ?? -1) - (a.rate ?? -1));
    $("total").textContent = t("已加载 " + ranked.length + " 条", ranked.length + " loaded posts");
    if (!ranked.length) {
      list.textContent = t("本页暂无可读取的帖子。","No readable posts on this page.");
      return;
    }
    // Keep each button tied to the same post while counts and ranks change.
    const offset = list.scrollTop;
    const focus = document.activeElement;
    const existing = new Map(Array.from(list.children,node => [node.dataset.url,node]));
    if (!existing.size) list.textContent = "";
    ranked.forEach((entry,index) => {
      const url = entry.post.url;
      let button = existing.get(url);
      if (!button) {
        button = item("button","","post");
        button.type = "button";
        button.title = t("滑动到原帖","Scroll to post");
        button.dataset.url = url;
        button.onclick = () => locate(url);
      }
      existing.delete(url);
      updatePost(button,entry,index);
      if (list.children[index] !== button) list.insertBefore(button,list.children[index] || null);
    });
    for (const node of existing.values()) node.remove();
    if (list.contains(focus) && focus !== document.activeElement) focus.focus({preventScroll:true});
    list.scrollTop = offset;
  }
  document.addEventListener("visibilitychange",() => {
    if (document.hidden) clearTimeout(refreshTimer);
    else if (route === "top") refresh();
  });
  const inputs = [...document.querySelectorAll('#reader input[type="checkbox"], #tags .tag-masters input')];
  const defaults = { enabled:false, badges:true, relations:true, hideSidebar:false, fold:false, reading:true, readingMarkdown:true, readingFolders:true, readingCounts:true, photoZoom:true, viewCounts:true, compactSpeed:true, outline:true, width:0, keywords:[], quietUntil:0 };
  let settings = {...defaults,...data.xOpsFeed};
  let lensPrefs = data[lensKey] || {};
  const updateTags = XTagSettings.mount(t,saveTag);
  const fieldset = document.querySelector("#reader fieldset");
  for (const size of [600,650,700,750,800]) $("width").add(new Option(size + " px",String(size)));
  function update() {
    updateTags(lensPrefs,settings);
    for (const el of inputs) el.checked = Boolean(settings[el.name]);
    fieldset.disabled = !settings.enabled;
    $("width").value = String(settings.width);
    $("quiet").textContent = settings.quietUntil > Date.now() ? t("结束勿扰","End quiet mode") : t("勿扰 1 小时","Mute for 1 hour");
    if (document.activeElement !== $("keywords")) $("keywords").value = settings.keywords.join("\n");
    $("notice").textContent = settings.enabled && settings.fold && !settings.keywords.length
      ? t("请在上方填写要折叠的关键词。","Enter your keywords above.")
      : t("设置自动保存，仅影响本机 @__XOPS_ACCOUNT__ 的页面。","Auto-saved for @__XOPS_ACCOUNT__ in this browser.");
  }
  let saving = Promise.resolve();
  function change(patch) {
    saving = saving.then(async () => {
      const prior = await chrome.storage.local.get("xOpsFeed");
      const next = {...defaults,...prior.xOpsFeed,...patch};
      await chrome.storage.local.set({xOpsFeed:next});
      settings = next;
      update();
    }).catch(() => {
      update();
      $("notice").textContent = t("未能保存，请重试。","Could not save. Try again.");
      if (route === "tags") $("tags-status").textContent = $("notice").textContent;
    });
    return saving;
  }
  for (const el of inputs) el.onchange = () => change({[el.name]:el.checked});
  $("placement").value = data[lensKey]?.place || "right";
  function saveTag(key,value,color=false) {
    const status = $("tags-status");
    status.textContent = t("保存中…","Saving…");
    saving = saving.then(async () => {
      const next = (await chrome.storage.local.get(lensKey))[lensKey] || {};
      if (color) {
        const shades = {...next.tagColors};
        if (value) shades[key] = value;
        else delete shades[key];
        next.tagColors = shades;
      } else {
        next[key] = value;
        if (key === "max") next.quality = value > 0;
      }
      await chrome.storage.local.set({[lensKey]:next});
      lensPrefs = next;
      updateTags(next,settings);
      status.textContent = t("已保存","Saved");
    }).catch(() => {
      updateTags(lensPrefs,settings);
      $("placement").value = lensPrefs.place || "right";
      status.textContent = $("notice").textContent = t("保存失败，请重试。","Save failed.");
    });
    return saving;
  }
  $("placement").onchange = () => saveTag("place",$("placement").value);
  $("width").onchange = () => change({width:Number($("width").value)});
  $("quiet").onclick = () => change({quietUntil:settings.quietUntil > Date.now() ? 0 : Date.now()+3600000});
  $("keywords").oninput = () => {
    const keywords = [...new Set($("keywords").value.split(/[,\n，]/).map(s=>s.trim()).filter(Boolean))];
    change({keywords:keywords.slice(0,40)});
  };
  chrome.storage.onChanged.addListener((changes,area) => {
    if (area !== "local") return;
    if (changes[XOpsLeaderboard.key]) {
      const mode=XOpsLeaderboard.normalize(changes[XOpsLeaderboard.key].newValue).authorMode;
      if (mode!==authorMode) {
        authorMode=mode;
        const select=document.querySelector('.board-settings select[name="authorMode"]');
        if (select) select.value=mode;
        if (route==="top") refresh();
      }
    }
    if (changes[lensKey]) {
      $("placement").value = changes[lensKey].newValue?.place || "right";
      lensPrefs = changes[lensKey].newValue || {};
      update();
    }
    if (changes.xOpsFeed) {
      settings = {...defaults,...changes.xOpsFeed.newValue};
      update();
    }
    if (changes[lensKey] || changes[limitsKey] || changes[floorKey] || changes[colorsKey] || changes[XOpsIcons.iconKey]) {
      traffic.update(changes);
      if (route==="top") refresh();
    }
    if (changes.xOpsReplyReviewV1) counts({xOpsReplyReviewV1:changes.xOpsReplyReviewV1.newValue});
  });
  update();
  XBoardSettings.mount(document.querySelector(".board-settings"), t);
  $("read").onclick = () => refresh(true);
  $("board").onclick = async () => {
    let result;
    try { result = await chrome.tabs.sendMessage(tab.id,{type:"xops:board"}); } catch {}
    if (result?.ok) refresh();
    $("board-status").textContent = result?.ok
      ? t("悬浮热榜已在当前 X 页面打开。","Floating board enabled on this X tab.")
      : t("请先在 @__XOPS_ACCOUNT__ 的 X 时间线打开，安装后请刷新。","Open from the @__XOPS_ACCOUNT__ timeline. Refresh after installation.");
  };
  const pendingKey = "xOpsPopup." + tab?.id;
  const requested = (await chrome.storage.session.get(pendingKey))[pendingKey];
  if (requested) await chrome.storage.session.remove(pendingKey);
  const languagePanel = sessionStorage.getItem("xOpsLanguagePanel");
  sessionStorage.removeItem("xOpsLanguagePanel");
  if (requested?.at > Date.now()-30000 && ["ai","reply"].includes(requested.panel)) open(requested.panel);
  else if (languagePanel === "tags") { open("reader",true); open("tags"); }
  else if (languagePanel === "traffic") { open("reader", true); open("traffic"); }
  else if (languagePanel && (tools.has(languagePanel) || ["top","reader"].includes(languagePanel))) open(languagePanel);
  document.body.dataset.ready = "true";
})();
