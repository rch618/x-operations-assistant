"use strict";

(() => {
  function composeButton() {
    if(!/^\/compose\/articles\/?$/.test(location.pathname)) return null;
    const matches=[...document.querySelectorAll('main a,main button,main [role=button],#root-header button')]
      .filter(el=>/^(撰写|创作|创建|新建|写文章|新建文章|撰寫|Create|Compose|Write|New article|Write article)$/i.test((el.ariaLabel||el.innerText||"").trim()) &&
        el.getClientRects().length && !el.disabled && el.getAttribute("aria-disabled")!=="true" &&
        !el.closest('article,[role=dialog],[contenteditable]') &&
        (!el.href || el.pathname==="/compose/articles"));
    return matches.find(el=>el.dataset.testid==="empty_state_button_text") || (matches.length===1?matches[0]:null);
  }
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  let current = null;
  let recent = null;

  function article() {
    return location.protocol === "https:" && ["x.com", "twitter.com"].includes(location.hostname)
      && /^\/compose\/articles(?:\/?|\/edit\/[^/]+\/?)$/.test(location.pathname);
  }
  function activeAccount() {
    const link = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
    const handle = link?.getAttribute("href")?.match(/^\/([\w]{1,15})\/?$/)?.[1];
    const switcher = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
    const visible = switcher?.innerText.match(/(?:^|\s)@(\w{1,15})(?=\s|$)/)?.[1];
    if (handle && visible && handle.toLowerCase() !== visible.toLowerCase()) return "";
    return (handle || visible || "").toLowerCase();
  }
  function ready() {
    return article() && !!composeButton();
  }
  function nativeBusy() {
    return !!document.querySelector('main [data-testid="uploadProgress"],main [aria-busy="true"][role="progressbar"]');
  }
  function release(job) {
    if (current === job) current=null;
  }
  async function startDocument(job,doc) {
    const create=composeButton();
    if(!create || !doc?.blocks?.length || !doc.title || userEdited || activeAccount()!=="__XOPS_ACCOUNT__")
      throw Error("create_unavailable");
    create.click();
    let editor,title;
    for(let n=0;n<160;n++) {
      await pause(250);
      if(userEdited || activeAccount()!=="__XOPS_ACCOUNT__") throw Error("account_or_editor_changed");
      if(!/^\/compose\/articles\/edit\/\d+\/?$/.test(location.pathname)) continue;
      job.draftUrl=location.origin+location.pathname;
      editor=target(job);
      const fields=[...document.querySelectorAll('main textarea,main input[type=text]')].filter(e=>e.getClientRects().length && !e.disabled);
      title=fields.find(e=>/标题|標題|title/i.test(e.placeholder||e.ariaLabel)) || (fields.length===1?fields[0]:null);
      if(editor && title && !pending(editor)) break;
    }
    if(!editor || !title || pending(editor)) throw Error("draft_editor_unavailable");
    if(title.value || editor.innerText.trim() || layoutCall(editor).length!==1) throw Error("draft_not_empty");
    const valid=()=>target(job)===editor && title.isConnected && !userEdited;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(title),"value").set.call(title,doc.title);
    title.dispatchEvent(new Event("input",{bubbles:true}));
    await pause(350);
    if(!valid() || title.value!==doc.title || editor.innerText.trim()) throw Error("title_not_ready");
    const seed=Array.from(doc.title)[0];
    editor.focus({preventScroll:true});
    const clipboardData=new DataTransfer();
    clipboardData.setData("text/plain",seed);
    editor.dispatchEvent(new ClipboardEvent("paste",{clipboardData,bubbles:true,cancelable:true}));
    for(let n=0;n<30 && !editor.innerText.trim();n++) await pause(100);
    if(!valid() || editor.innerText.trim()!==seed) throw Error("draft_input_not_ready");
    layoutCall(editor,"document",{seed,rows:doc.blocks});
    await pause(1450);
    if(!valid() || title.value!==doc.title || layoutCall(editor).length!==doc.blocks.length)
      throw Error("document_not_ready");
    job.latest={success:true};
  }
  async function handoff(message, agentTab) {
    const name = (typeof message.name === "string" && message.name.split(/[\\/]/).pop()?.trim()) || "草稿.md";
    if (typeof message.jobId !== "string" || !message.jobId || typeof message.source !== "string" || !message.source.trim()) {
      return { ok: false, error: "请选择文件或粘贴 Markdown 后再导入。" };
    }
    if (current || nativeBusy()) return { ok: false, error: "已有导入正在进行，请先查看导入进度。" };
    if (recent && (recent.id === message.jobId || (recent.name === name && recent.source === message.source))
      && Date.now() - recent.at < 12000) return { ok: false, error: "这份稿件刚刚已提交，请先核对当前草稿。" };
    const job = { id: message.jobId, name, started: Date.now() };
    if (agentTab != null) {
      direct=Object.assign(job,{tab:agentTab,videos:message.videos,index:0,parts:[],offset:0});
    }
    current = job;
    try {
      if (!/^\/compose\/articles\/?$/.test(location.pathname)) throw new Error("请从 X 文章列表新建草稿。");
      if (!/\.(?:md|markdown|mdown|mkd|txt)$/i.test(name)) throw new Error("请选择 Markdown 文本文件。");
      const initialUrl = location.href;
      for (let i = 0; i < 24 && !ready(); i++) {
        if (location.href !== initialUrl) throw new Error("标签页已切换，请在目标页面重试。");
        await pause(200);
      }
      if (!ready() || location.href !== initialUrl || nativeBusy()) throw Error("请等待 X 文章编辑器准备完成。");
      const account = activeAccount();
      if (!account) throw new Error("无法确认当前 X 账号。请打开完整的 X 侧栏，检查登录后再试。");
      if (account !== "__XOPS_ACCOUNT__") throw new Error("当前账号与目标 @__XOPS_ACCOUNT__ 不符，已停止交稿。");
      if(!agentTab) throw Error("请使用本机 Agent 交稿。");
      await startDocument(job,message.document);
      release(job);
      recent={id:job.id,name,source:message.source,at:Date.now()};
      setTimeout(()=>{if(recent?.id===job.id)recent=null;},12000);
      return {ok:true,stage:"dispatched",draftUrl:job.draftUrl,engine:"builtin"};
    } catch (error) {
      release(job);
      const detail = error.message || "交稿未完成，请检查 X 文章页面。";
      return { ok: false, error: detail, draftUrl:job.draftUrl };
    }
  }
  // Only the extension's foreground job page may use this channel.
  let direct = null;
  let userEdited=false;
  const documentKey=crypto.randomUUID();
  for(const name of ["beforeinput","input","drop","paste"]) {
    document.addEventListener(name,e=>{
      if(e.isTrusted && !e.target?.closest?.('[role="dialog"]') &&
        e.target?.closest?.("main [contenteditable],main textarea,main input[type=text]")) userEdited=true;
    },true);
  }
  function target(job) {
    if (!job.draftUrl || location.origin !== "https://x.com" || location.origin + location.pathname !== job.draftUrl ||
        activeAccount() !== "__XOPS_ACCOUNT__" || nativeBusy()) return null;
    const editors = [...document.querySelectorAll('main .public-DraftEditor-content[contenteditable="true"]')]
      .filter(node => node.getBoundingClientRect().width > 100);
    return editors.length === 1 ? editors[0] : null;
  }
  function videoCount(editor) {
    const main = editor.closest("main");
    return Math.max(...["video",'[data-testid="videoPlayer"]'].map(sel=>main.querySelectorAll(sel).length));
  }
  function pending(editor) {
    return !!editor.closest("main").querySelector('[role="progressbar"],[aria-busy="true"],[data-testid="uploadProgress"]');
  }
  function revision(editor) {
    const main = editor.closest("main");
    return JSON.stringify([main.querySelector('textarea,input[type="text"]')?.value, editor.innerHTML,
      [...main.querySelectorAll("video,img")].map(n=>n.src)]);
  }
  function mediaButtons(scope) {
    return [...scope.querySelectorAll('button,[role="button"],[role="menuitem"]')]
      .filter(b=>!b.disabled && b.getAttribute("aria-disabled")!=="true" && b.getClientRects().length && !b.closest('[contenteditable]'))
      .map(button=>({button,label:(button.getAttribute("aria-label")||button.title||button.innerText).trim()}))
      .filter(item=>item.label.length<=40 && /media|video|图片|媒体|视频|相片|照片/i.test(item.label));
  }
  function articlePanels() {
    return [...document.querySelectorAll('[role="dialog"],[role="menu"]')]
      .filter(node=>node.getClientRects().length);
  }
  async function waitForPanel(match) {
    for (let i=0;i<40;i++) {
      await pause(150);
      const panels=articlePanels();
      const hits=panels.filter(match);
      if (hits.length===1) return hits[0];
    }
    return null;
  }
  function pickerInputs(job,info) {
    return [...document.querySelectorAll('input[type="file"]:not(:disabled)')].filter(input=>{
      if(job.oldFiles.has(input) || input.closest('aside,[data-testid="tweetTextarea_0"],[contenteditable]')) return false;
      const panel=input.closest('[role="dialog"],[role="menu"]');
      if(panel && (!panel.getClientRects().length || job.oldPanels.has(panel))) return false;
      const accepts=input.accept.toLowerCase().split(",").map(t=>t.trim());
      return accepts.includes(info.type) || accepts.includes(info.type.split("/")[0]+"/*") ||
        accepts.includes("."+info.name.split(".").pop().toLowerCase()) ||
        (!!panel && input.dataset.testid==="fileInput" && !input.accept);
    });
  }
  async function openPicker(editor,job,info) {
    const main=editor.closest("main");
    if(!job.openedPicker) {
      if(articlePanels().length) throw Error("editor_busy");
      editor.focus({preventScroll:true});
      const range=document.createRange();
      range.selectNodeContents(editor);
      range.collapse(false);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      const controls=mediaButtons(main);
      const precise=controls.filter(x=>/^(添加媒体内容|添加媒体|插入媒体|Add media|Insert media|Add media content)$/i.test(x.label));
      const open=precise.length?precise:controls.filter(x=>/^(媒体|媒体文件|插入视频|Media|Insert video)$/i.test(x.label));
      if(open.length!==1) throw Error("picker_not_ready");
      job.oldFiles=new Set(document.querySelectorAll('input[type=file]'));
      job.oldPanels=new Set(articlePanels());
      job.oldButtons=new Set(mediaButtons(document).map(x=>x.button));
      job.openedPicker=true;
      job.choice=null;
      open[0].button.click();
    }
    for(let i=0;i<40;i++) {
      await pause(150);
      if(userEdited || target(job)!==editor) throw Error("draft_changed");
      const inputs=pickerInputs(job,info);
      if(inputs.length===1) {
        job.picker=inputs[0].closest('[role="dialog"],[role="menu"]');
        job.fileInput=inputs[0];
        return;
      }
      const options=mediaButtons(document).filter(x=>!job.oldButtons.has(x.button) &&
        /^(媒体|媒体文件|Media|Video|视频)$/i.test(x.label));
      if(!inputs.length && !job.choice && options.length===1) {
        job.choice=options[0].button;
        job.choice.click();
      }
    }
    if(!articlePanels().length) job.openedPicker=false;
    throw Error("picker_not_ready");
  }
  function layoutCall(editor,op="read",args={}) {
    let answer;
    function receive(e) { answer=JSON.parse(e.detail); }
    editor.addEventListener("xops-layout-answer",receive,{once:true});
    editor.dispatchEvent(new CustomEvent("xops-layout-command",{bubbles:true,detail:JSON.stringify({op,...args})}));
    editor.removeEventListener("xops-layout-answer",receive);
    if (!answer || answer.error) throw Error(answer?.error||"layout_unavailable");
    return answer.layout;
  }
  function summary(editor) {
    const layout=layoutCall(editor);
    const rows=[...editor.querySelectorAll("[data-block]")];
    const result=[];
    let section=0;
    for(const [i,item] of layout.entries()) {
      const node=rows[i];
      if(item.text) {
        if(item.heading || node?.matches("h1,h2,h3,[role=heading]")) section++;
        continue;
      }
      const rendered=node ? [...node.querySelectorAll("video,img,pre,code,table,iframe,math,hr,a")].slice(0,6).map(n=>n.tagName) : [];
      const media=node?.querySelector("video");
      const duration=Number.isFinite(media?.duration) ? Math.round(media.duration*10)/10 : undefined;
      const math=node?.querySelector("math");
      result.push({type:item.type,marker:item.marker,i,section,rendered,duration,
        postId:item.type==="TWEET" && node?.offsetHeight>0 ?
          node.querySelector('a[href*="/status/"]')?.pathname.match(/\/status\/(\d+)/)?.[1] : undefined,
        emptyPost:item.type==="TWEET" && !node?.offsetHeight && !node?.children.length && !node?.innerText.trim() || undefined,
        mathLength:math?.textContent?.trim().length});
    }
    return result;
  }
  // Observe one continuous, decoded player before committing a GIF move.
  function stableGif(editor,job,info) {
    const layout=layoutCall(editor);
    const added=layout.filter(b=>b.id && !job.before.includes(b.id));
    if(added.length>1) throw Error("ambiguous_component");
    const node=added[0];
    if(!node || pending(editor) || articlePanels().length || document.hidden) {
      job.gifWatch=null;
      return null;
    }
    const slot=layout.findIndex(b=>b.marker===info.marker);
    if(slot<0) throw Error("marker_missing");
    const index=layout.indexOf(node);
    const row=editor.querySelectorAll("[data-block]")[index];
    if(!row) return null;
    if(job.gifRow!==row) {
      job.gifRow=row;
      row.scrollIntoView({block:"center",behavior:"instant"});
      job.gifWatch=null;
    }
    const player=row.querySelector("video");
    if(node.type!=="gif" || !player || !player.videoWidth || player.readyState<1 ||
        !Number.isFinite(player.duration) || player.duration<=0 || player.error) {
      job.gifWatch=null;
      return null;
    }
    const signature=[node.id,slot,index,layout.length,player.currentSrc,player.duration].join("|");
    if(job.gifWatch?.signature!==signature || job.gifWatch.player!==player)
      job.gifWatch={signature,player,since:performance.now()};
    const stableMs=Math.round(performance.now()-job.gifWatch.since);
    if(stableMs<4500) return null;
    return {id:node.id,position:slot-Number(index<slot),stableMs};
  }
  async function settleAtMarker(editor,job,marker,before,gif=null) {
    for(let i=0;i<64;i++) {
      await pause(250);
      if(target(job)!==editor) throw Error("draft_changed");
      const currentLayout=layoutCall(editor);
      const added=currentLayout.filter(x=>x.id && !before.includes(x.id));
      if (added.length>1) throw Error("ambiguous_component");
      if (added.length===1 && !articlePanels().length) {
        if(userEdited) throw Error("user_edited");
        if(gif && (gif.id!==added[0].id || added[0].type!=="gif")) throw Error("component_missing");
        layoutCall(editor,"move",{marker,id:added[0].id,keepGifKey:!!gif});
        let consecutive=0;
        for(let n=0;n<25;n++) {
          await pause(300);
          if(target(job)!==editor) throw Error("draft_changed");
          const next=layoutCall(editor);
          const placed=!next.some(x=>x.marker===marker) &&
            (!gif || (next[gif.position]?.id===gif.id && next[gif.position]?.type==="gif" && !pending(editor)));
          consecutive=placed?consecutive+1:0;
          if(consecutive>=(gif?10:5)) return;
        }
        throw Error("move_failed");
      }
    }
    throw Error("component_timeout");
  }
  const controlLabel=b=>(b.getAttribute("aria-label")||b.title||b.innerText||"").trim();
  async function insertDialog(editor,job,block) {
    if (articlePanels().length) throw Error("dialog_busy");
    const before=layoutCall(editor).map(x=>x.id).filter(Boolean);
    const add=mediaButtons(editor.closest("main")).filter(i=>/^(添加媒体内容|添加媒体|插入媒体|Add media|Insert media|Add media content)$/i.test(i.label));
    if(add.length!==1) throw Error("media_button_missing");
    editor.focus({preventScroll:true});
    layoutCall(editor,"focus",{marker:block.marker});
    await pause(200);
    add[0].button.click();
    const menu=await waitForPanel(p=>p.querySelector('[role="menuitem"],button,[role="button"]'));
    const pattern=block.kind==="post"?/^(帖子|推文|Post|Tweet)$/i:block.kind==="link"?/^(链接预览|Link preview)$/i:/^LaTeX$/i;
    const options=[...(menu?.querySelectorAll('[role="menuitem"],button,[role="button"]')||[])].filter(b=>pattern.test(controlLabel(b)));
    if(options.length!==1 || editor!==target(job)) throw Error("menu_option_missing");
    options[0].click();
    const panel=await waitForPanel(p=>p.querySelector('input:not([type="hidden"]),textarea,[contenteditable="true"]'));
    if(!panel) throw Error("dialog_missing");
    const fields=[...panel.querySelectorAll(block.kind==="post"?'input[name="TweetByUrlInput"]':'textarea,input:not([type="hidden"]),[contenteditable="true"]')].filter(n=>n.getClientRects().length);
    if(fields.length!==1) throw Error("field_missing");
    const field=fields[0];
    field.focus();
    if(field.isContentEditable) {
      if(field.innerText.trim()) throw Error("nonempty_field");
      document.execCommand("insertText",false,block.value);
    } else {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),"value").set.call(field,block.value);
      field.dispatchEvent(new Event("input",{bubbles:true}));
    }
    for(let i=0;i<30;i++) {
      await pause(350);
      if(block.kind==="post") {
        if(!/^\d{1,22}$/.test(block.id) || editor!==target(job) || userEdited || field.value!==block.value)
          throw Error("post_preview_changed");
        const candidates=[...panel.querySelectorAll("article")].filter(row=>
          row.querySelector('a[href*="/status/"]')?.pathname.endsWith("/status/"+block.id));
        const choice=candidates[0]?.closest("button");
        if(candidates.length===1 && choice && !choice.disabled && panel.contains(choice)) {
          choice.click();
          return settleAtMarker(editor,job,block.marker,before);
        }
        continue;
      }
      const submit=[...panel.querySelectorAll('button,[role="button"]')].filter(b=>/^(插入|添加|完成|Insert|Add|Done|应用|Apply|保存|Save|嵌入|Embed)$/i.test(controlLabel(b)) && !b.disabled && b.getAttribute("aria-disabled")!=="true");
      if(submit.length===1 && editor===target(job) && panel.isConnected) {
        submit[0].click();
        return settleAtMarker(editor,job,block.marker,before);
      }
    }
    throw Error("dialog_not_ready");
  }
  async function handleDirect(m, sender) {
    if(m.action==="visibility") return {hidden:document.hidden};
    if(m.action==="tabGuard") {
      const editor=target({draftUrl:m.url});
      return {documentKey,userEdited,safe:!!editor && !userEdited && !pending(editor) && !current &&
        !direct?.upload && articlePanels().every(panel=>direct?.openedPicker && !direct.oldPanels.has(panel) && (panel.contains(direct.choice) || panel.contains(direct.fileInput)) && !panel.querySelector("textarea,input:not([type=file]):not([type=hidden]),[contenteditable=true]"))};
    }
    if(m.action==="playback") {
      const editor=target({draftUrl:m.url});
      if(!editor || userEdited) throw Error("draft_changed");
      const playback=await xopsPlayback(editor,summary(editor),()=>target({draftUrl:m.url})===editor && !userEdited);
      return {playback};
    }
    if (m.action==="layout") {
      const editor=target({draftUrl:m.url});
      if (!editor) throw Error("editor_not_ready");
      return {layout:summary(editor)};
    }
    if (m.action==="verify") {
      const editor=target({draftUrl:m.url});
      if (!editor) throw Error("原稿未就绪。");
      const entries=layoutCall(editor);
      const images=entries.filter(x=>x.type==="image").length;
      const bold=[...editor.querySelectorAll("strong,b,span")].some(n=>Number.parseInt(getComputedStyle(n).fontWeight)>=600);
      return {checks:[Number(Boolean(editor.innerText.trim())),images,entries.filter(x=>x.type==="video").length,
        editor.querySelectorAll('h1,h2,h3,[role="heading"]').length,Number(bold),editor.querySelectorAll("li").length]};
    }
    if (m.action==="resume" && !direct && !current && m.url===location.origin+location.pathname &&
        /^\/compose\/articles\/edit\/\d+\/?$/.test(location.pathname) && activeAccount()==="__XOPS_ACCOUNT__") {
      const resumed={id:m.jobId,started:Date.now(),tab:sender.documentId || sender.url || chrome.runtime.getURL("launch.js"),draftUrl:m.url,
        videos:m.videos,index:0,parts:[],offset:0,latest:{success:true}};
      const existing=target(resumed);
      if (userEdited || !existing?.innerText.trim()) throw Error("原稿尚未加载或已有视频，未重复添加。");
      direct=resumed;
      return {};
    }
    const job = direct;
    const scheduled=m.action==="scheduled" && job?.scheduled && job.scheduled.token===m.token &&
      job.scheduled.at<=Date.now() && Date.now()-job.scheduled.at<60000;
    if (!job || job.id !== m.jobId || job.tab !== (sender.documentId || sender.url || chrome.runtime.getURL("launch.js")) || (!scheduled && Date.now()-job.started > 1800000))
      throw Error("交稿会话已失效。");
    if(userEdited) throw Error("user_edited");
    if (m.action === "status") {
      if (job.latest?.failed || job.latest?.stickyError) throw Error(job.latest.detail);
      const editor = target(job);
      return {url:job.draftUrl, ready:!!(editor && job.latest?.success && !current && editor.innerText.trim())};
    }
    const editor = target(job);
    if (!editor || !job.latest?.success || current) throw Error("账号或草稿已切换，或者图文尚未导入完成。");
    if(m.action==="reposition") {
      const entries=layoutCall(editor);
      const list=entries.filter(x=>x.id && x.type===m.kind);
      if (list.length!==1 || !entries.some(x=>x.marker===m.marker) || articlePanels().length || pending(editor))
        throw Error("ambiguous_component");
      layoutCall(editor,"move",{id:list[0].id,marker:m.marker,keepGifKey:m.kind==="gif"});
      await pause(1600);
      return {};
    }
    if(m.action==="repositionPhoto") {
      const entries=layoutCall(editor).filter(x=>x.type==="image");
      if(entries.length!==1 || pending(editor)) throw Error("photo_ambiguous");
      const {first,after,before}=m.photo;
      layoutCall(editor,"placePhoto",{id:entries[0].id,first,after,before});
      await pause(1600);
      return {};
    }
    if(m.action==="plan" && !job.index && !job.upload && !job.offset) {
      job.videos=m.videos;
      return {};
    }
    if(m.action==="restorePostSlot") {
      const row=summary(editor).find(r=>r.i===m.index);
      const title=editor.closest("main").querySelector("textarea")?.value;
      if(!row?.emptyPost || title!==m.title || userEdited || pending(editor)) throw Error("post_slot_changed");
      layoutCall(editor,"restorePostSlot",{marker:m.marker,index:m.index,id:layoutCall(editor)[m.index].id});
      await pause(1200);
      return {};
    }
    if(m.action==="component") {
      const {block}=m;
      if(block.kind==="table") {
        layoutCall(editor,"table",block);
        await pause(850);
      } else if(["link","latex","post"].includes(block.kind)) await insertDialog(editor,job,block);
      return {};
    }
    if(m.action==="photo") {
      if(job.upload || job.videos.length!==job.index || layoutCall(editor).filter(x=>x.type==="image").length!==m.images-1)
        throw Error("photo_count_changed");
      job.videos.push({...m.photo,photo:true});
      return {};
    }
    const info = job.videos[job.index];
    if (m.action==="prepareVideo" && info && !job.upload) {
      for(let i=0;i<25 && pending(editor);i++) await pause(180);
      if(target(job)!==editor || userEdited || pending(editor)) throw Error("editor_busy");
      if(info.marker || info.photo) {
        const layout=layoutCall(editor);
        if(info.marker && !layout.some(x=>x.marker===info.marker)) throw Error("marker_missing");
        job.before=layout.filter(x=>x.id).map(x=>x.id);
      }
      await openPicker(editor,job,info);
      return {};
    }
    if (m.action === "chunk" && info && !job.upload && m.index === job.index && m.offset === job.offset) {
      const chunk = Uint8Array.from(atob(m.data), c=>c.charCodeAt(0));
      if (!chunk.length || chunk.length>512*1024 || job.offset+chunk.length>info.size) throw Error("视频分块异常。");
      job.parts.push(chunk);
      job.offset+=chunk.length;
      return {};
    }
    if (m.action === "attach" && info && !job.upload && job.offset === info.size && m.index === job.index) {
      const file = new File(job.parts,info.name,{type:info.type||"video/mp4"});
      const digest = await crypto.subtle.digest("SHA-256",await file.arrayBuffer());
      if (Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,"0")).join("")!==info.sha)
        throw Error("视频校验失败。");
      if (editor !== target(job) || pending(editor)) throw Error("草稿状态变化或有媒体正在上传。");
      const inputs=pickerInputs(job,info);
      if(inputs.length!==1 || inputs[0]!==job.fileInput) throw Error("picker_not_ready");
      if (!job.picker) {
        editor.focus({preventScroll:true});
        const range=document.createRange();
        range.selectNodeContents(editor);
        range.collapse(false);
        const selection=getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      }
      const transfer=new DataTransfer();
      transfer.items.add(file);
      if (!inputs[0].isConnected || target(job)!==editor || userEdited) throw Error("editor_busy");
      job.upload={before:videoCount(editor)};
      job.parts=[];
      inputs[0].files=transfer.files;
      inputs[0].dispatchEvent(new Event("change",{bubbles:true}));
      return {};
    }
    if (m.action === "check" && job.upload) {
      if (job.picker?.isConnected && job.picker.getClientRects().length) {
        const buttons=[...job.picker.querySelectorAll('button,[role="button"]')].filter(b=>
          /^(插入|添加|Insert|Add|完成|Done)$/i.test(b.innerText.trim()) && !b.disabled && b.getAttribute("aria-disabled")!=="true");
        if (!pending(editor) && !job.confirmed && buttons.length===1 && job.picker.querySelector(info.type?.startsWith("image/")?'video,img,[data-testid="videoPlayer"]':'video,[data-testid="videoPlayer"]') &&
            !job.picker.querySelector('[role="progressbar"],[aria-busy="true"]')) {
          job.confirmed=true;
          buttons[0].click();
        }
        return {ready:false};
      }
      const visible=!pending(editor) && ((info.marker || info.photo) ? layoutCall(editor).some(x=>x.id && !job.before.includes(x.id)) : videoCount(editor)>job.upload.before);
      job.stable=visible ? (job.stable||0)+1 : 0;
      const isGif=info.type==="image/gif" && info.marker;
      const gif=isGif ? stableGif(editor,job,info) : null;
      if (isGif ? !gif : job.stable<3) return {ready:false};
      // At this point the file is already in the editor. Placement may still fail.
      job.upload=null;
      job.picker=null;
      if(info.photo && !info.marker) {
        const added=layoutCall(editor).filter(x=>x.id && !job.before.includes(x.id));
        if(added.length!==1) throw Error("photo_ambiguous");
        layoutCall(editor,"placePhoto",{id:added[0].id,first:info.first,after:info.after,before:info.before});
        await pause(1600);
      }
      if(info.marker) await settleAtMarker(editor,job,info.marker,job.before,gif);
      job.gifWatch=job.gifRow=null;
      job.openedPicker=job.confirmed=false;
      job.offset=job.stable=0;
      job.index++;
      return {ready:true,placement:gif?{stableMs:gif.stableMs,blockIndex:gif.position,identityPreserved:true}:undefined};
    }
    if (job.index!==job.videos.length || job.upload || pending(editor) || videoCount(editor)<job.videos.filter(v=>v.type==="video/mp4").length ||
        !editor.innerText.trim() || job.spent) throw Error("请先检查草稿和媒体。");
    if (m.action==="review") {
      job.snapshot=revision(editor);
      job.reviewed=Date.now();
      return {url:job.draftUrl,excerpt:editor.innerText.slice(0,120)};
    }
    if(m.url!==job.draftUrl || job.snapshot!==revision(editor))throw Error("草稿有变化，请重新核对。");
    if(m.action==="arm" && Date.now()-job.reviewed<60000 && m.token && m.at>Date.now()) {
      job.scheduled={token:m.token,at:m.at};
      job.reviewed=0;
      return {armed:true};
    }
    if ((m.action==="authorize" && Date.now()-job.reviewed<60000) || scheduled) {
      job.spent=true;
      const buttons=[...editor.closest("main").querySelectorAll('button:not(:disabled),[role="button"]')]
        .filter(b=>/^(发布|发布文章|Publish|Publish article)$/i.test(b.innerText.trim()) &&
          !b.closest('article,form,[role="dialog"],[contenteditable]') && b.getClientRects().length &&
          b.getAttribute("aria-disabled")!=="true" && !/^tweetButton/.test(b.dataset.testid||""));
      if (buttons.length!==1) throw Error("无法唯一确认文章发布按钮，请在 X 核对。");
      buttons[0].click();
      return {};
    }
    throw Error("授权超时或草稿内容已变动，请重新核对。");
  }
  // Only an outstanding local EGO request can offer this temporary button.
  document.addEventListener("xops-ego-request",async e=>{
    const nonce=e.detail;
    if(typeof nonce!=="string" || !/^[a-f0-9-]{36}$/.test(nonce) || !article() ||
       activeAccount()!=="__XOPS_ACCOUNT__" || window.top!==window || current || userEdited) return;
    const ask=action=>chrome.runtime.sendMessage({type:"xops:ego:"+action,nonce}).catch(()=>null);
    if(!(await ask("prepare"))?.ok) return;
    const button=document.createElement("button");
    button.id="xops-ego-"+nonce;
    button.type="button";
    button.textContent="EGO · 接收本机草稿";
    button.style.cssText="position:fixed;z-index:2147483647;bottom:28px;left:50%;transform:translateX(-50%);padding:10px 16px;border:1px solid #439ceb;background:#142b46;color:white;border-radius:16px;font:600 14px system-ui;cursor:pointer";
    button.addEventListener("click",event=>{
      if(!event.isTrusted || !article() || activeAccount()!=="__XOPS_ACCOUNT__" || current || userEdited) return;
      event.stopPropagation();
      button.remove();
      void ask("accept");
    });
    document.body.append(button);
    setTimeout(()=>button.remove(),30000);
    document.dispatchEvent(new Event("xops-ego-ready-"+nonce));
  });
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || !message) return;
    const page=(sender.url || "").split(/[?#]/,1)[0];
    const fromAgent=!sender.tab && (!page || page===chrome.runtime.getURL("launch.js") ||
      page===chrome.runtime.getURL("studio/background.js"));
    if (fromAgent && message.type==="xops:direct") {
      handleDirect(message,sender).then(data=>respond({ok:true,...data}),err=>respond({ok:false,error:err.message}));
      return true;
    }
    if (message.type === "xmp-studio:probe") {
      respond({ ...(fromAgent ? {documentKey,userEdited,target:activeAccount()==="__XOPS_ACCOUNT__",identified:!!activeAccount(),editor:!!document.querySelector('main .public-DraftEditor-content[contenteditable="true"]')?.innerText.trim()} : {}), article: article(), ready: ready(), busy: Boolean(current) || nativeBusy() });
    } else if (message.type === "xmp-studio:import") {
      if (!fromAgent && page !== chrome.runtime.getURL("studio/index.html")) {
        respond({ ok: false, error: "此操作需要从本扩展的增强工作台发起。" });
        return;
      }
      handoff(message,fromAgent ? (sender.documentId || sender.url || chrome.runtime.getURL("launch.js")) : null).then(respond, () => respond({ ok: false, error: "交稿中断，请核对原页面。" }));
      return true;
    }
  });
})();
