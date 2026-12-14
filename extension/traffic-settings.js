"use strict";

const XTrafficSettings = (() => {
  const limitsKey = "xOpsRadar.thresholds.v1", colorsKey = "xOpsVelocityColorsV1";
  const floorKey = "xOpsVelocityFloorV1";
  const defaults = [0,100,1000,10000,100000];
  const neutralColor = "light-dark("+XOpsIcons.neutral.day+","+XOpsIcons.neutral.night+")";
  const palette = ["#6ce5b6","#81c6ff","#d0adff","#ffb454","#ff424e"];
  const valid = list => list.length===5 && list.every((n,i) =>
    Number.isInteger(n) && n > (i ? list[i-1] : -1) && n <= 1e12);
  function readLimits(list, floor=0) {
    const steps=Array.isArray(list) ? list.slice(0,4) : [];
    const next=[floor,...steps];
    if (valid(next)) return next;
    if (valid([0,...steps])) return [0,...steps];
    return valid([floor,...defaults.slice(1)]) ? [floor,...defaults.slice(1)] : defaults;
  }
  const readColors = list => palette.map((value,i) => /^#[\da-f]{6}$/i.test(list?.[i]) ? list[i] : value);
  const level = (rate,limits) => limits.filter(value => rate >= value).length - 1;
  function mount(data, t, format) {
    const el = id => document.getElementById("traffic-" + id);
    const form = el("scale"), note = el("note"), sample = el("sample"), preview = el("preview");
    const lensKey = XPeople.lens.PREFS;
    const ringButtons = el("ring-modes").querySelectorAll("[data-ring-mode]");
    const readMode = prefs => prefs?.ring === false ? "off" : prefs?.ringMotion === true ? "motion" : "static";
    let mode = readMode(data[lensKey]);
    const compact = new Intl.NumberFormat(t("zh-CN","en"),{notation:"compact",maximumFractionDigits:1});
    let limits = readLimits(data[limitsKey],data[floorKey]), colors = readColors(data[colorsKey]);
    const {iconKey,readIcons,groups} = XOpsIcons;
    let icons = readIcons(data[iconKey]), draft = icons.slice();
    const picks = ["leaf","plant","trend-up","lightning","rocket-launch","fire"];
    const labels = t("叶片 嫩芽 脉搏 趋势 折线 波浪 风 火箭 闪电 火焰 火苗 名片 名单 群组 互关 握手 已关注 关注你 回复 星光 四角星 代码 画笔 相机 钢笔 话题 认证 奖章",
      "Leaf Sprout Pulse Trend Chart Waves Wind Rocket Lightning Fire Flame Badge List Group Mutual Handshake Following Follower Reply Sparkle Star Code Brush Camera Pen Hashtag Verified Medal").split(" ");
    const duoLabels = t("文章 编辑 钢笔 指南针 目标 广播 评论 对话 聊天 认证 群组 好友 切换 日程 日期 计划 图层 窗口 布局 柱状图 看板 增长 流星 支持 星球 阅读 书签 书架",
      "Article Edit Pen Compass Target Broadcast Comment Conversation Chat Verified Group Friends Switch Schedule Calendar Plan Stack Windows Layout Bars Board Growth Comet Support Planet Read Bookmark Books").split(" ");
    const collections = [
      [t("精选","Picks"),picks],[t("实心","Solid"),groups.fill],
      [t("线框","Outline"),groups.bold],[t("双色","Duo"),groups.duotone]
    ];
    const names = new Map();
    for (const [,keys] of collections.slice(1)) {
      const titles = keys === groups.duotone ? duoLabels : labels;
      keys.forEach((key,i) => names.set(key,titles[i]));
    }
    const picker = document.createElement("div");
    picker.id = "traffic-picker";
    picker.popover = "auto";
    picker.setAttribute("role","group");
    picker.setAttribute("aria-label",t("流速图标","Speed icons"));
    const tabs = document.createElement("div"), grid = document.createElement("div");
    tabs.className = "icon-groups";
    grid.className = "icon-options";
    picker.append(tabs,grid);
    document.body.append(picker);
    let active;
    function place() {
      const box = rows[active].icon.getBoundingClientRect();
      const width = Math.min(innerWidth,document.body.clientWidth);
      const top = box.bottom + 6 + picker.offsetHeight <= innerHeight - 6 ?
        box.bottom + 6 : box.top - 6 - picker.offsetHeight;
      picker.style.left = Math.max(0,(width-picker.offsetWidth)/2) + "px";
      picker.style.top = Math.max(6,top) + "px";
    }
    function showGroup(keys) {
      const featured = keys === picks;
      grid.classList.toggle("featured",featured);
      collections.forEach(([,group],i) => tabs.children[i].setAttribute("aria-pressed",String(group === keys)));
      grid.replaceChildren();
      for (const key of keys) {
        const choice = document.createElement("button");
        choice.type = "button";
        choice.dataset.value = key;
        choice.title = names.get(key);
        choice.setAttribute("aria-label",choice.title);
        choice.setAttribute("aria-pressed",String(draft[active] === key));
        choice.append(XOpsIcons.make(key));
        if (featured) choice.append(choice.title);
        choice.onclick = () => {
          draft[active] = key;
          picker.hidePopover();
          rows[active].icon.focus({preventScroll:true});
          changed();
        };
        grid.append(choice);
      }
      if (picker.matches(":popover-open")) place();
    }
    for (const [title,keys] of collections) {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.textContent = title;
      tab.onclick = () => showGroup(keys);
      tabs.append(tab);
    }
    const rows = palette.map((_,i) => {
      const row = document.createElement("div");
      row.className = "traffic-grid";
      const min = document.createElement("input"), color = document.createElement("input");
      min.type = "number";
      min.id = "traffic-min-" + i;
      min.setAttribute("aria-label", t("第 " + (i+1) + " 档下限", "Minimum for level " + (i+1)));
      min.min = i ? 1 : 0;
      min.max = 1e12;
      min.required = true;
      color.type = "color";
      color.id = "traffic-color-" + i;
      color.setAttribute("aria-label", t("第 " + (i+1) + " 档颜色", "Color for level " + (i+1)));
      const badge = document.createElement("span");
      badge.className = "speed";
      const example = document.createElement("span"), avatar = document.createElement("span");
      example.className = "traffic-example";
      avatar.className = "traffic-avatar";
      avatar.setAttribute("aria-hidden","true");
      example.append(avatar,badge);
      const icon = document.createElement("button");
      icon.type = "button";
      icon.id = "traffic-icon-" + i;
      icon.className = "icon-swatch";
      icon.setAttribute("aria-controls",picker.id);
      icon.setAttribute("aria-expanded","false");
      icon.onclick = () => {
        active = i;
        picker.style.setProperty("--accent",color.value);
        showGroup(collections.find(([,keys]) => keys.includes(draft[i]))[1]);
        picker.showPopover();
        place();
        icon.setAttribute("aria-expanded","true");
        grid.querySelector('[aria-pressed="true"]').focus({preventScroll:true});
      };
      row.append(min,icon,color,example);
      el("rows").append(row);
      return {min,color,icon,badge,avatar};
    });
    picker.onbeforetoggle = event => {
      if (event.newState === "closed") rows[active].icon.setAttribute("aria-expanded","false");
    };
    const values = () => rows.map(row => row.min.valueAsNumber);
    const swatches = () => rows.map(row => row.color.value);
    function accent(node,tier,color) {
      node.style.setProperty("--xops-accent",color);
      node.toggleAttribute("data-xops-custom",color.toLowerCase()!==palette[tier]);
    }
    function paintRings() {
      for (const button of ringButtons) button.setAttribute("aria-pressed",String(button.dataset.ringMode===mode));
      rows.forEach(({avatar,color},i)=>{
        if (mode==="off") { avatar.replaceChildren(); return; }
        let orbit = avatar.firstElementChild;
        if (!orbit) {
          orbit = document.createElement("span");
          orbit.dataset.xopsOrbit = String(i);
          avatar.append(orbit);
        }
        orbit.toggleAttribute("data-xops-motion",mode==="motion");
        accent(orbit,i,color.value);
        if (orbit.firstElementChild?.dataset.xopsIcon!==draft[i])
          orbit.replaceChildren(XOpsIcons.velocity(i,"xops-orbit-icon",draft));
      });
    }
    for (const button of ringButtons) button.onclick = async () => {
      const next = button.dataset.ringMode;
      try {
        await navigator.locks.request(lensKey,async()=>{
          const current = (await chrome.storage.local.get(lensKey))[lensKey];
          await chrome.storage.local.set({[lensKey]:{...current,ring:next!=="off",ringMotion:next==="motion"}});
          mode = next;
          paintRings();
        });
      } catch {
        note.textContent = t("头像环保存失败，请重试。","Could not save the ring. Try again.");
      }
    };
    function paintBadge(badge,tier,value,color) {
      badge.dataset.xopsSpeed = String(tier);
      accent(badge,tier,color);
      badge.title = value==null ? "" : format(value)+t(" 浏览/时"," views/h");
      badge.replaceChildren(XOpsIcons.velocity(tier,"",draft),value==null ? "—" : compact.format(value)+"/h");
    }
    function draw() {
      const levels = values(), hues = swatches(), n = sample.valueAsNumber;
      paintRings();
      rows.forEach(({min,icon,badge},i) => {
        icon.title = t("第 " + (i+1) + " 档图标 · ","Icon for level " + (i+1) + " · ") + names.get(draft[i]);
        icon.setAttribute("aria-label",icon.title);
        icon.style.color = hues[i];
        icon.replaceChildren(XOpsIcons.velocity(i,"",draft),XOpsIcons.make("next"));
        paintBadge(badge,i,min.validity.valid ? min.valueAsNumber : null,hues[i]);
      });
      const available = valid(levels) && n >= 0;
      const tier = available ? level(n,levels) : -1;
      if (available) paintBadge(preview,tier,n,tier<0?neutralColor:hues[tier]);
      else {
        delete preview.dataset.xopsSpeed;
        preview.removeAttribute("data-xops-custom");
        preview.style.removeProperty("--xops-accent");
        preview.title = "";
        preview.textContent = "—";
      }
    }
    function fill() {
      draft = icons.slice();
      rows.forEach(({min,color},i) => {
        min.value = limits[i];
        color.value = colors[i];
      });
      draw();
      note.textContent = t("低于首档显示灰色流速。开启「仅看热帖」才按热度筛选。","Below the first tier rates appear in gray. Only Hot mode filters by popularity.");
    }
    fill();
    form.oninput = event => event.target === sample ? draw() : changed();
    function changed() {
      draw();
      note.textContent = valid(values()) ? t("分档设置尚未保存。","Unsaved scale changes.") :
        t("五档下限须为递增整数，首档可填 0。","Use five increasing integers starting at 0 or above.");
    }
    async function save(next, hues, selected) {
      if (!valid(next)) {
        note.textContent = t("五档下限须为递增整数，首档可填 0。","Use five increasing integers starting at 0 or above.");
        return;
      }
      try {
        const prior = (await chrome.storage.local.get(limitsKey))[limitsKey];
        // Radar stores its independent breakout multiple as the fifth entry.
        const multiple = Number.isFinite(prior?.[4]) ? prior[4] : 3;
        await chrome.storage.local.set({[floorKey]:next[0],[limitsKey]:[...next.slice(1),multiple],[colorsKey]:hues,[iconKey]:selected});
        icons = selected;
        limits = next;
        colors = hues;
        fill();
        note.textContent = t("分档、图标和配色已保存。","Scale, icons and colors saved.");
      } catch {
        note.textContent = t("保存失败，请重试。","Could not save. Try again.");
      }
    }
    form.onsubmit = event => { event.preventDefault(); save(values(),swatches(),draft.slice()); };
    el("reset").onclick = () => save(defaults,palette,readIcons());
    return {
      visible: rate => Number.isFinite(rate),
      color: rate => colors[level(rate,limits)] ?? neutralColor,
      icon: rate => XOpsIcons.velocity(level(rate,limits),"",icons),
      update(changes) {
        if (changes[lensKey]) {
          mode = readMode(changes[lensKey].newValue);
          paintRings();
        }
        const changed = readLimits(changes[limitsKey] ? changes[limitsKey].newValue : limits.slice(1),
          changes[floorKey] ? changes[floorKey].newValue : limits[0]);
        const next = changes[colorsKey] ? readColors(changes[colorsKey].newValue) : colors;
        const selected = changes[iconKey] ? readIcons(changes[iconKey].newValue) : icons;
        if (String(changed) === String(limits) && String(next) === String(colors) && String(selected) === String(icons)) return;
        icons = selected;
        limits = changed;
        colors = next;
        fill();
      }
    };
  }
  return {mount,limitsKey,colorsKey,floorKey};
})();
