"use strict";

// The popup and the X overlay share a single preference schema, never post data.
window.XBoardSettings = {
  async mount(root, t) {
    const {key, normalize, metrics, labels, scopes, columnEditor} = XOpsLeaderboard;
    const node = (tag, parent, text = "", css = "") => {
      const el = document.createElement(tag);
      el.textContent = text;
      if (css) el.className = css;
      parent.append(el);
      return el;
    };
    const status = node("div", root, t("读取中…", "Loading…"), "board-note");
    status.setAttribute("role", "status");
    let cfg;
    try {
      cfg = normalize((await chrome.storage.local.get(key))[key]);
    } catch {
      status.textContent = t("无法读取热榜偏好，请重新打开插件。", "Cannot read preferences. Reopen the popup.");
      return;
    }
    status.textContent = t("自动保存，仅在悬浮热榜开启时生效。", "Auto-saved. Applies while the floating board is open.");
    let revision = 0;
    function save(patch) {
      cfg = normalize({...cfg, ...patch});
      const current = ++revision;
      status.textContent = t("正在保存…", "Saving…");
      chrome.storage.local.set({[key]:cfg}).then(() => {
        if (revision === current) status.textContent = t("已保存 · 仅在悬浮热榜开启时生效", "Saved · Applies while the floating board is open");
      }).catch(() => {
        if (revision === current) status.textContent = t("未能保存，请重试。", "Save failed. Please retry.");
      });
    }
    const group = title => {
      const panel = node("details", root);
      node("summary", panel, title);
      return node("div", panel, "", "board-grid");
    };
    function field(parent, name, title, input, wide = false) {
      const check = input === "checkbox";
      const select = typeof input === "object" && !Array.isArray(input);
      const wrap = node("label", parent, title, check ? "board-check" : "board-field");
      if (wide) wrap.classList.add("board-wide");
      const el = node(select ? "select" : input === "textarea" ? "textarea" : "input", wrap);
      el.name = name;
      if (select) {
        for (const [value, label] of Object.entries(input)) el.add(new Option(label, value));
      } else if (Array.isArray(input)) {
        el.type = "number";
        [el.min, el.max] = input;
        el.required = true;
      } else if (input === "textarea") {
        el.rows = 2;
        el.maxLength = name === "words" ? 2000 : 1800;
        el.placeholder = t("用逗号或换行分隔", "Separate with commas or new lines");
      } else {
        el.type = input;
      }
      function fill() {
        if (check) el.checked = cfg[name];
        else el.value = Array.isArray(cfg[name]) ? cfg[name].join("\n") : cfg[name];
      }
      fill();
      function update(event) {
        if (event.isComposing || !el.validity.valid) return;
        save({[name]: check ? el.checked : el.type === "number" ? el.valueAsNumber : el.value});
      }
      el.addEventListener(check || select || input === "color" ? "change" : "input", update);
      el.addEventListener("blur", fill);
      return el;
    }
    const grid = node("div", root, "", "board-grid");
    const english = {velocity:"Views/h", views:"Views", interactions:"Interactions", likes:"Likes",
      replies:"Replies", reposts:"Reposts", bookmarks:"Bookmarks", age:"Time"};
    const names = t(metrics, english);
    field(grid, "sort", t("排序指标", "Rank by"), names);
    field(grid, "limit", t("显示条数", "Post limit"), [1,100]);
    field(grid, "authorMode", t("作者显示", "Author display"), {
      both:t("昵称和 @账号","Name and @handle"),name:t("只显示昵称","Name only"),handle:t("只显示 @账号","@handle only")
    },true);
    field(grid, "hot", t("仅看热帖", "Hot only"), "checkbox", true);
    node("small", grid, t("榜单和时间线同步筛选，含已关注和互关。", "Filters the board and timeline, including followed accounts."), "board-wide");
    const hot = group(t("热帖门槛与范围", "Hot criteria and pages"));
    field(hot, "threshold", t("短帖 · 浏览/时", "Post · views/h"), [1,1e9]);
    field(hot, "absolute", t("短帖 · 累计浏览", "Post · total views"), [0,1e9]);
    field(hot, "longThreshold", t("文章 · 浏览/时", "Article · views/h"), [1,1e9]);
    field(hot, "longAbsolute", t("文章 · 累计浏览", "Article · total views"), [0,1e9]);
    node("small", hot, t("任一达标即保留。累计设为 0 时只看流速。", "Either qualifies. Set total views to 0 to use rate alone."), "board-wide");
    const areas = t(scopes,{scopeHome:"Home",scopeList:"Lists",scopeProfile:"Profiles",scopeStatus:"Post details",scopeOther:"Other pages"});
    for (const [key, label] of Object.entries(areas)) field(hot,key,label,"checkbox");
    const columns = group(t("显示列与排序", "Columns and order"));
    const hint = t("勾选显示，拖动排序，或按 Alt + 方向键。至少显示一列。", "Check to show. Drag or use Alt + arrows to reorder. Keep at least one.");
    node("small", columns, hint, "board-wide");
    const cols = node("div", columns, "", "board-columns board-wide");
    columnEditor(cols,cfg,t(labels,{...english,rank:"Rank",handle:"Author",icon:"Icon",preview:"Excerpt"}),save,hint);
    const folds = group(t("附加折叠规则与账号名单", "Extra folding rules and accounts"));
    field(folds, "scope", t("适用范围", "Apply to"), {
      all:t("时间线与评论", "Feed and replies"), feed:t("仅时间线", "Feed only"),
      conversation:t("仅评论", "Replies only")
    });
    field(folds, "ads", t("折叠已标识的广告", "Fold marked ads"), "checkbox");
    field(folds, "promotions", t("折叠疑似营销", "Fold promotions"), "checkbox");
    field(folds, "words", t("折叠关键词", "Fold keywords"), "textarea", true);
    field(folds, "muted", t("折叠账号 · @用户名", "Fold · @handle"), "textarea");
    field(folds, "keep", t("优先保留 · @用户名", "Always keep · @handle"), "textarea");
    node("small", folds, t("只有「仅看热帖」按热度筛选。账号名单只影响附加规则。", "Only Hot mode filters by speed or total views. Account lists apply to extra rules only."), "board-wide");
    const style = group(t("面板外观与位置", "Appearance and position"));
    field(style, "theme", t("面板主题", "Theme"), {dark:t("深色","Dark"), light:t("浅色","Light"), auto:t("跟随 X","Match X")});
    field(style, "badge", t("流速徽章", "Badge"), {pill:t("圆角色卡","Pill"), line:t("描边","Outline"), text:t("纯文字","Text")});
    field(style, "width", t("面板宽度 · px", "Width · px"), [280,680]);
    field(style, "height", t("面板高度 · px", "Height · px"), [245,1050]);
    field(style, "color", t("强调色", "Accent"), "color");
    field(style, "edge", t("贴边自动收起", "Collapse at edge"), "checkbox");
    node("small", style, t("面板位置 · 也可拖动悬浮标题栏", "Position · or drag the board header"), "board-wide");
    const corners = node("div", style, "", "board-wide board-corners");
    const positions = t({tl:"左上",tr:"右上",bl:"左下",br:"右下"}, {tl:"Top left",tr:"Top right",bl:"Bottom left",br:"Bottom right"});
    for (const [corner, title] of Object.entries(positions)) {
      const button = node("button", corners, title);
      button.type = "button";
      button.dataset.corner = corner;
      button.setAttribute("aria-pressed", String(cfg.left == null && cfg.corner === corner));
      button.title = corner === "tr" ? t("恢复右上角位置", "Move to top right") : title;
      button.onclick = () => {
        save({left:null,top:94,corner});
        for (const other of corners.children) other.setAttribute("aria-pressed",String(button === other));
      };
    }
  }
};
