"use strict";

// Bind visibility to the sender's tab. Never accept a tab ID or post data from a page.
(() => {
  const keyFor = id => "xOpsBoardView." + id;
  chrome.runtime.onMessage.addListener((message,sender,reply) => {
    if (message?.type !== "xops:board-view" || sender.id !== chrome.runtime.id ||
        sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) ||
        !/^https:\/\/(?:x|twitter)\.com\//i.test(sender.url || "")) return;
    const key = keyFor(sender.tab.id);
    const {view} = message;
    let task;
    if (view === undefined) task = chrome.storage.session.get(key).then(data => data[key] || "closed");
    else if (view === "closed") task = chrome.storage.session.remove(key);
    else if (view === "open" || view === "minimized") task = chrome.storage.session.set({[key]:view});
    else return;
    task.then(value => reply({ok:true,view:value}), () => reply({ok:false}));
    return true;
  });
  chrome.tabs.onRemoved.addListener(id => chrome.storage.session.remove(keyFor(id)).catch(()=>{}));
})();
