"use strict";

// Used by the settings page and the isolated timeline script. Never fetch link targets.
globalThis.XReplyFilter = (() => {
  const key = "xOpsReplyFilterV1";
  const builtins = [
    [1, "页面标识广告", "Promoted by X", (_, promoted) => promoted],
    [1, "成人广告招揽", "Adult solicitation", text => /(?:裸聊|成人视频|约炮|同城上门|成人直播).{0,18}(?:加我|加微|私聊|私信|主页|入口|进群|免费|点击)/u.test(text)],
    [1, "承诺收益并引流", "Guaranteed returns and solicitation", text => /(?:稳赚不赔|保本高收益|日赚\d+|guaranteed profits?).{0,22}(?:入群|私信|联系|加我|join|dm)/iu.test(text)],
    [2, "私域福利引流", "Contact for giveaway", text => /(?:加微(?:信)?|加我|私信|进群|扫码|点击主页|联系我).{0,16}(?:领取|免费送|送福利|返现|空投|领券|拿资源|领资料)/u.test(text)],
    [2, "跨平台招揽", "Messaging app solicitation", text => /(?:加我|私聊|联系|关注我的|福利群|进群|加入|扫码加|点击加入|join my|dm me on).{0,8}(?:电报|telegram|微信|t\.me\/|v信|vx|whatsapp)/iu.test(text)],
    [2, "批量互关承诺", "Follow exchange", text => /(?:互关|回关|互粉|关注我).{0,8}(?:秒回|必回|百分百|100%|绝不取关)/u.test(text)],
    [3, "主页或置顶导流", "Profile funnel", text => /(?:点我头像|点击头像|点进主页|去我主页|看我置顶|主页有惊喜|link in (?:my )?bio)/iu.test(text)],
    [3, "群组邀请链接", "Group invitation link", (_, __, hosts) => hosts.some(host => ["t.me","wa.me","chat.whatsapp.com","discord.gg"].includes(host))]
  ];

  function domain(raw) {
    if (!raw || /[\s/@:#%?\\]/u.test(raw)) return "";
    try {
      const host = new URL("https://" + raw).hostname.replace(/\.$/,"");
      return host.length <= 253 && host.includes(".") && host.split(".").every(part =>
        /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part)) ? host : "";
    } catch { return ""; }
  }
  function hostsOf(links) {
    const hosts = new Set();
    for (const link of links) {
      try {
        const url = new URL(link);
        if (url.protocol==="https:" || url.protocol==="http:") hosts.add(url.hostname.replace(/\.$/,""));
      } catch { /* A malformed or relative link never grants an exception. */ }
    }
    return [...hosts];
  }
  // Restrict user patterns to flat alternatives with at most one bounded repeat.
  // No grouping, lookaround, backreferences or unbounded repetition on the UI thread.
  function safeExpression(value) {
    if (value.length>96 || value.split("|").length>8 || /[()*+?]|\\[1-9k]|\\[pP]/.test(value)) return null;
    const braces = value.match(/\{[^}]*\}/g) || [];
    if (braces.length>1) return null;
    if (braces.length) {
      const match = braces[0].match(/^\{(\d{1,2})(?:,(\d{1,2}))?\}$/);
      if (!match || Number(match[1])>32 || Number(match[2])>32) return null;
    }
    try {
      const regex = new RegExp(value, "iu");
      return regex.test("") ? null : regex;
    } catch { return null; }
  }
  function compile(input={}, t=zh=>zh) {
    const prefs = {
      enabled:input.enabled===true, protectFollowing:input.protectFollowing!==false,
      strength:[1,2,3].includes(input.strength) ? input.strength : 2
    };
    const tests = [];
    for (const name of ["allow","block","allowDomains","keywords","domains","expressions"]) {
      const mixed = ["allow","block","allowDomains","domains"].includes(name);
      const lines = Array.isArray(input[name]) ? input[name] : String(input[name]??"").split(mixed ? /[\s,，]+/u : /\r?\n/u);
      const values = new Set();
      for (const line of lines) {
        let value = String(line).trim();
        if (!value) continue;
        if (name==="block" || name==="allow") {
          value=value.replace(/^@/,"").toLowerCase();
          if (!/^\w{1,15}$/.test(value)) throw Error(t("请核对账号名","Check handle")+" · "+line);
        } else if (name==="domains" || name==="allowDomains") {
          value=domain(value);
          if (!value) throw Error(t("请只填写域名，如 example.com","Use a domain like example.com")+" · "+line);
        } else if (name==="expressions") {
          const regex=safeExpression(value);
          if (!regex) throw Error(t("不支持此正则，请检查下方格式说明。","Unsupported expression. See the format hint.")+" "+value);
          if (!values.has(value)) tests.push(regex);
        } else {
          value=value.normalize("NFKC").toLowerCase();
          if (value.length>100) throw Error(t("关键词最多 100 字。","Keywords can have up to 100 characters."));
        }
        values.add(value);
      }
      if (values.size>(name==="expressions"?12:80)) throw Error(t("每类最多 80 条，正则最多 12 条。","Up to 80 per field or 12 expressions."));
      prefs[name]=[...values];
    }
    const rules=builtins.filter(([level])=>level<=prefs.strength);
    const matches=(host,list)=>list.some(value=>host===value || host.endsWith("."+value));
    function evaluate({author,following,content,promoted,links=[]}) {
      if (!prefs.enabled) return {};
      const handle=author.toLowerCase();
      if (prefs.allow.includes(handle) || (following && prefs.protectFollowing)) return {allow:true};
      const hosts=hostsOf(links);
      if (hosts.length && hosts.every(host=>matches(host,prefs.allowDomains))) return {allow:true};
      if (prefs.block.includes(handle)) return {reason:"本地屏蔽 · @"+handle};
      if (hosts.some(host=>matches(host,prefs.domains))) return {reason:"命中屏蔽域名"};
      const text=content.normalize("NFKC").replace(/[\u200b-\u200f\ufeff]/gu,"").toLowerCase();
      if (prefs.keywords.some(word=>text.includes(word))) return {reason:"命中回复关键词"};
      if (tests.some(test=>test.test(text.slice(0,4096)))) return {reason:"命中回复正则"};
      const hit=rules.find(([, , ,check])=>check(text,promoted,hosts));
      return hit ? {reason:hit[1]} : {};
    }
    return {prefs,rules,evaluate};
  }
  return {key,compile,builtins};
})();
