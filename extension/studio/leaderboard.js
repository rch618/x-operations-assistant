"use strict";

// A per-tab view of the rendered timeline. Persist preferences only, never post bodies.
const XOpsLeaderboard = (() => {
  const key = "xOpsBoard.v1";
  const metrics = { velocity:"流速", views:"浏览", interactions:"互动", likes:"喜欢", replies:"回复",
    reposts:"转帖", bookmarks:"收藏", age:"时间" };
  const heading = {rank:"排名", handle:"作者", icon:"图标", velocity:"流速", preview:"摘要"};
  const labels = {...heading,...metrics};
  const scopes = {scopeHome:"首页", scopeList:"列表", scopeProfile:"个人主页", scopeStatus:"帖子详情", scopeOther:"其他页面"};
  const articleSelector = '[data-testid="twitterArticleReadView"],[data-testid="twitter-article-title"],' +
    '[data-testid="article-cover-image"],[data-testid="twitterArticleRichTextView"],a[href^="/i/article/"]';
  const defaults = {
    sort:"velocity", authorMode:"both", columns:["views","interactions","replies"], limit:12, hot:false, threshold:1000,
    scope:"all", ads:false, promotions:false,
    words:[], muted:[], keep:[], theme:"dark", badge:"pill", color:"#58b7fc", edge:true,
    width:346, height:462, left:null, top:94, corner:"tr"
  };
  const format = new Intl.NumberFormat("zh-CN", { maximumFractionDigits:1 });
  // One timestamp per second keeps the popup and the timeline on the same sample.
  const sampleTime = () => Math.floor(Date.now() / 1000) * 1000;
  const rateAt = (views, published, now) => Number.isFinite(views) && published <= now
    ? views / Math.max(1 / 60, (now - published) / 3600000) : null;
  const rateText = value => format.format(value);

  const minute = 60000;
  const staleAfter = 3 * minute;
  const timeFormat = new Intl.DateTimeFormat("en-GB", {hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});

  // Keep only numeric observations in this tab. Reading an unchanged count is
  // not evidence of a fresh server sample, even after a React remount.
  function createHistory() {
    const records = new Map();
    const retention = 30 * minute;
    function prune(now) {
      for (const [id,record] of records) {
        if (now < record.at || now - record.seen > retention) records.delete(id);
        else while (record.points.length && now - record.points[0].at > retention) record.points.shift();
      }
    }
    function interval(points, end, minutes) {
      const target = end.at - minutes * minute;
      const start = points.findLast(p=>p.at <= target);
      // Do not turn a late batch into a spike or invent an interpolated count.
      if (!start || target - start.at > minute) return null;
      return {start, rate:(end.views-start.views)*3600000/(end.at-start.at)};
    }
    function observe(id,views,published,now) {
      if (!Number.isSafeInteger(views) || views < 0 || !Number.isFinite(published) || now < published) return null;
      let record = records.get(id);
      records.delete(id);
      if (!record || record.published !== published || now < record.at || now-record.seen > retention || views < record.views) {
        record = {published,points:[]};
      }
      records.set(id,record);
      if (records.size > 100) records.delete(records.keys().next().value);
      record.seen = now;
      if (views !== record.views) {
        const points = record.points;
        while (points.length && now-points[0].at > retention) points.shift();
        const point = {at:now,views};
        if (points.at(-1)?.at === now) points.pop();
        const changed = points.length > 0;
        const recent = interval(points,point,5);
        const prior = recent && interval(points,recent.start,5);
        const longer = interval(points,point,15);
        let trend = "";
        if (prior) {
          const span = points.filter(p=>p.at >= prior.start.at).concat(point);
          const continuous = span.every((p,i)=>!i || p.at-span[i-1].at < staleAfter);
          if (continuous) {
            const difference = recent.rate-prior.rate;
            trend = Math.abs(difference) <= prior.rate*0.1 ? "flat" : difference>0 ? "up" : "down";
          }
        }
        // Keep the first observation and the latest sample per ten-second bucket.
        if (points.length > 1 && Math.floor(points.at(-1).at/10000) === Math.floor(now/10000)) points.pop();
        points.push(point);
        record.at = now;
        record.views = views;
        record.result = {at:now,changed,velocity:rateAt(views,published,now),
          five:recent?.rate ?? null,fifteen:longer?.rate ?? null,trend};
      }
      return {...record.result,stale:now-record.at >= staleAfter};
    }
    return {observe,prune,clear:()=>records.clear(),get size(){return records.size;}};
  }

  function describe(sample,en=false) {
    if (!sample) return null;
    const time = timeFormat.format(sample.at);
    const stamp = (en ? (sample.changed ? "Updated" : "First seen") : (sample.changed ? "更新" : "初读")) + " " + time;
    const text = value=>sample.stale || value == null ? "—" : rateText(value)+"/h";
    const five = text(sample.five), fifteen = text(sample.fifteen);
    const trend = sample.stale ? (en?"Stale":"待更新") :
      ({up:en?"↑ Faster":"↑ 加速",down:en?"↓ Slower":"↓ 放缓",flat:en?"→ Steady":"→ 平稳"})[sample.trend] || (en?"Sampling":"采样中");
    const line = [stamp, (en?"5m ":"5分 ")+five, (en?"15m ":"15分 ")+fifteen, trend].join("  ·  ");
    return {stamp,five,fifteen,trend,line};
  }
  const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
  const number = (n, fallback, min = 0, max = 1e9) =>
    Number.isFinite(n) ? clamp(Math.round(n),min,max) : fallback;
  function split(value, handles) {
    const tokens = Array.isArray(value) ? value : String(value || "").split(/[,\n，、]+/);
    const items = tokens.filter(v => typeof v === "string").map(v => v.trim().toLowerCase().slice(0,60));
    return [...new Set(handles ? items.map(v => v.replace(/^@/,"")).filter(v => /^\w{1,15}$/.test(v)) :
      items.filter(Boolean))].slice(0,100);
  }
  function normalize(input) {
    const cfg = {...defaults, ...input};
    const one = (name, values) => values.includes(cfg[name]) ? cfg[name] : defaults[name];
    // In v1 only the metrics below the excerpt were configurable.
    const legacy = !Array.isArray(cfg.columnOrder);
    const wanted = Array.isArray(cfg.columns) ? cfg.columns : defaults.columns;
    const active = new Set(legacy ? [...Object.keys(heading),...wanted] : wanted);
    const order = legacy ? [...active] : cfg.columnOrder;
    const columnOrder = [...new Set([...order,...Object.keys(labels)])].filter(c => typeof c === "string" && Object.hasOwn(labels,c));
    const columns = columnOrder.filter(c => active.has(c));
    if (!columns.length) columns.push("handle");
    const threshold = number(cfg.threshold,1000,1);
    const scope = one("scope",["all","feed","conversation"]);
    const enabled = Object.fromEntries(Object.keys(scopes).map(name => [name, typeof cfg[name] === "boolean" ?
      cfg[name] : scope === "all" || (scope === "conversation") === (name === "scopeStatus")]));
    return {
      sort:one("sort",Object.keys(metrics)), authorMode:one("authorMode",["name","handle","both"]),
      columns, columnOrder, limit:number(cfg.limit,12,1,100), hot:cfg.hot === true,
      ...enabled, threshold, absolute:number(cfg.absolute,0), longThreshold:number(cfg.longThreshold,threshold,1),
      longAbsolute:number(cfg.longAbsolute,0), scope,
      ads:cfg.ads === true, promotions:cfg.promotions === true, words:split(cfg.words,false),
      muted:split(cfg.muted,true), keep:split(cfg.keep,true), theme:one("theme",["auto","light","dark"]),
      badge:one("badge",["pill","line","text"]), color:/^#[\da-f]{6}$/i.test(cfg.color) ? cfg.color : defaults.color,
      edge:cfg.edge === true, width:number(cfg.width,346,280,680), height:number(cfg.height,462,245,1050),
      left:number(cfg.left,null,0), top:number(cfg.top,94,0), corner:one("corner",["tr","tl","br","bl"])
    };
  }

  function pageScope() {
    const path = location.pathname.replace(/\/+$/,"");
    if (!path || path === "/home") {
      const tabs = document.querySelector('main [role="tablist"]');
      const tab = tabs?.querySelector('[role="tab"][aria-selected="true"]');
      return tab && (tab.matches('a[href*="/lists/"]') || [...tabs.querySelectorAll('[role="tab"]')].indexOf(tab) >= 2)
        ? "scopeList" : "scopeHome";
    }
    if (/^\/\w+\/lists\/[^/]+/i.test(path)) return "scopeList";
    if (/^\/\w+\/status\/\d+/i.test(path)) return "scopeStatus";
    return /^\/(?!i$|explore$|search$|notifications$|bookmarks$|lists$)\w{1,15}(?:\/(?:with_replies|media|likes|articles|highlights))?$/i.test(path)
      ? "scopeProfile" : "scopeOther";
  }

  function isArticle(article) {
    const marker = article.querySelector(articleSelector);
    return !!marker && marker.closest(':is(article[data-testid="tweet"],[role="article"][data-href*="/status/"] > article[role="none"])') === article && !marker.closest('[data-testid="quoteTweet"]');
  }

  function qualifies(cfg, long, rate, views) {
    const minimum = long ? cfg.longThreshold : cfg.threshold;
    const total = long ? cfg.longAbsolute : cfg.absolute;
    return (Number.isFinite(rate) && rate >= minimum) || (total > 0 && Number.isFinite(views) && views >= total);
  }

  function describeCriteria(cfg, long) {
    const minimum = long ? cfg.longThreshold : cfg.threshold;
    const total = long ? cfg.longAbsolute : cfg.absolute;
    return "≥ " + format.format(minimum) + "/h" + (total ? " 或 ≥ " + format.format(total) + " 浏览" : "");
  }

  function renderAuthor(node,post,mode) {
    const handle="@"+post.author;
    const name=post.displayName || "";
    const full=name ? name+" "+handle : handle;
    const stamp=JSON.stringify([name,handle,mode]);
    if (node.authorStamp===stamp) return;
    node.authorStamp=stamp;
    node.title=full;
    node.replaceChildren();
    const primary=document.createElement("bdi");
    primary.textContent=mode==="handle" || !name ? handle : name;
    node.append(primary);
    if (name && mode==="both") {
      const secondary=document.createElement("bdi");
      secondary.className="author-id";
      secondary.textContent=handle;
      node.append(secondary);
    }
  }

  // Both the popup and the overlay use the full order, including temporarily hidden columns.
  function columnEditor(root, cfg, names, onChange, hint = "拖动排序 · Alt + 方向键") {
    const items = new Map();
    const order = [...cfg.columnOrder];
    let dragging;
    root.replaceChildren();
    function publish() {
      const columns = order.filter(name => items.get(name).firstChild.checked);
      onChange({columns,columnOrder:[...order]});
    }
    function move(name, to) {
      const from = order.indexOf(name);
      if (from < 0 || to < 0 || to >= order.length || from === to) return;
      order.splice(from,1);
      order.splice(to,0,name);
      const next = items.get(order[to+1]);
      root.insertBefore(items.get(name),next || null);
      items.get(name).firstChild.focus({preventScroll:true});
      publish();
    }
    for (const name of order) {
      const item = document.createElement("label");
      item.title = hint;
      item.draggable = true;
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = cfg.columns.includes(name);
      box.value = name;
      box.onchange = () => {
        if (!root.querySelector("input:checked")) box.checked = true;
        publish();
      };
      box.onkeydown = event => {
        if (!event.altKey || !/^Arrow(Up|Left|Right|Down)$/.test(event.key)) return;
        event.preventDefault();
        move(name, order.indexOf(name) + (/Up|Left/.test(event.key) ? -1 : 1));
      };
      item.ondragstart = event => {
        dragging = name;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain",name);
      };
      item.ondragover = event => {
        if (!dragging || name === dragging) return;
        event.preventDefault();
        item.setAttribute("data-target","");
      };
      item.ondragleave = () => item.removeAttribute("data-target");
      item.ondragend = () => {
        dragging = null;
        for (const label of items.values()) label.removeAttribute("data-target");
      };
      item.ondrop = event => {
        if (!dragging) return;
        event.preventDefault();
        move(dragging,order.indexOf(name));
        item.ondragend();
      };
      item.append(box,names[name]);
      root.append(item);
      items.set(name,item);
    }
  }

  const css = `
    :host { all:initial; position:fixed; z-index:2147483000; display:block; font:13px/1.5 system-ui,"Microsoft YaHei UI",sans-serif;
      --bg:#121a25; --card:#1c2838; --border:#2c3a4b; --ink:#edf3fa; --dim:#acbed3; --hint:#79cdff; --green:#62e1bf;
      color-scheme:dark; color:var(--ink); font-variant-numeric:tabular-nums; text-align:left }
    :host([data-theme=light]) { color-scheme:light; --bg:#fff; --card:#f0f5fb; --border:#d7e0eb;
      --ink:#172638; --dim:#435d78; --hint:#0069a8; --green:#047657 }
    * { box-sizing:border-box } [hidden] { display:none!important }
    button,select,textarea,input { font:inherit; color:inherit; border:none; border-radius:7px; min-width:0 }
    button,select,input[type=checkbox],input[type=color] { cursor:pointer }
    button { padding:5px 8px; background:transparent }
    button:hover { background:var(--border) }
    :focus-visible { outline:2px solid var(--hint); outline-offset:-2px }
    .frame,#edge { background:var(--bg); border:1px solid var(--border); border-radius:15px;
      box-shadow:0 8px 30px #0003; overflow:hidden }
    #edge { writing-mode:vertical-rl; padding:14px 7px; letter-spacing:2px; color:var(--hint); font-weight:bold }
    .frame { height:100%; display:flex; flex-direction:column }
    .line { display:flex; align-items:center; gap:5px }
    header { flex:none; padding:8px 9px 7px 13px; border-bottom:1px solid var(--border) }
    header button { display:grid; place-items:center; width:28px; height:28px; padding:0; color:var(--dim) }
    svg { width:18px; height:18px; display:block; pointer-events:none; flex:none }
    #back svg { display:inline-block; margin-inline-end:4px; vertical-align:-3px; width:15px; height:15px }
    #move { flex:1; touch-action:none; cursor:move; user-select:none; font-weight:700; font-size:14px; gap:7px }
    #move svg,#settings[aria-expanded=true] { color:var(--hint) }
    #count { padding:1px 7px; background:var(--card); font-size:11px; border-radius:9px; color:var(--green) }
    .toolbar { padding:9px 10px; flex-wrap:wrap }
    .toolbar button,.toolbar select { font-size:12px; padding:5px 7px; background:var(--card) }
    .toolbar button:hover { color:var(--hint) }
    #hot::before { content:""; display:inline-block; width:6px; height:6px; border-radius:50%; margin:0 5px 1px 0;
      background:var(--dim) }
    #hot[aria-pressed=true] { color:var(--bg); background:var(--green); font-weight:700 }
    #hot[aria-pressed=true]::before { background:currentColor }
    #criteria { padding:0 11px 8px; font-size:11px; color:var(--green); overflow-wrap:anywhere }
    #back { margin-left:auto; color:var(--hint) }
    #rows,form { overflow:auto; overscroll-behavior:contain; scrollbar-width:thin; flex:1; min-height:0; padding:0 10px }
    .entry { text-align:left; border-radius:10px; margin-bottom:6px; padding:9px 10px; line-height:1.45;
      display:flex; flex-wrap:wrap; align-items:center; gap:4px 7px; width:100%; border:1px solid transparent; background:var(--card) }
    .entry[aria-current=true],.entry.linked { border-color:var(--hint) }
    .entry.linked { background:color-mix(in srgb,var(--hint) 9%,var(--card)) }
    #connector { position:fixed; inset:0; width:100vw; height:100vh; pointer-events:none; color:var(--hint);
      overflow:hidden; fill:none; stroke:currentColor; stroke-linecap:round }
    #connector * { pointer-events:none }
    #connector rect { fill:currentColor; fill-opacity:.045; stroke-opacity:.75; stroke-width:1.5 }
    #connector path { stroke-width:2; filter:drop-shadow(0 1px 3px #06111e44) }
    #connector circle { fill:currentColor; stroke:var(--bg); stroke-width:1.5 }
    #connector .rim { fill:none; stroke:currentColor; stroke-opacity:.38; stroke-width:2 }
    #connector text { stroke:var(--bg); paint-order:stroke; stroke-width:3px; fill:var(--hint); font-size:11px }
    #live { display:inline-flex; align-items:center; gap:4px; font-size:10px; font-weight:500; color:var(--dim) }
    #live::before { content:""; width:6px; height:6px; background:var(--green); border-radius:50% }
    #note { overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
    #rows { overflow-anchor:none; scrollbar-width:none; contain:layout paint }
    #rows::-webkit-scrollbar { display:none }
    .entry .rank { color:var(--dim); font-size:11px; margin-right:2px }
    .entry strong { color:var(--hint); white-space:nowrap; overflow:hidden; min-width:0; flex:1 1 0%; display:flex; align-items:baseline; gap:5px }
    .entry strong bdi { min-width:0; overflow:hidden; text-overflow:ellipsis }
    .entry strong .author-id { max-width:48%; font-weight:450; color:var(--dim); font-size:11px }
    .rate { display:inline-flex; gap:4px; align-items:center; margin-left:auto; white-space:nowrap;
      font-size:11px; font-weight:650; border-radius:16px; background:color-mix(in srgb,currentColor 13%,transparent); padding:1px 7px }
    .entry svg { width:13px; height:13px }
    .excerpt { display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden;
      overflow-wrap:anywhere; flex-basis:100%; font-size:12px }
    .metrics { font-size:11px; color:var(--dim); margin-right:3px }
    .sample { flex-basis:100%;display:flex;align-items:center;flex-wrap:wrap;gap:2px 9px;
      color:var(--dim);font-size:10.5px;font-variant-numeric:tabular-nums }
    .sample span {white-space:nowrap}
    .sample span:last-child {margin-left:auto}
    .sample[data-trend=up] span:last-child {color:var(--green)}
    .sample[data-trend=down] span:last-child {color:var(--hint)}
    .entry[data-stale] .rate {color:var(--dim)!important;background:color-mix(in srgb,var(--dim) 12%,transparent)}
    footer { display:flex; padding:8px 25px 8px 13px; color:var(--dim); border-top:1px solid var(--border); font-size:11px }
    #size { position:absolute; right:3px; bottom:3px; padding:3px; cursor:nwse-resize; touch-action:none;
      width:22px; height:22px; color:var(--dim) }
    #size svg { width:14px; height:14px }
    form { padding:10px 13px 0; font-size:12px }
    h3 { font-size:13px; margin:15px 0 7px; color:var(--hint) } h3:first-child { margin-top:0 }
    .fields { display:grid; grid-template-columns:1fr 1fr; gap:8px }
    label { display:flex; align-items:center; gap:6px; margin:4px 0; min-width:0 }
    .fields label,.stack { align-items:stretch; flex-direction:column; gap:4px }
    input,select,textarea { background:var(--card); padding:6px; accent-color:var(--hint) }
    input[type=checkbox] { margin:0; width:14px; height:14px }
    input[type=color] { width:34px; height:24px; padding:2px }
    textarea { width:100%; min-height:44px; resize:vertical }
    #columns,.scopes { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:5px }
    #columns label { background:var(--card); padding:5px 7px; border-radius:6px; margin:0; cursor:grab }
    #columns label::before { content:"⠿"; color:var(--dim) }
    #columns label[data-target] { box-shadow:inset 0 0 0 1px var(--hint) }
    .scopes label[data-active] { color:var(--green) }
    small,#empty { display:block; color:var(--dim); font-size:11px; margin-top:4px }
    #empty { margin:12px 0; text-align:center; font-size:12px }
    .actions { position:sticky; bottom:0; background:var(--bg); margin-top:10px; border-top:1px solid var(--border);
      justify-content:flex-end; padding:9px 0 }
    .actions button[type=submit] { background:var(--hint); color:var(--bg); font-weight:650; padding:6px 16px }
  `;

  // Static markup only. Page content and saved preferences enter through textContent or value.
  const layout = `
    <svg id="connector" aria-hidden="true" hidden>
      <rect rx="12"/><path/><circle r="4"/><circle class="rim" r="7"/><circle r="4"/><text text-anchor="middle"></text>
    </svg>
    <button id="edge" aria-label="展开本页热点" hidden>热点榜</button>
    <section class="frame" aria-label="本页热点">
      <header class="line">
        <div class="line" id="move" title="拖动标题栏移动，贴边可收起">
          <span data-glyph="pulse" aria-hidden="true">∿</span>
          本页热点 <span id="count"></span>
          <span id="live" title="仅跟随本页数据，每秒重算流速"></span>
        </div>
        <button id="settings" aria-label="热榜设置" title="热榜设置" aria-expanded="false"><span data-glyph="sliders" aria-hidden="true">⚙</span></button>
        <button id="minimize" aria-label="贴边收起" title="贴边收起"><span data-glyph="minus" aria-hidden="true">−</span></button>
        <button id="close" aria-label="关闭热榜" title="关闭热榜及本面板的过滤"><span data-glyph="close" aria-hidden="true">×</span></button>
      </header>
      <div class="line toolbar">
        <select aria-label="排序指标" id="sort"></select>
        <button id="hot" aria-pressed="false">仅看热帖 · 关</button>
        <button id="back" hidden><span data-glyph="undo" aria-hidden="true">↶ </span>返回</button>
      </div>
      <div id="criteria" hidden></div>
      <div id="rows" tabindex="0" aria-label="本页热点列表"></div>
      <footer><span id="note" role="status"></span><button id="size" title="拖动调节宽高，也可使用方向键" aria-label="调节面板大小">
        <span data-glyph="resize" aria-hidden="true">◢</span></button></footer>
      <form hidden>
        <h3>榜单与外观</h3>
        <div class="fields">
          <label>显示条数<input name="limit" type="number" min="1" max="100" required></label>
          <label>面板主题<select name="theme"><option value="dark">深色</option><option value="light">浅色</option><option value="auto">跟随 X</option></select></label>
          <label>面板位置<select name="corner"><option value="tr">右上角</option><option value="tl">左上角</option><option value="br">右下角</option><option value="bl">左下角</option><option value="">保持拖动位置</option></select></label>
          <label>流速徽章<select name="badge"><option value="pill">圆角色卡</option><option value="line">描边</option><option value="text">纯文字</option></select></label>
        </div>
        <label>作者显示<select name="authorMode"><option value="both">昵称和 @账号</option><option value="name">只显示昵称</option><option value="handle">只显示 @账号</option></select></label>
        <label>强调色<input type="color" name="color"></label>
        <label><input type="checkbox" name="edge">拖到左右边缘自动收起</label>
        <h3>仅看热帖</h3>
        <div class="fields">
          <label>短帖 · 浏览/时<input name="threshold" type="number" min="1" max="1000000000" required></label>
          <label>短帖 · 累计浏览<input name="absolute" type="number" min="0" max="1000000000" required></label>
          <label>文章 · 浏览/时<input name="longThreshold" type="number" min="1" max="1000000000" required></label>
          <label>文章 · 累计浏览<input name="longAbsolute" type="number" min="0" max="1000000000" required></label>
        </div>
        <small>仅开启「仅看热帖」时按门槛筛选。任一达标即保留，累计填 0 时只看流速。榜单和时间线同步筛选，包括已关注和互关。</small>
        <h3>热帖筛选范围</h3><div class="scopes"></div>
        <h3>显示列</h3><div id="columns"></div>
        <small>拖动排序，或聚焦后按 Alt + 方向键。至少显示一列。互动为可见的喜欢、回复、转帖和收藏之和。</small>
        <h3>附加折叠规则</h3>
        <label>适用范围<select name="scope"><option value="all">时间线与评论</option><option value="feed">仅时间线</option><option value="conversation">仅帖子详情的评论</option></select></label>
        <label><input type="checkbox" name="ads">折叠页面已标识的广告</label>
        <label><input type="checkbox" name="promotions">折叠疑似营销及引流文案</label>
        <label class="stack">折叠关键词<textarea name="words" maxlength="2000" placeholder="多个词用逗号或换行分隔"></textarea></label>
        <label class="stack">本地折叠账号<textarea name="muted" maxlength="1800" placeholder="@用户名，多个用逗号分隔"></textarea></label>
        <label class="stack">始终保留账号<textarea name="keep" maxlength="1800" placeholder="@用户名，优先于关键词和折叠名单"></textarea></label>
        <small>附加规则优先保留本人、常看及已关注账号。关闭面板后停用本面板的全部过滤。</small>
        <div class="actions line"><button type="button" id="cancel">取消</button><button type="submit">保存设置</button></div>
      </form>
    </section>
  `;

  function create(schedule, findPost, canRead, boardRate, fastScroll = ()=>false) {
    let cfg = normalize(), open = false, minimized = false, editing = false, host, shadow;
    let savedY, selected, columnDraft, write = Promise.resolve(), scope = "scopeHome";
    let motion, hovered, linkFrame, subscriptions, noticeUntil = 0;
    const entries = new Map();
    const setText = (node, value) => {
      const next = String(value);
      if (node.textContent !== next) node.textContent = next;
    };
    const loaded = new Map(), folded = new Set();
    const prepared = new WeakMap();
    let listTimer = 0;
    const el = id => shadow.getElementById(id);
    const frame = selector => shadow.querySelector(selector);
    const make = (tag, text, name) => {
      const node = document.createElement(tag);
      node.textContent = text;
      if (name) node.className = name;
      return node;
    };
    function setConfig(input) {
      const next = normalize(input);
      if (cfg.hot !== next.hot || cfg[scope] !== next[scope]) {
        stopMotion();
        clearLink();
        noticeUntil = 0;
      }
      if (minimized && next.left === null && (next.corner !== cfg.corner || cfg.left !== null)) chooseView("open");
      cfg = next;
    }
    function save(patch = {}) {
      setConfig({...cfg, ...patch});
      const next = cfg;
      write = write.then(() => chrome.storage.local.set({[key]:next})).catch(() => {
        if (open && shadow) el("note").textContent = "无法保存偏好，本次暂时生效。";
      });
      schedule();
    }
    function resetPosition() {
      stopMotion();
      clearLink();
      noticeUntil = 0;
      savedY = undefined;
      selected = "";
      if (shadow) el("back").hidden = true;
    }
    // Keep the requested view separate from temporary account and route guards.
    let preferredView;
    async function restoreView() {
      try {
        const result = await chrome.runtime.sendMessage({type:"xops:board-view"});
        if (preferredView !== undefined || !result?.ok || !["open","minimized"].includes(result.view)) return;
        preferredView = result.view;
        schedule();
      } catch { /* The board can still be opened manually. */ }
    }
    function chooseView(view) {
      if (preferredView !== view) {
        preferredView = view;
        chrome.runtime.sendMessage?.({type:"xops:board-view",view}).catch(()=>{});
      }
      display(view);
    }
    function toggle(value) { chooseView(value ? "open" : "closed"); }
    function syncView(active) { display(active && preferredView ? preferredView : "closed"); }
    function display(view) {
      const value = view !== "closed";
      if (value === open && minimized === (view === "minimized")) return;
      if (value) {
        if (!open) {
          subscriptions = new AbortController();
          const options = {capture:true, passive:true, signal:subscriptions.signal};
          window.addEventListener("resize", place, options);
          window.addEventListener("scroll", queueLink, options);
          document.addEventListener("pointerover", onPostHover, options);
          document.addEventListener("pointerout", onPostLeave, options);
          window.addEventListener("blur", clearLink, options);
          document.addEventListener("visibilitychange", () => {
            if (document.hidden) clearLink();
            else schedule();
          }, options);
        }
        open = true;
        minimized = view === "minimized";
        if (host) place();
      } else {
        subscriptions?.abort();
        clearTimeout(listTimer);
        listTimer = 0;
        entries.clear();
        resetPosition();
        loaded.clear();
        open = minimized = editing = false;
        host?.remove();
        host = shadow = null;
      }
      schedule();
    }
    function protectedAuthor(handle) {
      return cfg.keep.includes(handle.toLowerCase());
    }
    function hotActive() {
      return cfg.hot && cfg[scope];
    }
    function hotReason(article, post, rate) {
      if (!hotActive()) return "";
      const detail = location.pathname.match(/^\/\w+\/status\/(\d+)/i);
      if (detail && post.url.endsWith("/status/" + detail[1])) return "";
      const long = isArticle(article);
      if (qualifies(cfg,long,rate,post.views)) return "";
      return long ? "文章未达热帖门槛" : "短帖未达热帖门槛";
    }
    function filter(article, post) {
      const detail = location.pathname.match(/^\/\w+\/status\/(\d+)/i);
      if (detail && post.url.endsWith("/status/" + detail[1])) return "";
      if ((cfg.scope === "feed" && detail) || (cfg.scope === "conversation" && !detail)) return "";
      if (cfg.muted.includes(post.author.toLowerCase())) return "本地折叠 · @" + post.author;
      const text = post.text.toLowerCase();
      const term = cfg.words.find(word => text.includes(word));
      if (term) return "含关键词「" + term + "」";
      if (cfg.ads && (article.closest('[data-testid="placementTracking"]') ||
        article.querySelector('[data-testid="promotedIndicator"],[data-testid="promotedTweet"]'))) return "页面标识广告";
      if (cfg.promotions && /加(?:微[信x]|vx|群).{0,12}(?:领取|福利|返利|赚钱)|(?:点我|私信|进群|扫码).{0,12}(?:领取|返现|领券|稳赚|空投)|guaranteed profits?|claim your free (?:tokens?|airdrop)/iu.test(text))
        return "疑似推广";
      return "";
    }
    function start() {
      scope = pageScope();
      loaded.clear();
      folded.clear();
    }
    function add(article, post, velocity, hidden) {
      if (loaded.has(post.url)) return;
      if (hidden) { folded.add(post.url); return; }
      folded.delete(post.url);
      // Each newly sampled post is a fresh object. Reuse the derived row only
      // for the same mounted node and observation, never by handle or URL.
      const previous = prepared.get(post);
      if (previous?.article === article && previous.flow === post.flow) {
        loaded.set(post.url,previous);
        return;
      }
      const known = [post.likes,post.replies,post.reposts,post.bookmarks].filter(Number.isFinite);
      const interactions = known.length ? known.reduce((a,b) => a + b, 0) : null;
      const age = Date.parse(post.postedAt);
      const long = isArticle(article);
      const title = long && article.querySelector('[data-testid="twitter-article-title"]')?.textContent?.trim();
      const row = {...post, text:post.text || title || "", article, velocity, interactions, age, long};
      prepared.set(post,row);
      loaded.set(post.url,row);
    }
    function badgeCSS() {
      const rule = cfg.badge === "line" ? "background:transparent;border-color:currentColor" :
        cfg.badge === "text" ? "background:transparent;border:none;padding-inline:0" : "";
      return rule ? '.xops-feed-info .xops-chip[class*="xops-tier-"]{' + rule + '}' : "";
    }
    function position() {
      const width = Math.min(cfg.width,innerWidth);
      const height = Math.min(cfg.height,innerHeight);
      const left = clamp(cfg.left ?? (cfg.corner.endsWith("l") ? 18 : innerWidth - width - 18),0,innerWidth - width);
      const top = clamp(cfg.left == null && cfg.corner.startsWith("b") ? innerHeight-height-18 : cfg.top,0,innerHeight - height);
      return {width, height, left, top};
    }
    function place() {
      if (!host) return;
      const box = position();
      if (minimized) clearLink();
      else queueLink();
      const isLeft = box.left + box.width / 2 < innerWidth / 2;
      if (frame(".frame").hidden !== minimized) frame(".frame").hidden = minimized;
      if (el("edge").hidden === minimized) el("edge").hidden = !minimized;
      Object.assign(host.style,{
        top:box.top + "px", left:minimized ? isLeft ? "0px" : "auto" : box.left + "px",
        right:minimized && !isLeft ? "0px" : "auto", width:minimized ? "auto" : box.width + "px",
        height:minimized ? "auto" : box.height + "px"
      });
    }
    function gesture(node, resize) {
      let drag;
      node.onpointerdown = event => {
        if (event.button !== 0 || !event.isPrimary) return;
        event.preventDefault();
        clearLink();
        node.setPointerCapture(event.pointerId);
        drag = {...position(), pointer:event.pointerId, x:event.clientX, y:event.clientY};
      };
      node.onpointermove = event => {
        if (drag?.pointer !== event.pointerId) return;
        const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
        cfg.left = drag.left;
        cfg.top = drag.top;
        if (resize) {
          cfg.width = clamp(drag.width + dx,280,Math.max(280, Math.min(680,innerWidth - drag.left)));
          cfg.height = clamp(drag.height + dy,245,Math.max(245,Math.min(1050,innerHeight - drag.top)));
        } else {
          cfg.left = clamp(drag.left + dx,0,innerWidth - drag.width);
          cfg.top = clamp(drag.top + dy,0,innerHeight - drag.height);
        }
        place();
      };
      node.onlostpointercapture = event => {
        if (drag?.pointer !== event.pointerId) return;
        drag = null;
        const box = position();
        if (!resize && cfg.edge && (box.left < 7 || innerWidth - box.width - box.left < 7)) chooseView("minimized");
        save();
        place();
      };
    }
    function openSettings(show) {
      clearLink();
      editing = show;
      el("settings").setAttribute("aria-expanded",String(show));
      const form = frame("form");
      form.hidden = !show;
      for (const node of shadow.querySelectorAll(".toolbar,#rows,footer")) node.hidden = show;
      el("criteria").hidden = show || !hotActive();
      if (!show) { schedule(); return; }
      for (const input of form.elements) {
        if (!input.name) continue;
        if (input.type === "checkbox") input.checked = cfg[input.name];
        else input.value = Array.isArray(cfg[input.name]) ? cfg[input.name].join("\n") : cfg[input.name];
      }
      const anchor = form.elements.namedItem("corner");
      anchor.querySelector('[value=""]').hidden = cfg.left == null;
      if (cfg.left != null) anchor.value = "";
      for (const box of form.querySelectorAll(".scopes input")) box.parentElement.toggleAttribute("data-active",box.name === scope);
      columnDraft = {columns:cfg.columns, columnOrder:cfg.columnOrder};
      columnEditor(el("columns"),cfg,labels,patch => { columnDraft = patch; });
      form.scrollTop = 0;
    }
    function apply(event) {
      event.preventDefault();
      const next = {...columnDraft};
      for (const input of event.currentTarget.elements) {
        if (!input.name) continue;
        next[input.name] = input.type === "checkbox" ? input.checked :
          input.type === "number" ? input.valueAsNumber : input.value;
      }
      if (next.corner) Object.assign(next,{left:null,top:94});
      else delete next.corner;
      save(next);
      openSettings(false);
    }
    function clearLink() {
      if (!hovered) return;
      cancelAnimationFrame(linkFrame);
      linkFrame = 0;
      entries.get(hovered.url)?.classList.remove("linked");
      el("connector").setAttribute("hidden","");
      hovered = null;
    }
    function showLink(url, source) {
      if (minimized || editing || !entries.has(url)) return;
      clearLink();
      hovered = {url,source};
      entries.get(url).classList.add("linked");
      queueLink();
    }
    function onPostHover(event) {
      if (event.pointerType === "touch" || minimized || editing || fastScroll()) return;
      const article = event.target.closest?.(':is(article[data-testid="tweet"],[role="article"][data-href*="/status/"] > article[role="none"])');
      if (!article || article === hovered?.source) return;
      for (const [url,row] of loaded) {
        if (row.article === article) { showLink(url,article); return; }
      }
    }
    function onPostLeave(event) {
      const source = hovered?.source;
      if (source?.matches("article") && source.contains(event.target) && !source.contains(event.relatedTarget)) clearLink();
    }
    function pauseLink() {
      if (!hovered) return;
      cancelAnimationFrame(linkFrame);
      linkFrame = 0;
      el("connector").setAttribute("hidden","");
      entries.get(hovered.url)?.classList.remove("linked");
    }
    function queueLink() {
      if (hovered && !linkFrame && !fastScroll()) linkFrame = requestAnimationFrame(drawLink);
    }
    function flushList() {
      clearTimeout(listTimer);
      listTimer = 0;
      if (!open || !host?.isConnected || editing || document.hidden) return;
      if (!canRead()) return schedule();
      refreshList();
    }
    function settle() {
      if (listTimer) flushList();
      if (!hovered && !minimized && !editing) {
        const article = document.querySelector('article[data-testid="tweet"]:hover,[role="article"][data-href*="/status/"] > article[role="none"]:hover');
        if (article) onPostHover({target:article});
      }
      if (hovered) {
        entries.get(hovered.url)?.classList.add("linked");
        queueLink();
      }
    }
    // Scroll changes geometry only. The feed observer owns data updates.
    function drawLink() {
      linkFrame = 0;
      if (!hovered || fastScroll()) return;
      const {url,source} = hovered;
      const button = entries.get(url);
      const article = findPost(url,loaded.get(url)?.article);
      if (!button?.isConnected || !article || !source.isConnected || !canRead()) return clearLink();
      const item = button.getBoundingClientRect(), post = article.getBoundingClientRect();
      const list = el("rows").getBoundingClientRect();
      const panel = host.getBoundingClientRect();
      const svg = el("connector");
      const fromLeft = panel.left + panel.width/2 < post.left + post.width/2;
      const sign = fromLeft ? 1 : -1;
      const x = fromLeft ? item.right : item.left;
      const y = clamp(item.top + item.height/2, list.top+5, list.bottom-5);
      const off = post.bottom < 1 ? -1 : post.top > innerHeight-1 ? 1 : 0;
      const top = clamp(post.top+2,3,innerHeight-4), bottom = clamp(post.bottom-2,4,innerHeight-3);
      const targetX = clamp(fromLeft ? Math.max(post.left+3,x+44) : Math.min(post.right-3,x-44),6,innerWidth-6);
      const targetY = off ? (off<0 ? 12 : innerHeight-12) : (top+bottom)/2;
      const bend = Math.max(16,Math.abs(targetX-x)*0.43)*sign;
      const box = svg.querySelector("rect");
      box.setAttribute("x",post.left+3);
      box.setAttribute("width",Math.max(0,post.width-6));
      box.setAttribute("y",top);
      box.setAttribute("height",off ? 0 : Math.max(0,bottom-top));
      svg.querySelector("path").setAttribute("d","M"+x+" "+y+" C"+(x+bend)+" "+y+" "+(targetX-bend)+" "+targetY+" "+targetX+" "+targetY);
      svg.querySelectorAll("circle").forEach((dot,i) => {
        dot.setAttribute("cx",i ? targetX : x);
        dot.setAttribute("cy",i ? targetY : y);
      });
      const hint = svg.querySelector("text");
      hint.setAttribute("x",clamp(targetX+sign*46,42,innerWidth-42));
      hint.setAttribute("y",targetY+4);
      setText(hint,off ? (off<0 ? "↑ 帖子在上方" : "↓ 帖子在下方") : "");
      svg.removeAttribute("hidden");
    }
    function stopMotion() {
      if (!motion) return;
      cancelAnimationFrame(motion.frame);
      motion.events.abort();
      motion = null;
    }
    function missing() {
      if (shadow) {
        noticeUntil = Date.now()+3200;
        setText(el("note"),"原帖已离开本页，请手动滑动后重试。");
        schedule();
      }
    }
    function locate(url) {
      if (!canRead()) return false;
      const article = findPost(url, loaded.get(url)?.article);
      if (!article) { missing(); return false; }
      if (open && shadow) {
        savedY ??= window.scrollY;
        selected = url;
        el("back").hidden = false;
        if (innerWidth <= cfg.width + 580) chooseView("minimized");
        place();
        schedule();
      }
      slide(url,article);
      return true;
    }
    function slide(url,article,backY) {
      stopMotion();
      noticeUntil = 0;
      const trip = motion = {events:new AbortController(),frame:0};
      const options = {capture:true,passive:true,signal:trip.events.signal};
      for (const event of ["wheel","pointerdown","touchstart","pagehide","blur"]) {
        window.addEventListener(event,stopMotion,options);
      }
      document.addEventListener("visibilitychange",stopMotion,options);
      window.addEventListener("keydown",event => {
        if (["ArrowUp","ArrowDown","PageUp","PageDown","Home","End"," ","Escape"].includes(event.key)) stopMotion();
      },options);
      const page = location.href;
      const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
      const destination = node => {
        const rect = node.getBoundingClientRect();
        return window.scrollY + rect.top - Math.max(72,(innerHeight-rect.height)/2);
      };
      let target = article ? destination(article) : backY;
      let speed = 0, last = performance.now(), checked = last, absent = 0;
      const started = last;
      function step(now) {
        if (motion !== trip) return;
        if (location.href !== page || document.hidden || !canRead()) return stopMotion();
        const dt = clamp(now-last,1,40);
        last = now;
        // The feed may recycle nodes or expand media during the scroll.
        if (url && (article?.isConnected || now-checked >= 100)) {
          checked = now;
          article = findPost(url,article);
          if (article) { target = destination(article); absent = 0; }
          else absent ||= now;
        }
        const end = Math.max(0,document.scrollingElement.scrollHeight-innerHeight);
        const delta = clamp(target,0,end)-window.scrollY;
        if (now-started > 8500 || (absent && now-absent > 2000)) {
          stopMotion();
          missing();
          return;
        }
        if (Math.abs(delta) <= 1 && (!url || article)) {
          window.scrollTo(window.scrollX,clamp(target,0,end));
          stopMotion();
          if (!url) resetPosition();
          else if (!reduced) article.animate([{outline:"2px solid "+cfg.color},{outline:"2px solid transparent"}],{duration:1100});
          if (open) schedule();
          return;
        }
        // Ease into a bounded speed, then slow down as the remaining distance shrinks.
        speed = Math.min(speed + dt * (reduced ? .055 : .022), reduced ? 7 : 3.6);
        const distance = Math.min(Math.abs(delta),speed*dt,Math.max(1,Math.abs(delta)*(1-Math.exp(-dt/(reduced?43:88)))));
        if (distance) window.scrollTo(window.scrollX, window.scrollY + Math.sign(delta)*distance);
        trip.frame = requestAnimationFrame(step);
      }
      trip.frame = requestAnimationFrame(step);
    }
    function build() {
      host = document.createElement("div");
      host.setAttribute("data-xops-board","");
      shadow = host.attachShadow({mode:"closed"});
      const style = document.createElement("style");
      style.textContent = css;
      const template = document.createElement("template");
      template.innerHTML = layout;
      if (globalThis.XOpsIcons) {
        for (const slot of template.content.querySelectorAll("[data-glyph]")) {
          slot.replaceWith(globalThis.XOpsIcons.make(slot.dataset.glyph));
        }
      }
      shadow.append(style,template.content);
      const sort = el("sort");
      for (const [value, label] of Object.entries(metrics)) {
        sort.add(new Option(label + " ↓", value));
      }
      for (const [name, label] of Object.entries(scopes)) {
        const wrap = document.createElement("label");
        const box = document.createElement("input");
        box.type = "checkbox";
        box.name = name;
        wrap.append(box,label);
        frame(".scopes").append(wrap);
      }
      sort.onchange = () => save({sort:sort.value});
      el("hot").onclick = () => {
        scope = pageScope();
        save(hotActive() ? {hot:false} : {hot:true, [scope]:true});
      };
      el("close").onclick = () => toggle(false);
      el("minimize").onclick = () => chooseView("minimized");
      el("edge").onclick = () => chooseView("open");
      el("back").onclick = () => {
        if (savedY != null) slide(null, null, savedY);
      };
      el("rows").addEventListener("scroll",queueLink,{passive:true});
      el("settings").onclick = () => openSettings(!editing);
      el("cancel").onclick = () => openSettings(false);
      frame("form").onsubmit = apply;
      el("size").onkeydown = event => {
        const directions = {ArrowUp:[0,-15], ArrowDown:[0,15], ArrowLeft:[-15,0], ArrowRight:[15,0]};
        if (!Object.hasOwn(directions,event.key)) return;
        event.preventDefault();
        const [dx,dy] = directions[event.key];
        save({width:cfg.width + dx, height:cfg.height + dy});
        place();
      };
      for (const type of ["keydown","keyup","keypress","click","pointerdown","pointerup"]) {
        shadow.addEventListener(type, event => {
          event.stopPropagation();
          if (type === "keydown" && event.key === "Escape") {
            if (editing) openSettings(false);
            else chooseView(minimized ? "open" : "minimized");
          }
        });
      }
      gesture(el("move"), false);
      gesture(el("size"), true);
      mountBoard();
    }
    function mountBoard() {
      // X draws its page at level 0 and drawers in a separate #layers context.
      // Keep the board above the page but below both drawer buttons and panels.
      const layer=document.getElementById("layers");
      if (layer && Number(getComputedStyle(layer).zIndex)>0) {
        host.style.zIndex="-1";
        host.style.pointerEvents="auto";
        layer.append(host);
      } else if (!host.isConnected) document.body.append(host);
    }
    function entry(url) {
      const button = make("button","","entry");
      button.title = "悬停查看连线，点击滑动到原帖";
      button.onclick = () => locate(url);
      button.onpointerenter = event => {
        if (event.pointerType !== "touch") showLink(url,button);
      };
      button.onpointerleave = () => { if (hovered?.source === button) clearLink(); };
      button.onfocus = () => { if (button.matches(":focus-visible")) showLink(url,button); };
      button.onblur = button.onpointerleave;
      entries.set(url,button);
      return button;
    }
    function updateEntry(button,row,index) {
      const current = String(row.url===selected);
      if (button.getAttribute("aria-current") !== current) button.setAttribute("aria-current",current);
      const order = cfg.columns.join(",");
      const appearance = boardRate(row.velocity,host.dataset.theme);
      const viaTotal = hotActive() && !(row.velocity >= (row.long ? cfg.longThreshold : cfg.threshold)) &&
        qualifies(cfg,row.long,row.velocity,row.views);
      const key = JSON.stringify([index,order,cfg.authorMode,row.author,row.displayName,row.text.slice(0,230),
        row.views,row.likes,row.reposts,row.replies,row.bookmarks,row.interactions,row.age,row.velocity,row.flow,
        appearance,viaTotal]);
      if (key === button.renderKey) return;
      button.renderKey = key;
      if (button.columnOrder !== order) {
        button.columnOrder = order;
        button.replaceChildren();
        const fields = button.fields = {};
        button.sample = null;
        let badge;
        for (const name of cfg.columns) {
          if (name === "icon" || name === "velocity") {
            if (!badge) button.append(badge = make("span","","rate"));
            badge.append(fields[name] = make("span","",name));
          } else {
            badge = null;
            const cls = name === "rank" ? "rank" : name === "preview" ? "excerpt" : name === "handle" ? "handle" : "metrics";
            button.append(fields[name] = make(name === "handle" ? "strong" : "span","",cls));
          }
        }
      }
      const fields = button.fields;
      const info = describe(row.flow);
      button.toggleAttribute("data-stale",!!row.flow?.stale);
      if (fields.velocity && info) {
        if (!button.sample) {
          button.sample = make("span","","sample");
          for (let i=0;i<4;i++) button.sample.append(make("span",""));
          button.append(button.sample);
        }
        button.sample.dataset.trend = row.flow.stale ? "" : row.flow.trend;
        [info.stamp,"5分 "+info.five,"15分 "+info.fifteen,info.trend].forEach((text,i)=>setText(button.sample.children[i],text));
      } else if (button.sample) {
        button.sample.remove();
        button.sample = null;
      }
      const label = (row.displayName ? row.displayName+" " : "")+"@" + row.author + (viaTotal ? " · 累计浏览达标" : "");
      if (button.getAttribute("aria-label") !== label) button.setAttribute("aria-label", label);
      button.title = label + (fields.velocity && info ? "\n"+info.line : "") + "\n悬停查看连线，点击滑动到原帖";
      for (const name of cfg.columns) {
        const field = fields[name];
        if (name === "rank") { setText(field,String(index+1).padStart(2,"0")); continue; }
        if (name === "handle") { renderAuthor(field,row,cfg.authorMode); continue; }
        if (name === "preview") { setText(field,row.text.slice(0,230) || "媒体帖"); continue; }
        if (name === "icon" || name === "velocity") {
          const badge = field.parentElement;
          badge.hidden = !appearance && !viaTotal;
          if (badge.hidden) continue;
          badge.style.color = appearance?.color || "var(--green)";
          if (name === "icon") {
            field.hidden = !appearance;
            if (appearance && field.firstElementChild?.dataset.xopsIcon !== appearance.icon)
              field.replaceChildren(XOpsIcons.make(appearance.icon));
          } else setText(field,appearance ? rateText(row.velocity)+"/h" : "总 " + format.format(row.views));
          continue;
        }
        const value = row[name];
        const formatted = name === "age" ? new Date(value).toLocaleString("zh-CN", {month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}) :
          value == null ? "—" : format.format(value);
        setText(field,metrics[name] + " " + formatted);
      }
      if (!appearance && cfg.columns.every(name => name === "velocity" || name === "icon")) {
        const first = button.firstElementChild;
        first.hidden = false;
        if (!viaTotal || !fields.velocity) {
          first.firstElementChild.hidden = false;
          setText(first.firstElementChild,viaTotal ? "总 " + format.format(row.views) : "—");
        }
      }
    }
    function tick() {
      if (!open || !shadow) return;
      if (!host.isConnected) { schedule(); return; }
      if (!minimized && !editing) setText(el("live"),new Date().toTimeString().slice(0,8));
    }
    function render(scheme,incremental = false) {
      // Keep the underlying rows current for filtering and clicks. Coalesce
      // visual sorting while the feed is moving, and flush at scroll end.
      if (incremental && host?.isConnected && !(host.parentNode===document.body && document.getElementById("layers"))) {
        if (editing) return;
        if (fastScroll()) {
          if (!listTimer) listTimer = setTimeout(flushList,160);
        } else if (listTimer) flushList();
        else refreshList();
        return;
      }
      clearTimeout(listTimer);
      listTimer = 0;
      if (!host?.isConnected) { clearLink(); entries.clear(); build(); }
      else if (host.parentNode===document.body && document.getElementById("layers")) mountBoard();
      const mode = cfg.theme === "auto" ? scheme === "inherit" ? matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light" : scheme : cfg.theme;
      if (host.dataset.theme !== mode) host.dataset.theme = mode;
      if (cfg.color !== defaults.color) host.style.setProperty("--hint",cfg.color);
      else host.style.removeProperty("--hint");
      place();
      if (editing) return;
      if (el("sort").value !== cfg.sort) el("sort").value = cfg.sort;
      showHotState();
      refreshList();
    }
    function showHotState() {
      const hot = hotActive();
      const same = cfg.threshold === cfg.longThreshold && cfg.absolute === cfg.longAbsolute;
      const criteria = (same ? "全部 " : "短帖 ") + describeCriteria(cfg,false) + (same ? "" : " · 文章 " + describeCriteria(cfg,true));
      const button = el("hot");
      if (button.getAttribute("aria-pressed") !== String(hot)) button.setAttribute("aria-pressed",String(hot));
      setText(button,"仅看热帖 · " + (hot ? "开" : "关"));
      const title = scopes[scope] + " · " + criteria + (hot ? " · 点击关闭" : " · 点击同步筛选榜单与时间线");
      if (button.title !== title) button.title = title;
      if (el("criteria").hidden === hot) el("criteria").hidden = !hot;
      setText(el("criteria"),scopes[scope] + " · " + criteria);
    }
    function refreshList() {
      const hot = hotActive();
      const ranked = Array.from(loaded.values()).filter(row => !hot || qualifies(cfg,row.long,row.velocity,row.views))
        .sort((a,b) => (b[cfg.sort] ?? -1) - (a[cfg.sort] ?? -1)).slice(0,cfg.limit);
      setText(el("count"),ranked.length);
      setText(el("live"),new Date().toTimeString().slice(0,8));
      if (Date.now() >= noticeUntil) setText(el("note"),"本页 " + (loaded.size + folded.size) + " 条 · 折叠 " + folded.size + " · " +
        (hot ? "热帖筛选中" : "发布以来平均浏览/时"));
      // Native scroll anchoring is off for #rows. Preserve keyed controls and
      // avoid a synchronous layout read between removing and inserting entries.
      const list = el("rows"), focus = shadow.activeElement;
      const keep = new Set(ranked.map(row=>row.url));
      for (const [url,button] of entries) {
        if (keep.has(url)) continue;
        if (hovered?.url === url) clearLink();
        entries.delete(url);
        button.remove();
      }
      if (!ranked.length) {
        if (!el("empty")) {
          const empty = make("div","");
          empty.id = "empty";
          list.append(empty);
        }
        setText(el("empty"),hot ? "本页暂无达标热帖，关闭「仅看热帖」可恢复查看。" : "当前页面暂无可读的公开帖子");
        return;
      }
      el("empty")?.remove();
      ranked.forEach((row,index)=>{
        const button = entries.get(row.url) || entry(row.url);
        updateEntry(button,row,index);
        if (list.children[index] !== button) list.insertBefore(button,list.children[index] || null);
      });
      if (focus?.isConnected && list.contains(focus) && shadow.activeElement !== focus) focus.focus({preventScroll:true});
      queueLink();
    }
    return { key, get open() { return open; }, load:setConfig, toggle, restoreView, syncView, filter, hotReason, protectedAuthor,
      start, add, tick, render, pauseLink, settle, resetPosition, badgeCSS, locate };
  }
  return {create, key, normalize, metrics, labels, scopes, columnEditor, renderAuthor, sampleTime, rateAt, rateText,
    createHistory,describe,staleAfter};
})();
