"use strict";

const XTagSettings = (() => {
  function mount(t, save) {
    const root = document.getElementById("tag-groups");
    const lens = XPeople.lens;
    const controls = new Map();
    const node = (tag, css, text) => {
      const el = document.createElement(tag);
      el.className = css;
      if (text) el.textContent = text;
      return el;
    };
    const switches = new Map();
    function toggle(key, name, parent) {
      const input = node("input","tag-switch");
      input.type = "checkbox";
      input.id = "tag-"+key;
      input.setAttribute("role","switch");
      input.setAttribute("aria-label",name);
      input.onchange = () => save(key,input.checked);
      parent.append(input);
      switches.set(key,input);
      return input;
    }
    const limit = node("select","tag-limit");
    limit.id = "tag-max";
    limit.setAttribute("aria-label",t("最多辅助标签","Maximum profile labels"));
    for (const n of [7,1,2,3,4,5,6,0]) {
      limit.add(new Option(n === 7 ? t("数量不限","All labels") : t("最多 "+n+" 个","Max "+n),String(n)));
    }
    limit.onchange = () => save("max",Number(limit.value));
    const groups = ["mutual","quality","star","activity"];
    for (const [index,[zh,en,definitions]] of lens.tagGroups.entries()) {
      const section = node("div","tag-section");
      const head = node("div","tag-heading",t(zh,en));
      head.prepend(XOpsIcons.make(groups[index]));
      if (index === 1) head.append(limit);
      const grid = node("div","tag-grid");
      for (const [key,cn,english,base] of definitions) {
        const name = t(cn,english);
        const row = node("div","tag-control");
        const preview = node("span","tag-name",name);
        const label = node("label","tag-label");
        const swatch = node("input","tag-color");
        swatch.type = "color";
        swatch.id = "tag-color-"+key;
        swatch.title = name + t("颜色"," color");
        swatch.setAttribute("aria-label",swatch.title);
        swatch.oninput = () => row.style.setProperty("--tag",swatch.value);
        swatch.onchange = () => save(key,swatch.value,true);
        const reset = node("button","reset-color");
        reset.type = "button";
        reset.title = t("恢复默认颜色 · ","Reset color · ")+name;
        reset.setAttribute("aria-label",reset.title);
        reset.append(XOpsIcons.make("reset"));
        reset.onclick = () => save(key,null,true);
        label.append(preview);
        toggle(key,name,label);
        row.append(swatch,reset,label);
        controls.set(key,{swatch,reset,base,row});
        grid.append(row);
      }
      section.append(head);
      if (index === 0) section.append(node("div","tag-description",
        t("关注关系只显示一种状态 · 互关 / 已关注 / 关注你","One status per user · Mutual / Following / Follows you")));
      section.append(grid);
      root.append(section);
    }
    return (saved,feed) => {
      const prefs = lens.prefs(saved);
      for (const [key,input] of switches) input.checked = prefs[key] !== false;
      limit.value = String(prefs.quality ? prefs.max : 0);
      for (const [key,{swatch,reset,base,row}] of controls) {
        const custom = prefs.tagColors?.[key];
        reset.hidden = !/^#[\da-f]{6}$/i.test(custom);
        swatch.value = reset.hidden ? base : custom;
        row.style.setProperty("--tag",swatch.value);
      }
      const notes = [];
      if (!feed.enabled) notes.push(t("请在阅读设置开启页面增强","Enable X enhancements in Reading"));
      if (!feed.relations) notes.push(t("作者标签总开关已关","Profile badges off"));
      if (!prefs.quality || !prefs.max) notes.push(t("辅助标签已暂停","Profile labels off"));
      const tip = document.getElementById("tags-tip");
      tip.classList.toggle("paused",!!notes.length);
      tip.textContent = notes.length ? notes.join(" · ") :
        t("点色块改色，开关控制显示。有对应数据时才显示。","Pick colors and toggle tags. Only matching data appears.");
    };
  }
  return {mount};
})();
