"use strict";

window.XFeed = (() => {
  const defaults = {
    enabled:false, badges:true, relations:true, fold:false, keywords:[],
    hideSidebar:false, width:0, quietUntil:0
  };
  const pace = post => post.views == null ? null :
    Math.round(post.views / Math.max(1/60, (Date.now() - Date.parse(post.postedAt)) / 3600000));
  function download(name, blob) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 15000);
  }
  function markdown(post) {
    return "[@" + post.author + "](" + post.url + ") · " + post.postedAt.slice(0,10) + "\n\n" + post.text;
  }
  function advancedPanel(make,t) {
    const box=make("details","","ops-panel");
    box.id="feed-advanced";
    const style=make("style");
    style.textContent=[
      "#feed-advanced summary{cursor:pointer;color:var(--accent);font-weight:600;padding-block:4px}",
      "#feed-advanced .reply-controls{margin-top:9px;gap:10px}",
      "#feed-advanced .reply-line{display:flex;justify-content:space-between;color:var(--ink);gap:6px;align-items:center}",
      "#feed-advanced .reply-line select{width:auto;min-width:98px}",
      "#feed-advanced .reply-field{display:grid;gap:4px;min-width:0}",
      "#feed-advanced .reply-field textarea{min-height:48px;box-sizing:border-box;line-height:1.5;font-size:13px}",
      "#feed-advanced details{padding:6px 9px;border:1px solid var(--line);border-radius:8px}",
      "#feed-advanced details[open] summary{margin-bottom:6px}",
      "#feed-advanced small{display:block;line-height:1.55}",
      "#feed-advanced .reply-footer{background:var(--card);position:sticky;bottom:0;padding:7px 0;border-top:1px solid var(--line)}",
      "#feed-advanced [role=status]{flex:1;min-width:110px;overflow-wrap:anywhere}",
      "#feed-advanced [data-error=true]{color:var(--warn,#e34851)}"
    ].join("");
    const controls=make("div","","ops-stack reply-controls");
    controls.inert=true;
    box.append(style,make("summary",t("高级过滤 · 评论区","Advanced reply filters")),controls);
    const fields={};
    function field(parent,name,title,type="checkbox",placeholder="") {
      const label=make("label","",type==="textarea"?"reply-field":"reply-line");
      const input=make(type==="checkbox"?"input":type);
      input.id="feed-filter-"+name;
      if (type==="checkbox") {
        input.type="checkbox";
        input.setAttribute("role","switch");
      } else if (type==="textarea") {
        input.rows=2;input.maxLength=8100;input.spellcheck=false;input.placeholder=placeholder;
      }
      fields[name]=input;
      label.append(title,input);
      parent.append(label);
      return input;
    }
    function group(title) {
      const section=make("details");
      const body=make("div","","ops-stack");
      section.append(make("summary",title),body);
      controls.append(section);
      return body;
    }
    const enabled=field(controls,"enabled",t("折叠广告和引流回复","Collapse spam replies"));
    const hint=make("small",t("仅折叠详情页的评论，可随时展开。不会在 X 上屏蔽用户。","Only replies on post pages. Reveal at any time. No account is blocked on X."),"ops-muted");
    controls.append(hint);
    const strength=field(controls,"strength",t("过滤强度","Strength"),"select");
    [t("宽松","Light"),t("标准","Standard"),t("严格","Strict")].forEach((text,i)=>strength.add(new Option(text,String(i+1))));
    field(controls,"protectFollowing",t("放行已关注账号","Allow followed accounts"));
    const builtin=group(t("查看本档规则","Active built-in rules"));
    const lists=group(t("放行与屏蔽名单","Allow and block lists"));
    lists.append(make("small",t("放行优先。本人和常看账号始终保留。账号可用空格或换行分隔。","Allow rules take precedence. Own and starred accounts always pass. Separate names with spaces or line breaks."),"ops-muted"));
    field(lists,"allow",t("放行账号","Allowed accounts"),"textarea","@example");
    field(lists,"block",t("本地屏蔽账号","Locally blocked accounts"),"textarea","@example");
    field(lists,"allowDomains",t("放行域名 · 全部链接须符合","Allowed domains · all links must match"),"textarea","example.com");
    const custom=group(t("自定义规则","Custom rules"));
    custom.append(make("small",t("每行一条，删除对应行即可移除。域名包括子域名，仅检查网页中可读的链接地址，不展开短链。","One per line. Delete a line to remove it. Domains include subdomains. Short links are never resolved."),"ops-muted"));
    field(custom,"keywords",t("回复关键词","Reply keywords"),"textarea",t("例如 入群领券","Example: join to claim"));
    field(custom,"domains",t("屏蔽域名","Blocked domains"),"textarea","example.com");
    field(custom,"expressions",t("简易正则 · 忽略大小写","Limited patterns · case insensitive"),"textarea","加群.{0,6}领取|进群返现");
    custom.append(make("small",t("支持字符集、竖线分支和一次有界重复（最多 32 次）。不支持分组和 * + ?。每条最多 96 字，只检查前 4096 字。","Use character classes, alternatives and one bounded repeat (max 32). No groups, * + or ?. Up to 96 characters per pattern. Scans the first 4096 characters."),"ops-muted"));
    const footer=make("div","","ops-row reply-footer");
    const note=make("small","","ops-muted");
    note.setAttribute("role","status");
    const save=make("button",t("保存过滤","Save filters"),"accent");
    save.id="feed-filter-save";
    save.type="button";
    footer.append(note,save);
    controls.append(footer);
    function read() {
      const input=Object.fromEntries(Object.entries(fields).map(([name,node])=>
        [name,node.type==="checkbox"?node.checked:node.value]));
      return XReplyFilter.compile({...input,strength:Number(strength.value)},t);
    }
    function preview() {
      const rules=XReplyFilter.builtins.filter(([level])=>level<=Number(strength.value));
      builtin.replaceChildren(...rules.map(([,zh,en])=>make("small",t(zh,en),"ops-muted")));
      builtin.previousElementSibling.textContent=t("本档内置规则 · ","Built-in rules · ")+rules.length;
    }
    function print(message,error=false) {
      note.textContent=message;
      note.dataset.error=String(error);
    }
    controls.oninput=()=>{preview();print(t("修改尚未保存","Unsaved changes"));};
    save.onclick=async()=>{
      save.disabled=true;
      try {
        const {prefs}=read();
        await chrome.storage.local.set({[XReplyFilter.key]:prefs});
        const data=await chrome.storage.local.get("xOpsFeed");
        print(enabled.checked&&!data.xOpsFeed?.enabled ?
          t("已保存，请开启页面增强。","Saved. Enable timeline enhancements.") :
          t("已保存，仅在本机生效。","Saved locally."));
      } catch (error) {print(error.message,true);}
      finally {save.disabled=false;}
    };
    chrome.storage.local.get([XReplyFilter.key,"xOpsFeed"]).then(data=>{
      const {prefs}=XReplyFilter.compile(data[XReplyFilter.key],t);
      for (const [name,node] of Object.entries(fields)) {
        if (node.type==="checkbox") node.checked=prefs[name];
        else node.value=Array.isArray(prefs[name]) ? prefs[name].join("\n") : prefs[name];
      }
      preview();
      controls.inert=false;
      print(data.xOpsFeed?.enabled?t("只在本机过滤","Local filters only"):t("需开启页面增强","Enable timeline enhancements"));
    }).catch(error=>{controls.inert=false;strength.value="2";fields.protectFollowing.checked=true;preview();print(error.message,true);});
    return box;
  }
  function mount(root, api, getTarget) {
    const { t, notify } = api;
    const find = id => root.querySelector("#feed-" + id);
    const make = (tag, text, cls) => {
      const element = document.createElement(tag);
      if (cls) element.className = cls;
      if (text) element.textContent = text;
      return element;
    };
    function run(button, work) {
      button.addEventListener("click", async () => {
        button.disabled = true;
        try { await work(); } catch (err) { notify(err.message); }
        finally { button.disabled = false; }
      });
      return button;
    }
    const action = (text, work) => run(make("button",text), work);
    const filters = {
      enabled:t("启用 X 页面增强", "Enable timeline enhancements"),
      badges:t("显示每小时浏览量", "Show views per hour"),
      relations:t("标识互关和特别关注", "Show relationships and favorites"),
      hideSidebar:t("隐藏右侧栏", "Hide right sidebar"),
      fold:t("按关键词折叠，保留展开入口", "Collapse keyword matches with undo"),
      links:t("折叠纯链接回复","Collapse link-only replies"),
      emoji:t("折叠纯表情回复","Collapse emoji-only replies"),
      repeated:t("折叠当前页重复回复","Collapse repeated replies"),
      bait:t("折叠疑似推广引流回复","Collapse possible promotional replies")
    };
    let snapshot = { posts:[], people:[] };
    let shown = [], settings = {...defaults};
    const selected = new Set();
    const exportApi = {t,notify,make,action,download,source:()=>({snapshot,shown,selected})};
    const table = XOpsExports.createTable(exportApi);
    const media = XOpsExports.createMedia(exportApi);
    const selectionLabel = make("span","","ops-muted");
    function reflectSelection() {
      const total = shown.filter(p=>selected.has(p.url)).length;
      selectionLabel.textContent = t("已选 " + total + " / " + shown.length,total + " / " + shown.length + " selected");
      media.refresh();
      table.refresh();
    }
    const layout = make("div", "", "ops-grid feed-layout");
    const content = make("section","","ops-panel ops-stack");
    const controls = make("div","","ops-row");
    const summary = make("div",t("从 X 页面打开助手后，点「读取当前页」。仅使用该标签页已加载的公开内容。","Open the assistant from X, then read the posts already on that page."),"ops-muted");
    const list = make("div","","feed-list");
    const options = make("div","","ops-stack feed-options");
    const panel = make("section","","ops-panel ops-stack");
    content.append(make("h2",t("页面热帖","Top posts on this page")),controls,summary);
    layout.append(content,options);
    root.append(layout);
    function refresh() {
      const query = find("search").value.trim().toLowerCase();
      shown = snapshot.posts.filter(post => (post.author + " " + post.text).toLowerCase().includes(query));
      if (find("sort").value === "pace") shown.sort((a,b) => (pace(b) ?? -1) - (pace(a) ?? -1));
      else shown.sort((a,b) => b.postedAt.localeCompare(a.postedAt));
      list.replaceChildren();
      if (!shown.length) list.textContent = t("没有符合条件的帖子。", "No matching posts.");
      for (const post of shown) {
        const card = make("article","","feed-post");
        const row = make("div","","ops-row");
        const link = make("a","@" + post.author);
        link.href = post.url; link.target = "_blank"; link.rel = "noopener noreferrer";
        const speed = pace(post);
        const pick = make("input");
        pick.type = "checkbox";
        pick.setAttribute("aria-label",t("选中帖子 ","Select post ")+"@"+post.author+" · "+post.url.split("/").pop());
        pick.checked = selected.has(post.url);
        pick.onchange = () => { if (pick.checked) selected.add(post.url); else selected.delete(post.url); reflectSelection(); };
        row.append(pick, link, make("span",new Date(post.postedAt).toLocaleString(api.lang),"ops-muted"),
          make("span", speed == null ? t("浏览量未知","No views data") : speed.toLocaleString() + t(" 次/小时"," views/h"), "ops-chip"));
        const stats = [[t("浏览","Views"),post.views],[t("赞","Likes"),post.likes],[t("回复","Replies"),post.replies],
          [t("转发","Reposts"),post.reposts],[t("收藏","Bookmarks"),post.bookmarks]];
        const actions = make("div","","ops-row");
        const data = {...post, text:post.text || post.url};
        if (!api.compact) actions.append(action(t("收为选题","Edit as topic"), () => api.send("topic",data)));
        actions.append(action(t("拟回复","Draft reply"), () => api.send("reply",data)),
          action(t("复制 Markdown","Copy Markdown"),async () => {
            await navigator.clipboard.writeText(markdown(post));
            notify(t("已复制原帖和出处。","Post and source copied."));
          }));
        card.append(row,make("div",stats.map(([key,value])=>key+" "+(value??"—")).join(" · "),"ops-muted"),
          make("p",post.text || t("媒体帖","Media post")),actions);
        list.append(card);
      }
      reflectSelection();
    }
    async function readPage() {
      const previous = snapshot;
      const accumulate = find("accumulate").checked;
      if (!accumulate) selected.clear();
      media.refresh(true);
      snapshot = { posts: [], people: [] };
      summary.textContent = "";
      refresh();
      let result;
      const id = getTarget();
      if (id) {
        try { result = await chrome.tabs.sendMessage(id,{type:"xops:visible"}); } catch { /* Report stale tabs below. */ }
      }
      if (!result?.url || result.account?.toLowerCase() !== "__XOPS_ACCOUNT__") selected.clear();
      if (result && result.account?.toLowerCase() !== "__XOPS_ACCOUNT__") throw new Error(t("请先确认当前 X 账号为 @__XOPS_ACCOUNT__。","Check that X is signed in as @__XOPS_ACCOUNT__."));
      if (!result?.url) throw new Error(t("请在公开的 X 时间线、帖子、书签或名单页面刷新后，从工具栏重新打开助手。","Refresh a public X tab and open the assistant from its toolbar."));
      if (accumulate && previous.url && previous.account === result.account) {
        const merge = (older,newer,id) => {
          const items = new Map();
          for (const row of [...older,...newer]) {items.delete(id(row));items.set(id(row),row);}
          return [...items.values()].slice(-500);
        };
        result.posts = merge(previous.posts,result.posts,p=>p.url);
        result.people = merge(previous.people,result.people,p=>p.handle.toLowerCase());
        if (previous.url !== result.url || previous.listType !== result.listType) result.listType = "visible";
      }
      snapshot = result;
      summary.textContent = t("当前页 · " + result.posts.length + " 条帖子，" + result.people.length + " 位用户。热度按发布以来平均浏览量估算。",
        result.posts.length + " posts, " + result.people.length + " users. Views/h is the average since posting.");
      if (accumulate) summary.textContent = t("累计去重 · " + result.posts.length + " 条帖子，" + result.people.length + " 位用户。本窗口分别保留最近 500 项。",
        "Combined: " + result.posts.length + " posts, " + result.people.length + " users. Last 500 each in this window.");
      find("search").value = "";
      notify("");
      refresh();
    }
    const read = action(t("读取当前页","Read current page"), readPage);
    read.id = "feed-read"; read.className = "accent";
    controls.append(read);
    if (!api.compact) controls.append(action(t("导入筛选结果","Import filtered posts"),() => {
      if (!shown.length) return notify(t("当前没有可以导入的帖子。","No posts to import."));
      return api.send("topics",shown.map(post => ({...post,text:post.text || post.url})));
    }),action(t("整理本页用户","Import users"),() => {
      if (!snapshot.people.length) return notify(t("当前页没有用户列表。","No visible user list."));
      const owner = new URL(snapshot.url).pathname.split("/")[1].toLowerCase();
      const type = owner === snapshot.account.toLowerCase() ? snapshot.listType : "visible";
      return api.send("people",{items:snapshot.people,type});
    }));
    controls.append(action(t("导出 Markdown","Export Markdown"),() => {
      if (!shown.length) return notify(t("筛选结果为空。","No matching posts."));
      download("x-posts.md",new Blob([shown.map(markdown).join("\n\n---\n\n")],{type:"text/markdown"}));
    }));
    const search = make("div","","ops-row");
    const field = make("input");
    field.type = "search"; field.id = "feed-search"; field.placeholder = t("搜索作者或正文","Search author or text");
    field.setAttribute("aria-label",field.placeholder);
    const sort = make("select");
    sort.id = "feed-sort"; sort.setAttribute("aria-label",t("排序","Order"));
    sort.add(new Option(t("热度优先","Views per hour"),"pace"));
    sort.add(new Option(t("最新优先","Newest"),"new"));
    search.append(field,sort);
    field.oninput = sort.onchange = refresh;
    const selection = make("div","","xout-select-all");
    const accumulate = make("input"); accumulate.type = "checkbox"; accumulate.id = "feed-accumulate";
    const keep = make("label","","xout-pick");
    keep.append(accumulate,t("下次读取累计去重","Merge next read"));
    selection.append(action(t("选中筛选结果","Select filtered"),()=>{for (const p of shown) selected.add(p.url);refresh();}),
      action(t("清除勾选","Deselect"),()=>{selected.clear();refresh();}),selectionLabel,keep);
    content.append(search,selection,table.root,list);
    panel.append(make("h2",t("阅读偏好","Reading preferences")));
    for (const [name,label] of Object.entries(filters)) {
      const line = make("label");
      const box = make("input"); box.type = "checkbox"; box.id = "feed-" + name;
      line.append(box,label); panel.append(line);
    }
    const words = make("textarea");
    words.id = "feed-keywords"; words.rows = 2; words.maxLength = 600;
    words.placeholder = t("每行一个词，或用逗号分隔","Keywords, separated by commas");
    words.setAttribute("aria-label",words.placeholder);
    const width = make("select");
    width.id = "feed-width"; width.setAttribute("aria-label",t("时间线宽度","Timeline width"));
    width.add(new Option(t("默认宽度","Default width"),"0"));
    for (const size of [600,650,700,750,800]) width.add(new Option(size + " px",String(size)));
    const actions = make("div","","ops-row");
    async function save() {
      const prior = (await chrome.storage.local.get("xOpsFeed")).xOpsFeed || {};
      settings = {...settings,...prior,quietUntil:settings.quietUntil};
      for (const name of Object.keys(filters)) settings[name] = find(name).checked;
      settings.width = Number(width.value);
      settings.keywords = words.value.split(/[,\n，]/).map(s=>s.trim()).filter(Boolean).slice(0,40);
      await chrome.storage.local.set({xOpsFeed:settings});
      notify(t("阅读偏好已保存。","Preferences saved."));
    }
    const quiet = action(t("勿扰 1 小时","Mute badges 1 h"), async () => {
      settings.quietUntil = settings.quietUntil > Date.now() ? 0 : Date.now() + 3600000;
      if (settings.quietUntil) find("enabled").checked = true;
      await save(); setQuiet();
    });
    function setQuiet() {
      quiet.textContent = settings.quietUntil > Date.now() ? t("结束勿扰","End quiet mode") : t("勿扰 1 小时","Mute badges 1 h");
    }
    const apply = action(t("保存设置","Save settings"),save);
    actions.append(apply,quiet);
    const reasons=make("div","","ops-stack");
    async function inspect(reveal) {
      reasons.replaceChildren();
      const reply=await chrome.tabs.sendMessage(getTarget(),{type:"xops:filtered",reveal}).catch(()=>null);
      if(!reply?.ok){reasons.textContent=t("请从启用增强的 X 页面打开助手。","Open from an enhanced X tab.");return;}
      const rows=reply.rows;
      const count=rows.filter(row=>row.collapsed).length;
      reasons.append(make("small",t("本页匹配 "+rows.length+" 条，折叠 "+count+" 条。正文未留存。",rows.length+" matched · "+count+" collapsed. Text is not retained.")));
      for (const row of rows) {
        const line=make("div","","ops-row");
        line.append(make("span","@"+row.author+" · "+row.reason,"ops-muted"));
        if (row.collapsed) line.append(action(t("展开","Reveal"),()=>inspect(row.url)));
        reasons.append(line);
      }
    }
    actions.append(action(t("查看本页过滤记录","Review filters"),()=>inspect()));
    panel.append(words,width,actions,reasons);
    if (document.documentElement.hasAttribute("data-embedded")) {
      const preferences = action(t("阅读设置","Reading preferences"), () => {
        window.frameElement.dispatchEvent(new CustomEvent("workspace-reading"));
      });
      panel.replaceChildren(preferences,actions.lastElementChild,reasons);
    }
    options.append(advancedPanel(make,t),panel);
    if (!document.documentElement.hasAttribute("data-embedded")) {
      panel.inert = true;
      chrome.storage.local.get("xOpsFeed").then(data => {
        settings = {...defaults,...data.xOpsFeed};
        for (const key of Object.keys(filters)) find(key).checked = settings[key];
        words.value = settings.keywords.join("\n"); width.value = String(settings.width);
        setQuiet(); panel.inert = false;
      }).catch(error => notify(error.message));
    }

    options.append(media.root);
    reflectSelection();
  }
  return {mount};
})();
