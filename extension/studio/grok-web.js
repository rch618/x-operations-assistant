"use strict";

// Only a fresh, worker-owned Grok document can receive a single, user-requested prompt.
(async()=>{
  const start="https://x.com/i/grok";
  const instance=window.name;
  function ownedWindow() {
    if (window===window.top) return true;
    if (instance!==window.name || !/^xops-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(instance)) return false;
    try {return window.parent.location.origin===location.origin;} catch {return false;}
  }
  if (location.href!==start || !ownedWindow()) return;
  const send=(type,data={})=>chrome.runtime.sendMessage({type:"xops:comments:web-"+type,...data}).catch(()=>null);
  const task=await send("take",{instance:window.name});
  if (!task?.prompt || !Number.isInteger(task.count) || task.count<1 || task.count>20) return;
  const E=globalThis.XCommentEngine;
  const inChat=()=>location.origin==="https://x.com" && /^\/i\/grok(?:\/|$)/.test(location.pathname);
  function identity() {
    const profile=document.querySelector('a[data-testid="AppTabBar_Profile_Link"]')?.getAttribute("href")?.match(/^\/(\w{1,15})\/?$/)?.[1];
    const switcher=document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]')?.innerText.match(/(?:^|\s)@(\w{1,15})(?:\s|$)/)?.[1];
    const ids=[profile,switcher].filter(Boolean);
    return !ids.length?"unknown":ids.every(id=>id.toLowerCase()==="__XOPS_ACCOUNT__")?"target":"other";
  }
  const visible=node=>!!node?.isConnected && !!node.getClientRects().length && getComputedStyle(node).visibility!=="hidden" && !node.closest('[hidden],[aria-hidden="true"]');
  const main=()=>document.querySelector('main,[role="main"]');
  const editorText=node=>node instanceof HTMLTextAreaElement ? node.value : node.innerText;
  const normalize=text=>text.replace(/\s+/g," ").trim();
  const excluded='article,[role="dialog"],[aria-hidden=true],[data-testid="DMDrawer"],[data-testid^="tweetTextarea"],[data-testid="toolBar"],[data-testid^="tweetButton"],a[href]';
  const unsafe='[data-testid^="tweetButton"],[data-testid^="tweetTextarea"],[data-testid="DMDrawer"],[data-testid="attachments"]';
  function editor() {
    const root=main();
    if (!root) return null;
    const fields=Array.from(root.querySelectorAll('textarea,[contenteditable="true"]')).filter(node=>{
      if (!visible(node) || node.disabled || node.readOnly || node.closest(excluded)) return false;
      const hint=["placeholder","aria-label","data-placeholder","data-testid"].map(k=>node.getAttribute(k)||"").join(" ");
      return /grok|ask anything|ask a question|提问|问点什么|想问什么|询问|有什么问题|有什么想问|输入问题/i.test(hint)
        || !!node.closest('[data-testid*="grok" i]') || node.matches(".ProseMirror");
    });
    return fields.length===1 ? fields[0] : null;
  }
  // Require a uniquely identified chat send control next to the exact Grok input.
  function chatButton(node) {
    const form=node.closest("form");
    for (let box=node.parentElement;box && box!==main() && box!==document.body;box=box.parentElement) {
      if (box.querySelector(unsafe) || box.querySelectorAll('textarea,[contenteditable="true"]').length!==1) return null;
      const buttons=Array.from(box.querySelectorAll('button,[role="button"]')).filter(button=>{
        if (!visible(button) || button.closest(excluded) || button.hasAttribute("formaction") ||
            (button.form && button.form!==form)) return false;
        const label=(button.getAttribute("aria-label")||button.getAttribute("title")||button.innerText).trim();
        const test=button.getAttribute("data-testid")||"";
        if (/tweet|post|reply|publish|directmessage|dmSend|转帖|回复|发帖|发布/i.test(test+" "+label)) return false;
        return /^(?:send(?: message| to grok)?|ask grok|发送(?:消息|给\s*grok)?|提问|提交问题)$/i.test(label)
          || /^(?:grok[-_]?)?(?:send|submit)(?:[-_]?button)?$/i.test(test);
      });
      if (buttons.length) return buttons.length===1 ? buttons[0] : null;
      if (box===form) return null;
    }
    return null;
  }
  const enabled=button=>button && !button.disabled && button.getAttribute("aria-disabled")!=="true";
  function privacyToggle() {
    const matches=[];
    for (const node of main()?.querySelectorAll('button,[role="switch"],[role="button"]')||[]) {
      if (!visible(node) || !enabled(node) || node.closest(excluded) || node.hasAttribute("formaction") ||
          (node.form && node.type!=="button")) continue;
      const name=(node.getAttribute("aria-label")||node.title||node.innerText).trim();
      if (!/^(?:(?:turn (?:on|off)|enable|disable|start|exit) )?(?:(?:temporary|private|incognito) (?:chat|conversation|mode)|incognito)(?: (?:on|off))?$|^(?:开启|打开|启用|关闭|退出)?(?:临时|私密|隐私|无痕)(?:聊天|对话|模式)(?:已开启|已关闭)?$/i.test(name)) continue;
      const states=[node.getAttribute("aria-pressed"),node.getAttribute("aria-checked"),node.getAttribute("data-state")];
      const on=states.some(v=>/^(?:true|on|checked)$/.test(v)) || /^(?:关闭|退出|turn off |disable |exit )|(?:已开启| on)$/i.test(name);
      const off=states.some(v=>/^(?:false|off|unchecked)$/.test(v)) || /^(?:开启|打开|启用|turn on |enable |start )|(?:已关闭| off)$/i.test(name);
      if (on!==off) matches.push({node,on});
    }
    return matches.length===1?matches[0]:null;
  }
  const assistant='[data-message-author-role="assistant"],[data-testid="assistant-message"]';
  const answers='pre,.prose,[data-testid*="message" i],'+assistant+',p,div[dir="auto"]';
  const ignored='form,article,textarea,[contenteditable="true"],[aria-hidden="true"],[role="dialog"],[data-message-author-role="user"],[data-testid="user-message"],[data-testid="userMessage"],aside,nav';
  const prior=new WeakSet();
  const promptText=normalize(task.prompt);
  let phase="waiting",input,timeout,privacyTimer,settle,heartbeat,conversation;
  let toggled=false, published=[], lastSignature="", stableSince=0;
  function sameConversation() {
    if (!ownedWindow() || !inChat()) return false;
    const id=new URL(location.href).searchParams.get("conversation") || location.pathname.slice("/i/grok/".length);
    if (conversation && conversation!==id) return false;
    if (id) conversation=id;
    return true;
  }
  const observer=new MutationObserver(()=>{
    if (phase==="generating") {
      if (!sameConversation()) return finish("已离开本次 Grok 对话，停止读取。");
      // Continuous UI changes (e.g. a running thought timer) must not starve collection.
      if (!settle) settle=setTimeout(collect,230);
    } else if (phase==="waiting" || phase==="filled") prepare();
  });
  function finish(error,replies,noEditor=false) {
    if (phase==="done") return;
    phase="done";
    observer.disconnect();
    clearTimeout(timeout);clearTimeout(privacyTimer);clearTimeout(settle);clearInterval(heartbeat);
    task.prompt="";
    if (error) send("drop",{error,noEditor});
    else if (replies) send("return",{replies});
  }
  function valid(rows) {
    return rows && rows.length && !rows.some(text=>text==="评论正文" || promptText.includes(normalize(text)));
  }
  function readAnswer(root) {
    const fresh=node=>!prior.has(node) && visible(node) && !node.closest(ignored);
    const messages=Array.from(root.querySelectorAll(assistant)).filter(fresh);
    const scope=messages.at(-1)||root;
    const nodes=[...(scope===root?[]:[scope]),...scope.querySelectorAll(answers)];
    const rows=[], blocks=[];
    for (const node of nodes) {
      if (!fresh(node) || (scope===root && node.closest(assistant))) continue;
      if (!node.matches("pre") && (node.closest("pre") || node.querySelector("pre"))) continue;
      const raw=(node.querySelector("code")||node).textContent.trim();
      if (!raw || raw.length>48000 || promptText.includes(normalize(raw))) continue;
      if (/^(?:\x60{3}(?:json)?\s*)?\{/.test(raw)) {
        if (!raw.includes('"replies"') || (raw.startsWith("\x60\x60\x60") && !raw.endsWith("\x60\x60\x60"))) continue;
        const values=E.parse(raw);
        if (valid(values)) return {complete:values.slice(0,task.count)};
        continue;
      }
      // Plain markdown still exposes the closing fence. Never publish a trailing open fence.
      if (raw.includes("\x60\x60\x60")) {
        const fences=Array.from(raw.matchAll(/^[ \t]*\x60{3}(?:text|markdown)?[ \t]*\r?\n([\s\S]*?)^[ \t]*\x60{3}[ \t]*$/gim));
        for (const match of fences) rows.push(match[1].trim());
      } else if (node.matches("pre")) blocks.push(raw);
    }
    const streaming=!!root.querySelector('[aria-busy="true"],[data-is-streaming="true"],[data-state="streaming"]') ||
      Array.from(root.querySelectorAll('button,[role="button"]')).some(b=>visible(b) && /^(?:stop(?: generating| generation| response)?|停止(?:生成|回复|回答)?)$/i.test(b.getAttribute("aria-label")||b.title||""));
    // A rendered PRE can appear before its last token. The following block confirms its predecessor.
    const pending=blocks.pop();
    const verified=Array.from(new Set([...rows,...blocks].filter(text=>text.length<=2000 && text && valid([text]))));
    const all=verified.slice();
    if (!streaming && pending && pending.length<=2000 && valid([pending]) && !all.includes(pending)) all.push(pending);
    return {verified:verified.slice(0,task.count),all:all.slice(0,task.count),streaming};
  }
  let started;
  function waitForReplies() {
    clearTimeout(timeout);
    timeout=setTimeout(()=>collect(true),E.grokWaitMs(started));
  }
  function collect(expired=false) {
    settle=null;
    if (phase!=="generating") return;
    if (!sameConversation() || identity()==="other") return finish("Grok 页面或账号发生变化。");
    if (identity()!=="target" || !main()) {
      if (expired) finish("无法核对本次 Grok 对话，停止读取。");
      return;
    }
    const {complete,verified,all,streaming}=readAnswer(main());
    if (complete) return finish(null,complete);
    const signature=JSON.stringify([all,streaming]);
    if (signature!==lastSignature) {stableSince=performance.now();lastSignature=signature;}
    const quiet=performance.now()-stableSince;
    const final=!streaming && all.length===task.count && quiet>=1050;
    const ready=final?all:verified;
    if (published.some((text,index)=>ready[index]!==text)) {
      if (!expired && !final) {settle=setTimeout(collect,250);return;}
      return finish("Grok 候选在生成中发生变化，已停止读取。");
    }
    if (final || ready.length===task.count || expired) {
      if (ready.length) return finish(null,ready);
      return finish("Grok 未返回完整候选，请检查账号和额度。");
    }
    if (ready.length>published.length) {
      published=ready;
      waitForReplies();
      send("progress",{replies:ready});
    }
    if (all.length===task.count && !streaming) settle=setTimeout(collect,250);
  }
  async function submit(button) {
    phase="checking";
    const permit=await send("permit");
    if (phase!=="checking") return;
    if (!permit?.ok || task.sent || !ownedWindow() || (task.temporary && !privacyToggle()?.on) ||
        identity()!=="target" || location.href!==start || editor()!==input ||
        normalize(editorText(input))!==normalize(task.prompt) || chatButton(input)!==button || !enabled(button))
      return finish("页面已变化，未向 Grok 提交。");
    main().querySelectorAll(answers).forEach(node=>prior.add(node));
    phase="generating";
    started=Date.now();
    waitForReplies();
    // Keep this single MV3 request alive during long generations; no additional website calls.
    heartbeat=setInterval(async()=>{if (!(await send("alive"))?.ok) finish();},20000);
    task.sent=true;
    button.click();
    if (!settle) settle=setTimeout(collect,350);
  }
  function prepare() {
    if (!ownedWindow() || location.href!==start || identity()==="other") return finish("无法确认 @__XOPS_ACCOUNT__ 的 Grok 登录，未提交。");
    if (identity()!=="target") return;
    const node=editor();
    if (!node) return;
    if (node.closest("form")?.querySelector(unsafe)) return finish("当前区域不是独立的 Grok 提问框，未提交。");
    if (phase==="waiting") {
      if (editorText(node).trim() || node.querySelector("img,video")) return finish("Grok 输入框已有内容，已保留。");
      if (task.temporary) {
        const control=privacyToggle();
        if (!control?.on) {
          if (!privacyTimer) privacyTimer=setTimeout(()=>finish("无法确认 Grok 临时对话已开启，未提交。"),4200);
          if (control && !toggled) {toggled=true;control.node.click();}
          return;
        }
        clearTimeout(privacyTimer);
      }
      phase="filling";
      input=node;
      if (node instanceof HTMLTextAreaElement) {
        if (node.maxLength>0 && node.maxLength<task.prompt.length) return finish("指令超出 Grok 输入框上限。");
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(node,task.prompt);
        node.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:"insertText",data:task.prompt}));
      } else {
        node.focus({preventScroll:true});
        if (document.activeElement!==node || editorText(node).trim()) return finish("未能定位空白的 Grok 输入框。");
        document.execCommand("insertText",false,task.prompt);
      }
      phase="filled";
    }
    if (phase!=="filled" || task.sent) return;
    if (node!==input || normalize(editorText(node))!==normalize(task.prompt)) return finish("无法核对 Grok 提问内容，已停止。");
    const button=chatButton(node);
    if (enabled(button)) submit(button).catch(()=>finish("Grok 提问未完成，未自动重试。"));
  }
  const takeOver=event=>{if (event.isTrusted) finish("用户已接管 Grok 标签，已停止本次请求。");};
  document.addEventListener("pointerdown",takeOver,{capture:true,once:true});
  document.addEventListener("keydown",takeOver,{capture:true,once:true});
  window.addEventListener("pagehide",()=>finish("Grok 页面已离开。"),{once:true});
  observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,
    attributeFilter:["href","placeholder","contenteditable","aria-label","aria-disabled","disabled","data-testid","aria-pressed","aria-checked","aria-busy","data-state","data-is-streaming","title"]});
  timeout=setTimeout(()=>{
    const noEditor=window!==window.top && phase==="waiting" && !privacyTimer && !input &&
      ownedWindow() && location.href===start && identity()!=="other" && !editor();
    finish("未识别到可用的 Grok 提问框，请检查登录及网页权限。",null,noEditor);
  },window===window.top?17000:9500);
  prepare();
})();
