"use strict";

// Explicit actions always read the signed-in identity directly. Passive UI can
// reuse it only while the account controls and their ancestors are unchanged.
globalThis.XOpsAccount ??= (() => {
  const rail = ':is([data-app-frame-nav],header[role="banner"])';
  const excluded = 'article,[role="article"],aside,[role="menu"],[role="dialog"],[contenteditable="true"]';
  const profileLabel = /^(?:个人资料|个人主页|個人資料|個人檔案|profile|profil|perfil|プロフィール|프로필)$/i;
  const menuLabel = /^(?:账号菜单|帐号菜单|账户菜单|帳戶選單|帳號選單|account menu|kontomenü|konto-menü|menu du compte|menú de cuenta|アカウントメニュー|계정 메뉴)$/i;
  function read() {
    if (!/^https:\/\/(?:x|twitter)\.com$/.test(location.origin)) return "";
    const names = new Set();
    for (const link of document.querySelectorAll('a[data-testid="AppTabBar_Profile_Link"],'+rail+' nav a[aria-label][href]')) {
      if (link.closest(excluded)) continue;
      if (link.dataset.testid !== "AppTabBar_Profile_Link" && !profileLabel.test(link.ariaLabel?.trim())) continue;
      const name = link.origin === location.origin && link.pathname.match(/^\/(\w{1,15})\/?$/)?.[1];
      if (!name) return "";
      names.add(name.toLowerCase());
    }
    for (const menu of document.querySelectorAll('[data-testid="SideNav_AccountSwitcher_Button"],'+rail+' button[aria-haspopup="menu"][aria-label]')) {
      if (menu.closest(excluded)) continue;
      if (menu.dataset.testid !== "SideNav_AccountSwitcher_Button" && !menuLabel.test(menu.ariaLabel?.trim())) continue;
      const label = (menu.innerText || menu.textContent || "").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "");
      for (const match of label.matchAll(/(?:^|\s)@(\w{1,15})(?=\s|$)/g)) names.add(match[1].toLowerCase());
    }
    return names.size === 1 ? names.values().next().value : "";
  }
  const controls = 'a[data-testid="AppTabBar_Profile_Link"],[data-testid="SideNav_AccountSwitcher_Button"]';
  const anchors = rail + "," + controls;
  const listeners = new Set();
  let cached, observing = false;
  function affectsIdentity(record) {
    const node = record.target.nodeType === 1 ? record.target : record.target.parentElement;
    if (!node) return false;
    if (node.closest(anchors)) return true;
    if (record.type === "attributes") {
      if (record.attributeName === "data-testid" && /^(?:AppTabBar_Profile_Link|SideNav_AccountSwitcher_Button)$/.test(record.oldValue)) return true;
      if (record.attributeName === "data-app-frame-nav" || (node.tagName === "HEADER" && record.oldValue === "banner")) return true;
      return ["role","contenteditable"].includes(record.attributeName) && !!node.querySelector(anchors);
    }
    if (record.type !== "childList") return false;
    for (const nodes of [record.addedNodes,record.removedNodes]) {
      for (const child of nodes) {
        if (child.nodeType === 1 && (child.matches(anchors) || child.querySelector(anchors))) return true;
      }
    }
    return false;
  }
  function invalidate(records) {
    if (!records.some(affectsIdentity)) return;
    cached = undefined;
    for (const notify of listeners) notify();
  }
  const watcher = new MutationObserver(invalidate);
  function watch() {
    if (observing) return;
    observing = true;
    watcher.observe(document,{subtree:true,childList:true,characterData:true,attributeOldValue:true,
      attributeFilter:["href","aria-label","aria-haspopup","role","data-app-frame-nav","data-testid","contenteditable"]});
  }
  function current() {
    watch();
    // Account changes and feed updates can arrive in the same task.
    invalidate(watcher.takeRecords());
    return cached ??= read();
  }
  function onChange(notify) {
    watch();
    listeners.add(notify);
  }
  return Object.freeze({read,current,onChange});
})();
