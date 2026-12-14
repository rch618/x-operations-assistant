"use strict";

// Only loaded by extension pages and the worker. Keep credentials out of
// content scripts, preference exports, sync storage and model prompts.
globalThis.XCommentKeys = (() => {
  const storageError = () => new Error("无法访问本机密钥存储，请检查浏览器存储空间后重试。");
  async function request(mode, action) {
    const db=await new Promise((resolve,reject)=>{
      const open=indexedDB.open("xops-comment-keys",1);
      open.onupgradeneeded=()=>open.result.createObjectStore("keys");
      open.onsuccess=()=>resolve(open.result);
      open.onerror=()=>reject(storageError());
    });
    try {
      return await new Promise((resolve,reject)=>{
        const tx=db.transaction("keys",mode);
        const result=action(tx.objectStore("keys"));
        tx.oncomplete=()=>resolve(result.result);
        tx.onabort=()=>reject(storageError());
      });
    } finally { db.close(); }
  }

  const legacy=async name=>(await chrome.storage.session.get(name))[name];
  const algorithm=(name,iv)=>({name:"AES-GCM",iv,additionalData:new TextEncoder().encode(name)});
  async function status(name) {
    if (await request("readonly",store=>store.count(name))) return "saved";
    return await legacy(name) ? "session" : "empty";
  }
  async function save(name,token) {
    // Blank saves retain an existing record. Upgrade an older session only on save.
    if (!token) {
      if (await request("readonly",store=>store.count(name))) return true;
      token=await legacy(name);
      if (!token) return false;
    }
    const key=await crypto.subtle.generateKey({name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const data=await crypto.subtle.encrypt(algorithm(name,iv),key,new TextEncoder().encode(token));
    // Each replacement commits its non-extractable key and ciphertext together.
    await request("readwrite",store=>store.put({key,iv,data},name));
    await chrome.storage.session.remove(name);
    return true;
  }
  async function read(name) {
    const entry=await request("readonly",store=>store.get(name));
    if (!entry) return legacy(name);
    try {
      const raw=await crypto.subtle.decrypt(algorithm(name,entry.iv),entry.key,entry.data);
      return new TextDecoder().decode(raw);
    } catch {
      throw Error("本机密钥无法解密，请在生成服务中重新填写并保存。");
    }
  }
  async function clear(name) {
    await chrome.storage.session.remove(name);
    await request("readwrite",store=>store.delete(name));
  }
  return {status,save,read,clear};
})();
