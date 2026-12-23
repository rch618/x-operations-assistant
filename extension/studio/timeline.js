"use strict";

(() => {
  const studioUrl = chrome.runtime.getURL("studio/index.html");
  const popupUrl = chrome.runtime.getURL("popup.html");
  const tweetSelector = ':is(article[data-testid="tweet"],[role="article"][data-href*="/status/"] > article[role="none"])';
  const ignored = '[hidden],[aria-hidden="true"],[role="dialog"],[contenteditable="true"],[data-testid="DMDrawer"],[data-testid="tweetTextarea_0"]';
  const marker = "data-xops-collapsed";
  const labels = { mutual: "互关", follower: "关注你", following: "已关注" };
  const limitsKey = "xOpsRadar.thresholds.v1";
  const {iconKey,readIcons,neutral} = XOpsIcons;
  let velocityIcons = readIcons();
  const paletteKey = "xOpsVelocityColorsV1";
  const {night:defaultNight,day:defaultDay,readLimits} = XOpsIcons.scale;
  let colors = defaultNight;
  function setColors(value) {
    colors=defaultNight.map((color,i)=>Array.isArray(value) && typeof value[i]==="string" && /^#[0-9a-f]{6}$/i.test(value[i]) ? value[i].toLowerCase() : color);
  }
  function velocityCss() {
    return ".xops-feed-info .xops-tier-base{--xops-day:"+neutral.day+";--xops-night:"+neutral.night+"}"+
      colors.map((color,index)=>{
      const day = color===defaultNight[index] ? defaultDay[index] : color;
      return ".xops-feed-info .xops-tier-"+index+"{--xops-day:"+day+";--xops-night:"+color+"}";
    }).join("\n");
  }
  const format = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
  const floorKey="xOpsVelocityFloorV1";
  let limits, floor;
  function setLimits(values, minimum) {
    [floor,...limits] = readLimits(values,minimum);
  }
  setLimits();
  const expanded = new Set();
  const filtered = new Map();
  const texts = new Set();
  const replyFilterKey = XReplyFilter.key;
  let replyFilter = XReplyFilter.compile();
  function setReplyFilter(value) {
    try { replyFilter=XReplyFilter.compile(value); }
    catch { replyFilter=XReplyFilter.compile(); }
  }
  function advancedReply(article, post, relation, protectedPost) {
    if (!replyFilter.prefs.enabled || post.own || relation.starred) return {};
    const thread=location.pathname.match(/^\/\w{1,15}\/status\/(\d+)\/?$/);
    if (!thread || post.url.endsWith("/"+thread[1]) || (board.open && board.protectedAuthor(post.author))) return {};
    const following=protectedPost || authorFacts(article,post).youFollow===true;
    const links=Array.from(article.querySelectorAll('[data-testid="tweetText"] a[href]'))
      .filter(node=>node.closest(tweetSelector)===article && !node.closest('[role="link"],[aria-hidden=true]') &&
        !xPath(node).match(/^\/\w{1,15}\/?$/))
      .map(node=>node.href);
    const promoted=!!(article.closest('[data-testid="placementTracking"]') ||
      article.querySelector('[data-testid="promotedIndicator"],[data-testid="promotedTweet"]'));
    return replyFilter.evaluate({author:post.author,content:post.text,following,promoted,links});
  }
  function replyReason(article, post, content) {
    const thread = location.pathname.match(/\/status\/(\d+)/);
    if (!thread || post.url.endsWith("/" + thread[1])) return "";
    const text = content.replace(/@\w+|https?:\/\/\S+/g,"").trim();
    if (feed.links && !text && /https?:\/\//.test(content) && !article.querySelector("video,[data-testid=tweetPhoto]")) return "只有链接";
    if (feed.emoji && text && !/[\p{Letter}\p{Number}]/u.test(text) && /\p{Extended_Pictographic}/u.test(text)) return "只有表情";
    if (feed.repeated && text.length >= 8) {
      const normalized = text.replace(/\s+/g,"");
      if (texts.has(normalized)) return "本页重复回复";
      texts.add(normalized);
    }
    if (feed.bait && /(?:主页|私信|看置顶|加群|扫码|点我).{0,10}(?:领[取奖]|福利|返利|赚钱|免费|资源|返现)|(?:互关|回关).{0,6}(?:必回|秒回|百分百)|(?:claim|join).{1,15}(?:airdrop|guaranteed profit)/iu.test(content)) return "疑似引流";
    return "";
  }
  const badges = new Map();
  const viewTotals = new Map();
  const samples = new Map();
  const {sampleTime,rateText,describe,staleAfter} = XOpsLeaderboard;
  const historyByPost = XOpsLeaderboard.createHistory();
  function observeFlow(post, now) {
    return historyByPost.observe(post.url.split("/").pop(),post.views,Date.parse(post.postedAt),now);
  }
  let clock = 0, lastScan = 0;
  const style = document.createElement("style");
  let feed = {};
  let relations = {};
  let scheduled = 0, fullScan = false, mountPending = false, lastFullScan = 0;
  let rendered = new Map(), dirty = new WeakSet();
  let expiry = 0;
  let currentPath = "";
  // Only the document scroll counts. Scrolling a panel should never pause the feed.
  let lastScroll = -Infinity, lastY = window.scrollY, fastUntil = 0, settleTimer = 0;
  const fastScroll = () => performance.now() < fastUntil;
  function settle() {
    const remaining = fastUntil - performance.now();
    if (remaining > 0) { settleTimer = setTimeout(settle,Math.ceil(remaining)); return; }
    settleTimer = 0;
    if (!feed.enabled || document.hidden || !chrome.runtime?.id) return;
    if (board.open) board.settle();
    if (samples.size && sampleTime() - lastFullScan >= 5000) schedule();
  }
  window.addEventListener("scroll",()=>{
    if (!feed.enabled || document.hidden || !chrome.runtime?.id) return;
    const now = performance.now(), y = window.scrollY;
    const distance = Math.abs(y-lastY), elapsed = now-lastScroll;
    lastScroll = now;
    lastY = y;
    if (!distance) return;
    if (distance >= 160 || elapsed < 180 && distance > Math.max(16,elapsed*1.35)) {
      fastUntil = now + 155;
      if (!settleTimer) {
        if (board.open) board.pauseLink();
        settleTimer = setTimeout(settle,160);
      }
    }
  },{passive:true});
  const board = XOpsLeaderboard.create(schedule, findBoardPost, canReadBoard, boardRate, fastScroll);
  const lens = window.XPeople?.lens;
  let prefs = lens?.prefs(), localLists = [];
  const profileRows = new Map();
  const lensKeys = lens ? [lens.PREFS,lens.LISTS] : [];
  let lensRevision = 0;

  function onPublicPage() {
    return !/^\/(?:messages|i\/(?:chat|messages|flow|oauth2)|compose|settings|login|account|drafts)(?:\/|$)/i.test(location.pathname);
  }

  // Preserve the virtualizer's cell heights throughout native overlays. X can
  // change the route, hide the feed and mount the dialog in separate frames.
  const column=':is(main,[role="main"],[data-testid="primaryColumn"])';
  let behind;
  function feedOverlay() {
    if (!feed.enabled || XOpsAccount.current()!=="__XOPS_ACCOUNT__") return false;
    const composing=/^\/compose\/(post|tweet)\/?$/.test(location.pathname);
    if (!composing && !onPublicPage()) return false;
    if (!behind?.isConnected || !behind.matches(tweetSelector) || !behind.closest(column) ||
        behind.closest('[role="dialog"],[aria-modal="true"]')) {
      behind=document.querySelector(column+' '+tweetSelector+':not([role="dialog"] *,[aria-modal="true"] *)');
    }
    if (!behind) return false;
    if (/^\/(?:\w{1,15}|i\/web)\/status\/\d+\/photo\/[1-9]\d*\/?$/i.test(location.pathname)) return true;
    // On close the URL can already be back on the timeline while it is still hidden.
    if (behind.closest(column).closest('[aria-hidden="true"],[inert]')) return true;
    if (composing && behind.closest('[aria-hidden="true"]')) return true;
    return !!document.querySelector('[role="dialog"] [data-testid^="tweetTextarea_"],[aria-modal="true"] [data-testid="tweetButton"]');
  }
  globalThis.xOpsFeedOverlay=feedOverlay;

  function xPath(link) {
    if (!link?.href) return "";
    try {
      const url = new URL(link.href);
      return url.protocol === "https:" && ["x.com", "twitter.com"].includes(url.hostname) ? url.pathname : "";
    } catch {
      return "";
    }
  }

  function handleOf(link) {
    return xPath(link).match(/^\/([a-z0-9_]{1,15})\/?$/i)?.[1] || "";
  }

  function accountName() {
    return XOpsAccount.read();
  }

  function count(value) {
    const match = value?.replace(/[,，\u202f]/g, "").match(/(\d+(?:\.\d+)?)\s*(万|亿|千|[kmb]\b)?/i);
    if (!match) return null;
    const unit = match[2]?.toLowerCase();
    const factor = { k: 1000, m: 1e6, b: 1e9, 千: 1000, 万: 1e4, 亿: 1e8 }[unit] || 1;
    const amount = Math.round(Number(match[1]) * factor);
    return Number.isSafeInteger(amount) ? amount : null;
  }

  const metricNumber = "((?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?\\s*(?:[kmb]\\b|万|亿|千)?)";
  const bareNumber = new RegExp("^"+metricNumber+"$", "i");
  function metricSpec(ids, path, labels) {
    const label = "(?:"+labels+")";
    return {
      selector:ids.split(" ").map(id=>'[data-testid="'+id+'"]').concat('a[href*="/'+path+'"]').join(","),
      before:new RegExp(metricNumber+"\\s*(?:次|个|条|位|人)?\\s*"+label, "i"),
      after:new RegExp(label+"(?:数|次数)?\\s*:?\\s*"+metricNumber, "i")
    };
  }
  const metricSpecs = {
    views:metricSpec("viewCount","analytics","\\bviews?\\b|查看|浏览|观看"),
    likes:metricSpec("like unlike likeCount","likes","\\blikes?\\b|点赞|喜欢|赞"),
    replies:metricSpec("reply replyCount","replies","\\brepl(?:y|ies)\\b|回复|评论"),
    reposts:metricSpec("retweet unretweet retweetCount","retweets","\\b(?:reposts?|retweets?)\\b|转帖|转发|转推"),
    bookmarks:metricSpec("bookmark removeBookmark unbookmark bookmarkCount","bookmarks",
      "\\bbookmarks?\\b|(?:已?(?:添加|加入)(?:到|至|了)?)?书签|收藏")
  };
  const excludeMetric = ignored + ',.xops-feed-info,.xops-view-total,[data-testid="tweetText"],[data-testid="quoteTweet"],[data-testid="card.wrapper"]';
  function readMetrics(article, full) {
    // Our fold hides the original action row. Its own counts must still be
    // readable or the next scan will reverse the filter and relayout the feed.
    const folded = article.hasAttribute(marker);
    const belongs = node => node.closest(tweetSelector)===article && !node.closest(excludeMetric) &&
      !node.parentElement?.closest('div[role="link"]') &&
      (folded || !node.checkVisibility || node.checkVisibility({visibilityProperty:true,opacityProperty:true}));
    const summarySelector = '[role="group"][aria-label]';
    const actions = '[role="group"] :is(button,[role="button"]):not([data-testid])[aria-label]';
    const summaries = Array.from(article.querySelectorAll(full ? summarySelector+","+actions : summarySelector))
      .filter(belongs).map(node=>node.getAttribute("aria-label"));
    const status = xPath(postTime(article)?.closest("a")).match(/\/status\/(\d+)/)?.[1];
    const metric = spec => {
      let abbreviated = null;
      function parse(value, allowBare) {
        if (!value) return null;
        const text = value.normalize("NFKC").trim().replace(/(\d) (?=\d{3}\b)/g,"$1");
        const match = text.match(spec.before) || text.match(spec.after) || (allowBare && text.match(bareNumber));
        if (!match) return null;
        const amount = count(match[1]);
        if (!/[kmb万亿千]/i.test(match[1])) return amount;
        abbreviated ??= amount;
        return null;
      }
      const fields = Array.from(article.querySelectorAll(spec.selector)).filter(node=>{
        if (!belongs(node)) return false;
        if (node.tagName !== "A") return true;
        const path = xPath(node);
        return status && path.includes("/status/"+status+"/");
      });
      // A rounded button value must not mask an exact count in the action summary.
      for (const field of fields) {
        const value = parse(field.getAttribute("aria-label"),true) ?? parse(field.title,true);
        if (value!=null) return value;
      }
      for (const summary of summaries) {
        const value = parse(summary,false);
        if (value!=null) return value;
      }
      for (const field of fields) {
        for (const child of field.querySelectorAll('[aria-label],[title],[data-testid="app-text-transition-container"]')) {
          if (!belongs(child)) continue;
          const value = parse(child.getAttribute("aria-label"),true) ?? parse(child.title,true) ?? parse(child.innerText,true);
          if (value!=null) return value;
        }
        const value = parse(field.innerText,true);
        if (value!=null) return value;
      }
      return abbreviated;
    };
    const views = metric(metricSpecs.views);
    if (!full) return {views};
    return { views, likes:metric(metricSpecs.likes), replies:metric(metricSpecs.replies),
      reposts:metric(metricSpecs.reposts), bookmarks:metric(metricSpecs.bookmarks) };
  }

  // Match only the outer post's labelled fields. Quoted cards have their own links.
  function postPart(article, part) {
    if (article?.getAttribute("role") !== "none") return null;
    const ids = article.parentElement?.getAttribute("aria-labelledby")?.split(/\s+/) || [];
    const key = ids.find(id=>id.endsWith("-"+part));
    if (!key) return null;
    const node = article.querySelector("#"+CSS.escape(key));
    return node?.closest("article") === article ? node : null;
  }

  function postTime(article) {
    if (article.matches('[data-testid="tweet"]')) return article.querySelector('a[href*="/status/"] time[datetime]');
    const link = postPart(article,"time");
    if (link?.matches("a[href]") && link.origin === location.origin && link.pathname === article.parentElement.dataset.href) return link;
    return null;
  }

  function displayNameOf(article,author) {
    const header=postPart(article,"author") || article.querySelector('[data-testid="User-Name"]');
    if (!header || header.closest(tweetSelector)!==article || header.closest('[role="link"],[data-testid="card.wrapper"]')) return "";
    for (const link of header.querySelectorAll('a[href]')) {
      if (handleOf(link).toLowerCase()!==author.toLowerCase()) continue;
      const parts=[];
      const walk=node=>{
        if (node.nodeType===Node.TEXT_NODE) { parts.push(node.nodeValue); return; }
        if (node.tagName==="IMG") { parts.push(node.alt||""); return; }
        if (node.matches('svg,time,[hidden],[data-testid="icon-verified"],.xops-feed-info')) return;
        for (const child of node.childNodes) walk(child);
      };
      walk(link);
      const value=parts.join("").replace(/[\u202a-\u202e\u2066-\u2069]/g,"").replace(/\s+/g," ").trim();
      if (value && value.toLowerCase()!=="@"+author.toLowerCase()) return Array.from(value).slice(0,100).join("");
    }
    return "";
  }

  function readPost(article, account, full = true) {
    if (article.closest(ignored + ',[data-testid="sidebarColumn"],aside') ||
        article.querySelector('[data-testid="User-Name"] [data-testid="icon-lock"]')) return null;
    const time = postTime(article);
    const link = time?.closest("a");
    const status = xPath(link).match(/^\/([a-z0-9_]{1,15})\/status\/(\d+)\/?$/i);
    if (!status) return null;
    const author = status[1];
    const url = "https://x.com/" + author + "/status/" + status[2];
    const current = time.tagName==="A" ? readPostFields(article,{author,url}) : null;
    const published = current ? current.published : Date.parse(time.dateTime);
    if (!Number.isFinite(published)) return null;
    const text = current ? postPart(article,"text") : article.querySelector('[data-testid="tweetText"]');
    const post = {
      author,
      displayName:full ? displayNameOf(article,author) : "",
      own: Boolean(account) && account.toLowerCase() === author.toLowerCase(),
      text: (text?.innerText || text?.textContent || "").trim().slice(0, 25000),
      url,
      postedAt: new Date(published).toISOString(),
      ...readMetrics(article, full)
    };
    // The action row can omit views even when the rendered post has a count.
    // Re-read the exact post on each pass so virtualized rows and late counts stay current.
    if (post.views == null || current) {
      const {metrics,profile} = current || readPostFields(article,post);
      post.views ??= metrics.views ?? null;
      if (Object.keys(profile).length) attachedFields.set(article,{url:post.url,profile});
    }
    return post;
  }

  function readMedia(article) {
    const media = new Map();
    const items = article.querySelectorAll('[data-testid="tweetPhoto"] img, img[src*="pbs.twimg.com/media/"], video, video source');
    for (const item of items) {
      if (item.closest(ignored)) continue;
      const image = item.tagName === "IMG";
      const video = item.closest("video");
      const url = [item.currentSrc, item.src].find(value => image ?
        /^https:\/\/pbs\.twimg\.com\/media\//i.test(value) :
        /^https:\/\/video\.twimg\.com\/[^?#]+\.mp4(?:\?|$)/i.test(value));
      if (!url || url.length > 4096) continue;
      media.set(url, { type: image ? "image" : "video", url,
        width: image ? item.naturalWidth || item.width : video.videoWidth || video.width,
        height: image ? item.naturalHeight || item.height : video.videoHeight || video.height });
      if (media.size === 8) break;
    }
    return [...media.values()];
  }

  function hidden(node) {
    return node.closest(ignored + ',aside,[data-testid="sidebarColumn"],['+marker+']') ||
      (node.checkVisibility && !node.checkVisibility({visibilityProperty:true,opacityProperty:true}));
  }
  const profileCells = '[data-testid="UserCell"],[data-testid="HoverCard"]';
  const profileExclusions = tweetSelector + ',aside,[data-testid="sidebarColumn"],.xops-feed-info,[data-testid="UserDescription"] a,[data-testid="DMDrawer"],[hidden],[aria-hidden="true"],[contenteditable="true"]';
  function visibleProfileNode(node, cell) {
    if (node.closest(profileExclusions)) return false;
    const owner = node.closest('[data-testid="HoverCard"]') || node.closest(profileCells);
    if (owner!==cell) return false;
    // A public hover card can itself be a nonmodal dialog, never borrow from a modal behind it.
    const dialog = node.closest('[role="dialog"]');
    if (dialog && (dialog!==cell || cell.dataset.testid!=="HoverCard" || dialog.getAttribute("aria-modal")==="true" || dialog.parentElement?.closest('[role="dialog"]'))) return false;
    return !node.checkVisibility || node.checkVisibility({visibilityProperty:true,opacityProperty:true});
  }
  function profileValues(node, belongs) {
    const labels = [node.title,node.getAttribute("aria-label"),node.innerText,node.dateTime];
    for (const part of node.querySelectorAll("[title],[aria-label],time[datetime]")) {
      if (belongs(part)) labels.push(part.title,part.getAttribute("aria-label"),part.dateTime);
    }
    return labels.filter(value=>typeof value==="string" && value.trim()).map(value=>value.trim().replace(/\s+/g," "));
  }
  function joinedDate(value) {
    const parts = value.match(/\b(19\d{2}|20\d{2})\s*[-/.年]\s*(\d{1,2})(?!\d)(?:\s*[-/.月]\s*(\d{1,2})(?!\d))?/);
    let year,month,day;
    if (parts) [,year,month,day]=parts;
    else {
      const date = value.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z.]*\s+(?:(\d{1,2}),?\s+)?(20\d{2})\b/i);
      if (!date) return "";
      year = date[3]; day = date[2];
      month = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ").indexOf(date[1].toLowerCase())+1;
    }
    if (month<1 || month>12 || day && (+day<1 || +day>new Date(Date.UTC(+year,+month,0)).getUTCDate())) return "";
    return year + "-" + String(month).padStart(2,"0") + (day ? "-"+day.padStart(2,"0") : "");
  }
  function profileFacts(root, handle, display={}) {
    const result = {};
    const cell = root.matches(profileCells) ? root : null;
    const belongs = node => visibleProfileNode(node, cell);
    const pick = selector => Array.from(root.querySelectorAll(selector)).find(belongs);
    const saveCount = (key,labels) => {
      for (const label of labels) {
        const value = label.replace(/(?:followers?|following|posts?|tweets?|位|个|名|条|篇|粉丝|关注者|正在关注|已关注|关注中|关注|帖子|推文|貼文|則|人|[:：])/gi,"").trim();
        if (!/^(?:\d{1,3}(?:[,， ]\d{3})+|\d+|\d+\.\d+(?=\s*[kmb千萬万億亿]))\s*[kmb千萬万億亿]?$/i.test(value)) continue;
        const number = count(value.replace(/ /g,"").replace("萬","万").replace("億","亿"));
        if (number==null) continue;
        // Preserve compact counts for display, never write them to the daily history.
        if (/[kmb千萬万億亿]/i.test(value)) {
          if (result[key]==null) display[key] ??= number;
        } else {
          result[key]=number;
          delete display[key];
          return;
        }
      }
    };
    for (const link of root.querySelectorAll('a[href*="/follow"],a[href*="/verified_followers"]')) {
      const path = xPath(link).match(/^\/(\w{1,15})\/(following|followers|verified_followers)\/?$/i);
      if (!path || path[1].toLowerCase()!==handle.toLowerCase() || !belongs(link)) continue;
      const labels = profileValues(link,belongs);
      if (labels.some(s=>/verified|认证|認證/i.test(s))) continue;
      // Some X profiles link the total follower count to the verified-followers tab.
      if (path[2]==="verified_followers" && !labels.some(s=>/followers?\b|粉丝|关注者/i.test(s))) continue;
      saveCount(path[2]==="following" ? "following" : "followers",labels);
    }
    const bio = pick('[data-testid="UserDescription"]')?.innerText?.trim();
    if (bio) result.bio = bio.slice(0,240);
    const joined = pick('[data-testid="UserJoinDate"]');
    if (joined) {
      for (const value of profileValues(joined,belongs)) {
        const date = joinedDate(value);
        if (date.length===10) { result.joined=date; delete display.joined; break; }
        if (date) display.joined=date;
      }
    }
    const posts = pick('[data-testid="UserPostsCount"],[data-testid="UserTweetsCount"],[data-testid="UserPostCount"]');
    if (posts) saveCount("posts",profileValues(posts,belongs));
    if (!cell && result.posts==null) {
      const title = pick('h2,[role="heading"]');
      const summary = title?.parentElement?.nextElementSibling;
      for (const node of [title?.nextElementSibling,summary]) {
        if (node && belongs(node) && /^[\d.,，\sKMB万亿千]+\s*(?:posts?|tweets?|(?:条|篇)?(?:帖子|推文))$/i.test(node.innerText.trim())) {
          saveCount("posts",profileValues(node,belongs));
          break;
        }
      }
    }
    if (pick('[data-testid="userFollowIndicator"]')) result.followsYou = true;
    if (pick('[data-testid$="-unfollow"],[data-testid="unfollow"]')) result.youFollow = true;
    else if (pick('[data-testid$="-follow"],[data-testid="follow"]')) result.youFollow = false;
    if (pick('[data-testid="icon-verified"]')) result.verified = true;
    return result;
  }
  function copyProfileFields(profile,data) {
    for (const key of ["followers","following","posts"]) {
      if (Number.isSafeInteger(data?.[key]) && data[key]>=0) profile[key]=data[key];
    }
    for (const key of ["youFollow","followsYou"]) {
      if (typeof data?.[key]==="boolean") profile[key]=data[key];
    }
    const date=data?.joined;
    if (typeof date==="string" && /^\d{4}-\d{2}-\d{2}$/.test(date) && Date.parse(date)<=Date.now() &&
        new Date(date).toISOString().slice(0,10)===date) profile.joined=date;
  }
  function renderedUser(cell,handle) {
    const result={};
    const read=e=>{
      if (e.target!==cell || typeof e.detail!=="string" || e.detail.length>600) return;
      try {
        const data=JSON.parse(e.detail);
        if (data.handle===handle.toLowerCase()) copyProfileFields(result,data.profile);
      } catch { /* Ignore invalid page data. */ }
    };
    cell.addEventListener("xops:public-user",read);
    try { cell.dispatchEvent(new Event("xops:read-public-user",{bubbles:true})); }
    finally { cell.removeEventListener("xops:public-user",read); }
    return result;
  }
  function visibleProfiles(account, listType) {
    const cells = [];
    const owner = location.pathname.split("/")[1];
    const ownList = account && owner.toLowerCase() === account.toLowerCase();
    for (const cell of document.querySelectorAll(profileCells)) {
      if (!visibleProfileNode(cell,cell) || cell.parentElement?.closest(profileCells)) continue;
      const isRow = cell.dataset.testid==="UserCell";
      let anchors = Array.from(cell.querySelectorAll("a[href]")).filter(link =>
        handleOf(link) && !link.closest('[data-testid="UserDescription"]') && visibleProfileNode(link,cell));
      // Biographies in a UserCell can contain other accounts without a UserDescription wrapper.
      const avatar=isRow && cell.querySelector('[data-testid^="UserAvatar-Container-"]');
      const ownerId=avatar && avatar.dataset.testid.slice("UserAvatar-Container-".length).toLowerCase();
      if (ownerId) {
        anchors=anchors.filter(a=>handleOf(a).toLowerCase()===ownerId);
        if (!anchors.length) continue;
      }
      const handles = new Set(anchors.map(a=>handleOf(a).toLowerCase()));
      const owners = new Set(Array.from(cell.querySelectorAll('a[href*="/follow"],a[href*="/verified_followers"]'))
        .filter(a=>visibleProfileNode(a,cell)).map(a=>xPath(a).match(/^\/(\w{1,15})\/(?:following|followers|verified_followers)\/?$/i)?.[1].toLowerCase()).filter(Boolean));
      if (handles.size>1 || owners.size>1 || !handles.size && !owners.size) continue;
      const handle = handleOf(anchors[0]) || [...owners][0];
      if (owners.size && !owners.has(handle.toLowerCase())) continue;
      const nameLink = anchors.find(link => link.textContent.trim() && !link.textContent.trim().startsWith("@"));
      const display = {};
      const person = { handle, ...(isRow ? renderedUser(cell,handle) : {}), ...profileFacts(cell,handle,display) };
      if (nameLink) person.name = nameLink.textContent.split("@")[0].trim().slice(0,90);
      if (isRow && ownList && (listType==="followers" || listType==="verified_followers")) person.followsYou = true;
      if (isRow && ownList && listType === "following") person.youFollow = true;
      cells.push({cell,anchor:nameLink||anchors[0]||cell,person,isRow,display});
      if (cells.length === 100) break;
    }
    if (/^\/\w{1,15}(?:\/(?:with_replies|media|highlights|articles|likes))?\/?$/i.test(location.pathname)) {
      const name = Array.from(document.querySelectorAll('[data-testid="primaryColumn"] [data-testid="UserName"]'))
        .find(node=>visibleProfileNode(node,null) && new RegExp("@"+owner+"(?![a-z0-9_])","i").test(node.innerText));
      if (name) {
        const area = name.closest('[data-testid="primaryColumn"]');
        const display = {};
        cells.push({cell:name,anchor:name,person:{handle:owner,...profileFacts(area,owner,display)},isRow:false,display});
      }
    }
    return cells;
  }
  function readPeople(account, listType) {
    const people = new Map();
    for (const {person,isRow,cell} of visibleProfiles(account,listType)) {
      if ((!isRow && listType !== "visible") || cell.dataset.testid==="HoverCard") continue;
      people.set(person.handle.toLowerCase(),person);
    }
    return [...people.values()];
  }

  function snapshot(listOnly = false) {
    const account = accountName();
    const listType = location.pathname.match(/^\/[a-z0-9_]{1,15}\/(followers|following)\/?$/i)?.[1]?.toLowerCase() || "visible";
    const posts = new Map();
    if (!onPublicPage() || account.toLowerCase() !== "__XOPS_ACCOUNT__") {
      return { posts: [], people: [], listType: "visible", account, url: "" };
    }
    for (const article of document.querySelectorAll(tweetSelector)) {
      if (hidden(article)) continue;
      const post = readPost(article, account);
      if (!post || posts.has(post.url)) continue;
      if (listOnly) post.flow = observeFlow(post,sampleTime());
      else post.media = readMedia(article);
      posts.set(post.url, post);
      if (posts.size === 100) break;
    }
    return { posts: [...posts.values()], people: listOnly ? [] : readPeople(account, listType), listType, account, url: location.href };
  }

  function canReadBoard() {
    return onPublicPage() && XOpsAccount.current() === "__XOPS_ACCOUNT__";
  }

  function findBoardPost(url, hint) {
    const matches = node => {
      if (!node?.isConnected || hidden(node) || node.querySelector('[data-testid="User-Name"] [data-testid="icon-lock"]')) return false;
      const time = postTime(node);
      return time?.closest(tweetSelector) === node && "https://x.com" + xPath(time.closest("a")).replace(/\/$/,"") === url;
    };
    if (matches(hint)) return hint;
    for (const article of document.querySelectorAll(tweetSelector)) if (matches(article)) return article;
    return null;
  }

  async function toggleBoard(open) {
    if (open) {
      if (!onPublicPage()) return { ok:false, reason:"page" };
      if (accountName().toLowerCase() !== "__XOPS_ACCOUNT__") return { ok:false, reason:"account" };
      const prior = await chrome.storage.local.get(["xOpsFeed",board.key]);
      if (!prior.xOpsFeed?.enabled) {
        feed = {badges:true, relations:true, ...prior.xOpsFeed, enabled:true};
        await chrome.storage.local.set({xOpsFeed:feed});
      } else feed = {badges:true, relations:true, ...prior.xOpsFeed};
      if (!onPublicPage()) return { ok:false, reason:"page" };
      if (accountName().toLowerCase() !== "__XOPS_ACCOUNT__") return { ok:false, reason:"account" };
      board.load(prior[board.key]);
    }
    if (open !== board.open) expanded.clear();
    board.toggle(open);
    return {ok:true, open};
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    const source = sender.url?.split(/[?#]/, 1)[0];
    if (source === studioUrl && message?.type === "xops:filtered") {
      if (!feed.enabled || !onPublicPage() || currentPath !== location.pathname ||
          accountName().toLowerCase() !== "__XOPS_ACCOUNT__") return respond({ok:false});
      if (message.reveal && filtered.has(message.reveal)) {
        expanded.add(message.reveal);
        clearTimeout(scheduled);
        refresh();
      }
      respond({ok:true, rows:[...filtered.values()]});
      return;
    }
    if (message?.type === "xops:locate" && source === popupUrl) {
      const valid = typeof message.url === "string" && /^https:\/\/x\.com\/\w{1,15}\/status\/\d+$/.test(message.url);
      respond({ok:valid && board.locate(message.url)});
      return;
    }
    if (message?.type === "xops:board" && source === popupUrl) {
      toggleBoard(message.open !== false).then(respond, () => respond({ok:false,reason:"storage"}));
      return true;
    }
    if (message?.type === "xops:visible" && [studioUrl, popupUrl].includes(source)) respond(snapshot(source === popupUrl && message.listOnly === true));
  });

  const orbitVisibility = new IntersectionObserver(entries=>{
    for (const {target,isIntersecting} of entries) target.toggleAttribute("data-xops-paused",!isIntersecting);
  });
  function removeOrbit(badge) {
    if (!badge.orbit) return;
    orbitVisibility.unobserve(badge.orbit);
    badge.orbit.remove();
    badge.orbit=null;
  }
  function tint(node,level) {
    const color=level<0 ? neutral.night : colors[level];
    node.style.setProperty("--xops-accent",color);
  }
  function updateOrbit(article,badge,post,level,writes) {
    if (!prefs?.ring || level==null || level<0) return removeOrbit(badge);
    const nativeAvatar=postPart(article,"author")?.parentElement?.querySelector('a[href]:has(img[src*="pbs.twimg.com/profile_images/"])');
    const wrapper=nativeAvatar?.parentElement || article.querySelector('[data-testid="Tweet-User-Avatar"]');
    const avatar=(wrapper||article).querySelector('[data-testid^="UserAvatar-Container-"]');
    const owner=avatar?.dataset.testid.slice("UserAvatar-Container-".length) ||
      wrapper?.querySelector('a[href]')?.getAttribute("href")?.match(/^\/(\w{1,15})\/?$/)?.[1];
    const host=avatar||wrapper;
    if (!host || host.closest(tweetSelector)!==article || owner?.toLowerCase()!==post.author.toLowerCase()) {
      return removeOrbit(badge);
    }
    if (badge.orbit?.parentElement===host && badge.orbit.dataset.xopsOrbit===String(level)) return;
    const orbit=document.createElement("span");
    orbit.setAttribute("aria-hidden","true");
    orbit.dataset.xopsOrbit=String(level);
    orbit.toggleAttribute("data-xops-anchor",getComputedStyle(host).position==="static");
    const photo=host.querySelector('a[href]') || host.firstElementChild;
    const corners=photo && getComputedStyle(photo).borderTopLeftRadius;
    const square=corners && parseFloat(corners)>0 &&
      (corners.endsWith("%") ? parseFloat(corners)<45 : parseFloat(corners)<photo.offsetWidth*.45);
    orbit.toggleAttribute("data-xops-square",!!square);
    orbit.toggleAttribute("data-xops-motion",!!prefs.ringMotion && !square);
    tint(orbit,level);
    orbit.append(XOpsIcons.velocity(level,"xops-orbit-icon",velocityIcons));
    writes.push(()=>{
      if (badges.get(article)!==badge || !host.isConnected) return;
      removeOrbit(badge);
      host.append(orbit);
      badge.orbit=orbit;
      if (prefs.ringMotion && !square) orbitVisibility.observe(orbit);
    });
  }

  function removeBadge(article) {
    const badge = badges.get(article);
    if (!badge) return;
    badge.inlineHost?.removeAttribute("data-xops-byline");
    badge.speedRow?.remove();
    badge.remove();
    article.removeAttribute(marker);
    article.removeAttribute("data-xops-highlight");
    removeOrbit(badge);
    article.removeAttribute("data-xops-dim");
    badges.delete(article);
  }

  function chip(text, tone, tag = "span", key) {
    const node = document.createElement(tag);
    node.className = "xops-chip xops-" + tone;
    if (key) {
      node.dataset.xopsTag = key;
      const color = prefs?.tagColors?.[key];
      if (typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)) {
        node.style.setProperty("--xops-day",color);
        node.style.setProperty("--xops-night",color);
        if (tone === "topic") node.style.backgroundColor = color;
      }
    }
    if (tone.startsWith("tier-")) {
      node.append(XOpsIcons.velocity(tone==="tier-base"?-1:Number(tone.slice(5)),"xops-glyph",velocityIcons));
    } else if (tone === "toggle") {
      node.append(XOpsIcons.make("toggle","xops-glyph"));
    }
    node.append(document.createTextNode(text));
    return node;
  }

  // Only while viewing this post. Never trust identity or arbitrary properties supplied by page scripts.
  function readPostFields(article, post) {
    const metrics = {};
    const profile = {};
    const result = {metrics,profile};
    const link = postTime(article)?.closest("a");
    if (!link || "https://x.com"+xPath(link).replace(/\/$/,"") !== post.url) return result;
    const read = event => {
      if (event.target!==article || typeof event.detail!=="string" || event.detail.length>900) return;
      let data;
      try { data=JSON.parse(event.detail); } catch { return; }
      if (data?.id !== post.url.split("/").pop() || data.handle !== post.author.toLowerCase()) return;
      const valid = n=>Number.isSafeInteger(n) && n>=0;
      for (const key of ["views","likes","replies","reposts","bookmarks"]) {
        if (metrics[key]==null && valid(data.metrics?.[key])) metrics[key]=data.metrics[key];
      }
      copyProfileFields(profile,data.profile);
      if (valid(data.published) && data.published >= Date.UTC(2006,0) && data.published<=Date.now()+60000) result.published=data.published;
    };
    article.addEventListener("xops:public-post",read);
    try { article.dispatchEvent(new Event("xops:read-public-post",{bubbles:true})); }
    finally { article.removeEventListener("xops:public-post",read); }
    return result;
  }

  let attachedFields = new WeakMap();
  function inspectPost(article, post) {
    if (!article || !onPublicPage() || accountName().toLowerCase()!=="__XOPS_ACCOUNT__") return {profile:{},metrics:{}};
    const link=postTime(article)?.closest("a");
    if ("https://x.com"+xPath(link).replace(/\/$/,"")!==post.url) return {profile:{},metrics:{}};
    const result=readPostFields(article,post);
    const rendered=readMetrics(article,true);
    for (const [key,value] of Object.entries(rendered)) if (value!=null) result.metrics[key]=value;
    return result;
  }
  function authorFacts(article,post) {
    let record=attachedFields.get(article);
    if (!record || record.url!==post.url) {
      record={url:post.url,profile:readPostFields(article,post).profile};
      attachedFields.set(article,record);
    }
    const profile={...record.profile,handle:post.author};
    const elements = article.querySelectorAll('[data-testid="userFollowIndicator"],[data-testid$="-unfollow"],[data-testid$="-follow"]');
    for (const node of elements) {
      if (node.closest(tweetSelector)!==article || node.closest(excludeMetric+',div[role="link"]') ||
          node.checkVisibility && !node.checkVisibility({visibilityProperty:true,opacityProperty:true})) continue;
      const id=node.dataset.testid;
      if (id==="userFollowIndicator") profile.followsYou=true;
      else profile.youFollow=id.endsWith("-unfollow");
    }
    return profile;
  }

  function postRate({likes,replies,reposts,views}) {
    if (!(views>0) || ![likes,replies,reposts].every(Number.isSafeInteger)) return null;
    const percent = 100*(likes+replies+reposts)/views;
    return percent>0 && percent<0.01 ? "<0.01%" : Number(percent.toFixed(2))+"%";
  }

  // Keep the flyout in the browser top layer, outside X's flex and transformed scroll layouts.
  let expandedChip;
  function bindFlyout(trigger, card, render, interactive=false) {
    const topLayer = typeof card.showPopover==="function";
    if (topLayer) card.setAttribute("popover","manual");
    const contains = target => target instanceof Node &&
      (trigger.contains(target) || (card.hasAttribute("data-interactive") && card.contains(target)));
    const close = () => {
      if (expandedChip?.trigger!==trigger) return;
      expandedChip=null;
      if (topLayer && card.matches(":popover-open")) card.hidePopover();
      card.hidden=true;
      card.removeAttribute("data-interactive");
      trigger.setAttribute("aria-expanded","false");
    };
    const position = () => {
      if (!trigger.isConnected || !trigger.getClientRects().length) return close();
      const rect=trigger.getBoundingClientRect();
      const w=document.documentElement.clientWidth, h=window.innerHeight;
      const below=h-rect.bottom-8, above=rect.top-8;
      card.style.maxHeight=Math.max(56,Math.max(above,below))+"px";
      const width=card.offsetWidth, height=card.offsetHeight;
      const group = trigger.parentElement.getBoundingClientRect();
      const right = Math.min(group.right,rect.left+width-8);
      const left = Math.max(8,Math.min(w-width-8,right-width));
      const top = below>=height || below>=above ? rect.bottom : rect.top-height;
      card.style.left=left+"px";
      card.style.top=Math.max(4,Math.min(h-height-4,top))+"px";
    };
    const open = (edit=false) => {
      if (!trigger.isConnected || !onPublicPage() || accountName().toLowerCase()!=="__XOPS_ACCOUNT__") return;
      if (edit && interactive) card.setAttribute("data-interactive","");
      if (expandedChip?.trigger===trigger) {
        if (edit) position();
        return;
      }
      expandedChip?.close();
      render();
      card.hidden=false;
      if (topLayer) card.showPopover();
      trigger.setAttribute("aria-expanded","true");
      expandedChip={trigger,card,close,position,contains};
      position();
    };
    const leave = event => { if (!contains(event.relatedTarget)) close(); };
    trigger.addEventListener("pointerenter",()=>open());
    trigger.addEventListener("pointerleave",leave);
    trigger.addEventListener("focus",()=>open(trigger.matches(":focus-visible")));
    trigger.addEventListener("blur",leave);
    trigger.addEventListener("click",event=>{event.preventDefault(); open(true);});
    if (interactive) {
      card.addEventListener("pointerleave",leave);
      card.addEventListener("focusout",leave);
    }
  }
  document.addEventListener("keydown",event=>{
    if (event.key!=="Escape" || !expandedChip) return;
    const {trigger,card,close}=expandedChip;
    if (card.contains(document.activeElement)) trigger.focus({preventScroll:true});
    close();
  },true);
  document.addEventListener("pointerdown",event=>{
    if (expandedChip && !expandedChip.contains(event.target)) expandedChip.close();
  },true);
  document.addEventListener("scroll",event=>{
    if (expandedChip && event.target!==expandedChip.card) expandedChip.close();
  },true);
  window.addEventListener("resize",()=>{
    expandedChip?.close();
    if (profileRows.size) schedule();
  });
  window.addEventListener("blur",()=>expandedChip?.close());

  const scaled = new Intl.NumberFormat("zh-CN", {maximumFractionDigits:2});
  const compactCount = n => n >= 1e8 ? scaled.format(n/1e8)+"亿" :
    n >= 1e4 ? scaled.format(n/1e4)+"万" : format.format(n);
  // Mark only the real action group. Avoid broad :has() sibling rules on
  // every button and link in a complex timeline, including quoted posts.
  const bookmarkControl = '[data-testid="bookmark"],[data-testid="removeBookmark"],[data-testid="unbookmark"]';
  const bookmarkIcon = 'button[aria-label="书签"],button[aria-label="Bookmark" i],button[aria-label="Lesezeichen" i],button[aria-label="移除书签"],button[aria-label="Remove Bookmark" i]';
  function markActionBar(group) {
    if (!group?.matches('[role="group"]')) return;
    const active = !!group.querySelector(':scope > :is(.xops-view-total,.xops-read-entry,.xops-read-count),:scope > div > .xops-read-count');
    group.toggleAttribute("data-xops-actions",active);
    let afterViews = false;
    for (const slot of group.children) {
      const wrapper = active && slot.tagName === "DIV";
      const analytics = active && (slot.matches('a[href$="/analytics"]') || wrapper && slot.querySelector('a[href$="/analytics"]'));
      slot.toggleAttribute("data-xops-flex",!!(wrapper && (analytics || slot.querySelector("button"))));
      const trailing = active && afterViews && !slot.matches(bookmarkControl+",.xops-read-count") &&
        !slot.querySelector(bookmarkControl+",.xops-read-count");
      slot.toggleAttribute("data-xops-trailing",trailing);
      slot.toggleAttribute("data-xops-share",!!(wrapper && slot.querySelector('[data-engagement-action="share"]')));
      if (analytics || slot.classList.contains("xops-view-total")) afterViews = true;
    }
  }
  let pendingBars;
  function queueActionBar(group) {
    if (pendingBars) pendingBars.add(group);
    else markActionBar(group);
  }
  globalThis.xOpsMarkActionBar = queueActionBar;
  function clearViewTotal(article) {
    const total = viewTotals.get(article);
    if (!total) return;
    const parent = total.parentElement;
    total.remove();
    viewTotals.delete(article);
    if (parent?.isConnected) queueActionBar(parent);
  }
  function totalAnchor(article,post) {
    if (feed.viewCounts === false || !Number.isSafeInteger(post?.views)) return;
    const belongs = node => node.closest(tweetSelector) === article &&
      !node.closest(excludeMetric + ',div[role="link"]') &&
      (!node.checkVisibility || node.checkVisibility({visibilityProperty:true,opacityProperty:true}));
    // An accessible summary alone does not put a number on screen.
    for (const node of article.querySelectorAll(metricSpecs.views.selector)) {
      if (node.tagName === "A" && xPath(node) !== new URL(post.url).pathname + "/analytics") continue;
      if (belongs(node) && /\d/.test(node.innerText)) return;
    }
    const like = postPart(article,"counts")?.querySelector('button[aria-label*="点赞"],button[aria-label*="like" i],button[aria-label*="gefällt" i]') || Array.from(article.querySelectorAll('[data-testid="like"],[data-testid="unlike"]')).find(belongs);
    const row = like?.closest('[role="group"]');
    if (!row || row === like || row.closest(tweetSelector) !== article || row.closest("a,button")) return;
    let anchor = like;
    while (anchor.parentElement !== row) anchor = anchor.parentElement;
    return anchor;
  }
  function updateViewTotal(article,post,anchor) {
    if (article.hasAttribute(marker) || !anchor) return clearViewTotal(article);
    let total = viewTotals.get(article);
    if (!total) {
      total = document.createElement("button");
      total.className = "xops-view-total";
      total.type = "button";
      const icon = document.createElementNS("http://www.w3.org/2000/svg","svg");
      icon.setAttribute("viewBox","0 0 20 20");
      icon.setAttribute("aria-hidden","true");
      const bars = document.createElementNS(icon.namespaceURI,"path");
      bars.setAttribute("d","M3 10v7h2v-7zM7 3v14h2V3zm4 4v10h2V7zm4 5v5h2v-5z");
      bars.setAttribute("fill","currentColor");
      icon.append(bars);
      total.append(icon, document.createTextNode(""));
      total.addEventListener("click",event=>{
        event.preventDefault();
        event.stopPropagation();
        if (event.isTrusted && feed.enabled && canReadBoard()) board.toggle(true);
      });
      viewTotals.set(article,total);
    }
    if (total.dataset.views !== String(post.views)) {
      total.dataset.views = String(post.views);
      total.lastChild.data = compactCount(post.views);
    }
    const label = "累计浏览量 " + format.format(post.views) + " · 打开本页热榜";
    if (total.getAttribute("aria-label") !== label) total.setAttribute("aria-label",label);
    const title = label + (post.flow ? "\n"+describe(post.flow).line : "");
    if (total.title !== title) total.title = title;
    if (anchor.nextElementSibling !== total) anchor.after(total);
    queueActionBar(total.parentElement);
  }
  const tierOf=rate=>rate<floor ? -1 : limits.filter(bound=>rate>=bound).length;
  const tierName=level=>level<0?"base":String(level);
  function boardRate(rate,theme) {
    if (!Number.isFinite(rate)) return null;
    const tier=tierOf(rate);
    if (tier<0) return {icon:neutral.icon,color:theme==="light"?neutral.day:neutral.night};
    const day = theme === "light" && colors[tier] === defaultNight[tier];
    return {icon:velocityIcons[tier],color:day ? defaultDay[tier] : colors[tier]};
  }
  function addSpeed(row, article, post, rate, tier) {
    const speed = chip("", "tier-" + tierName(tier), "button");
    const update = (next,level) => {
      const flow = samples.get(post.url)?.flow;
      speed.toggleAttribute("data-stale",!!flow?.stale);
      if (flow && speed.dataset.sampleAt !== String(flow.at)) speed.dataset.sampleAt = String(flow.at);
      if (level !== tier) {
        speed.classList.replace("xops-tier-"+tierName(tier),"xops-tier-"+tierName(level));
        speed.firstChild.replaceWith(XOpsIcons.velocity(level,"xops-glyph",velocityIcons));
        tier = level;
      }
      if (speed.dataset.xopsSpeed!==tierName(level)) {
        speed.dataset.xopsSpeed=tierName(level);
        tint(speed,level);
      }
      const label = rateText(next) + (feed.compactSpeed===false ? " 浏览/时" : "/h");
      if (speed.lastChild.data !== label) speed.lastChild.data = label;
      const aria = rateText(next) + " 浏览/时";
      if (speed.getAttribute("aria-label") !== aria) speed.setAttribute("aria-label",aria);
    };
    update(rate,tier);
    speed.type = "button";
    const detail = document.createElement("div");
    detail.className = "xops-breakdown";
    detail.hidden = true;
    speed.setAttribute("aria-expanded", "false");
    let fingerprint;
    const paint = () => {
      const {metrics} = inspectPost(article,post);
      const flow = samples.get(post.url)?.flow;
      const info = describe(flow);
      const key = JSON.stringify([metrics,info?.line]);
      if (fingerprint===key) return;
      fingerprint=key;
      detail.replaceChildren();
      const entries = [["views","浏览"],["likes","喜欢"],["reposts","转帖"],["replies","回复"],["bookmarks","收藏"]];
      for (const [key, title] of entries) {
        const item = document.createElement("span");
        const value = document.createElement("strong");
        value.textContent = metrics[key]==null ? "未提供" : format.format(metrics[key]);
        if (metrics[key]==null) value.className="xops-missing";
        item.append(XOpsIcons.make(key==="views"?"eye":key==="bookmarks"?"bookmark":key), title, value);
        detail.append(item);
      }
      if (info) {
        const strip = document.createElement("div");
        strip.className = "xops-flow-strip";
        strip.dataset.trend = flow.stale ? "" : flow.trend;
        for (const [name,value] of [["近 5 分钟",info.five],["近 15 分钟",info.fifteen],["趋势",info.trend]]) {
          const field = document.createElement("span");
          const number = document.createElement("b");
          number.textContent = value;
          field.append(name,number);
          strip.append(field);
        }
        const stamp = document.createElement("small");
        stamp.className = "xops-flow-time";
        stamp.textContent = info.stamp + (flow.stale ? " · 3 分钟未见新计数，保留上次流速" :
          flow.trend ? " · 趋势对比相邻两个 5 分钟" : " · — 表示缺少可比较的样本");
        detail.append(strip,stamp);
      }
      const note = document.createElement("small");
      const rate = postRate(metrics);
      note.textContent = rate==null ? "流速按发布以来的平均浏览量估算，最短按 1 分钟计算。" :
        "本帖互动率 "+rate+" ·（喜欢 + 转帖 + 回复）÷ 浏览";
      detail.append(note);
    };
    row.updateCounters=(next,level)=>{
      update(next,level);
      if (!detail.hidden) {paint(); expandedChip?.position();}
    };
    bindFlyout(speed,detail,paint);
    row.append(speed, detail);
  }

  // Keep the controls out of X's links, action buttons and quoted content.
  function authorAnchor(article) {
    const time = postTime(article);
    if (time?.tagName==="A") {
      const host = time.parentElement?.parentElement;
      const byline = postPart(article,"author");
      if (byline && host?.contains(byline) && host.tagName==="DIV" && !host.closest('a,button,[role="link"]')) return host;
      return;
    }
    const name = time?.closest('[data-testid="User-Name"]');
    if (!name || name.closest(tweetSelector) !== article ||
        name.closest('a,button,[role="link"],[role="button"]') || name.querySelector('[data-testid="caret"]')) return;
    // Use the author-only wrapper when present, leaving the native action column intact.
    const wrap = name.parentElement;
    const host = wrap !== article && wrap.childElementCount === 1 && wrap.tagName === "DIV" ? wrap : name;
    const layout = getComputedStyle(host);
    if (layout.display === "block" || layout.display === "flex" &&
        (host !== name || layout.flexDirection === "row")) return host;
  }

  function stacked(node) {
    const style=getComputedStyle(node);
    return style.display==="block" || style.display==="flow-root" ||
      (style.display==="flex" && style.flexDirection==="column");
  }

  // A pinned post, media card or article preview may not have a tweetText element.
  // Follow its author into the content column; never create another column beside the avatar.
  function postPlacement(article,bottom,detailName) {
    const time=postTime(article);
    let child=detailName || time?.closest('[data-testid="User-Name"]') || time?.closest("a");
    if (!child || child.closest(tweetSelector)!==article) return;
    let fallback;
    for (;child && child!==article;child=child.parentElement) {
      const parent=child.parentElement;
      if (!parent || !stacked(parent) || parent.closest('a,button,[role="button"],[data-testid="User-Name"]')) continue;
      if (parent!==article && parent.clientWidth<article.clientWidth*.58) continue;
      if (parent===article && fallback && !child.nextElementSibling) break;
      fallback=child;
      if (child.nextElementSibling) break;
    }
    if (!fallback) return;
    if (bottom) return row=>fallback.parentElement.append(row);
    const inset=detailName ? detailName.getBoundingClientRect().left-fallback.getBoundingClientRect().left : 0;
    const indent=inset>0 && inset<fallback.clientWidth/2 ? inset : 0;
    return row=>{
      if (indent) row.style.paddingInlineStart=indent+"px";
      fallback.after(row);
    };
  }
  function profileTarget(name,handle) {
    const main=name.closest('[data-testid="primaryColumn"]');
    if (!main) return;
    if (prefs.place==="bottom") {
      const links=Array.from(main.querySelectorAll('a[href*="/follow"],a[href*="/verified_followers"]'))
        .filter(a=>visibleProfileNode(a,null) && new RegExp("^/"+handle+"/(?:following|followers|verified_followers)/?$","i").test(xPath(a)));
      for (let node=links.at(-1); node && node!==main; node=node.parentElement) {
        if (node.contains(name)) break;
        if (stacked(node.parentElement) && !node.parentElement.closest('a,button,[role="button"]') &&
            (node===links.at(-1) && links.every(a=>a.parentElement===node.parentElement) ||
             links.every(a=>node.contains(a)))) return node;
      }
    }
    for (let node=name; node && node!==main; node=node.parentElement) {
      if (stacked(node.parentElement)) return node;
    }
  }

  // Use the empty end of the name line only when the visible name, icons and
  // buttons fit. Never resize or reparent X's own profile controls.
  function alignProfileName(name,row,action) {
    const anchor=row.previousElementSibling;
    if (!anchor?.contains(name)) return;
    const bounds=name.getBoundingClientRect();
    if (action) {
      const reserve=Math.max(0,Math.ceil(anchor.getBoundingClientRect().right-action.getBoundingClientRect().left)+8);
      row.style.marginInlineEnd=reserve+"px";
    }
    const box=row.getBoundingClientRect();
    const range=document.createRange();
    const content=action?name:anchor;
    const walker=document.createTreeWalker(content,NodeFilter.SHOW_TEXT);
    let right=bounds.left;
    while(walker.nextNode()) {
      if (!walker.currentNode.textContent.trim()) continue;
      range.selectNodeContents(walker.currentNode);
      right=Math.max(right,range.getBoundingClientRect().right);
    }
    for (const control of content.querySelectorAll('svg,img,button,[role="button"]')) {
      right=Math.max(right,control.getBoundingClientRect().right);
    }
    const offset=box.top-parseFloat(getComputedStyle(row).marginTop)-(parseFloat(row.style.top)||0)-bounds.top;
    const fit=box.left>=right+10 && box.height<=Math.max(35,bounds.height+6) &&
      offset>=0 && offset<=bounds.height+20;
    const margin=fit ? -box.height+"px" : "";
    const top=fit ? Math.round((bounds.height+box.height)/2-offset)+"px" : "";
    if (row.style.marginTop!==margin) row.style.marginTop=margin;
    if (row.style.top!==top) row.style.top=top;
    if (action && !fit) row.style.marginInlineEnd="";
  }

  function listTarget(cell,anchor) {
    const action=cell.querySelector('[data-testid$="-unfollow"],[data-testid$="-follow"],[data-testid="unfollow"],[data-testid="follow"]');
    if (!action) return;
    for (let name=anchor;name && name!==cell;name=name.parentElement) {
      const head=name.parentElement;
      if (!head || head===cell || !head.contains(action)) continue;
      if (stacked(head.parentElement)) return {head,name,action};
      break;
    }
  }

  function placeProfileRow(cell,anchor,row) {
    for (let child=anchor;child && child!==cell;child=child.parentElement) {
      const parent=child.parentElement;
      if (stacked(parent) && !parent.closest("a,button")) {child.after(row);return;}
    }
    if (stacked(cell)) cell.append(row);
  }

  function pageScheme() {
    // X's dim and lights-out themes can differ from the OS color preference.
    for (const node of [document.body, document.documentElement]) {
      const rgb = getComputedStyle(node).backgroundColor.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);
      if (rgb) return rgb[1] * 0.21 + rgb[2] * 0.72 + rgb[3] * 0.07 < 140 ? "dark" : "light";
    }
    return "inherit";
  }

  // Short-lived, per-tab observations. Only the explicit save action writes a profile to local storage.
  const observed = new Map();
  function rememberProfiles(cells) {
    const now = Date.now();
    for (const [handle,entry] of observed) if (now-entry.at>15*60000) observed.delete(handle);
    for (const {person,display} of cells) {
      const handle=person.handle.toLowerCase();
      const prior=observed.get(handle);
      const entry={person:{...prior?.person,...person}, display:{...prior?.display,...display},at:now};
      for (const key of Object.keys(entry.person)) delete entry.display[key];
      observed.delete(handle);
      observed.set(handle,entry);
      if (observed.size>150) observed.delete(observed.keys().next().value);
    }
  }

  function lensData(profile, post) {
    const handle = profile.handle.toLowerCase();
    const stored = relations[handle] || {};
    const live = observed.get(handle);
    profile = {...live?.person,...profile};
    const person = {...stored,...profile};
    const approximate = new Set();
    for (const [key,value] of Object.entries(live?.display || {})) {
      if (person[key]!=null) continue;
      person[key]=value;
      approximate.add(key);
    }
    if (person.label==="mutual") {
      person.youFollow ??= true;
      person.followsYou ??= true;
    }
    const summary = lens.insights(person,prefs,post?.text);
    const topics = lens.listNames(prefs.directions);
    const minutes = post ? (Date.now() - Date.parse(post.postedAt))/60000 : -1;
    const opportunity = prefs.opportunity && !post?.own && minutes>=0 && minutes<=prefs.minutes &&
      person.followers >= prefs.minimum && post.views > 0 && (!topics.length || topics.includes(summary.topic));
    const change = lens.delta(person.history,lens.dayNumber());
    const label = person.youFollow && person.followsYou ? "mutual" : person.youFollow ? "following" :
      person.followsYou ? "follower" : person.youFollow==null && person.followsYou==null ? person.label : "";
    const relation = Object.hasOwn(labels,label) ? labels[label] : "";
    const flags = [];
    if (prefs.labels && relation) flags.push([relation,label,"labels"]);
    if (prefs.starredTag && person.starred) flags.push(["常看","star","starredTag"]);
    if (prefs.groupTag && person.group) flags.push([person.group,"group","groupTag"]);
    if (prefs.listTag && person.lists?.length) flags.push([person.lists.join(" · "),"list","listTag"]);
    const approxRatio = approximate.has("following") || approximate.has("followers") ? "≈" : "";
    if (prefs.followingCountTag && person.following!=null)
      flags.push([(approximate.has("following")?"约 ":"")+compactCount(person.following)+" 关注","following-count","followingCountTag"]);
    const followRate = lens.followRate(person);
    if (prefs.ratio && followRate!=="—") flags.push(["关/粉 "+approxRatio+followRate,"ratio","ratio"]);
    if (prefs.change && change!=="—") flags.push(["7 天 "+change,"change","change"]);
    if (prefs.quality) for (const {key,label} of summary.tags.slice(0,prefs.max))
      flags.push([label,key==="topicTag" ? "topic" : "quality",key]);
    if (prefs.postCountTag && person.posts!=null)
      flags.push([(approximate.has("posts")?"约 ":"")+compactCount(person.posts)+" 帖","post-count","postCountTag"]);
    if (prefs.joinedTag && person.joined) flags.push([person.joined+" 注册","joined","joinedTag"]);
    if (prefs.engagementTag && person.engagement!=null) flags.push(["互动率 "+person.engagement+"%","engagement","engagementTag"]);
    if (prefs.lastPostTag && person.lastPost) flags.push(["最后发帖 "+person.lastPost,"last-post","lastPostTag"]);
    if (opportunity) flags.push(["早期回复机会","lightning","opportunity"]);
    const quantity = person.followers;
    const tone = quantity == null ? 0 : Math.min(4,lens.bands(prefs).filter(n=>quantity>=n).length);
    const display = quantity == null ? "" : compactCount(quantity);
    return {person,profile,summary,flags,relation,opportunity,tone,approximate,post,
      trigger:prefs.count && quantity!=null ? (approximate.has("followers")?"约 ":"")+display+" 粉丝" : prefs.details ? "资料" : ""};
  }

  function appendLens(row, info) {
    const {person,profile,flags,tone,trigger,post} = info;
    if (trigger) {
      const badge = chip(trigger,"lens xops-band-"+tone,prefs.details?"button":"span",prefs.count && person.followers!=null ? "count" : "details");
      row.append(badge);
      if (prefs.details) {
        badge.type = "button";
        badge.setAttribute("aria-label","@"+person.handle+" 资料与本地名单");
        badge.setAttribute("aria-expanded","false");
        const slot = document.createElement("div");
        slot.className="xops-lens-slot";
        slot.hidden=true;
        const panel = slot.attachShadow({mode:"closed"});
        bindFlyout(badge,slot,()=>{
          const facts = post ? inspectPost(row.closest(tweetSelector),post) : null;
          const current = facts ? lensData({...facts.profile,...profile},post) : info;
          panel.replaceChildren();
          profilePanel(panel,current,facts?.metrics);
        },true);
        row.append(slot);
      }
    }
    for (const [text,tone,key] of flags) row.append(chip(text,tone,"span",key));
  }

  function profilePanel(panel, {person,profile,relation,opportunity,post,approximate}, metrics) {
    const make = (tag,text,parent=panel) => {
      const el=document.createElement(tag);
      el.textContent=text;
      parent.append(el);
      return el;
    };
    make("style",
      ":host{color:light-dark(#172638,#edf4fd)}"+
      ":host(:not([data-interactive])) footer,:host(:not([data-interactive])) footer+small,:host([data-interactive]) .manage-tip{display:none}"+
      ".manage-tip{color:light-dark(#006d92,#7acaff);margin-bottom:0}"+
      ".xops-icon{vertical-align:-2px;width:14px;height:14px;margin-right:4px;pointer-events:none}"+
      "header,footer,section{display:flex;align-items:center;gap:7px;flex-wrap:wrap}header{justify-content:space-between;font-weight:700}"+
      "section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(87px,100%),1fr));gap:8px 10px;margin:9px 0;color:light-dark(#395776,#bed7f2)}section strong{display:block;color:light-dark(#152535,#f5f7fa);font-size:14px;font-variant-numeric:tabular-nums}"+
      "header span{font-weight:500;color:light-dark(#077572,#66e2c8)}small{color:light-dark(#435c78,#b8cde8)}"+
      "button,input,select{font:inherit;color:inherit;background:transparent;border:1px solid light-dark(#cad6e1,#41536a);padding:4px 8px;border-radius:7px;max-width:100%}"+
      "button{cursor:pointer}button:hover,button[aria-pressed=true]{color:light-dark(#056c60,#75e1c6);border-color:currentColor}input{width:98px}small{display:block;font-size:11px;margin:5px 0}");
    const header=make("header","@"+person.handle);
    make("span",person.handle.toLowerCase()==="__XOPS_ACCOUNT__" ? "本人账号" : relation||"关系待核对",header);
    const stats=make("section","");
    const ratioApprox = approximate.has("followers") || approximate.has("following");
    const amount = key => person[key]==null ? null : (approximate.has(key) ? "约 " : "")+format.format(person[key]);
    const ratio = value=>value==="—" ? null : (ratioApprox ? "≈" : "")+value;
    const rate = metrics ? postRate(metrics) : null;
    const fields=[["粉丝",amount("followers")],["关注",amount("following")],
      ["关/粉",ratio(lens.followRate(person))],["帖子数",amount("posts")],["注册",person.joined],
      ["账号互动率",person.engagement==null?null:person.engagement+"%"],["最后发帖",person.lastPost],
      ["本帖互动率",rate],["本帖发布",post ? new Date(post.postedAt).toLocaleDateString("sv-SE") : null]];
    const symbols = {"粉丝":"fans","关注":"following","关/粉":"ratio","帖子数":"posts",
      "注册":"date","账号互动率":"activity","最后发帖":"clock","本帖互动率":"pulse","本帖发布":"date"};
    for (const [name,value] of fields) {
      if (value==null) continue;
      const field=make("span",name,stats);
      field.prepend(XOpsIcons.make(symbols[name]));
      make("strong",value,field);
      if (name==="本帖互动率") field.title="（喜欢 + 转帖 + 回复）÷ 浏览，不代表账号整体表现";
    }
    if (!stats.childNodes.length) stats.remove();
    if (person.history?.length) {
      const trend=make("header","7 天粉丝变化  "+lens.delta(person.history,lens.dayNumber()));
      trend.append(lens.trend(person.history));
    }
    if (opportunity) make("small","发布不超过 "+prefs.minutes+" 分钟 · 粉丝至少 "+prefs.minimum+" · 已有浏览");
    if (person.followers==null || person.following==null) {
      make("small","粉丝或关注数未提供。将鼠标移到作者头像，等 X 名片出现后再查看。");
    } else {
      make("small",approximate.has("followers") ? "当前页与本机资料 · 约数不计入粉丝历史" : "当前页与本机资料 · 仅列出有数据的项目");
    }
    make("small","点击资料标签可保存资料、管理名单").className="manage-tip";
    const buttons=make("footer","");
    const status=make("small","");
    const action=(title,kind,entry)=>{
      const button=make("button",title,buttons);
      const icon = {save:"save",star:person.starred?"star":"star-off",add:"plus",remove:"close"}[kind];
      button.prepend(XOpsIcons.make(icon));
      button.type="button";
      button.onclick=async event=>{
        event.stopPropagation();
        event.preventDefault();
        if (!event.isTrusted || !onPublicPage() || accountName().toLowerCase()!=="__XOPS_ACCOUNT__" || !panel.host.isConnected) return;
        const name = typeof entry==="function" ? entry() : entry;
        if ((kind==="add" || kind==="remove") && (!name || lens.listNames(name)[0]!==name)) {
          status.textContent="请填写单个本地名单。";
          return;
        }
        button.disabled=true;
        try {
          await lens.quick(profile,kind,name);
          status.textContent="已更新本机资料。";
        } catch { status.textContent="保存失败，请检查名单格式或剩余空间。"; }
        finally { button.disabled=false; }
      };
      return button;
    };
    action("保存资料","save");
    action("常看","star").setAttribute("aria-pressed",String(Boolean(person.starred)));
    for (const name of person.lists||[]) action(name,"remove",name).title="从本地名单移出";
    const add=make("input","",buttons);
    add.placeholder="新名单";
    add.setAttribute("aria-label","新名单");
    add.maxLength=32;
    const existing=localLists.filter(name=>!person.lists?.includes(name));
    if (existing.length) {
      const pick=make("select","",buttons);
      pick.setAttribute("aria-label","已有名单");
      pick.add(new Option("已有名单",""));
      for (const name of existing) pick.add(new Option(name,name));
      pick.onchange=()=>{add.value=pick.value;};
    }
    action("加入本地名单","add",()=>add.value.trim());
  }

  function decoratePeople(cells) {
    const keep = new Set();
    if (cells.length) {
      for (const {person,cell,anchor,isRow} of cells) {
        const info=lensData(person);
        if (isRow && cell.querySelector('[data-testid="userFollowIndicator"]'))
          info.flags=info.flags.filter(([,tone])=>tone!=="follower");
        if (!info.trigger && !info.flags.length) continue;
        const profile=cell.matches('[data-testid="UserName"]');
        const list=isRow && listTarget(cell,anchor);
        const target=profile ? profileTarget(cell,person.handle) : list && prefs.place!=="bottom" && list.head;
        if (profile && !target) continue;
        keep.add(cell);
        const signature=JSON.stringify([info.person,info.flags,info.trigger,info.tone,lensRevision]);
        const previous=profileRows.get(cell);
        if (previous?.isConnected && previous.signature===signature) {
          if (previous.target===target && (!target || previous.previousElementSibling===target)) {
            previous.list=list;
            continue;
          }
        }
        previous?.remove();
        const row=document.createElement("div");
        row.target=target;
        row.list=list;
        row.className="xops-feed-info xops-profile-row";
        row.signature=signature;
        row.addEventListener("click",e=>e.stopPropagation());
        row.addEventListener("keydown",e=>e.stopPropagation());
        appendLens(row,info);
        const fade = prefs.muted && (info.summary.low || info.summary.balanced) && !info.person.starred && info.person.label!=="mutual";
        cell.toggleAttribute("data-xops-dim",fade);
        if (target) {
          row.dataset.xopsPlacement=prefs.place;
          target.after(row);
        } else if(list) list.head.parentElement.append(row);
        else placeProfileRow(cell,anchor,row);
        profileRows.set(cell,row);
      }
    }
    for (const [cell,row] of profileRows) if (!keep.has(cell)) {
      row.remove();
      cell.removeAttribute("data-xops-dim");
      profileRows.delete(cell);
    }
  }

  function postRow(url) {
    const row = document.createElement("div");
    row.className = "xops-feed-info";
    row.dataset.post = url;
    row.addEventListener("click", event => event.stopPropagation());
    row.addEventListener("keydown", event => event.stopPropagation());
    return row;
  }

  function decorate(article, post, keywords, now, writes) {
    if (!post) return removeBadge(article);
    const relation = relations[post.author.toLowerCase()] || {};
    const protectedPost = post.own || relation.starred || relation.youFollow || ["mutual", "following"].includes(relation.label) ||
      (board.open && board.protectedAuthor(post.author)) ||
      article.querySelector('[data-testid$="-unfollow"]');
    const content = post.text.toLowerCase();
    if (!samples.has(post.url)) {
      samples.set(post.url, {views:post.views,flow:observeFlow(post,now)});
    }
    const sample = samples.get(post.url);
    post.flow = sample.flow;
    post.views = sample.views;
    const velocity = post.flow?.velocity ?? null;
    const match = feed.fold && keywords.find(word => content.includes(word.toLowerCase()));
    const advanced = advancedReply(article, post, relation, protectedPost);
    const hotReason = board.open && board.hotReason(article, post, velocity);
    const reason = hotReason || (advanced.allow ? "" : advanced.reason || (!protectedPost && (match ? "含关键词「" + match + "」" :
      replyReason(article,post,content) || (board.open && board.filter(article, post)))));
    const collapsed = Boolean(reason && !expanded.has(post.url));
    if (reason) filtered.set(post.url,{url:post.url,author:post.author,reason,collapsed});
    if (board.open) board.add(article, post, velocity, collapsed);
    const rate = feed.badges && Number.isFinite(velocity) ? velocity : null;
    const tier = rate==null ? null : tierOf(rate);
    const tags = [];
    const details = feed.relations && lens && !post.own && !collapsed ? lensData(authorFacts(article,post),post) : null;
    if (feed.relations && !details) {
      if (post.own) {
        if (prefs?.ownTag!==false) tags.push(["我的帖子","own","ownTag"]);
      } else {
        if (prefs?.labels!==false && Object.hasOwn(labels,relation.label))
          tags.push([labels[relation.label],relation.label,"labels"]);
        if (prefs?.starredTag!==false && relation.starred) tags.push(["常看","star","starredTag"]);
        if (prefs?.groupTag!==false && relation.group) tags.push([String(relation.group).slice(0,60),"group","groupTag"]);
        if (prefs?.listTag && relation.lists?.length) tags.push([relation.lists.join(" · "),"list","listTag"]);
      }
    }
    if (reason && prefs?.keywordTag!==false) tags.push([reason,"keyword","keywordTag"]);
    if (!reason && !tags.length && rate == null && !details?.flags.length && !details?.trigger) return removeBadge(article);
    // On a permalink the main timestamp is below the media. Replies retain
    // their normal inline timestamp, so only use the header for the focal post.
    const focal=location.pathname.match(/^\/\w+\/status\/(\d+)\/?$/i)?.[1]===post.url.split("/").pop();
    const detailName=focal && (postPart(article,"author") || Array.from(article.querySelectorAll('[data-testid="User-Name"]'))
      .find(n=>n.closest(tweetSelector)===article && !n.closest('[role="link"],[data-testid="card.wrapper"],[aria-hidden="true"]')));
    if (focal && !detailName && !collapsed && prefs?.place!=="bottom") return removeBadge(article);
    const signature = JSON.stringify([post.url, focal, collapsed, rate != null, tags,details?.person,details?.flags,
      details?.trigger,details?.tone,lensRevision]);
    const previous = badges.get(article);
    if (previous && article.contains(previous) && previous.signature === signature && previous.detailName===detailName &&
        (!previous.speedRow || article.contains(previous.speedRow))) {
      updateOrbit(article,previous,post,rate!=null && !collapsed?tier:null,writes);
      previous.updateCounters?.(rate,tier);
      return;
    }
    const restoreFocus = previous?.matches(":focus-within");
    removeBadge(article);
    const badge = postRow(post.url);
    badge.signature = signature;
    badge.detailName=detailName;
    // Keep the legacy "right" key for the layout with speed on the right
    // and the author's labels left-aligned below the name.
    const left=!prefs || prefs.place==="right" || prefs.place==="beside";
    const inline = !focal && !collapsed && rate != null && left && authorAnchor(article);
    if (rate != null && !collapsed) addSpeed(badge, article, post, rate, tier);
    if (details) {
      appendLens(badge,details);
      const comment = location.pathname.includes("/status/") && !post.url.endsWith(location.pathname);
      if (details.opportunity || (prefs.highlight && details.summary.large && comment)) article.setAttribute("data-xops-highlight","");
      if (!protectedPost && prefs.muted && comment && (details.summary.low || details.summary.balanced)) article.setAttribute("data-xops-dim","");
    }
    for (const [text,tone,key] of tags) badge.append(chip(text,tone,"span",key));
    if (reason) {
      const button = chip(collapsed ? "展开" : "收起", "toggle", "button");
      button.type = "button";
      button.setAttribute("aria-expanded", String(!collapsed));
      button.addEventListener("click", event => {
        event.preventDefault();
        if (collapsed) expanded.add(post.url);
        else expanded.delete(post.url);
        clearTimeout(scheduled);
        refresh();
      });
      badge.append(button);
    }
    const separate = inline && badge.childElementCount > 2;
    const place = !collapsed && (!inline || separate) && postPlacement(article,prefs?.place === "bottom",detailName);
    writes.push(()=>{
      article.toggleAttribute(marker,collapsed);
      if (collapsed) article.prepend(badge);
      else if (inline) {
        // Keep only speed beside the author, with profile tags in the content column.
        const speedRow = separate && place ? postRow(post.url) : badge;
        if (speedRow !== badge) {
          speedRow.append(...badge.querySelectorAll('.xops-chip[class*="xops-tier-"],.xops-breakdown'));
          place(badge);
          badge.speedRow = speedRow;
        }
        speedRow.classList.add("xops-author-badges");
        badge.inlineHost = inline;
        inline.setAttribute("data-xops-byline","");
        inline.append(speedRow);
      } else {
        if (!left) badge.classList.add("xops-below");
        if (place) place(badge);
      }
      if (!badge.isConnected) return removeBadge(article);
      badges.set(article,badge);
      if (restoreFocus) badge.querySelector(".xops-toggle")?.focus({preventScroll:true});
    });
    updateOrbit(article,badge,post,rate!=null && !collapsed?tier:null,writes);
  }

  // The clock only ages observations. Re-reading the page never requests data from X.
  function armClock() {
    if (!clock && !document.hidden && feed.enabled && samples.size && (board.open || feed.badges || feed.viewCounts !== false)) {
      clock = setTimeout(tick, 1000 - Date.now() % 1000);
    }
  }
  function tick() {
    clock = 0;
    if (document.hidden || !feed.enabled || !samples.size) return;
    if (!chrome.runtime?.id) { observer.disconnect(); return; }
    if (currentPath !== location.pathname || !canReadBoard()) { schedule(); return; }
    if (feedOverlay()) { armClock(); return; }
    const now = sampleTime();
    const stale = [...samples.values()].some(({flow})=>flow && !flow.stale && now-flow.at>=staleAfter);
    if (stale || now - lastFullScan >= (fastScroll() ? 10000 : 5000)) schedule();
    if (board.open) board.tick();
    armClock();
  }
  let lastScheme = "", black = false;
  function refresh(partial = false) {
    clearTimeout(scheduled);
    scheduled = 0;
    const reuse = partial && !fullScan && currentPath === location.pathname;
    fullScan = false;
    if (currentPath && feedOverlay()) {
      expandedChip?.close();
      fullScan = true;
      return;
    }
    observer.disconnect();
    lastScan = sampleTime();
    samples.clear();
    historyByPost.prune(lastScan);
    texts.clear();
    filtered.clear();
    const useRules = feed.fold || feed.links || feed.repeated || feed.emoji || feed.bait || replyFilter.prefs.enabled;
    if (currentPath !== location.pathname || (!useRules && !board.open)) {
      if (currentPath !== location.pathname) board.resetPosition();
      currentPath = location.pathname;
      expanded.clear();
    }
    const account = feed.enabled && onPublicPage() ? XOpsAccount.current() : "";
    const active = account.toLowerCase() === "__XOPS_ACCOUNT__";
    const wasOpen = board.open;
    board.syncView(active);
    const incremental = reuse && wasOpen === board.open && lastScan - lastFullScan < (fastScroll() ? 10000 : 5000);
    if (!incremental) lastFullScan = lastScan;
    if (!active) historyByPost.clear();
    const visible = new Map();
    // Theme reads can force layout. Reuse them during virtual feed updates.
    if (active && (!incremental || !lastScheme)) {
      lastScheme = pageScheme();
      black = getComputedStyle(document.body).backgroundColor === "rgb(0, 0, 0)";
    }
    const scheme = lastScheme;
    // Feed virtualization does not change a profile header or an unrelated
    // follower row. Their own mutations and settings request a full pass.
    const updatePeople = !incremental || !active || !feed.relations;
    let cells=[];
    if (active && lens && feed.relations && updatePeople) {
      const listType=location.pathname.match(/^\/\w+\/(verified_followers|followers|following)\/?$/i)?.[1]?.toLowerCase() || "visible";
      cells=visibleProfiles(account,listType);
      rememberProfiles(cells);
    } else if (!active || !feed.relations) { observed.clear(); attachedFields=new WeakMap(); }
    if (active && (feed.viewCounts !== false || feed.badges || feed.relations || useRules || board.open)) {
      if (board.open) board.start();
      const keywords = Array.isArray(feed.keywords) ? feed.keywords.slice(0, 80)
        .filter(word => typeof word === "string").map(word => word.trim().slice(0, 80)).filter(Boolean) : [];
      // Read native content before modifying any rows. Keep the cache limited to
      // mounted nodes. A detached or recycled cell must be identified anew.
      const canReuse = incremental && !(feed.repeated && location.pathname.includes("/status/"));
      for (const article of document.querySelectorAll(tweetSelector)) {
        const prior = canReuse && !dirty.has(article) && rendered.get(article);
        if (prior?.post) visible.set(article,prior);
        else {
          const post = readPost(article,account,board.open);
          const anchor = !article.hasAttribute(marker) ? totalAnchor(article,post) : null;
          visible.set(article,{post,anchor});
        }
        if (visible.size === 100) break;
      }
      // A single post can occur more than once, for example as a repost.
      // Reconsider all copies together if one of them received new data.
      const changedUrls = new Set(), writes = [];
      if (canReuse) for (const [article,row] of visible) {
        if (row.post && row !== rendered.get(article)) changedUrls.add(row.post.url);
      }
      for (const [article,row] of visible) {
        const {post} = row;
        if (post && row === rendered.get(article) && !changedUrls.has(post.url)) {
          samples.set(post.url,{views:post.views,flow:post.flow});
          if (row.filter) filtered.set(post.url,row.filter);
          if (board.open) board.add(article,post,post.flow?.velocity ?? null,!!row.filter?.collapsed);
          continue;
        }
        const wasFolded = article.hasAttribute(marker);
        if (row === rendered.get(article)) {
          row.post = readPost(article,account,board.open);
          if (!wasFolded) row.anchor = totalAnchor(article,row.post);
        }
        decorate(article,row.post,keywords,lastScan,writes);
        writes.push(()=>{
          if (wasFolded && !article.hasAttribute(marker)) row.anchor = totalAnchor(article,row.post);
          updateViewTotal(article,row.post,row.anchor);
          row.anchor = null;
        });
        row.filter = row.post && filtered.get(row.post.url);
      }
      // Share the layout calculated for the post with reading controls.
      // Flushing them after badge insertion would force layout a second time.
      pendingBars = new Set();
      globalThis.xOpsFlushReading?.(true);
      // Flush once, before X measures the new cells. An animation-frame delay
      // can miss the first paint when X mounts a post inside its own frame.
      for (const write of writes) write();
      const bars = pendingBars;
      pendingBars = null;
      for (const group of bars) markActionBar(group);
    }
    rendered = visible;
    dirty = new WeakSet();
    for (const article of badges.keys()) if (!visible.has(article)) removeBadge(article);
    for (const article of viewTotals.keys()) if (!visible.has(article)) clearViewTotal(article);
    if (updatePeople) decoratePeople(cells);
    if (expandedChip && (!active || !expandedChip.trigger.isConnected)) expandedChip.close();
    if (active) {
      if (board.open) board.render(scheme,incremental);
      if (!incremental || !style.isConnected) updateStyles(scheme);
      if (updatePeople) for (const [name,row] of profileRows) {
        if (row.dataset.xopsPlacement==="beside") alignProfileName(row.list?.name||name,row,row.list?.action);
      }
    } else {
      style.remove();
      expanded.clear();
    }
    observeFeed();
    armClock();
  }
  function updateStyles(scheme) {
      clearTimeout(expiry);
      const width = Number(feed.width);
      const actions = 'article [role="group"][data-xops-actions]';
      const ink = scheme === "light" ? "#536471" : black ? "#71767b" : "#8b98a5";
      let rules = `
        ${actions} {
          --xops-ink:${ink}; --xops-count-font:400 13px/16px TwitterChirp,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;
          align-items:center;justify-content:space-between;column-gap:5px;row-gap:2px;flex-wrap:wrap }
        ${actions} > div[data-xops-flex] { flex:0 0 auto;margin-inline:0;align-self:center }
        ${actions} > [data-xops-trailing] { order:1 }
        ${actions} > div[data-xops-share] > :is(${bookmarkIcon}) { order:-1 }
        .xops-view-total { display:inline-flex;align-items:center;align-self:center;gap:4px;flex:none;
          margin:-2px 0;white-space:nowrap;font:var(--xops-count-font);color:var(--xops-ink);cursor:pointer;
          background:transparent;border:0;padding:0;min-height:24px }
        .xops-view-total:is(:hover,:focus-visible) { color:#1d9bf0 }
        .xops-view-total:focus-visible { outline:2px solid currentColor;outline-offset:2px;border-radius:4px }
        .xops-view-total > svg { width:19px;height:19px;flex:none }
        @media(max-width:520px) {
          ${actions} { column-gap:3px;--xops-count-font:400 12px/16px TwitterChirp,system-ui,sans-serif }
          .xops-view-total { gap:2px }
        }
        .xops-feed-info { display:flex;align-items:center;gap:5px;flex-wrap:wrap;padding:4px 0;color-scheme:${scheme};
          font:550 12px/1.5 system-ui,sans-serif; font-variant-numeric:tabular-nums;overflow-wrap:anywhere }
        article > .xops-feed-info { padding-block:7px }
        article:not([${marker}]) .xops-feed-info[data-post] {
          justify-content:flex-start; min-width:0; max-width:100%; box-sizing:border-box; width:100%; padding-block:3px }
        article:not([${marker}]) .xops-feed-info.xops-below[data-post] {justify-content:flex-end}
        .xops-feed-info:not(.xops-below) .xops-chip[class*="xops-tier-"] {order:1; margin-inline-start:auto}
        article :is(div,[data-testid="User-Name"])[data-xops-byline] {
          display:flex; flex-flow:row nowrap; align-items:flex-start; column-gap:6px; flex:1 1 auto; min-width:0 }
        article div[data-xops-byline] > [data-anchor-to-hovered-child],
        article div[data-xops-byline] > [data-testid="User-Name"],
        article [data-testid="User-Name"][data-xops-byline] > :not(.xops-author-badges) {
          min-width:0; flex-shrink:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
        article div[data-xops-byline] > [data-testid="User-Name"] > div {
          min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
        article:not([${marker}]) .xops-feed-info.xops-author-badges[data-post] {
          flex:0 0 auto; width:max-content; margin-left:auto; padding-block:1px; white-space:nowrap }
        .xops-feed-info > [hidden] { display:none!important }
        .xops-feed-info :is(.xops-breakdown,.xops-lens-slot):not([hidden]) {
          position:fixed; inset:auto; margin:0; box-sizing:border-box; z-index:2147483638;
          overflow:auto; overscroll-behavior:contain; scrollbar-width:thin; white-space:normal;
          width:min(422px,calc(100vw - 16px)); min-width:0; padding:0; box-shadow:0 8px 26px #0004;
          color-scheme:${scheme}; border:1px solid light-dark(#d7e2ef,#35455a); background:light-dark(#f6faff,#192635);
          border-radius:12px; line-height:1.5; font:12px/1.55 system-ui,sans-serif }
        .xops-feed-info .xops-chip { display:inline-flex;align-items:center;justify-content:center;gap:4px;box-sizing:border-box;
          max-width:100%;min-height:19px;padding:1px 6px;border-radius:5px;font:inherit;font-weight:550;line-height:1.35;
          color:light-dark(var(--xops-day,#445970),var(--xops-night,#c5d6eb));
          background:light-dark(color-mix(in srgb,currentColor 11%,transparent),color-mix(in srgb,currentColor 15%,transparent));
          border:0 }
        .xops-feed-info .xops-chip:is(.xops-lens,[class*="xops-tier-"]) {border-radius:999px;padding-inline:8px;font-weight:650}
        .xops-feed-info .xops-chip[class*="xops-tier-"] {min-height:21px;background:color-mix(in srgb,currentColor 17%,transparent)}
        .xops-feed-info .xops-chip .xops-glyph {flex:none;display:block;width:1.1em;height:1.1em;
          fill:currentColor;stroke:none;pointer-events:none}
        .xops-feed-info .xops-band-0 { --xops-day:#036b79;--xops-night:#63dfdb }
        .xops-feed-info .xops-chip.xops-topic { color:#fff; background:#087f7b; font-weight:650 }
        .xops-feed-info .xops-group { --xops-day:#1355af;--xops-night:#8ac9ff }
        .xops-feed-info :is(.xops-quality,.xops-list,.xops-engagement) { --xops-day:#067957;--xops-night:#65dcb8 }
        .xops-feed-info :is(.xops-following,.xops-toggle,.xops-change,.xops-following-count,.xops-last-post,.xops-post-count) { --xops-day:#0864b0;--xops-night:#81c6ff }
        .xops-feed-info :is(.xops-follower,.xops-joined) { --xops-day:#6942ad;--xops-night:#d0adff }
        .xops-feed-info :is(.xops-star,.xops-lightning) { --xops-day:#9c4d06;--xops-night:#ffbd71 }
        ${velocityCss()}
        .xops-feed-info .xops-breakdown .xops-icon {width:14px;height:14px;margin-right:4px;vertical-align:-2px;fill:currentColor;stroke:none}
        .xops-feed-info .xops-mutual { --xops-day:#6741cd;--xops-night:#c7a9ff }
        .xops-feed-info button { cursor:pointer }
        .xops-feed-info button:is(:hover,:focus-visible,[aria-expanded=true]) { border-color:currentColor;
          background:color-mix(in srgb,currentColor 19%,transparent) }
        .xops-feed-info button:focus-visible { outline:2px solid currentColor;outline-offset:2px }
        .xops-feed-info .xops-breakdown:not([hidden]) { display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px;
          padding:11px 14px;color:light-dark(#415875,#bdd0e7);pointer-events:none }
        .xops-feed-info .xops-breakdown strong { display:block;font-size:14px;color:light-dark(#172334,#eef6ff) }
        .xops-feed-info .xops-breakdown .xops-missing { font-size:12px;font-weight:500;color:inherit }
        .xops-feed-info .xops-breakdown small { grid-column:1/-1;font-size:11px;font-weight:400 }
        .xops-feed-info [data-xops-speed][data-stale] { color:light-dark(#586779,#a6afbc)!important;
          background:light-dark(#e8edf2,#303844)!important;border-color:transparent!important;box-shadow:none!important }
        .xops-flow-strip {grid-column:1/-1;display:grid;grid-template-columns:1fr 1fr .86fr;gap:7px;
          border-block:1px solid light-dark(#dae3eb,#344961);padding-block:7px;margin-top:2px}
        .xops-flow-strip b {display:block;font:650 13px/1.5 system-ui;color:light-dark(#192b43,#edf6ff);font-variant-numeric:tabular-nums}
        .xops-flow-strip[data-trend="up"] span:last-child b {color:light-dark(#007352,#70ffc8)}
        .xops-flow-strip[data-trend="down"] span:last-child b {color:light-dark(#a04c00,#ffbc77)}
        .xops-flow-time {font-variant-numeric:tabular-nums;color:light-dark(#3d6281,#97cdfd)}
        article[${marker}] > :not(.xops-feed-info) { display:none!important }
      `;
      if (board.open) rules += board.badgeCSS();
      if (lens && feed.relations) {
        const size = Math.min(15,Math.max(10,Number(prefs.font)||12));
        rules += `
        .xops-feed-info { font-size:${size}px; min-width:0 }
        .xops-profile-row { width:100%;box-sizing:border-box;justify-content:flex-end;padding-block:5px }
        .xops-feed-info.xops-profile-row[data-xops-placement="right"] { justify-content:flex-start }
        .xops-feed-info.xops-profile-row[data-xops-placement="beside"] {
          position:relative; margin-inline-start:auto; width:fit-content; max-width:100%; padding-block:1px }
        .xops-feed-info .xops-lens-slot:not([hidden]) { display:block;padding:12px }
        .xops-feed-info .xops-band-1 { --xops-day:#046a5f;--xops-night:#79e2c8 }
        .xops-feed-info .xops-band-2 { --xops-day:#047d5c;--xops-night:#74e1c3 }
        .xops-feed-info .xops-band-3 { --xops-day:#008158;--xops-night:#6aefbc }
        .xops-feed-info .xops-band-4 { --xops-day:#aa5102;--xops-night:#ffc379 }
        [data-xops-dim]:not(:hover,:focus-within) { opacity:.58 }
        [data-xops-highlight] { box-shadow:inset 3px 0 #f69c39 }
        `;
      }
      if (feed.hideSidebar) rules += '[data-testid="sidebarColumn"]{display:none!important}';
      if (width >= 520 && width <= 1600) {
        rules += '@media(min-width:800px){[data-testid="primaryColumn"]{width:' + Math.round(width) + 'px!important;max-width:100%!important}}';
      }
      const remaining = Number(feed.quietUntil) - Date.now();
      if (remaining > 0) {
        rules += '[data-testid="AppTabBar_Notifications_Link"] :is([data-testid="notificationIndicator"],div[aria-label]):not(:has(svg)){display:none!important}';
        expiry = setTimeout(schedule, Math.min(remaining + 5, 2147483647));
      }
      if (style.textContent !== rules) style.textContent = rules;
      if (!style.isConnected) document.head.append(style);
  }
  function observeFeed() {
    if (feed.enabled) {
      observer.observe(document.documentElement, { attributeFilter: ["style", "class"] });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributeFilter: ["href","data-href","data-testid","title","aria-label","aria-labelledby","datetime","aria-hidden","hidden","inert"] });
    }
  }

  function schedule() {
    fullScan = true;
    queueScan();
  }
  function queueScan() {
    if (!scheduled) scheduled = setTimeout(()=>refresh(true),!fullScan && fastScroll() ? 180 : 100);
  }

  const ignoredChanges = ".xops-feed-info,.xops-view-total,.xops-read-count,.xops-read-entry,[data-xops-orbit]";
  const contextNodes = profileCells + ',[data-testid="UserName"],[role="dialog"],[aria-modal="true"]';
  const surroundings = contextNodes + ',[data-testid="UserDescription"],[data-testid="UserProfileHeader_Items"],[data-testid="UserJoinDate"],a[href$="/following"],a[href$="/followers"],a[href$="/verified_followers"]';
  function changed(records) {
    if (!chrome.runtime?.id) { observer.disconnect(); return; }
    if (document.hidden) { fullScan = true; return; }
    let mounted = false, changedPost = false;
    const checked = new Set();
    if (currentPath !== location.pathname) fullScan = true;
    for (const record of records) {
      const node = record.target.nodeType === 1 ? record.target : record.target.parentElement;
      if (!node?.isConnected || node.closest(ignoredChanges + ',[data-testid="videoPlayer"] video,[role="slider"]')) continue;
      if (node === document.documentElement) { fullScan = true; continue; }
      const article = node.closest(tweetSelector);
      if (article) {
        if (record.type === "childList" && !record.removedNodes.length &&
            Array.from(record.addedNodes).every(child=>child.matches?.(ignoredChanges))) continue;
        dirty.add(article);
        changedPost = true;
        if (!rendered.has(article)) mounted = true;
        continue;
      }
      if (!checked.has(node)) {
        if (node.closest(surroundings)) fullScan = true;
        checked.add(node);
      }
      if (record.type === "attributes" && node.querySelector(tweetSelector)) fullScan = true;
      for (const child of record.addedNodes) {
        if (child.nodeType !== 1 || child.matches(ignoredChanges)) continue;
        if (child.matches(tweetSelector)) { mounted = true; dirty.add(child); }
        else for (const post of child.querySelectorAll(tweetSelector)) { mounted = true; dirty.add(post); }
        if (child.id === "layers" || child.matches(surroundings) || child.querySelector(surroundings)) fullScan = true;
      }
      for (const child of record.removedNodes) {
        if (child.nodeType !== 1 || child.matches(ignoredChanges)) continue;
        if (child.matches(tweetSelector) || child.querySelector(tweetSelector)) changedPost = true;
        if (child.id === "layers" || child.matches(surroundings) || child.querySelector(surroundings)) fullScan = true;
      }
    }
    // New virtual cells need their final height before the first ResizeObserver
    // measurement. Counter animations on existing rows can be coalesced.
    if (mounted) {
      if (!mountPending) {
        mountPending = true;
        queueMicrotask(()=>{ mountPending = false; refresh(true); });
      }
    } else if (changedPost || fullScan) queueScan();
  }
  const observer = new MutationObserver(changed);
  XOpsAccount.onChange(()=>{ if (feed.enabled) schedule(); });
  document.addEventListener("visibilitychange",()=>{
    clearTimeout(clock);
    clock = 0;
    if (!document.hidden && feed.enabled) schedule();
  });
  window.addEventListener("pageshow",event=>{ if (event.persisted && feed.enabled) schedule(); });
  window.navigation?.addEventListener("navigatesuccess",()=>{if(feed.enabled) schedule();});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    const boardChanged = changes[board.key];
    if (changes[replyFilterKey]) {
      setReplyFilter(changes[replyFilterKey].newValue);
      schedule();
    }
    if (boardChanged) {
      if (boardChanged.oldValue?.hot !== boardChanged.newValue?.hot) expanded.clear();
      board.load(boardChanged.newValue);
    }
    if (changes[paletteKey]) setColors(changes[paletteKey].newValue);
    if (!(boardChanged || changes[paletteKey] || changes[iconKey] || changes.xOpsFeed || changes.xOpsRelations || changes[limitsKey] || changes[floorKey] || lensKeys.some(key=>changes[key]))) return;
    if (changes[iconKey]) velocityIcons = readIcons(changes[iconKey].newValue);
    if (changes[paletteKey] || changes[iconKey] || lensKeys.some(key=>changes[key])) lensRevision++;
    if (lens && changes[lens.PREFS]) {
      prefs=lens.prefs(changes[lens.PREFS].newValue);
    }
    if (lens && changes[lens.LISTS]) localLists=changes[lens.LISTS].newValue||[];
    if (changes.xOpsFeed) {
      feed = {badges:true, relations:true, ...changes.xOpsFeed.newValue};
      if (!feed.enabled) board.toggle(false);
    }
    if (changes.xOpsRelations) relations = changes.xOpsRelations.newValue || {};
    if (changes[limitsKey] || changes[floorKey])
      setLimits(changes[limitsKey] ? changes[limitsKey].newValue : limits, changes[floorKey] ? changes[floorKey].newValue : floor);
    schedule();
  });
  chrome.storage.local.get(["xOpsFeed", "xOpsRelations", board.key, replyFilterKey,limitsKey,floorKey,paletteKey,iconKey,...lensKeys]).then(settings => {
    setReplyFilter(settings[replyFilterKey]);
    if (lens) {
      prefs=lens.prefs(settings[lens.PREFS]);
      localLists=settings[lens.LISTS]||[];
    }
    feed = {badges:true, relations:true, ...settings.xOpsFeed};
    relations = settings.xOpsRelations || {};
    setLimits(settings[limitsKey],settings[floorKey]);
    velocityIcons = readIcons(settings[iconKey]);
    setColors(settings[paletteKey]);
    board.load(settings[board.key]);
    if (feed.enabled) {
      board.restoreView();
      refresh();
      // A document-idle tab may have markup before its public post fields
      // are hydrated. Retry once after both content-script worlds are ready.
      if ([...rendered.values()].some(row=>row.post?.views == null)) schedule();
    }
  }).catch(() => {});
})();
