"use strict";

(() => {
  const key = "xOpsReadingFolders.v1";
  const colorKey = "xOpsFolderColorsV1";
  const tweet = 'article[data-testid="tweet"]';
  const longform = '[data-testid="twitterArticleReadView"],[data-testid="twitterArticleRichTextView"]';
  const ignored = '[hidden],[aria-hidden="true"],[role="dialog"],[contenteditable="true"],[data-testid="DMDrawer"],[data-testid="sidebarColumn"],[data-xops-collapsed],aside';
  const mountPoints = new Map();
  const counts = new Map();
  const bookmarkSelector = '[data-testid="bookmark"],[data-testid="removeBookmark"],[data-testid="unbookmark"]';
  let options = {};
  let enabled = false, timer = 0, panel, locationKey;
  function permitted(passive = false) {
    if (!enabled || !/^https:\/\/(?:x|twitter)\.com$/.test(location.origin) ||
      /^\/(?:messages|i\/(?:chat|messages|flow|oauth2|grok)|compose|settings|login|account|drafts)(?:\/|$)/i.test(location.pathname)) return false;
    return (passive ? XOpsAccount.current() : XOpsAccount.read()) === "__XOPS_ACCOUNT__";
  }

  function visible(node) {
    return Boolean(node && node.isConnected && !node.closest(ignored) &&
      node.checkVisibility({visibilityProperty:true, opacityProperty:true}));
  }
  function identity(article) {
    if (!visible(article) || article.parentElement.closest(tweet) ||
      article.querySelector('[data-testid="User-Name"] [data-testid="icon-lock"]')) return;
    const time = article.querySelector('a[href*="/status/"] time[datetime]');
    const link = time?.closest("a");
    const match = link?.href.match(/^https:\/\/(?:x|twitter)\.com\/(\w{1,15})\/status\/(\d+)\/?(?:[?#].*)?$/i);
    if (!match || !Number.isFinite(Date.parse(time.dateTime))) return;
    return { author: match[1], id:match[2], url:"https://x.com/" + match[1] + "/status/" + match[2], time:time.dateTime };
  }
  const escape = value => value.replace(/([\\`*_<>\[\]~|])/g,"\\$1").replace(/^(#{1,6}|[+-]) /gm, "\\$1 ");
  function media(article) {
    const items = new Map();
    for (const el of article.querySelectorAll('img[src*="pbs.twimg.com/media/"], video')) {
      if (!visible(el) || el.closest(tweet) !== article) continue;
      const url = el.currentSrc || el.src;
      if (url.length > 4096 || !/^https:\/\/(?:pbs\.twimg\.com\/media\/|video\.twimg\.com\/[^?#]+\.mp4(?:\?|$))/i.test(url)) continue;
      items.set(url, {url, el, image:el.tagName === "IMG"});
      if (items.size >= 24) break;
    }
    return [...items.values()];
  }
  function markdownNode(node) {
    if (node.nodeType === Node.TEXT_NODE) return escape(node.data);
    if (node.nodeType !== Node.ELEMENT_NODE || node.matches("button,script,style,svg,video,article,[role=button],.xops-feed-info,.xops-read-entry") ||
      node.closest(ignored) || getComputedStyle(node).display === "none" || getComputedStyle(node).visibility === "hidden") return "";
    const tag = node.tagName;
    if (tag === "BR") return "\n";
    if (tag === "IMG") return node.src.includes("/emoji/") ? node.alt : "";
    if (tag === "PRE" || tag === "CODE") {
      const value = node.innerText || "";
      const fence = "`".repeat(Math.max(tag === "PRE" ? 3 : 1, ...(value.match(/`+/g) || []).map(x => x.length + 1)));
      return tag === "PRE" ? "\n\n" + fence + "\n" + value + "\n" + fence + "\n\n" : fence + value + fence;
    }
    const text = Array.from(node.childNodes, markdownNode).join("");
    if (!text.trim()) return text;
    if (/^H[1-6]$/.test(tag)) return "\n\n" + "#".repeat(Number(tag[1])) + " " + text.trim() + "\n\n";
    if (tag === "BLOCKQUOTE") return "\n\n" + text.trim().replace(/^/gm, "> ") + "\n\n";
    if (tag === "LI") return (node.parentElement.tagName === "OL" ? "1. " : "- ") + text.trim().replace(/\n/g, "\n   ") + "\n";
    if (tag === "UL" || tag === "OL" || tag === "P" || tag === "DIV" && node.hasAttribute("data-block")) return "\n\n" + text.trim() + "\n\n";
    if (tag === "A" && /^https?:\/\//.test(node.href)) return "[" + text + "](<" + node.href + ">)";
    let value = text;
    if (["B","STRONG"].includes(tag) || /^(bold|[6-9]00)$/.test(node.style.fontWeight)) value = "**" + value + "**";
    if (["I","EM"].includes(tag) || node.style.fontStyle === "italic") value = "*" + value + "*";
    if (["DEL","S"].includes(tag) || node.style.textDecorationLine.includes("line-through")) value = "~~" + value + "~~";
    return value;
  }
  function extract(article) {
    const data = identity(article);
    if (!data) return;
    const rich = article.querySelector(longform);
    const title = article.querySelector('[data-testid="twitter-article-title"],[data-testid="twitterArticleTitle"]') || rich?.querySelector("h1");
    const body = rich?.querySelector('[data-testid="twitterArticleRichTextView"],.public-DraftEditor-content,.DraftEditor-root') || rich ||
      article.querySelector('[data-testid="tweetText"]');
    const heading = visible(title) ? title.innerText.trim() : "";
    const hasBody = visible(body);
    let text = hasBody ? markdownNode(body).replace(/\n{3,}/g,"\n\n").trim() : "";
    if (heading && !text.startsWith("# " + escape(heading))) text = "# " + escape(heading) + "\n\n" + text;
    const assets = media(article);
    const refs = assets.map(({el,image,url}) => (image ? "![" + escape(el.alt || "图片") : "[视频") + "](<" + url + ">)");
    const source = "[@" + data.author + " · " + data.time + "](" + data.url + ")";
    return { ...data, assets, title:(heading || (hasBody && body.innerText) || "媒体帖").trim().slice(0,120),
      markdown:[source, text, ...refs].filter(Boolean).join("\n\n") };
  }
  function visibleComments(article, original) {
    if (location.pathname.match(/^\/\w{1,15}\/status\/(\d+)\/?$/i)?.[1] !== original.id) return [];
    const parent = article.closest('[aria-label][role="region"],[data-testid="primaryColumn"],main') || document.body;
    const comments = new Map();
    for (const node of parent.querySelectorAll(tweet + ",h2,[role=heading]")) {
      if (!(article.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      if (!node.matches(tweet)) {
        if (!node.closest(tweet) && /推荐|发现更多|发现其他|查看更多帖子|discover more|more posts|you might like|related posts/i.test(node.innerText)) break;
        continue;
      }
      if (node.closest('[data-testid="placementTracking"]')) continue;
      const data = extract(node);
      if (data && data.id !== original.id) comments.set(data.id, data.markdown);
      if (comments.size >= 100) break;
    }
    return [...comments.values()];
  }

  // Only use counts already available on this exact post. A bookmark toggle is not a count.
  function bookmarkValue(article,post,control) {
    const group=control.closest('[role="group"]');
    for (const label of [control.getAttribute("aria-label"),control.title,group?.getAttribute("aria-label")]) {
      if (!label) continue;
      const value=label.normalize("NFKC");
      const before=value.match(/(\d[\d,]*(?:\.\d+)?\s*(?:[kmb]|千|万|亿)?)\s*(?:个|次|条)?\s*(?:书签|收藏|\bbookmarks?\b)/i);
      const after=value.match(/(?:书签|收藏|\bbookmarks?\b)(?:数|次数)?\s*:?\s*(\d[\d,]*(?:\.\d+)?\s*(?:[kmb]|千|万|亿)?)/i);
      if (before || after) return (before || after)[1].trim().replace(/,+$/,"");
    }
    let amount="";
    function read(event) {
      if (event.target!==article || typeof event.detail!=="string" || event.detail.length>900) return;
      try {
        const data=JSON.parse(event.detail);
        const n=data?.metrics?.bookmarks;
        if (data?.id===post.id && data.handle===post.author.toLowerCase() && Number.isSafeInteger(n) && n>=0)
          amount=n.toLocaleString("zh-CN");
      } catch { /* Incomplete visible post data. */ }
    }
    article.addEventListener("xops:public-post",read);
    try { article.dispatchEvent(new Event("xops:read-public-post",{bubbles:true})); }
    finally { article.removeEventListener("xops:public-post",read); }
    return amount;
  }
  const badgeNumber = new Intl.NumberFormat("zh-CN",{maximumFractionDigits:2});
  function bookmarkText(raw) {
    const n = Number(raw.replaceAll(",", ""));
    if (!Number.isSafeInteger(n) || n < 0) return raw;
    return n >= 1e8 ? badgeNumber.format(n/1e8)+"亿" : n >= 1e4 ? badgeNumber.format(n/1e4)+"万" : badgeNumber.format(n);
  }
  function drawCount(article,post,writes) {
    const control=article.querySelector(bookmarkSelector);
    if (!visible(control) || control.closest(tweet)!==article || control.closest('[data-testid="quoteTweet"],[data-testid="tweetText"]') ||
      control.parentElement.closest('a,button,[role="link"],[role="button"]') || /\d/.test(control.innerText) ||
      visible(article.querySelector('[data-testid="bookmarkCount"]'))) return false;
    const text=bookmarkValue(article,post,control);
    if (!text) return false;
    let badge=counts.get(article);
    if (!badge) {
      badge=make("span","","xops-read-count");
      badge.style.cssText="align-self:center;flex:none;margin-inline:4px 0;color:var(--xops-ink,#71767b);font:var(--xops-count-font,400 13px/16px system-ui);white-space:nowrap";
      badge.onclick=event=>{event.preventDefault();event.stopPropagation();};
      counts.set(article,badge);
    }
    if (badge.dataset.count!==text) {
      badge.dataset.count=text;
      const label=bookmarkText(text);
      if (badge.textContent!==label) badge.textContent=label;
      badge.title="收藏 "+text;
    }
    if (control.nextElementSibling!==badge) writes.push(()=>control.after(badge));
    return true;
  }

  function make(tag, label, cls) {
    const el = document.createElement(tag);
    if (label != null) el.textContent = label;
    if (cls) el.className = cls;
    return el;
  }
  async function folderState(url) {
    const data=await chrome.storage.local.get([key,colorKey]);
    const colors=new Map([["稍后阅读","#56c9b6"]]);
    for (const [name,color] of Object.entries(data[colorKey]||{}))
      if (name && typeof color==="string" && /^#[\da-f]{6}$/i.test(color)) colors.set(name,color);
    const items=data[key];
    const records=Array.isArray(items) ? items.filter(item => /^https:\/\/x\.com\/\w{1,15}\/status\/\d+$/.test(item?.url) &&
      typeof item.folder === "string" && item.folder && typeof item.title === "string") : [];
    const totals=new Map(Array.from(colors.keys(),name=>[name,0]));
    const included=new Set();
    for (const row of records) {
      totals.set(row.folder,(totals.get(row.folder)||0)+1);
      if (row.url===url) included.add(row.folder);
    }
    return {records,colors,totals,included};
  }
  async function saveFolder(post,folder,remove,valid,output) {
    folder=folder.trim().normalize("NFKC").replace(/[\u0000-\u001f]/g,"").slice(0,36);
    if (!folder) {output.textContent = "请填写文件夹名称。"; return;}
    return navigator.locks.request(key, async () => {
      const {records}=await folderState(post.url);
      const url=remove || post.url;
      const next=records.filter(row=>!(row.url===url && row.folder===folder));
      if (!remove) next.unshift({folder,url,author:post.author,title:post.title,time:post.time});
      if (!valid()) return;
      if (next.length>1500) {output.textContent="已达到本地书签上限 1,500 条。"; return;}
      await chrome.storage.local.set({[key]:next});
      return folder;
    });
  }
  const stars = url => chrome.runtime.sendMessage({type:"xops:comments:studio",panel:"supporters",url}).catch(()=>null);
  const css = `
    :host{all:initial; color-scheme:light dark}
    dialog{--bg:#fff;--fg:#142130;--muted:#52657a;--line:#dae3ee;--box:#edf5fc;--blue:#0068af;--hover:#e6f3ff;
      margin:auto;padding:18px;width:min(386px,calc(100vw - 24px));box-sizing:border-box;background:var(--bg);color:var(--fg);
      font:14px/1.55 "Segoe UI","Microsoft YaHei UI",sans-serif;max-height:90vh;border:1px solid var(--line);border-radius:18px;
      box-shadow:0 18px 70px #06183140;overflow:auto;overscroll-behavior:contain}
    dialog::backdrop{background:#06122173}
    dialog.dark,dialog.viewer{--bg:#151e29;--fg:#f4f8ff;--muted:#afc0d5;--line:#344257;--blue:#76c4ff;--box:#202d3d;--hover:#2a3b52}
    header,.row,.toolbar{display:flex;align-items:center;gap:8px}header{justify-content:space-between;margin-bottom:8px}
    strong{font-size:16px}small,output{display:block;color:var(--muted);font-size:12px;overflow-wrap:anywhere;margin:8px 0}
    button,input,select{font:inherit;border:0;background:var(--box);color:inherit;padding:8px 12px;border-radius:10px;min-width:0}
    input,select{flex:1;border:1px solid var(--line);box-sizing:border-box}
    button,a{cursor:pointer}button:hover,a:hover{background:var(--hover);color:var(--blue)}
    button:disabled{opacity:.5;cursor:default}button.link{color:var(--blue);background:none;padding:5px}
    button.primary{background:#1d91eb;color:#fff;font-weight:600}
    button svg{pointer-events:none;width:16px;height:16px;vertical-align:-3px;margin-inline-end:5px}
    button.full svg{width:19px;height:19px;vertical-align:-4px;margin-inline-end:10px;color:var(--blue)}
    button.full{display:block;width:100%;text-align:left;margin:6px 0;font-weight:550;padding:11px 12px}
    :focus-visible{outline:2px solid #37aaff;outline-offset:2px}
    .row{margin:10px 0}.item{border-top:1px solid var(--line);padding:10px 0;margin:0}
    a{color:var(--blue);flex:1;overflow-wrap:anywhere;text-decoration:none}a span{color:var(--fg);display:block;font-size:13px}
    .item button{font-size:12px;padding:5px}.saved{max-height:36vh;overflow:auto}
    dialog.viewer{width:96vw;height:94vh;max-height:94vh;display:flex;flex-direction:column;padding:12px;overflow:hidden}
    .toolbar{flex-wrap:wrap;justify-content:center;margin:0 0 8px}.toolbar button{min-width:34px;padding:5px 10px}
    .canvas{background:#090d12;border-radius:10px;overflow:auto;overscroll-behavior:contain;min-height:0;flex:1;display:flex}
    canvas{margin:auto;flex:none;touch-action:none;cursor:grab}canvas:active{cursor:grabbing}
  `;
  function open(article) {
    const post = extract(article);
    if (!post || !permitted()) return;
    panel?.close();
    const host = make("div");
    host.id = "xops-reader";
    // Keep local folder data out of the page's accessible DOM.
    const root = host.attachShadow({mode:"closed"});
    const dialog = make("dialog");
    root.append(make("style", css), dialog);
    document.documentElement.append(host);
    const brownout = getComputedStyle(article).color.match(/\d+/g);
    const dark = brownout && Number(brownout[0]) > 150;
    const output = make("output");
    let hotkeys;
    const close = () => {
      if (panel?.host !== host) return;
      panel = null;
      dialog.close();
      host.remove();
    };
    const valid = () => {
      if (panel?.host === host && panel.path === location.pathname && permitted() && identity(article)?.url===post.url) return true;
      close();
      return false;
    };
    panel = {host, close, path:location.pathname};
    function action(label, fn, cls = "", icon = "") {
      const b = make("button", label, cls);
      if (icon && globalThis.XOpsIcons) b.prepend(globalThis.XOpsIcons.make(icon));
      b.type = "button";
      b.addEventListener("click", async event => {
        if (!event.isTrusted || !valid()) return;
        try { await fn(); }
        catch { output.textContent = "操作没有完成，请检查浏览器的剪贴板或本地存储权限。"; }
      });
      return b;
    }
    function header(label, viewer = false) {
      hotkeys = null;
      output.textContent = "";
      dialog.className = viewer ? "viewer" : dark ? "dark" : "";
      dialog.setAttribute("aria-label",label);
      const line = make("header");
      line.append(make("strong",label),action("关闭", close,"link","close"));
      dialog.replaceChildren(line);
    }
    function showMenu() {
      header("阅读工具");
      const photos = post.assets.filter(x => x.image);
      const detail = make("small", "@" + post.author + " · " + post.title.slice(0,55));
      const copy = async comments => {
        const suffix = comments.length ? "\n\n## 当前页可见回复（含串文）\n\n" + comments.join("\n\n---\n\n") : "";
        await navigator.clipboard.writeText(post.markdown + suffix);
        output.textContent = comments.length ? "已复制正文和 " + comments.length + " 条可见回复。" : "已复制 Markdown 与原帖链接。";
      };
      const copyPost = action("复制为 Markdown", () => copy([]), "full","copy");
      const copyReplies = action("连同可见回复复制", async () => {
        if (identity(article)?.id !== post.id) { close(); return; }
        const replies = visibleComments(article, post);
        if (!replies.length) { output.textContent = "请打开原帖详情，等回复加载后再复制。"; return; }
        await copy(replies);
      }, "full","reply");
      dialog.append(detail);
      if (options.markdown) dialog.append(copyPost,copyReplies);
      if (options.stars) dialog.append(action("感谢星图", async () => {
        const result=await stars(post.url);
        if (result?.ok) close();
        else output.textContent=result?.error || "请从扩展工具栏打开感谢星图。";
      },"full","supporters"));
      if (options.folders) dialog.append(action("本地书签与文件夹", showFolders,"full","bookmark"));
      if (photos.length) dialog.append(action("图片查看器 · " + photos.length + " 张", () => showViewer(photos),"full","image"));
      dialog.append(output);
      const first=dialog.querySelector("button.full");
      if (first) {
        first.autofocus=true;
        if (dialog.open) first.focus();
      }
    }
    async function showFolders() {
      let {records,colors,totals,included}=await folderState(post.url);
      if (!valid()) return;
      header("本地书签");
      const folders = make("select");
      folders.setAttribute("aria-label","文件夹");
      const input = make("input");
      input.maxLength = 36;
      input.placeholder = "新建文件夹并收藏";
      input.setAttribute("aria-label",input.placeholder);
      const listing = make("div", "", "saved");
      const folderLine = make("div", "", "row");
      const addLine = make("div", "", "row");
      const nav = make("div", "", "row");
      const selected = () => records.filter(entry => entry.folder === folders.value);
      async function modify(folder, remove) {
        const name=await saveFolder(post,folder,remove,valid,output);
        if (!name) return;
        ({records,colors,totals,included}=await folderState(post.url));
        if (!valid()) return;
        input.value = "";
        draw(name);
        output.textContent = remove ? "已从本地文件夹移除。" : "已收藏到「" + name + "」。";
      }
      function draw(folder) {
        folders.replaceChildren();
        for (const [name,n] of totals) folders.add(new Option(name+" · "+n+" 条"+(included.has(name)?" · 已收藏":""),name));
        folders.value = Array.from(folders.options).some(o => o.value === folder) ? folder : "稍后阅读";
        folders.style.borderInlineStart="6px solid "+(colors.get(folders.value)||"#56c9b6");
        listing.replaceChildren();
        const rows = selected();
        output.textContent = rows.length + " 条书签，仅保存在此浏览器。";
        for (const row of rows) {
          const line = make("div","","row item");
          const link = make("a","@" + row.author);
          link.append(make("span",row.title));
          link.href = row.url;
          link.rel = "noopener noreferrer";
          link.target = "_blank";
          link.onclick = event => { if (!event.isTrusted || !valid()) event.preventDefault(); };
          line.append(link,action("移除",() => modify(row.folder, row.url)));
          listing.append(line);
        }
      }
      const save = action("收藏到此处",() => modify(folders.value),"primary");
      folderLine.append(folders,save);
      addLine.append(input,action("新建并收藏",() => modify(input.value)));
      nav.append(action("返回",showMenu,"link","undo"));
      if (options.markdown) nav.append(action("导出此文件夹 Markdown",() => {
        if (!selected().length) {output.textContent = "当前文件夹为空。"; return;}
        const text = "# " + escape(folders.value) + "\n\n" + selected().map(item =>
          "- [" + escape(item.title.replace(/[\r\n]+/g," ")) + "](" + item.url + ") · @" + item.author + " · " + item.time).join("\n");
        const link = make("a");
        link.href = URL.createObjectURL(new Blob([text],{type:"text/markdown;charset=utf-8"}));
        link.download = "X-" + folders.value.replace(/[<>:"/\\|?*]/g,"_") + ".md";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      },"link","download"));
      folders.onchange = () => draw(folders.value);
      dialog.append(folderLine,addLine,output,listing,nav);
      draw(records.find(item=>item.url===post.url)?.folder || "稍后阅读");
      folders.focus();
    }
    function showViewer(photos) {
      header("图片查看器",true);
      const toolbar = make("div","","toolbar");
      const viewport = make("div","","canvas");
      const surface = make("canvas");
      surface.setAttribute("role","img");
      viewport.append(surface);
      dialog.append(toolbar,viewport,output);
      let index = 0, scale = 1, mode = "fit", dragging;
      function size(value, anchor) {
        const w = viewport.clientWidth, h = viewport.clientHeight;
        const x = anchor?.x ?? w / 2, y = anchor?.y ?? h / 2;
        const oldWidth = Math.max(1,surface.clientWidth), oldHeight = Math.max(1,surface.clientHeight);
        const rx = (viewport.scrollLeft + x - Math.max(0,(w - oldWidth)/2)) / oldWidth;
        const ry = (viewport.scrollTop + y - Math.max(0,(h - oldHeight)/2)) / oldHeight;
        mode = value;
        scale = value === "fit" ? Math.min(1,w / surface.width,h / surface.height) :
          value === "long" ? Math.min(900,w-16) / surface.width :
          Math.max(0.01,Math.min(12,value));
        surface.style.width = surface.width * scale + "px";
        surface.style.height = surface.height * scale + "px";
        output.textContent = (index + 1) + " / " + photos.length + "　" + Math.round(scale * 100) + "%　← → 切图 · + − 缩放 · 0 适应 · L 长图";
        viewport.scrollLeft = typeof value === "number" ? rx * surface.clientWidth - x : 0;
        viewport.scrollTop = typeof value === "number" ? ry * surface.clientHeight - y : 0;
      }
      function paint(offset = 0) {
        index = (index + photos.length + offset) % photos.length;
        const {el,url} = photos[index];
        // Render pixels already present in the page. Do not request a second image URL.
        if (!el.naturalWidth || (el.currentSrc || el.src) !== url) {
          surface.width = surface.height = 1;
          output.textContent = "这张图尚未加载完成，请等图片出现后重试。";
          return;
        }
        const divisor = Math.max(1,el.naturalWidth/16384,el.naturalHeight/16384,Math.sqrt(el.naturalWidth * el.naturalHeight / 24000000));
        surface.width = Math.max(1,Math.round(el.naturalWidth/divisor));
        surface.height = Math.max(1,Math.round(el.naturalHeight/divisor));
        surface.setAttribute("aria-label", el.alt || "图片 " + (index+1));
        surface.getContext("2d").drawImage(el,0,0,surface.width,surface.height);
        size("fit");
      }
      toolbar.append(action("返回",showMenu));
      if (photos.length > 1) toolbar.append(action("上一张",()=>paint(-1)),action("下一张",()=>paint(1)));
      toolbar.append(action("−",()=>size(scale/1.3)),action("+",()=>size(scale*1.3)),action("适应",()=>size("fit")),action("长图",()=>size("long")));
      const point = e => {
        const r = viewport.getBoundingClientRect();
        return {x:e.clientX - r.left, y:e.clientY - r.top};
      };
      viewport.addEventListener("wheel",e => {
        if (mode === "long" && !e.ctrlKey) return;
        e.preventDefault();
        size(scale * (e.deltaY < 0 ? 1.2 : 1/1.2), point(e));
      }, {passive:false});
      surface.ondblclick = e => size(mode === "fit" ? Math.max(scale * 2,1) : "fit", point(e));
      surface.onpointerdown = e => {
        if (e.button !== 0) return;
        surface.setPointerCapture(e.pointerId);
        dragging = {x:e.clientX + viewport.scrollLeft, y:e.clientY + viewport.scrollTop};
      };
      surface.onpointermove = e => {
        if (!dragging) return;
        viewport.scrollTo(dragging.x - e.clientX,dragging.y - e.clientY);
      };
      surface.onlostpointercapture = () => {dragging = null;};
      hotkeys = event => {
        const keys = {
          ArrowLeft:()=>paint(-1), ArrowRight:()=>paint(1), "+":()=>size(scale*1.25), "=":()=>size(scale*1.25),
          "-":()=>size(scale/1.25), "0":()=>size("fit"), l:()=>size("long"), L:()=>size("long"),
          ArrowDown:()=>viewport.scrollBy(0,100), ArrowUp:()=>viewport.scrollBy(0,-100)
        };
        if (!Object.hasOwn(keys,event.key) || event.ctrlKey || event.metaKey || event.altKey) return;
        event.preventDefault();
        keys[event.key]();
      };
      paint();
      toolbar.firstElementChild.focus();
    }
    dialog.oncancel = close;
    dialog.onclick = e => {
      e.stopPropagation();
      if (e.target === dialog && !dialog.matches(":hover")) close();
    };
    dialog.onkeydown = e => {
      e.stopPropagation();
      if (valid()) hotkeys?.(e);
    };
    showMenu();
    dialog.showModal();
  }

  function inject(article, parent) {
    const b = make("button",null,"xops-read-entry");
    b.type = "button";
    b.title = "阅读工具";
    b.setAttribute("aria-label","阅读工具");
    b.setAttribute("aria-haspopup","dialog");
    b.style.cssText = "display:inline-flex;align-items:center;justify-content:center;flex:none;cursor:pointer;border:0;background:transparent;border-radius:50%;width:28px;height:28px;margin-block:-4px;color:var(--xops-ink,#71767b);padding:0";
    const book = globalThis.XOpsIcons?.make("book");
    if (book) {
      book.style.cssText = "display:block;width:20px;height:20px;pointer-events:none";
      b.append(book);
    } else b.textContent="读";
    b.onmouseenter = () => { b.style.background = "#1d9bf023"; b.style.color = "#1d9bf0"; };
    b.onmouseleave = () => { b.style.background = "transparent"; b.style.color = "var(--xops-ink,#71767b)"; };
    b.onclick = e => {
      e.preventDefault();
      e.stopPropagation();
      if (e.isTrusted && permitted()) open(article);
    };
    b.onkeydown = e => e.stopPropagation();
    parent.append(b);
    mountPoints.set(article,b);
  }

  // Bind temporary controls to this exact action bar. X may recycle a post while a menu is open.
  function owner(control) {
    const article=control?.closest(tweet);
    if (!article || !permitted() || !visible(control) || control.disabled || control.getAttribute("aria-disabled")==="true" ||
        control.closest('[role="group"]')?.closest(tweet)!==article ||
        control.parentElement.closest('a,button,[role="link"],[role="button"],[data-testid="quoteTweet"],[data-testid="tweetText"]')) return;
    const time=article.querySelector('a[href*="/status/"] time[datetime]');
    if (time?.closest(tweet)!==article || time.closest('[data-testid="quoteTweet"],[data-testid="tweetText"],div[role="link"]')) return;
    const post=identity(article);
    if (post) return {control,article,url:post.url,path:location.pathname};
  }
  function current(context) {
    const now=owner(context.control);
    return now?.article===context.article && now.url===context.url && now.path===context.path;
  }
  let share,quick;
  function clearShare() {
    share?.actions?.remove();
    clearTimeout(share?.timer);
    share=null;
  }
  function visibleMenus() {
    const menus=new Set();
    for (const el of document.querySelectorAll('[role="menu"],[data-testid="Dropdown"]')) {
      const menu=el.closest('[role="menu"]') || el.querySelector('[role="menu"]') || el;
      if (visible(menu) && !menu.closest(tweet)) menus.add(menu);
    }
    return menus;
  }
  function shareMenu(menu,control) {
    const ids=control.getAttribute("aria-controls") || control.getAttribute("aria-owns");
    if (ids && !ids.split(/\s+/).some(id=>document.getElementById(id)?.contains(menu))) return false;
    if (control.getAttribute("aria-expanded")==="false") return false;
    const labels=Array.from(menu.querySelectorAll('[role="menuitem"]'))
      .filter(item=>!item.closest(".xops-share-actions") && visible(item))
      .map(item=> (item.innerText || item.getAttribute("aria-label") || "").trim().replace(/\s+/g," "));
    return labels.some(t=>/^(?:copy (?:post |tweet )?link|复制(?:帖子|推文)?链接|複製(?:貼文|推文)?連結)$/i.test(t)) &&
      labels.some(t=>/^(?:send via direct message|share (?:post |tweet )?via|embed (?:post|tweet)|(?:通过|透過)?私[信訊]发?送|透過私人訊息發送|嵌入(?:推文|帖子|貼文)|分享(?:至|到|帖子|推文|貼文))(?:\s*[.…]+)?$/i.test(t)) &&
      !labels.some(t=>/^(?:repost|retweet|quote|report|block|switch account|转发|转帖|引用|切换账号|举报|屏蔽)/i.test(t));
  }
  function syncShare() {
    const ctx=share;
    if (!ctx) return;
    if (!current(ctx) || (!options.stars && !options.markdown)) return clearShare();
    const fresh=[...visibleMenus()].filter(menu=>!ctx.prior.has(menu));
    if (fresh.length>1 || (ctx.menu && (fresh[0]!==ctx.menu || !ctx.menu.contains(ctx.actions)))) return clearShare();
    const menu=fresh[0];
    if (!menu || !shareMenu(menu,ctx.control)) {
      if (ctx.menu) clearShare();
      return;
    }
    if (ctx.menu) return;
    clearTimeout(ctx.timer);
    ctx.menu=menu;
    const actions=ctx.actions=make("div",null,"xops-share-actions");
    actions.style.cssText="border-top:1px solid #8398ad44;flex:none;display:flex;flex-direction:column";
    const color=getComputedStyle(menu.querySelector('[role="menuitem"]')).color;
    function add(label,icon,run) {
      const button=make("button",label);
      button.type="button";
      button.setAttribute("role","menuitem");
      button.style.cssText="display:flex;align-items:center;gap:12px;text-align:left;padding:11px 16px;cursor:pointer;font:600 14px system-ui;background:transparent;border:0";
      button.style.color=color;
      const glyph=globalThis.XOpsIcons?.make(icon);
      if (glyph) {
        glyph.style.cssText="width:18px;height:18px;color:#1d9bf0";
        button.prepend(glyph);
      }
      button.onmouseenter=()=>button.style.background="#8398ad20";
      button.onmouseleave=()=>button.style.background="transparent";
      button.onclick=async event=>{
        event.preventDefault();
        event.stopPropagation();
        if (!event.isTrusted || share!==ctx || !menu.contains(button)) return;
        syncShare();
        if (share!==ctx) return;
        const post=extract(ctx.article);
        if (post?.url!==ctx.url) return clearShare();
        try { button.lastChild.textContent=await run(post); }
        catch { button.lastChild.textContent="操作失败，点击重试"; }
      };
      actions.append(button);
    }
    if (options.markdown) add("复制为 Markdown","copy",async post=>{
      await navigator.clipboard.writeText(post.markdown);
      return "已复制 Markdown";
    });
    if (options.stars) add("感谢星图","supporters",async post=>(await stars(post.url))?.ok ? "已打开感谢星图" : "打开失败，点击重试");
    menu.append(actions);
  }
  document.addEventListener("click",event=>{
    if (!enabled || !event.isTrusted || share?.actions?.contains(event.target)) return;
    clearShare();
    if (!options.stars && !options.markdown) return;
    const control=event.target.closest?.('button,[role="button"]');
    if (!control || !(/^(?:share|shareButton|sharePost)$/.test(control.dataset.testid) ||
        /^(?:share(?: post| tweet)?|分享(?:这条|此)?(?:推文|帖子|貼文)?|共享(?:帖子)?)$/i.test(control.getAttribute("aria-label")?.trim()))) return;
    const ctx=owner(control);
    if (!ctx) return;
    share={...ctx,prior:visibleMenus(),timer:setTimeout(clearShare,1600)};
    requestAnimationFrame(syncShare);
  },true);

  function closeQuick() {
    clearTimeout(quick?.timer);
    quick?.host.remove();
    quick=null;
  }
  function deferClose() {
    if (!quick) return;
    clearTimeout(quick.timer);
    quick.timer=setTimeout(closeQuick,200);
  }
  async function quickFolders(ctx) {
    const post=extract(ctx.article);
    if (post?.url!==ctx.url) return;
    closeQuick();
    const host=ctx.host=make("div");
    quick=ctx;
    host.id="xops-quick-folders";
    host.style.cssText="position:fixed;z-index:2147483646;visibility:hidden";
    const root=host.attachShadow({mode:"closed"});
    const card=make("section");
    const list=make("div","","list");
    const output=make("output","仅保存在本机，不会更改 X 书签。");
    const input=make("input");
    input.maxLength=36;
    input.placeholder="新建文件夹";
    input.setAttribute("aria-label",input.placeholder);
    const add=make("button","新建并收藏");
    add.type="button";
    const line=make("div","","line");
    line.append(input,add);
    card.append(make("strong","本地书签"),output,list,line);
    if (Number(getComputedStyle(ctx.control).color.match(/\d+/)?.[0])>150) card.className="dark";
    root.append(make("style",`
      :host{all:initial}
      section{--bg:#fff;--tx:#122131;--dim:#54667b;--border:#dce5ee;--hover:#edf5fc;
        width:min(282px,calc(100vw - 20px));box-sizing:border-box;display:flex;flex-direction:column;
        background:var(--bg);color:var(--tx);padding:12px;border-radius:15px;font:13px/1.5 system-ui,sans-serif;
        border:1px solid var(--border);box-shadow:0 6px 28px #06183136;overflow:auto;overscroll-behavior:contain}
      .dark{--bg:#15202b;--tx:#f4f8ff;--dim:#afc0d5;--border:#344257;--hover:#203347}
      output{color:var(--dim);font-size:12px;overflow-wrap:anywhere;margin:3px 0 8px}
      .list{overflow:auto;max-height:170px;overscroll-behavior:contain}
      button,input{font:inherit;color:inherit;background:none;border:0;padding:7px 8px;border-radius:8px}
      button{display:flex;align-items:center;gap:7px;width:100%;cursor:pointer}
      button:hover,button:disabled{background:var(--hover)}button:disabled{cursor:default}
      i{width:9px;height:9px;border-radius:50%}span{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:left}
      small{color:var(--dim)}.line{display:flex;gap:6px;margin-top:8px}
      input{flex:1;min-width:0;background:var(--hover)}.line button{width:auto;background:#087abf;color:white}
      :focus-visible{outline:2px solid #37aaff;outline-offset:-2px}
    `),card);
    const valid=()=>quick===ctx && options.folders && ctx.control.matches(bookmarkSelector) && current(ctx);
    async function draw() {
      const {totals,included,colors}=await folderState(post.url);
      if (!valid()) return;
      list.replaceChildren();
      for (const [name,count] of totals) {
        const b=make("button");
        b.type="button";
        b.disabled=included.has(name);
        const dot=make("i");
        dot.style.backgroundColor=colors.get(name)||"#56c9b6";
        b.append(dot,make("span",name),make("small",(b.disabled?"已收藏 · ":"")+count+" 条"));
        b.onclick=event=>save(event,name);
        list.append(b);
      }
      const box=ctx.control.getBoundingClientRect();
      const below=innerHeight-box.bottom;
      const above=below<320 && box.top>below;
      card.style.maxHeight=Math.max(0,(above?box.top:below)-16)+"px";
      host.style.left=Math.max(8,Math.min(box.right-host.offsetWidth,innerWidth-host.offsetWidth-8))+"px";
      host.style.top=above?"auto":box.bottom+5+"px";
      host.style.bottom=above?(innerHeight-box.top+5)+"px":"auto";
      host.style.visibility="visible";
    }
    async function save(event,name) {
      if (!event.isTrusted || !valid()) return;
      try {
        const saved=await saveFolder(post,name,undefined,valid,output);
        if (!saved || !valid()) return;
        input.value="";
        output.textContent="已收藏到「"+saved+"」。";
        await draw();
      } catch {output.textContent="未能保存，请检查本地存储权限。";}
    }
    add.onclick=event=>save(event,input.value);
    input.onkeydown=event=>{
      if (event.key==="Enter" && !event.isComposing) save(event,input.value);
    };
    for (const type of ["click","pointerdown","keydown"]) root.addEventListener(type,event=>event.stopPropagation());
    host.onpointerenter=()=>clearTimeout(ctx.timer);
    host.onpointerleave=deferClose;
    document.documentElement.append(host);
    try {await draw();} catch {if (quick===ctx) closeQuick();}
  }
  document.addEventListener("pointerover",event=>{
    if (!enabled || !options.folders || !event.isTrusted || event.pointerType==="touch") return;
    const control=event.target.closest?.(bookmarkSelector);
    if (!control || !control.matches('button,[role="button"]')) return;
    if (quick?.control===control && current(quick)) return clearTimeout(quick.timer);
    const ctx=owner(control);
    if (ctx) quickFolders(ctx);
  },true);
  document.addEventListener("pointerout",event=>{
    if (quick?.control.contains(event.target) && !quick.control.contains(event.relatedTarget)) deferClose();
  },true);
  document.addEventListener("pointerdown",event=>{
    if (quick && event.target!==quick.host) closeQuick();
    if (share && !share.actions?.contains(event.target)) clearShare();
  },true);
  document.addEventListener("keydown",event=>{
    if (event.key==="Escape") {closeQuick();clearShare();}
  },true);
  addEventListener("resize",closeQuick);
  addEventListener("scroll",closeQuick,true);

  let seen = new WeakSet(), dirty = new WeakSet(), fullScan = false, mountPending = false;
  function sync(partial = false, overlayChecked = false) {
    clearTimeout(timer);
    timer = 0;
    if (!overlayChecked && enabled && (mountPoints.size || counts.size) && globalThis.xOpsFeedOverlay?.()) {
      fullScan = true;
      return;
    }
    observer.disconnect();
    const active = permitted(true), path = location.pathname;
    const reuse = partial && !fullScan && path === locationKey;
    fullScan = false;
    const next = new WeakSet();
    if (!active || path !== locationKey) panel?.close();
    syncShare();
    if (quick && (!quick.control.matches(bookmarkSelector) || !current(quick))) closeQuick();
    locationKey = path;
    const live = new Set();
    const withCounts=new Set(), writes=[], groups=new Set();
    if (active) {
      for (const article of document.querySelectorAll(tweet)) {
        next.add(article);
        if (reuse && seen.has(article) && !dirty.has(article)) {
          if (mountPoints.has(article)) live.add(article);
          if (counts.has(article)) withCounts.add(article);
          if (live.size === 100) break;
          continue;
        }
        const post=identity(article);
        if (!post) continue;
        if (options.counts && drawCount(article,post,writes)) {
          withCounts.add(article);
          groups.add(article.querySelector(bookmarkSelector)?.closest('[role="group"]'));
        }
        if (!options.markdown && !options.stars && !options.folders && !media(article).some(item=>item.image)) continue;
        // Video controls can be the first labelled group in a post.
        const group = article.querySelector('[data-testid="reply"],[data-testid="like"],[data-testid="unlike"],'+bookmarkSelector)?.closest('[role="group"]')
          || article.querySelector('[role="group"][aria-label]');
        const parent = group && !group.closest('a,button') && group.closest(tweet)===article ? group : article;
        if (parent===group) groups.add(group);
        if (parent===article) {
          // Never add a separate column beside the avatar while action buttons are loading.
          const layout = getComputedStyle(article);
          if (layout.display.includes("grid") || (layout.display.includes("flex") && layout.flexDirection.startsWith("row"))) continue;
        }
        live.add(article);
        const current = mountPoints.get(article);
        if (current?.parentElement !== parent) {
          writes.push(()=>{
            current?.remove();
            inject(article,parent);
          });
        }
        if (live.size === 100) break;
      }
    }
    for (const write of writes) write();
    seen = next;
    dirty = new WeakSet();
    for (const [article, button] of mountPoints) {
      if (live.has(article)) continue;
      if (button.isConnected) groups.add(button.parentElement);
      button.remove();
      mountPoints.delete(article);
    }
    for (const [article,badge] of counts) if (!withCounts.has(article)) {
      if (badge.isConnected) groups.add(badge.closest('[role="group"]'));
      badge.remove();
      counts.delete(article);
    }
    for (const group of groups) globalThis.xOpsMarkActionBar?.(group);
    if (enabled) observer.observe(document.body,{childList:true,subtree:true,characterData:true,attributeFilter:["href","data-testid","datetime","aria-label","data-xops-collapsed","aria-hidden","inert","aria-expanded","hidden"]});
  }
  function schedule() {
    fullScan = true;
    queueSync();
  }
  function queueSync() {
    if (!timer) timer = setTimeout(()=>sync(true),100);
  }
  // Timeline can flush these reads before inserting its badges. Keep the
  // separate microtask for reading-only mode and standalone installations.
  function flushMounts(overlayChecked = false) {
    if (!mountPending) return;
    mountPending = false;
    sync(true,overlayChecked);
  }
  globalThis.xOpsFlushReading = flushMounts;
  const observer = new MutationObserver(records=>{
    if (!chrome.runtime?.id) { observer.disconnect(); return; }
    if (document.hidden) { fullScan = true; return; }
    let mounted = false, affected = false;
    if (locationKey !== location.pathname) fullScan = true;
    for (const record of records) {
      const node = record.target.nodeType === 1 ? record.target : record.target.parentElement;
      if (!node?.isConnected || node.closest(".xops-feed-info,.xops-view-total,[data-xops-orbit],[role=slider]")) continue;
      const article = node.closest(tweet);
      if (article) {
        if (record.type === "childList" && !record.removedNodes.length &&
            [...record.addedNodes].every(n=>n.matches?.(".xops-feed-info,.xops-view-total,[data-xops-orbit]"))) continue;
        dirty.add(article);
        affected = true;
        if (!seen.has(article)) mounted = true;
      } else if (record.type === "childList") {
        for (const child of record.addedNodes) {
          if (child.nodeType !== 1) continue;
          if (child.matches(tweet)) { mounted = true; dirty.add(child); }
          else for (const post of child.querySelectorAll(tweet)) { mounted = true; dirty.add(post); }
        }
        if (record.removedNodes.length && !affected) affected = [...record.removedNodes].some(
          child=>child.nodeType === 1 && (child.matches(tweet) || child.querySelector(tweet)));
      } else if (record.type === "attributes" && node.querySelector(tweet)) fullScan = true;
    }
    // Mount inline controls in the same rendering turn as the post badges.
    if (mounted) {
      if (!mountPending) {
        mountPending = true;
        queueMicrotask(flushMounts);
      }
    } else if (affected || fullScan || share || quick) queueSync();
  });
  XOpsAccount.onChange(()=>{ if (enabled) schedule(); });
  document.addEventListener("visibilitychange",()=>{ if (!document.hidden && enabled) schedule(); });
  function configure(feed) {
    enabled = feed?.enabled === true && feed.reading !== false;
    const next={markdown:feed?.readingMarkdown!==false,stars:chrome.runtime.getManifest().action.default_popup!=="popup.html" && feed?.readingStars!==false,
      folders:feed?.readingFolders!==false,counts:feed?.readingCounts!==false};
    if (!enabled || Object.keys(next).some(name=>next[name]!==options[name])) {
      panel?.close();
      clearShare();
      closeQuick();
    }
    options=next;
    clearTimeout(timer);
    sync();
  }
  addEventListener("popstate",schedule);
  window.navigation?.addEventListener("navigatesuccess",()=>{if(enabled) schedule();});
  chrome.storage.onChanged.addListener((changes,area) => {
    if (area === "local" && changes.xOpsFeed) configure(changes.xOpsFeed.newValue);
  });
  chrome.storage.local.get("xOpsFeed").then(data => configure(data.xOpsFeed)).catch(()=>configure());
})();
