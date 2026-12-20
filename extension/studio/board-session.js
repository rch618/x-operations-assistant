"use strict";

// Inherit the last explicit choice once, then keep each tab independent.
(() => {
  const keyFor = id => "xOpsBoardView." + id;
  const preference = "xOpsBoardPreferredView";
  const valid = value => ["closed","open","minimized"].includes(value);
  async function restore(key) {
    const current = (await chrome.storage.session.get(key))[key];
    if (valid(current)) return current;
    const prior = (await chrome.storage.local.get(preference))[preference];
    const view = valid(prior) ? prior : "closed";
    await chrome.storage.session.set({[key]:view});
    return view;
  }
  chrome.runtime.onMessage.addListener((message,sender,reply) => {
    if (message?.type !== "xops:board-view" || sender.id !== chrome.runtime.id ||
        sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) ||
        !/^https:\/\/(?:x|twitter)\.com\//i.test(sender.url || "")) return;
    const key = keyFor(sender.tab.id);
    const {view} = message;
    let task;
    if (view === undefined) task = restore(key);
    else if (valid(view)) task = Promise.all([
      chrome.storage.session.set({[key]:view}),
      chrome.storage.local.set({[preference]:view})
    ]).then(() => view);
    else return;
    task.then(value => reply({ok:true,view:value}), () => reply({ok:false}));
    return true;
  });
  chrome.tabs.onRemoved.addListener(id => chrome.storage.session.remove(keyFor(id)).catch(()=>{}));
})();
