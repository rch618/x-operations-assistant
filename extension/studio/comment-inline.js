"use strict";

(() => {
  if (/^\/i\/grok(?:\/|$)/.test(location.pathname)) return;
  const E=XCommentEngine;
  const editSelector=[
    '[data-testid^="tweetTextarea_"][contenteditable="true"]','[data-testid^="tweetTextarea_"] [contenteditable="true"]',
    'textarea[data-testid^="tweetTextarea_"]','[data-testid^="tweetTextarea_"] textarea',
    '[role="dialog"] [role="textbox"][contenteditable="true"]','[role="dialog"] [role="textbox"][contenteditable="plaintext-only"]'
  ].join(",");
  const shellOf=editor=>editor.closest('[role="dialog"],[aria-modal="true"],[data-testid="sheetDialog"]') ||
    (/^\/compose\/(?:post|tweet)\/?$/.test(location.pathname)?editor.closest("main"):null);
  const submitSelector='[data-testid="tweetButton"],[data-testid="tweetButtonInline"]';
  function connected() {
    try {return !!chrome.runtime?.id;}catch{return false;}
  }
  const expired="扩展已重载，请先保存未完成的内容，再刷新此 X 页面。";
  const msg=async(type,data={})=>{
    if(!connected())throw Error(expired);
    try{return await chrome.runtime.sendMessage({type:"xops:comments:"+type,...data});}
    catch(e){if(!connected()||/context invalidated/i.test(e.message))throw Error(expired);throw e;}
  };
  const clips=new Map();
  const pendingFills=new WeakSet();
  let selected=null, active, cfg, timer;
  const statusId=()=>location.pathname.match(/^\/\w{1,15}\/status\/(\d+)(?:\/|$)/)?.[1];
  const visible=el=>!!el?.isConnected && !!el.getClientRects().length && getComputedStyle(el).visibility!=="hidden";
  function account(passive=false) {
    return (passive ? XOpsAccount.current() : XOpsAccount.read()) === "__XOPS_ACCOUNT__" &&
      !/^\/(?:messages|settings|login|account|compose\/articles|i\/(?:messages|chat|flow|oauth2))(?:\/|$)/i.test(location.pathname);
  }
  // The outer post and the quoted card can both contain a user, a timestamp and tweetText.
  const quoteSelector='[data-testid="quoteTweet"],[data-testid="quotedTweet"],[data-testid="card.wrapper"],blockquote,article[data-testid="tweet"] article[data-testid="tweet"]';
  function inQuote(node,scope) {
    const quote=node.closest(quoteSelector);
    if (quote && scope.contains(quote)) return true;
    // In X reply dialogs a translated quote can be a button with its own author and timestamp.
    const button=node.closest('button,[role="button"]');
    if (button && scope.contains(button) && button.querySelector('[data-testid="User-Name"]') &&
        button.querySelector('[data-testid="tweetText"]')) {
      const outer=button.closest('article[data-testid="tweet"]')||scope;
      const heading=outer.querySelector('[data-testid="User-Name"],[data-testid="tweetText"]');
      const marker=button.previousElementSibling?.textContent?.trim();
      if (heading && !button.contains(heading) && (heading.compareDocumentPosition(button)&Node.DOCUMENT_POSITION_FOLLOWING) &&
          (button.querySelector("time") || /^(?:引用|引用帖|Quote|Quoted post)$/i.test(marker))) return true;
    }
    const card=node.closest('div[role="link"]');
    if (!card || !scope.contains(card)) return false;
    // Some compact dialogs wrap the whole source in a link. Only a nested card is a quote.
    if (card.parentElement.closest('article[data-testid="tweet"]')) return true;
    const first=scope.querySelector('[data-testid="User-Name"],[data-testid="tweetText"]');
    return !!first && !card.contains(first) && !!(first.compareDocumentPosition(card)&Node.DOCUMENT_POSITION_FOLLOWING);
  }
  function read(node) {
    node=node?.closest('article[data-testid="tweet"]')||node;
    if (!node || node.closest('[hidden],[aria-hidden=true],[data-testid="DMDrawer"]') ||
        node.querySelector('[data-testid="icon-lock"]')) return;
    const primary=selector=>Array.from(node.querySelectorAll(selector)).find(el=>!inQuote(el,node));
    const link=primary('a[href*="/status/"] time')?.closest("a");
    const parts=link?.getAttribute("href")?.match(/^\/(\w{1,15})\/status\/(\d+)\/?$/);
    if (!parts) return;
    const article=primary('[data-testid="twitterArticleReadView"]');
    const headline=article?.querySelector('[data-testid="twitter-article-title"]')?.innerText.trim();
    const body=article?.querySelector('[data-testid="twitterArticleRichTextView"]')?.innerText.trim();
    const text=(headline ? [headline,body].filter(Boolean).join("\n\n") :
      primary('[data-testid="tweetText"]')?.innerText.trim())?.slice(0,8000);
    if (text) return {text,headline,author:parts[1],id:parts[2],url:"https://x.com/"+parts[1]+"/status/"+parts[2]};
  }
  const current=()=>{
    const id=statusId();
    if(!id) return;
    for (const link of document.querySelectorAll('article a[href$="/status/'+id+'"] time')) {
      const post=read(link.closest("article"));
      if (post?.id===id) return post;
    }
  };
  document.addEventListener("click",ev=>{
    if (!ev.isTrusted || !cfg?.enabled) return;
    const reply=ev.target.closest?.('[data-testid="reply"]');
    if (!reply || !account()) return;
    const post=read(reply.closest("article")), root=current();
    selected=post?{post:{...post,parent:root?.id!==post.id?root?.text:""},time:Date.now()}:null;
  },true);
  function resolve(editor, bound) {
    const dialog=shellOf(editor);
    if (!dialog) return current();
    if (dialog.querySelector('[data-testid="icon-lock"],[data-testid="DMDrawer"]')) return;
    // Compact reply dialogs often have no article node, timestamp link or status ID.
    const before=node=>visible(node) && !editor.contains(node) && !node.closest('[aria-hidden="true"],[hidden]') &&
      !!(node.compareDocumentPosition(editor)&Node.DOCUMENT_POSITION_FOLLOWING) && !inQuote(node,dialog);
    const texts=Array.from(dialog.querySelectorAll('[data-testid="tweetText"]')).filter(before);
    const prev=bound || (selected && Date.now()-selected.time<12000?selected.post:null);
    const label=[editor.getAttribute("aria-label"),editor.getAttribute("placeholder"),editor.getAttribute("data-placeholder")].join(" ");
    const target=/^(?:回复(?:给)?|回覆|正在回复|replying to)\s*@(\w{1,15})\b/i;
    const recipient=Array.from(dialog.querySelectorAll('button,[role="button"],a[href^="/"]'))
      .filter(node=>before(node) && !node.closest('[data-testid="tweetText"]'))
      .map(node=>node.innerText.trim().match(target)?.[1] || node.parentElement?.innerText.trim().match(target)?.[1]).find(Boolean);
    const action=dialog.querySelector(submitSelector)?.textContent.trim();
    const reply=!!recipient || /回复|回覆|reply/i.test(label) || /^(回复|回覆|reply)$/i.test(action||"");
    const source=texts.length===1 ? texts[0] : null;
    const echo=source?.innerText.trim().slice(0,8000);
    const article=source?.closest("article");
    const post=article && dialog.contains(article) && read(article);
    if (!reply && !(post && prev?.id===post.id)) return;
    if (post && post.text===echo) return prev?.id===post.id ? {...post,parent:prev.parent}:post;
    const name=Array.from(dialog.querySelectorAll('[data-testid="User-Name"]')).find(before);
    const author=name?.querySelector('a[href]')?.getAttribute("href")?.match(/^\/(\w{1,15})\/?$/)?.[1] ||
      name?.innerText.match(/@(\w{1,15})\b/)?.[1] || recipient;
    const matchesAuthor=author && prev?.author?.toLowerCase()===author.toLowerCase();
    if (prev?.text && echo===prev.text && (!author || matchesAuthor)) return prev;
    if (echo && author) return {text:echo,author,url:"",id:""};
    // Unmarked quote cards need a trusted click and a unique match to the original body.
    if (texts.length>1 && prev?.id && prev.text && matchesAuthor &&
        texts.filter(node=>node.innerText.trim()===prev.text).length===1) return prev;
    // X shows only the cover and excerpt of an Article in the reply dialog.
    if (!texts.length && author) {
      const covers=Array.from(dialog.querySelectorAll('article[data-testid="tweet"]')).filter(node=>
        before(node) && node.querySelector('[data-testid="article-cover-image"]'));
      if (covers.length===1) {
        const source=prev?.headline ? prev : current();
        const title=source?.headline?.replace(/\s+/g," ");
        if (title && source.author.toLowerCase()===author.toLowerCase() &&
            covers[0].innerText.replace(/\s+/g," ").includes(title)) return source;
      }
    }
    // Keep the entry discoverable without guessing which post to send to a model.
    return {unresolved:true,author:author||"",text:"",url:""};
  }
  const samePost=(left,right)=>!!left && left.url===right.url && left.text===right.text && left.author===right.author &&
    left.unresolved===right.unresolved;
  function submitFor(editor) {
    const shell=shellOf(editor);
    for(let parent=editor.parentElement;parent && parent!==document.body;parent=parent.parentElement) {
      const buttons=Array.from(parent.querySelectorAll(submitSelector)).filter(visible);
      if (buttons.length>1 || Array.from(parent.querySelectorAll(editSelector)).filter(visible).length>1) return;
      if (buttons.length===1) return buttons[0];
      if (parent===shell || (!shell && parent.matches("main"))) break;
    }
    if (!shell) return;
    const buttons=Array.from(shell.querySelectorAll('button,[role="button"]')).filter(node=>
      visible(node) && !node.closest('article,[data-testid="tweetText"]') && /^(回复|回覆|reply)$/i.test(node.textContent.trim()));
    if (buttons.length===1) return buttons[0];
  }
  // The native submit button can be nested in a vertical, single-child wrapper.
  function insertionPoint(submit) {
    let anchor=submit;
    for (let row=submit.parentElement;row;row=row.parentElement) {
      const style=getComputedStyle(row);
      if (style.display.includes("flex") && style.flexDirection.startsWith("row")) return anchor;
      if (row.childElementCount!==1 || row.matches('[data-testid="toolBar"],[role="dialog"],main,form,footer')) break;
      anchor=row;
    }
    return submit;
  }
  const styles = [
    ":host{all:initial;display:inline-flex;align-items:center;align-self:center;flex:none;position:relative;z-index:3;margin-inline:4px;color-scheme:light}",
    "*{box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei UI',sans-serif}",
    "[hidden]{display:none!important}",
    ".panel[aria-busy=true] .list:before{content:'';display:block;height:4px;background:linear-gradient(90deg,#d8eeff,#2793d7,#5edbb8,#d8eeff);background-size:210%;border-radius:4px;margin:10px 9px;animation:loading 1.8s ease-in-out infinite}@keyframes loading{to{background-position:210%}}@media(prefers-reduced-motion:reduce){.panel[aria-busy=true] .list:before{animation:none}}",
    "button{cursor:pointer;line-height:1.5;color:inherit;background:transparent;border:0;font-size:13px;font-weight:600;padding:7px 10px;border-radius:10px}",
    ".idea:focus-visible{outline:2px solid #1d9bf0;outline-offset:-2px}",
    "button:disabled{opacity:.5;cursor:default}button:focus-visible,textarea:focus-visible{outline:2px solid #1d9bf0;outline-offset:-2px}",
    ".open{display:inline-flex;align-items:center;gap:5px;border:1px solid #8494a75c;padding:6px 12px;min-height:32px;white-space:nowrap;border-radius:22px;color:#14202a;background:#fff}",
    ".open{white-space:nowrap}@media(max-width:540px){.open{padding:4px 7px;font-size:12px}}",
    ".open b,.open svg{color:#148bd2;font-size:14px}.open{min-height:35px;font-size:13px;gap:4px;padding:6px 13px}.open:hover{background:#e7f4ff}",
    "svg{pointer-events:none;flex:none}.head svg{vertical-align:-3px;font-size:16px}.head .tool-icon{margin-inline-end:4px}",
    ".panel{position:fixed;inset:auto;margin:0;box-sizing:border-box;pointer-events:auto;z-index:2147483646;width:min(300px,calc(100vw - 16px));max-height:min(480px,calc(100dvh - 18px));overflow:auto;overscroll-behavior:contain;background:#fff;color:#15202b;border:1px solid #cfdce5;border-radius:12px;box-shadow:0 10px 36px #00193436;font-size:13px;padding:5px;scrollbar-width:thin;line-height:1.45;text-align:left}",
    ".review{width:min(375px,calc(100vw - 16px))}.head,.row{display:flex;align-items:center;gap:4px;flex-wrap:wrap}",
    ".head{justify-content:space-between;color:#536471;font-size:12px;font-weight:650;padding:3px 7px 6px}.head button{padding:3px 6px;font-size:12px;color:#1975b5}",
    ".choice{display:block;text-align:left;width:100%;padding:7px 8px;background:#fff;border:1px solid transparent;border-radius:7px;overflow-wrap:anywhere;white-space:pre-wrap;font-weight:400}",
    ".choice small{display:block;font-size:12px;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;color:#536471}",
    ".choice:hover,.choice:focus-visible,.choice[aria-pressed=true]{background:#eff8ff;border-color:#81c5ff}.choice strong{font-weight:650}",
    ".list{max-height:188px;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}.review .choice{border-bottom-color:#e6ebef}",
    ".note{font-size:12px;color:#516779;padding:6px 8px;overflow-wrap:anywhere}.row button{font-size:12px;padding:7px 8px;color:#126aa6}.row button:hover{background:#edf5fb}",
    ".idea{width:calc(100% - 12px);margin:4px 6px;padding:8px 9px;border:1px solid #b9c8d4;border-radius:8px;background:#fff;color:#132438;font-size:13px}",
    "textarea{display:block;resize:vertical;min-height:72px;width:calc(100% - 12px);border:1px solid #b9c8d4;color:#132438;border-radius:8px;background:#fff;margin:5px 6px;padding:9px;line-height:1.55;font-size:14px}",
    ".row button.primary{background:#1274ba;color:white;border-radius:22px}.row button.primary:hover{background:#09578e}.row{padding:3px}",
    ".panel.templates{width:min(320px,calc(100vw - 24px));border-radius:9px;padding:4px;border-color:#cfd9de;background:#fff;box-shadow:0 10px 30px #0f14192e;line-height:1.35}",
    ".templates .head{padding:5px 8px 6px;font-weight:700;gap:2px;flex-wrap:nowrap}.templates .head span{margin-right:auto}.templates .head button{display:inline-flex;align-items:center;justify-content:center;color:#536471;padding:3px 5px;font-weight:500;gap:4px}.templates .head button:hover{background:#e9f4fd;color:#087dbb}.templates .head svg{margin:0;font-size:14px}",
    ".templates .choice{color:#0f1419;line-height:1.35;padding:9px 10px;border:0;border-radius:6px}.templates .choice small{margin-top:3px}.templates .choice strong{font-weight:700}.templates .choice:hover{background:#f7f9f9}.templates .choice[aria-pressed=true],.templates .choice:focus-visible{background:#eff7fd;box-shadow:inset 0 0 0 1px #9ed1f9}",
    ".panel.quick{width:min(392px,calc(100vw - 24px));padding:9px}.quick .list{display:grid;gap:7px;max-height:min(344px,52vh);counter-reset:option}.quick .choice{font-size:14px;line-height:1.45;border:1px solid #dde6ed;display:flex;align-items:flex-start;gap:9px;white-space:pre-wrap;overflow-wrap:anywhere}.quick .choice:hover{border-color:#91c8ec}.quick .choice:before{counter-increment:option;content:counter(option);font-size:11px;font-weight:650;text-align:center;border-radius:50%;width:19px;line-height:19px;flex:none;background:#157dc2;color:white}.quick .note{padding:4px 7px 7px}.quick .row{padding:2px}",
    "@media(max-width:520px){.open{padding:5px 8px;font-size:12px}}"
  ].join("");
  function element(tag,text="",cls=""){
    const e=document.createElement(tag);e.textContent=text;e.className=cls;return e;
  }
  function button(text,handler,cls=""){
    const b=element("button",text,cls);
    b.type="button";
    b.onclick=async event=>{
      event.stopPropagation();event.preventDefault();
      if(!event.isTrusted)return;
      const state=active;
      try {
        if(state && !connected() && !state.expired)return showExpired(state);
        await handler(event);
      }catch(e){
        if(!state||state!==active)return;
        if(!connected()||/context invalidated/i.test(e.message))return showExpired(state);
        const note=element("div","操作失败，请重新打开评论模板。","note");
        note.setAttribute("role","alert");
        state.panel.prepend(note);position();
      }
    };
    return b;
  }
  function showExpired(state) {
    if(active!==state||state.expired)return;
    state.expired=true;
    state.runId=null;
    state.handle.lastChild.data="AI 生成";
    state.panel.removeAttribute("aria-busy");
    const note=element("div",expired,"note");
    note.setAttribute("role","alert");
    const row=element("div","","row");
    const occupied=()=>Array.from(document.querySelectorAll(editSelector)).some(el=>
      (el.value||el.innerText||"").trim()||el.querySelector("img,video"))||document.querySelector('[data-testid="attachments"]');
    const reload=button("刷新此页",()=>{
      if(occupied()){note.textContent="当前有未完成的内容，请保存后手动刷新。";return;}
      location.reload();
    },"primary");
    if(!occupied()&&!state.form.idea)row.append(reload);
    row.append(button("关闭",()=>dismiss()));
    state.panel.replaceChildren(note,row);position();
  }
  function dismiss(focus=false){
    if(!active)return;
    const old=active;
    active=null;
    old.grokFrame?.remove();
    if(old.runId)msg("cancel",{id:old.runId}).catch(()=>{});
    delete old.host.dataset.xopsCandidates;
    delete old.host.dataset.xopsGeneration;
    delete old.host.dataset.xopsExpanded;
    if (old.panel.popover && old.panel.matches(":popover-open")) old.panel.hidePopover();
    old.panel.remove();
    old.handle.lastChild.data="AI 生成";
    old.handle.setAttribute("aria-expanded","false");
    if(focus&&old.handle.isConnected)old.handle.focus();
  }
  function position() {
    if (!active) return;
    const {panel,handle}=active;
    const r=handle.getBoundingClientRect();
    const review=panel.classList.contains("review");
    const width=panel.offsetWidth;
    const dialog=shellOf(active.editor)?.getBoundingClientRect();
    const edge=dialog && dialog.width<innerWidth-100?dialog:r;
    const rightFree=innerWidth-edge.right;
    const beside=review && Math.max(rightFree,edge.left)>=width+20;
    const left=beside ? rightFree>=edge.left-1 ? edge.right+8 : edge.left-width-8 : r.right-width;
    panel.style.left=Math.max(8,Math.min(innerWidth-width-8,left))+"px";
    // Keep the side panel anchored to the dialog while replies stream or the post scrolls.
    if (beside && edge===dialog) {
      const top=Math.max(0,Math.min(dialog.top,innerHeight-128));
      panel.style.maxHeight=Math.min(480,innerHeight-top-8)+"px";
      panel.style.top=top+"px";
      return;
    }
    const below=innerHeight-r.bottom-20, above=r.top-20;
    if (!review && below>=230) panel.style.maxHeight=Math.min(480,below)+"px";
    else panel.style.removeProperty("max-height");
    const height=panel.offsetHeight;
    const top=beside ? r.bottom-height*.65 : height<=below || below>=above ? r.bottom+8 : r.top-height-8;
    panel.style.top=Math.max(8,Math.min(innerHeight-height-8,top))+"px";
  }
  function valid(state){
    const post=resolve(state.editor,state.form);
    return active===state && cfg.enabled && account() && visible(state.editor) &&
      samePost(post,state.form);
  }
  async function openPanel(state,panel) {
    const result=await msg("studio",{panel}).catch(()=>({error:"请刷新页面后重试。"}));
    if (!result?.error || active!==state) return;
    let note=state.panel.querySelector(".popup-hint");
    if (!note) {
      note=element("div","","note popup-hint");
      state.panel.querySelector(".head").after(note);
    }
    note.textContent=result.error;
    position();
  }
  function header(state,title,back) {
    const row=element("div","","head");
    const manage=button(back?"换模板":"管理模板",()=>back?menu(state):openPanel(state,"ai"));
    const icons=globalThis.XOpsIcons;
    if(icons)manage.prepend(icons.make(back?"undo":"settings","tool-icon"));
    if(!back && icons){
      manage.replaceChildren(icons.make("settings"));manage.title="管理模板";manage.setAttribute("aria-label",manage.title);
    }
    row.append(element("span",title),manage);
    const close=button("",()=>dismiss(true));
    close.append(icons?.make("close") ?? "✕");
    close.setAttribute("aria-label","关闭");row.append(close);
    state.panel.replaceChildren(row);
  }
  function ideaField(form) {
    const field=element("input","","idea");
    field.placeholder="我的想法（可选，例如追问制作成本）";
    field.maxLength=240;
    field.setAttribute("aria-label","我的想法");
    field.value=form.idea||"";
    field.oninput=()=>{form.idea=field.value.trim();};
    return field;
  }
  const lastTemplateKey="xOpsLastInlineTemplate";
  let lastTemplate;
  function menu(state){
    if(!valid(state))return dismiss();
    if(!connected())return showExpired(state);
    if (state.runId) msg("cancel",{id:state.runId}).catch(()=>{});
    state.grokFrame?.remove();
    state.runId=null;
    state.handle.lastChild.data="AI 生成";
    delete state.host.dataset.xopsCandidates;
    delete state.host.dataset.xopsGeneration;
    state.panel.className="panel templates";
    state.panel.removeAttribute("aria-busy");
    state.panel.scrollTop=0;
    header(state,"评论模板",false);
    if(E.providers.agy && globalThis.XOpsAgyPicker) {
      const cli=button("CLI",()=>{
        if(!valid(state))return dismiss();
        header(state,"Antigravity CLI",true);
        const picker=XOpsAgyPicker(cfg,zh=>zh);
        const prompt=element("div","仅发送文字给 Google。选择模板后使用账号额度生成候选。","note");
        const save=button("保存并使用",async()=>{
          if(!valid(state))return dismiss();
          const settings=await E.read();
          const next=E.config({...settings,provider:"agy",baseUrl:"",...picker.settings()});
          await chrome.storage.local.set({[E.key]:next});
          if(valid(state)){cfg=next;menu(state);}
        },"primary");
        state.panel.append(prompt,picker.root,save);
        position();
        picker.refresh().then(()=>{if(valid(state))position();});
      });
      cli.title="Antigravity CLI · 模型与思考强度";
      cli.setAttribute("aria-label",cli.title);
      state.panel.querySelector(".head").append(cli);
    }
    if (state.form.unresolved) {
      const row=element("div","","row");
      row.append(button("打开回复审核",()=>openPanel(state,"reply"),"primary"));
      state.panel.append(element("div","未能确认唯一原帖。请在回复审核里粘贴原文。","note"),row);
      position();return;
    }
    const local=E.providers[cfg.provider].local;
    if (cfg.provider==="xgrok" || local) {
      const idea=ideaField(state.form);
      idea.hidden=!state.form.idea;
      const toggle=button((cfg.provider==="agy"?"AGY":local?"本机":"Grok")+" · "+cfg.count+" 条",()=>{
        idea.hidden=!idea.hidden;
        toggle.setAttribute("aria-expanded",String(!idea.hidden));
        if(!idea.hidden) idea.focus({preventScroll:true});
        position();
      });
      toggle.title="点此补充想法。选模板即将原帖、上文和想法交给"+(local?"本机服务":" X Grok")+"。";
      toggle.setAttribute("aria-label","补充我的想法");
      toggle.setAttribute("aria-expanded",String(!idea.hidden));
      if (globalThis.XOpsIcons) toggle.append(XOpsIcons.make("edit"));
      state.panel.querySelector(".head").append(toggle);
      if (E.providers[cfg.provider].cli) {
        state.panel.append(element("div",(cfg.model||"跟随 CLI")+" · 选模板将文字交给 Google 生成","note"));
      } else if (local) {
        const endpoint=cfg.baseUrl||E.providers[cfg.provider].url;
        const notice=element("div","选模板即发送给 "+endpoint.replace(/^http:\/\//,"")+"，代理可能计费。","note");
        state.panel.append(notice);
      }
      state.panel.append(idea);
    }
    const selected=cfg.templates.some(t=>t.id===lastTemplate)?lastTemplate:cfg.selected;
    for (const template of cfg.templates){
      const pick=button("",()=>{
        if (!valid(state)) return dismiss();
        lastTemplate=template.id;
        review(state,template);
        void Promise.resolve().then(()=>chrome.storage.local.set({[lastTemplateKey]:lastTemplate})).catch(()=>{
          if(!connected())showExpired(state);
        });
      },"choice");
      const hint=E.renderTemplate(template,cfg.count).replace(/\s+/g," ").trim().slice(0,72);
      pick.append(element("strong",template.name),element("small",hint));
      pick.setAttribute("aria-pressed",String(template.id===selected));
      pick.title=template.prompt;state.panel.append(pick);
    }
    position();
  }
  function review(state,template){
    if(!valid(state))return dismiss();
    const {form,panel,editor}=state, settings=cfg, provider=E.providers[cfg.provider];
    panel.className="panel review";
    header(state,template.name+" · @"+form.author,true);
    const info=element("div",provider.name+" · "+settings.count+" 条"+(form.parent?" · 已关联原帖":""),"note");
    const idea=ideaField(form);
    const webMode=settings.provider==="xgrok";
    const direct=webMode || !!provider.local;
    panel.classList.toggle("quick",direct);
    panel.scrollTop=0;
    const list=element("div","","list");
    const editing=element("textarea");
    editing.placeholder="选择候选后在此审核、修改";editing.maxLength=2000;
    editing.setAttribute("aria-label","待审回复");
    const status=element("div","只有确认后才填入，不会发送。","note");
    status.setAttribute("role","status");
    const actions=element("div","","row"), tools=element("div","","row");
    let rows=[],offset=0;
    function fillDraft(){
      if (!valid(state)) return dismiss();
      if (pendingFills.has(editor)) return true;
      const text=editing.value.trim();
      if (!text) return false;
      const draft=()=>editor instanceof HTMLTextAreaElement ? editor.value : editor.innerText;
      const occupied=()=>draft().trim() || editor.querySelector("img,video") || shellOf(editor)?.querySelector('[data-testid="attachments"]');
      if (occupied()) {
        status.textContent="X 回复框已有内容，已保留。可以先保存待审。";return false;
      }
      pendingFills.add(editor);
      const normalize=value=>value.trim().replace(/\s+/g," ");
      const verify=()=>{
        pendingFills.delete(editor);
        if (!valid(state)) return;
        if (normalize(draft())===normalize(text)) return dismiss();
        status.textContent="未能确认填入结果，请核对 X 回复框。不会重复填入。";
        editing.hidden=actions.hidden=false;
        editFirst.hidden=true;
        sync();position();
      };
      try {
        editor.focus({preventScroll:true});
        if (!valid(state) || document.activeElement!==editor || occupied()) {
          pendingFills.delete(editor);
          return false;
        }
        // Draft owns its DOM. Feed its paste handler once, without touching the system
        // clipboard or following a delayed update with a second insertText operation.
        const managed=editor.closest('.DraftEditor-root,.public-DraftEditor-content,[data-lexical-editor="true"]') ||
          editor.querySelector('[data-contents="true"],[data-block="true"],[data-offset-key]');
        if (managed) {
          const data=new DataTransfer();
          data.setData("text/plain",text);
          editor.dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true,composed:true}));
          setTimeout(verify,350);
        } else {
          document.execCommand("insertText",false,text);
          verify();
        }
      } catch { verify(); }
      return true;
    }
    const fill=button("确认并填入",fillDraft,"primary");
    const save=button("保存待审",async()=>{
      if (!valid(state))return dismiss();
      save.disabled=true;
      try {
        const result=await msg("save",{form:{...form,reply:editing.value},options:rows.length?rows:[editing.value]});
        status.textContent=result?.saved?"已存入本机「回复审核」，未填入或发送。":result?.error||"保存未完成。";
      }catch{status.textContent="扩展已更新，请刷新页面。";}finally{save.disabled=!editing.value.trim();}
    });
    const sync=()=>{fill.disabled=save.disabled=!editing.value.trim()||!!state.runId;};
    editing.oninput=()=>{sync();status.textContent="已修改，待本人确认。";};
    const render=(values,partial=false)=>{
      state.host.dataset.xopsGeneration=partial?"loading":"ready";
      rows=values;list.replaceChildren();editing.value="";
      state.host.dataset.xopsCandidates=String(rows.length);
      for (const text of rows) {
        const pick=button(text,()=>{
          if (pendingFills.has(editor)) return;
          for(const entry of list.children)entry.setAttribute("aria-pressed",String(entry===pick));
          editing.value=text;
          sync();
          if (direct && settings.quickFill && editing.hidden) {
            if (fillDraft() || active!==state) return;
          } else status.textContent="待本人确认。仅填入，发送由你操作。";
          if (direct) {
            editing.hidden=actions.hidden=false;
            editFirst.hidden=true;
            position();
          }
          editing.focus({preventScroll:true});
        },"choice");
        pick.disabled=partial && !settings.quickFill;
        list.append(pick);
      }
      info.textContent=rows.length+" 条候选 · "+(cfg.provider==="offline"?"本地规则，非模型生成":provider.name);
      sync();position();
    };
    state.background=()=>{
      status.textContent="原帖内加载失败，正在后台打开 Grok。候选会显示在这里。";
      position();
    };
    state.progress=values=>{
      if (values.length<=rows.length) return;
      render(values,true);
      status.textContent="已生成 "+values.length+" / "+settings.count+" 条，仍在接收…";
    };
    async function copyTask(openGrok) {
      if (!valid(state))return dismiss();
      try { await navigator.clipboard.writeText(E.manualPrompt(form,template,settings.count,settings.language)); }
      catch {status.textContent="复制失败，请检查浏览器权限。";return;}
      status.textContent="指令已复制。请粘贴到智能体，拿到结果后点「导入」。";
      if (openGrok) {
        const result=await msg("grok").catch(()=>null);
        status.textContent=result?.ok ? "请在 Grok 粘贴指令并自行发送，复制结果后回这里点「导入」。" : "指令已复制。请手动打开 Grok。";
      }
    }
    const copy=button("复制指令",()=>copyTask(false));
    const paste=button("导入",()=>{
      const box=element("textarea");box.placeholder='粘贴 {"replies":["候选一","候选二"]}';box.maxLength=48000;
      const apply=button("载入候选",()=>{
        const values=E.parse(box.value);
        if(!values){status.textContent="需要含 1–20 条回复的 JSON 或逐条代码块。";return;}
        box.remove();apply.remove();paste.disabled=false;render(values);info.textContent=values.length+" 条导入候选 · 待审";
        status.textContent="已导入，请逐条核对。";
      });
      paste.disabled=true;tools.after(box);box.after(apply);box.focus();position();
    });
    const run=button(direct?"重新生成":provider.url?"确认交给 "+provider.name+" 生成":"换一组",request,direct?"primary":"");
    const idleTitle=run.textContent;
    async function request() {
      if (!valid(state))return dismiss();
      if (state.runId) {
        msg("cancel",{id:state.runId}).catch(()=>{});
        state.grokFrame?.remove();
        state.runId=null;state.host.dataset.xopsGeneration="cancelled";
        if (rows.length) render(rows);
        status.textContent=webMode?"已停止接收。已提交的提问可能仍计入 Grok 额度。":"已取消生成。";
        busy(false);return;
      }
      if (!webMode && !provider.url && !provider.cli){offset=(offset+3)%20;render(E.ideas(form,template,settings.count,offset));return;}
      if (editing.value.trim()) {status.textContent="请先保存或清空正在编辑的候选。";return;}
      const id=state.runId=crypto.randomUUID();
      state.host.dataset.xopsGeneration="loading";
      delete state.host.dataset.xopsCandidates;
      rows=[];
      busy(true);
      list.replaceChildren();
      status.textContent=webMode?"Grok 正在生成候选…":"正在生成…";
      try {
        const result=await msg(webMode?"web-open":"generate",{id,provider:settings.provider,model:settings.model,effort:settings.effort,baseUrl:settings.baseUrl,template:template.id,form});
        if (!valid(state)||state.runId!==id)return;
        const values=E.parse(result);
        if (!values) throw Error(result?.error||"未能识别生成结果，请检查服务设置。");
        render(values);
        const note=direct && settings.quickFill?"点候选填入空白回复框，不会发送。":"选一条核对或修改。最终发送由你操作。";
        status.textContent=values.length<settings.count?"已收到 "+values.length+" / "+settings.count+" 条。"+note:note;
      } catch(e) {
        if (state.runId!==id || !valid(state)) return;
        if(!connected()||e.message===expired)return showExpired(state);
        if (rows.length) render(rows);
        state.host.dataset.xopsGeneration="error";
        status.textContent=e.message;
      } finally {
        if (state.runId===id) {state.grokFrame?.remove();state.runId=null;busy(false);}
      }
    }
    function busy(loading) {
      idea.disabled=editing.disabled=paste.disabled=loading;
      run.textContent=loading?"取消生成":idleTitle;
      panel.setAttribute("aria-busy",String(loading));
      if (direct) {
        state.handle.lastChild.data=loading?"生成中":"AI 生成";
        editing.hidden=actions.hidden=true;
        editFirst.hidden=loading || !rows.length || !settings.quickFill;
      }
      sync();position();
    }
    actions.append(save,button("回复审核",()=>openPanel(state,"reply")),fill);
    if (settings.provider==="manual") tools.append(button("复制并打开 Grok",()=>copyTask(true),"primary"));
    const editFirst=button("先编辑",()=>{
      editing.hidden=actions.hidden=false;
      editFirst.hidden=true;
      status.textContent="选一条核对、修改或保存待审。";
      position();
    });
    if (direct) tools.append(editFirst);
    else tools.append(copy,paste);
    if (direct || provider.url || (settings.provider==="offline" && E.defaults.some(t=>t.id===template.id)))tools.prepend(run);
    panel.append(info);
    if (settings.provider!=="offline" && !direct) panel.append(idea);
    if(direct) panel.append(list,status,tools,editing,actions);
    else panel.append(tools,list,editing,status,actions);
    sync();
    if (direct) request();
    else if(settings.provider==="offline" && E.defaults.some(t=>t.id===template.id))render(E.ideas(form,template,settings.count));
    else if (provider.url) status.textContent="将把原帖、上文、想法和模板交给 "+provider.name+"，可能计费。未确认前不会调用。";
    else status.textContent="复制含原帖的指令，手动交给 Grok 或智能体，再导入候选。";
    position();
  }
  function attach(editor,submit,post){
    const host=document.createElement("span");
    host.dataset.xopsComments="true";
    host.style.pointerEvents="auto";
    const shadow=host.attachShadow({mode:"closed"});
    const panel=element("div","","panel");
    panel.setAttribute("role","region"); panel.setAttribute("aria-label","评论助手");
    // X clips fixed descendants of transformed reply and timeline containers.
    if (typeof panel.showPopover==="function") panel.popover="manual";
    const show=()=>{
      if(active?.editor===editor)return dismiss();
      dismiss();
      const state={editor,host,handle,panel,form:{...post},runId:null};
      if (!host.isConnected) return;
      shadow.append(panel);
      if (panel.popover) panel.showPopover();
      active=state;
      host.dataset.xopsExpanded="true";
      handle.focus({preventScroll:true});
      handle.setAttribute("aria-expanded","true");
      menu(state);
    };
    const handle=button("",()=>show(),"open");
    // Preserve the input through mousedown. X can replace the toolbar on blur.
    handle.addEventListener("mousedown",event=>{
      if (event.button===0 && document.activeElement===editor) event.preventDefault();
    });
    handle.setAttribute("aria-expanded","false");
    handle.title="X 运营助手 · 查看模板，不会自动回复";
    handle.setAttribute("aria-label","X 运营助手 · AI 生成");
    handle.append(element("b","✦"),document.createTextNode("AI 生成"));
    shadow.append(element("style",styles),handle);
    for (const eventName of ["keydown","keyup","keypress","click","pointerdown","mousedown"]) {
      shadow.addEventListener(eventName,e=>{
        e.stopPropagation();
      });
    }
    insertionPoint(submit).before(host);
    clips.set(editor,{host,submit,post});
  }
  // Revalidate the originating post immediately before the single background question.
  chrome.runtime.onMessage.addListener((message,sender,respond)=>{
    if (sender.id!==chrome.runtime.id || !message?.type?.startsWith("xops:grok:")) return;
    if (message.type==="xops:grok:ready") {
      const link=document.querySelector('a[href="/i/grok"]');
      respond({ok:!!account(),link:!!link && visible(link)});
      return;
    }
    if (!active?.runId || active.runId!==message.id || cfg?.provider!=="xgrok" || !valid(active)) {
      respond({ok:false});return;
    }
    if (message.type==="xops:grok:mount") {
      if (!cfg.embeddedGrok || location.origin!=="https://x.com" || active.grokFrame?.isConnected) {
        respond({ok:false});return;
      }
      const frame=document.createElement("iframe");
      frame.name="xops-"+active.runId;
      frame.title="Grok · 生成回复候选";
      frame.tabIndex=-1;
      frame.setAttribute("aria-hidden","true");
      frame.style.cssText="position:fixed;top:0;right:100%;width:1280px;height:800px;border:0;opacity:0;pointer-events:none";
      frame.src="https://x.com/i/grok";
      active.grokFrame=frame;
      active.panel.getRootNode().append(frame);
    } else if (message.type==="xops:grok:background") {
      active.grokFrame?.remove();
      active.grokFrame=null;
      active.background?.();
    } else if (message.type==="xops:grok:progress") {
      const rows=E.parse(message.replies);
      if (rows) active.progress?.(rows);
    } else if (message.type!=="xops:grok:check") return;
    respond({ok:true});
  });
  function reconcile(){
    timer=null;
    if (!active && !clips.size && !selected && !statusId() && !/^\/compose\//.test(location.pathname) &&
        !document.querySelector(replySurface)) return;
    const enabled=cfg?.enabled && account(true);
    if(!enabled)selected=null;
    for (const [editor,binding] of clips){
      const post=enabled ? resolve(editor,binding.post):null;
      if (visible(editor) && binding.host.isConnected && visible(binding.submit) && samePost(post,binding.post)) continue;
      if (active?.editor===editor)dismiss();
      binding.host.remove();clips.delete(editor);
    }
    if(!enabled) return;
    for(const editor of document.querySelectorAll(editSelector)){
      if (!visible(editor) || clips.has(editor) || editor.closest('[data-testid=DMDrawer], [aria-hidden=true]'))continue;
      const post=resolve(editor);
      if(!post)continue;
      const submit=submitFor(editor);
      if(!submit || !visible(submit) || insertionPoint(submit).parentElement.querySelector("[data-xops-comments]"))continue;
      attach(editor,submit,post);
    }
    if(active)position();
  }
  function schedule(){ if(!timer)timer=setTimeout(reconcile,100); }
  window.addEventListener("resize",schedule);
  window.addEventListener("scroll",()=>{if(active)position();},{passive:true,capture:true});
  // Replacing the template list can leave focus on the page until a result is chosen.
  document.addEventListener("keydown",e=>{
    if (!active || e.key!=="Escape" || e.isComposing) return;
    e.preventDefault();e.stopPropagation();dismiss(true);
  },true);
  document.addEventListener("pointerdown",e=>{if(active&&e.target!==active.host)dismiss();},true);
  // A home timeline with only the new-post composer has no reply target.
  // Do not resolve it again for every post, video or counter mutation.
  const replySurface='[role="dialog"],[aria-modal="true"],[data-testid="sheetDialog"]';
  const observer=new MutationObserver(records=>{
    if (timer) return;
    if (active || clips.size || selected || statusId() || /^\/compose\//.test(location.pathname)) return schedule();
    for (const change of records) {
      const node=change.target.nodeType===1 ? change.target : change.target.parentElement;
      if (!node?.isConnected) continue;
      if (node.closest(replySurface)) return schedule();
      if (change.type!=="childList") continue;
      for (const child of change.addedNodes) {
        if (child.nodeType===1 && (child.matches(replySurface) || child.querySelector(replySurface))) return schedule();
      }
    }
  });
  window.navigation?.addEventListener("navigatesuccess",()=>{if(cfg?.enabled)schedule();});
  XOpsAccount.onChange(()=>{if(cfg?.enabled)schedule();});
  function apply(next) {
    const reopen=active && !active.expired && active.panel.classList.contains("templates") && next.enabled;
    cfg=next;
    if(reopen)menu(active);else dismiss();
    observer.disconnect();
    if(cfg.enabled) observer.observe(document.body,{childList:true,subtree:true,attributeFilter:["href","aria-hidden","contenteditable","data-testid","aria-label","role"],characterData:true});
    schedule();
  }
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area==="local"&&changes[E.key])apply(E.config(changes[E.key].newValue));
  });
  chrome.storage.local.get(lastTemplateKey).then(data=>{lastTemplate??=data[lastTemplateKey];}).catch(()=>{});
  E.read().then(apply).catch(()=>{});
})();
