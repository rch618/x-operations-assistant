"use strict";

// Read public fields already attached to a rendered post or user row. No page store or requests.
(() => {
  const tweetSelector = ':is(article[data-testid="tweet"],[role="article"][data-href*="/status/"] > article[role="none"])';
  function numeric(target, key, value) {
    if (typeof value === "string" && /^\d{1,15}$/.test(value)) value = Number(value);
    if (Number.isSafeInteger(value) && value >= 0) target[key] = value;
  }
  function userFields(user,handle) {
    const author = user?.legacy || user;
    const username = user?.core?.screen_name || author?.screen_name;
    if (!username || username.toLowerCase() !== handle || author.protected || user.privacy?.protected) return;
    const profile = {};
    numeric(profile, "followers", author.followers_count);
    numeric(profile, "following", author.friends_count);
    numeric(profile, "posts", author.statuses_count);
    const following = user.relationship_perspectives?.following ?? author.following;
    const followedBy = user.relationship_perspectives?.followed_by ?? author.followed_by;
    if (typeof following === "boolean") profile.youFollow = following;
    if (typeof followedBy === "boolean") profile.followsYou = followedBy;
    const created = Date.parse(user.core?.created_at || author.created_at);
    if (created > Date.UTC(2006,0) && created <= Date.now()) profile.joined = new Date(created).toISOString().slice(0,10);
    return profile;
  }
  function fields(props, id, handle) {
    const tweet = props?.tweet || props?.tweetResult?.result || props?.tweet_results?.result;
    if (!tweet) return;
    // A repost links to the original. Never borrow counters from a quoted post.
    return matchingPost(tweet,id,handle) ||
      matchingPost(tweet.retweeted_status,id,handle) ||
      matchingPost(tweet.legacy?.retweeted_status_result?.result,id,handle);
  }
  function matchingPost(tweet, id, handle) {
    if (!tweet || String(tweet.id_str ?? tweet.rest_id ?? tweet.legacy?.id_str) !== id) return;
    const profile=userFields(tweet.user || tweet.core?.user_results?.result,handle);
    if (!profile) return;
    const counters = tweet.legacy || tweet;
    const metrics = {};
    numeric(metrics, "bookmarks", counters.bookmark_count);
    numeric(metrics, "likes", counters.favorite_count);
    numeric(metrics, "replies", counters.reply_count);
    numeric(metrics, "reposts", counters.retweet_count);
    numeric(metrics, "views", tweet.views?.count);
    return {id, handle, profile, metrics};
  }

  document.addEventListener("xops:read-public-user", event=>{
    const cell=event.target;
    if (!cell?.matches?.('[data-testid="UserCell"]') || !cell.getClientRects().length ||
        cell.closest('aside,article,[hidden],[aria-hidden="true"],[role="dialog"],[data-testid="DMDrawer"]') ||
        cell.querySelector('[data-testid="icon-lock"]')) return;
    const avatar=cell.querySelector('[data-testid^="UserAvatar-Container-"]');
    const handle=avatar?.dataset.testid.slice("UserAvatar-Container-".length).toLowerCase();
    if (!handle || !/^\w{1,15}$/.test(handle) || !cell.querySelector('a[href="/'+handle+'" i]')) return;
    try {
      let node=cell[Object.keys(cell).find(k=>k.startsWith("__reactFiber$"))];
      for (let depth=0;node && depth<18;node=node.return,depth++) {
        const props=node.memoizedProps;
        const profile=userFields(props?.user || props?.user_results?.result,handle);
        if (!profile) continue;
        cell.dispatchEvent(new CustomEvent("xops:public-user",{detail:JSON.stringify({profile,handle})}));
        return;
      }
    } catch { /* Fall back to visible fields. */ }
  });

  function renderedFields(article, id, handle) {
    // The renderer may change. A missing component must not prevent normal DOM reading.
    const nodes = [article, article.querySelector('[data-testid="User-Name"]'),article.querySelector('[data-testid="tweetText"]')];
    for (const node of nodes) {
      if (!node || node.closest(tweetSelector) !== article) continue;
      const keys = Object.keys(node);
      const local = fields(node[keys.find(key=>key.startsWith("__reactProps$"))], id, handle);
      if (local) return local;
      let component = node[keys.find(key=>key.startsWith("__reactFiber$"))];
      for (let depth=0; component && depth<16; depth++, component=component.return) {
        const data = fields(component.memoizedProps,id,handle);
        if (data) return data;
      }
    }
  }

  // The new UI passes the fields to the rendered counters, not the article root.
  // Read only the visible post's own props. Ignore nested cards and stale row data.
  function readLabeledPost(article) {
    const row = article.parentElement;
    const ids = row.getAttribute("aria-labelledby")?.split(/\s+/) || [];
    function part(name) {
      const key = ids.find(id=>id.endsWith("-"+name));
      const node = key && article.querySelector("#"+CSS.escape(key));
      return node?.closest?.("article") === article ? node : null;
    }
    const link = part("time"), author = part("author"), counts = part("counts");
    if (!link?.matches("a[href]") || link.origin !== location.origin || link.pathname !== row.dataset.href || !author) return;
    const status = link.pathname.match(/^\/(\w{1,15})\/status\/(\d+)\/?$/);
    if (!status || author.querySelector('[aria-label*="Protected" i],[aria-label*="受保护"],[aria-label*="geschützt" i]')) return;
    const handle = status[1].toLowerCase(), id = status[2];
    const byline = author.querySelector("a[href]");
    if (byline?.origin !== location.origin || byline.pathname.toLowerCase() !== "/"+handle) return;
    const fiber = node=>node?.[Object.keys(node || {}).find(k=>k.startsWith("__reactFiber$"))];
    function lookup(node,key) {
      let component = fiber(node);
      for (let i=0;component && i<10 && component.stateNode!==article;i++,component=component.return) {
        const value = component.memoizedProps?.[key];
        if (value != null) return value;
      }
    }
    const published = lookup(link,"timestamp");
    if (!Number.isSafeInteger(published) || published < Date.UTC(2006,0) || published > Date.now()+60000) return;
    const metrics = {}, profile = {};
    const children = fiber(counts)?.memoizedProps?.children;
    const user = lookup(author,"user");
    for (const child of Array.isArray(children) ? children : []) {
      const tweet = child?.props?.tweet;
      if (!tweet) continue;
      const owner = tweet.core?.user_results?.result?.user;
      if (!owner?.rest_id || owner.rest_id !== user?.rest_id || owner.privacy?.protected) continue;
      if (tweet.rest_id ? String(tweet.rest_id)!==id : tweet.__id!==btoa("Tweet:"+id)) continue;
      Object.assign(profile,userFields(owner,handle));
      numeric(metrics,"views",tweet.views?.count);
      numeric(metrics,"likes",tweet.counts?.favorite_count);
      numeric(metrics,"bookmarks",tweet.counts?.bookmark_count);
      numeric(metrics,"replies",tweet.counts?.reply_count);
      numeric(metrics,"reposts",tweet.counts?.retweet_count);
      break;
    }
    return {id,handle,metrics,profile,published};
  }

  document.addEventListener("xops:read-public-post", event => {
    const article = event.target;
    if (!article?.matches?.(tweetSelector) ||
        article.closest('[hidden],[aria-hidden="true"],[role="dialog"],[data-testid="DMDrawer"]') ||
        article.querySelector('[data-testid="icon-lock"]') || !article.getClientRects().length) return;
    if (article.getAttribute("role")==="none") {
      try {
        const data = readLabeledPost(article);
        if (data) article.dispatchEvent(new CustomEvent("xops:public-post",{detail:JSON.stringify(data)}));
      } catch { /* Missing renderer fields are not zero counts. */ }
      return;
    }
    const link = article.querySelector('a[href*="/status/"] time[datetime]')?.closest("a");
    const match = link?.pathname?.match(/^\/(\w{1,15})\/status\/(\d+)\/?$/);
    if (!match || link.origin !== location.origin) return;
    try {
      const data = renderedFields(article,match[2],match[1].toLowerCase());
      if (data) article.dispatchEvent(new CustomEvent("xops:public-post",{detail:JSON.stringify(data)}));
    } catch { /* Unsupported renderer. Use visible controls only. */ }
  });
})();
