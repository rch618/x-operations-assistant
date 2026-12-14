"use strict";

window.XPeople = (() => {
  const KEY = "xOpsPeopleV1";
  const INDEX = "xOpsRelations";
  const PREFS = "xOpsLensV1";
  const LISTS = "xOpsLocalListNamesV1";
  // Both the action popup and the embedded people editor use this tag catalog.
  const tagGroups = [
    ["常用标签","Common labels",[
      ["labels","关注关系","Follow status","#c7a9ff"],
      ["count","粉丝数","Followers","#6aefbc"],
      ["ratio","关注÷粉丝 (%)","Following / fans %","#c5d6eb"],
      ["change","7 天变化","7-day change","#81c6ff"],
      ["details","资料卡","Profile card","#63dfdb"],
      ["ownTag","我的帖子","My posts","#c5d6eb"]
    ]],
    ["辅助标签","Profile labels",[
      ["topicTag","内容方向","Topic","#087f7b"],
      ["largeTag","大号","Large","#65dcb8"],
      ["newTag","新号","New","#65dcb8"],
      ["oldTag","老号","Long-standing","#65dcb8"],
      ["activeTag","高互动","High engagement","#65dcb8"],
      ["lowTag","低活跃","Low activity","#65dcb8"],
      ["balancedTag","粉关接近","Balanced counts","#65dcb8"]
    ]],
    ["本地标记","Local labels",[
      ["starredTag","常看","Starred","#ffbd71"],
      ["groupTag","分组","Group","#8ac9ff"],
      ["listTag","本地名单","Local lists","#74e1c3",false],
      ["keywordTag","折叠原因","Fold reason","#c5d6eb"]
    ]],
    ["账号数据与互动","Metrics and activity",[
      ["followingCountTag","关注数","Following count","#81c6ff",false],
      ["postCountTag","帖子数","Posts","#81c6ff",false],
      ["joinedTag","注册时间","Joined","#c7a9ff",false],
      ["engagementTag","账号互动率","Engagement","#74e1c3",false],
      ["lastPostTag","最后发帖","Last post","#81c6ff",false],
      ["opportunity","早期回复机会","Early replies","#ffbd71",false]
    ]]
  ];
  const tagDefinitions = tagGroups.flatMap(group=>group[2]);
  const tagDefaults = Object.fromEntries(tagDefinitions.map(([key,,,,enabled=true])=>[key,enabled]));
  const lensDefaults = { ...tagDefaults, quality:true,
    muted:false, highlight:false, ring:true, ringMotion:false, place:"right", font:12, max:7,
    minimum:5000, minutes:60, large:10000, topics:"", directions:"", bands:"1000,3000,10000,50000,100000" };
  const MAX_ROWS = 25000;
  const PAGE_SIZE = 40;
  const sides = { followers: "followsYou", following: "youFollow" };
  const headers = {
    handle: ["账号", "用户名", "username", "screenname", "user", "account"],
    id: ["用户id", "accountid", "userid", "账号id"],
    name: ["昵称", "姓名", "displayname"], group: ["分组"],
    verified: ["认证", "蓝v", "isverified"], followers: ["粉丝数", "followerscount"],
    following: ["关注数", "followingcount"], starred: ["常看"],
    followsYou: ["关注我"], youFollow: ["我关注"], posts:["帖子数","推文数","statusescount"],
    joined:["注册日期","注册时间","createdat"], lastPost:["最后发帖","lasttweetat"], bio:["简介","description"],
    engagement:["互动率","互动率%","engagementrate"], lists:["名单","本地名单"],
    recorded:["记录日期","记录时间","observedat"], noAvatar:["无头像"]
  };

  function dayNumber(now = new Date()) {
    return Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000);
  }

  function dateOf(value) {
    const text = String(value ?? "").trim().slice(0,10);
    const date = new Date(text);
    return /^\d{4}-\d{2}-\d{2}$/.test(text) && Number.isFinite(date.getTime()) &&
      date.toISOString().startsWith(text) && date.getTime() <= dayNumber()*86400000 ? text : "";
  }
  function listNames(value) {
    return [...new Set(String(value || "").split(/[,，、;；|\n]+/).map(name => name.trim().slice(0,32)).filter(Boolean))].slice(0,50);
  }

  function normalize(raw) {
    const item = {};
    const handle = String(raw.handle ?? "").trim().replace(/^@/, "").toLowerCase();
    if (/^[a-z0-9_]{1,15}$/.test(handle)) item.handle = handle;
    const id = raw.id ?? raw.accountId;
    if ((typeof id === "string" || Number.isSafeInteger(id)) && /^\d{1,25}$/.test(String(id))) item.id = String(id);
    if (!item.id && !item.handle) return null;
    if (raw.name) item.name = String(raw.name).trim().slice(0, 90);
    if (raw.group != null) item.group = String(raw.group).trim().slice(0, 40);
    if (raw.lists != null) item.lists = listNames(raw.lists);
    if (raw.bio != null) item.bio = String(raw.bio).trim().slice(0,240);
    for (const key of ["joined","lastPost","recorded"]) {
      const date = dateOf(raw[key]);
      if (date) item[key] = date;
      else if (raw[key]) throw new Error("Invalid profile date");
    }
    if (/^\d+(\.\d+)?%?$/.test(String(raw.engagement)) && parseFloat(raw.engagement) <= 100000) {
      item.engagement = parseFloat(raw.engagement);
    }
    for (const key of ["verified", "starred", "followsYou", "youFollow","noAvatar"]) {
      const value = String(raw[key]).trim();
      if (/^(1|yes|true|是|已认证)$/i.test(value)) item[key] = true;
      if (/^(0|no|false|否|未认证)$/i.test(value)) item[key] = false;
    }
    for (const key of ["followers", "following","posts"]) {
      const value = String(raw[key]).replace(/,/g, "").trim();
      if (/^\d+$/.test(value) && Number.isSafeInteger(Number(value))) item[key] = Number(value);
    }
    return item;
  }

  function parseRows(source) {
    const rows = [];
    let row = [], cell = "", quoted = false;
    const delimiter = source.split(/\r?\n/, 1)[0].includes("\t") ? "\t" : ",";
    for (let i = 0; i <= source.length; i++) {
      const char = source[i];
      if (char === '"') {
        if (quoted && source[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = !quoted;
      } else if (!quoted && (char === delimiter || char === "\n" || char === "\r" || char === undefined)) {
        row.push(cell.trim());
        cell = "";
        if (row.length > 100) throw new RangeError("Too many columns");
        if (char !== delimiter) {
          if (row.some(Boolean)) rows.push(row);
          row = [];
          if (rows.length > MAX_ROWS + 1) throw new RangeError("Too many rows");
        }
      } else if (char !== undefined) cell += char;
    }
    if (quoted || !rows.length) throw new Error("Invalid CSV");
    const keys = rows[0].map(value => {
      const key = value.toLowerCase().replace(/[\s_-]/g, "");
      return Object.keys(headers).find(field => key === field.toLowerCase() || headers[field].includes(key));
    });
    if (!keys.includes("handle") && !keys.includes("id")) {
      return rows.flatMap(row => row.flatMap(cell => cell.split(/[\s，、]+/).filter(Boolean).map(handle => ({handle}))));
    }
    return rows.slice(1).map(row => {
      const item = {};
      keys.forEach((key, index) => {
        if (key && row[index]) item[key] = row[index].replace(/^'(?=[@+=\-\d])/, "");
      });
      return item;
    });
  }

  function parseFile(source, type, filename) {
    const text = source.trim();
    const prefix = text.match(/^(?:window\.)?YTD\.(following|follower)\.part\d+\s*=\s*/);
    if (!prefix && !text.startsWith("[")) return { type, items: parseRows(text) };
    const raw = JSON.parse(text.slice(prefix?.[0].length || 0).replace(/;\s*$/, ""));
    if (!Array.isArray(raw) || !raw.length || raw.length > MAX_ROWS) throw new Error("Invalid account list");
    const listKind = prefix?.[1] || ["following", "follower"].find(key =>
      typeof raw[0]?.[key] === "object" || filename.toLowerCase() === key + ".js");
    if (listKind) type = listKind === "follower" ? "followers" : "following";
    return { type, items: raw.map(row => listKind ? row[listKind] || row : row) };
  }

  function recordCount(history = [], count, day) {
    const latest = Math.max(day, history.at(-1)?.[0] ?? day);
    return [...history.filter(point => point[0] !== day), [day,count]]
      .filter(([date]) => date >= latest - 7).sort((a,b) => a[0] - b[0]);
  }

  function delta(history, day) {
    const before = history?.find(point => point[0] === day - 7);
    const latest = history?.find(point => point[0] === day);
    if (!before || !latest) return "—";
    const diff = latest[1] - before[1];
    return (diff > 0 ? "+" : "") + diff;
  }

  function relationship(person) {
    if (person.youFollow && person.followsYou) return "mutual";
    if (person.youFollow && person.followsYou === false) return "following";
    if (person.followsYou && person.youFollow === false) return "follower";
    return "unknown";
  }

  function merge(data, batches, complete, day) {
    const people = new Set(data.people);
    const ids = new Map(), handles = new Map();
    function index(person) {
      if (person.id) ids.set(person.id, person);
      if (person.handle) handles.set(person.handle, person);
    }
    data.people.forEach(index);
    const lists = new Map();
    for (const batch of batches) {
      if (!Array.isArray(batch.items) || !batch.items.length || batch.items.length > MAX_ROWS) throw new RangeError("Invalid list size");
      const field = Object.hasOwn(sides, batch.type) ? sides[batch.type] : null;
      if (field && !lists.has(field)) lists.set(field, new Set());
      for (const raw of batch.items) {
        const item = normalize(raw);
        if (!item) throw new Error("Invalid ID or handle");
        const byId = ids.get(item.id);
        let byHandle = handles.get(item.handle);
        // A handle can move to another account. Never combine two different numeric IDs.
        if (item.id && byHandle?.id && byHandle.id !== item.id) {
          delete byHandle.handle;
          byHandle = null;
        }
        const person = byId || byHandle || {};
        if (byId && byHandle && byHandle !== byId) {
          const combined = { ...byHandle, ...byId };
          for (const key of Object.values(sides)) {
            if (byHandle[key] || byId[key]) combined[key] = true;
          }
          Object.assign(person, combined);
          people.delete(byHandle);
          for (const seen of lists.values()) if (seen.delete(byHandle)) seen.add(person);
        }
        if (person.handle && item.handle && person.handle !== item.handle) handles.delete(person.handle);
        const date = item.recorded ? Date.parse(item.recorded) / 86400000 : day;
        delete item.recorded;
        if (item.followers !== undefined) {
          person.history = recordCount(person.history, item.followers, date);
          item.followers = person.history.at(-1)[1];
        }
        if ((field === "followsYou" || item.followsYou) && !person.followsYou) person.seenFollower = Date.now();
        Object.assign(person, item);
        if (field) {
          person[field] = true;
          lists.get(field).add(person);
        }
        people.add(person);
        if (people.size > MAX_ROWS) throw new RangeError("Too many people");
        index(person);
      }
    }
    data.people = Array.from(people);
    if (complete) {
      for (const [field, seen] of lists) {
        const members = [...seen];
        data.coverage[field] = {
          ids: members.every(member => member.id),
          handles: members.every(member => member.handle)
        };
        data.totals[field] = recordCount(data.totals[field], seen.size, day);
        for (const person of people) {
          if (!seen.has(person)) delete person[field];
        }
      }
    }
    // A missing identifier only proves absence when the entire source was comparable.
    for (const person of people) {
      for (const [field, coverage] of Object.entries(data.coverage)) {
        if (person[field] === undefined && ((person.id && coverage.ids) || (person.handle && coverage.handles))) {
          person[field] = false;
        }
      }
    }
  }

  function makeIndex(people) {
    return Object.fromEntries(people.filter(person => person.handle).map(person => [
      person.handle, {label: relationship(person), ...Object.fromEntries(
        ["starred","group","youFollow","followsYou","followers","following","posts","joined","engagement","history","lists","lastPost","bio"]
          .filter(k => person[k] !== undefined && person[k] !== "").map(k => [k,person[k]]))}
    ]));
  }

  function followingPercent({following,followers}) {
    if (!Number.isFinite(following) || following<0 || !Number.isFinite(followers) || followers<=0) return null;
    return Math.round(1000*following/followers)/10;
  }

  function toCSV(people, day) {
    function escape(value) {
      const raw = String(value ?? "");
      const safe = /^[\s\uFEFF]*[=+\-@\t\r\n]/.test(raw) || /^\d{15,}$/.test(raw) ? "'" + raw : raw;
      return '"' + safe.replace(/"/g, '""') + '"';
    }
    const rows = [["id","handle","name","verified","youFollow","followsYou","group","starred","followers","following","followingPercent","change7d","lists","joined","posts","engagement","lastPost","bio","recorded","noAvatar"]];
    for (const p of people) {
      rows.push([p.id,p.handle,p.name,p.verified,p.youFollow,p.followsYou,p.group,p.starred,p.followers,p.following,followingPercent(p),delta(p.history,day),
        p.lists?.join("|"),p.joined,p.posts,p.engagement,p.lastPost,p.bio,p.history?.length ? new Date(p.history.at(-1)[0]*86400000).toISOString().slice(0,10) : "", p.noAvatar]);
    }
    return "\uFEFF" + rows.map(row => row.map(escape).join(",")).join("\r\n");
  }

  function followRate(p) {
    const percent = followingPercent(p);
    return percent == null ? "—" : percent.toFixed(1)+"%";
  }
  function bands(config) {
    return String(config.bands || "").split(/[,，]+/).filter(s=>/^\s*\d+\s*$/.test(s))
      .map(Number).filter(v=>v > 0 && Number.isSafeInteger(v)).slice(0,6);
  }
  function prefs(saved) {
    const settings = {...lensDefaults, ...saved};
    if (!Number.isInteger(settings.max) || settings.max<0 || settings.max>7) settings.max = lensDefaults.max;
    const bounds = bands(settings);
    if (!bounds.length || bounds.some((v,i)=>i && v<=bounds[i-1])) settings.bands = lensDefaults.bands;
    return settings;
  }

  function insights(person, config, postText = "", t = zh => zh) {
    const today = dayNumber();
    const days = date => today - Date.parse(date) / 86400000;
    const large = person.followers >= config.large;
    const balanced = person.following >= 1000 && Math.abs(person.followers/person.following - 1) <= .1;
    const low = days(person.lastPost) >= 90 || (days(person.joined) >= 180 && person.posts / days(person.joined) < 1/30);
    const custom = String(config.topics).split("\n").slice(0,20);
    const keywords = [...custom, "AI=人工智能,大模型,AI 工具,GPT,Claude,LLM", "设计=设计,视觉,排版,字体",
      "摄影=摄影,相机,构图,拍摄", "开发=开发,编程,代码,GitHub", "创作=写作,自媒体,创作者,稿件"];
    const context = ((person.bio || "") + " " + postText.slice(0,2000)).toLowerCase();
    const topic = keywords.map(rule=>rule.split("=")).find(([name,words]) =>
      name?.trim() && listNames(words).some(term=>context.includes(term.toLowerCase())))?.[0]?.trim().slice(0,16);
    const flags = [
      ["topic",topic,topic], ["large",large,t("大号","Large")], ["active",person.engagement >= 3,t("高互动","High engagement")],
      ["low",low,t("低活跃参考","Low activity")], ["balanced",balanced,t("粉关接近","Balanced counts")],
      ["new",days(person.joined)<90,t("新号","New")], ["old",days(person.joined)>=1826,t("老号","Long-standing")]
    ];
    const tags = flags.filter(([key,condition]) => condition && config[key+"Tag"] !== false)
      .map(([key,,label])=>({key:key+"Tag",label}));
    return {large,balanced,low,topic,tags,flags:tags.map(tag=>tag.label)};
  }

  function trend(history, t = zh => zh) {
    const chart = document.createElement("span");
    const day = dayNumber();
    const points = new Map(history || []);
    const samples = Array.from({length:7},(_,i)=>points.get(day-6+i));
    const values = samples.filter(Number.isFinite);
    const lo = Math.min(...values), hi = Math.max(...values);
    chart.className = "people-trend";
    chart.style.cssText = "display:inline-flex;gap:3px;align-items:end;height:23px;vertical-align:middle";
    samples.forEach((value,i)=>{
      const bar = document.createElement("i");
      const date = new Date((day-6+i)*86400000).toISOString().slice(0,10);
      bar.title = date + " · " + (value ?? t("无记录","No sample"));
      bar.style.cssText = "display:block;width:5px;background:currentColor;border-radius:2px";
      bar.style.opacity = value == null ? ".22" : "1";
      bar.style.height = (value == null ? 2 : hi === lo ? 13 : 5 + 18*(value-lo)/(hi-lo))+"px";
      chart.append(bar);
    });
    chart.setAttribute("role","img");
    chart.setAttribute("aria-label",t("最近七天粉丝数","Seven days of follower counts")+" "+samples.map(n=>n??"—").join(" / "));
    return chart;
  }

  async function read() {
    return (await chrome.storage.local.get(KEY))[KEY] || { people: [], coverage: {}, totals: {} };
  }
  async function write(change) {
    return navigator.locks.request(KEY,async()=>{
      const current = await read();
      change(current);
      const names = [...new Set(current.people.flatMap(person=>person.lists||[]))].sort();
      await chrome.storage.local.set({[KEY]:current, [INDEX]:makeIndex(current.people), [LISTS]:names});
      return current;
    });
  }
  function membership(person, name, add) {
    const names = new Set(person.lists);
    if (add) names.add(name);
    else names.delete(name);
    if (names.size > 50) throw new RangeError("Too many lists");
    person.lists = [...names];
  }
  async function quick(profile, command, name = "") {
    const {handle} = profile;
    if (!/^\w{1,15}$/.test(handle) || !["save","star","add","remove"].includes(command)) throw new Error("Invalid local action");
    return write(state=>{
      const fields = command === "save" ? profile : {handle};
      merge(state,[{items:[fields],type:"visible"}],false,dayNumber());
      const person = state.people.find(row=>row.handle === handle.toLowerCase());
      if (command === "star") person.starred = !person.starred;
      if (command === "add" || command === "remove") {
        if (!name || listNames(name)[0] !== name) throw new Error("Invalid local list");
        membership(person,name,command === "add");
      }
    });
  }

  function downloadCard(person, config, t) {
    const canvas = document.createElement("canvas");
    canvas.width = 1100; canvas.height = 574;
    const ctx = canvas.getContext("2d");
    const text = (value,x,y,size,color="#f1f6fc",weight=500) => {
      ctx.font = weight + " " + size + 'px "Segoe UI","Microsoft YaHei UI",sans-serif';
      ctx.fillStyle = color;
      ctx.fillText(String(value),x,y,965);
    };
    ctx.fillStyle = "#101b2a";
    ctx.fillRect(0,0,1100,574);
    text(t("账号名片","Profile card"),58,69,26,"#82d6c3",650);
    text(person.handle ? "@"+person.handle : "ID "+person.id,58,157,56,"white",700);
    const flags = insights(person,config,"",t).flags;
    text([person.name, ...flags].filter(Boolean).join("    ·    "),58,206,24,"#bccce1");
    const stats = [[t("粉丝","Followers"),person.followers], [t("关注","Following"),person.following],
      [t("关/粉","Following / fans"),followRate(person)], [t("七天变化","7d change"),delta(person.history,dayNumber())]];
    stats.forEach(([label,value],i)=>{
      const x = 58 + i*248;
      text(label,x,303,21,"#b9d3ed"); text(value??"—",x,357,String(value).length>9?23:37,"#fff",650);
    });
    text(t("帖子数","Posts")+"  "+(person.posts??"—")+"     ·     "+t("互动率","Engagement")+"  "+
      (person.engagement==null?"—":person.engagement+"%")+"     ·     "+t("注册","Joined")+"  "+(person.joined??"—"),58,443,24,"#acccf4");
    text(t("本机记录 · 缺失数据以 — 表示","Local snapshot · Missing data shown as —")+"    /    "+
      (person.history?.length ? new Date(person.history.at(-1)[0]*86400000).toISOString().slice(0,10) : t("记录日期未知","Date unknown")),58,527,18,"#9bacc6");
    const a = document.createElement("a");
    a.download = "x-profile-" + (person.handle||person.id) + ".png";
    a.href = canvas.toDataURL("image/png");
    a.click();
  }

  function mount(root, api) {
    const {t, notify} = api;
    const find = key => root.querySelector("#people-" + key);
    const names = {
      mutual: t("互关", "Mutual"), following: t("对方未回关", "Not following back"),
      follower: t("我未回关", "Fans I don't follow"), unknown: t("待核对", "Unconfirmed")
    };
    const relationOptions = Object.entries(names).map(([key, label]) => '<option value="' + key + '">' + label + '</option>').join("");
    root.innerHTML = '<div class="ops-stack people-work">' +
      '<section class="ops-panel ops-stack">' +
      '<div class="ops-row"><h2>' + t("核对关注与粉丝", "Compare following and followers") + '</h2>' +
      '<label><select id="people-type" aria-label="' + t("名单类型", "List type") + '">' +
      '<option value="following">' + t("我的关注", "Following") + '</option><option value="followers">' + t("我的粉丝", "Followers") + '</option>' +
      '<option value="visible">' + t("账号资料", "Profiles") + '</option></select></label>' +
      '<button type="button" id="people-import" class="accent">' + t("导入名单", "Import lists") + '</button>' +
      '<input id="people-files" type="file" hidden multiple accept=".js,.json,.csv,.txt,.tsv">' +
      '<label><input id="people-complete" type="checkbox"> ' + t("确认所选名单完整", "These lists are complete") + '</label></div>' +
      '<p class="ops-muted">' + t("可同时选 X 下载包中的 following.js 与 follower.js，自动区分两类。CSV 或每行一个 @账号的文本按上方类型导入。局部名单只补充已知关系，缺失不代表取关。", "Select both X archive files, following.js and follower.js, or choose a list type for CSV and plain text handles. Partial lists never imply unfollows.") + '</p>' +
      '<details id="people-manual"><summary>' + t("手动添加或修订账号", "Add or update a profile") + '</summary>' +
      '<div class="people-form">' +
      '<label>' + t("账号", "Handle") + '<input id="people-handle" maxlength="16" placeholder="@username"></label>' +
      '<label>ID<input id="people-id" maxlength="25" inputmode="numeric"></label>' +
      '<label>' + t("昵称", "Name") + '<input id="people-name" maxlength="90"></label>' +
      '<label>' + t("分组", "Group") + '<input id="people-group" maxlength="40"></label>' +
      '<label>' + t("关系", "Relationship") + '<select id="people-relation"><option value="">' + t("保留原记录","Keep current") + '</option>' + relationOptions.replace(/<option value="unknown">[^<]*<\/option>/,"") + '</select></label>' +
      '<label>' + t("认证", "Verified") + '<select id="people-verified"><option value="">—</option><option value="true">' + t("已认证","Yes") + '</option><option value="false">' + t("未认证","No") + '</option></select></label>' +
      '<label>' + t("粉丝数", "Followers") + '<input id="people-followers" inputmode="numeric" maxlength="16"></label>' +
      '<label>' + t("关注数", "Following") + '<input id="people-following" inputmode="numeric" maxlength="16"></label>' +
      '</div><div class="ops-row"><button id="people-save" type="button">' + t("保存资料","Save profile") + '</button>' +
      '<button type="button" id="people-reset">' + t("清空表单","Reset form") + '</button></div></details></section>' +
      '<section class="ops-panel ops-stack"><p id="people-count" aria-live="polite"></p>' +
      '<div class="people-form"><input id="people-search" type="search" aria-label="' + t("查询账号","Search profiles") + '" placeholder="' + t("账号、昵称、ID、分组","Handle, name, ID, group") + '">' +
      '<select id="people-filter" aria-label="' + t("关系筛选","Filter relationships") + '"><option value="">' + t("全部关系","All relationships") + '</option>' + relationOptions + '</select>' +
      '<div class="ops-row"><label><input type="checkbox" id="people-blue"> ' + t("已认证","Verified") + '</label><label><input type="checkbox" id="people-stars"> ' + t("常看","Starred") + '</label></div>' +
      '<button type="button" id="people-export">' + t("导出筛选结果 CSV","Export filtered CSV") + '</button></div>' +
      '<div class="people-scroll"><table><thead><tr></tr></thead><tbody id="people-body"></tbody></table></div>' +
      '<div class="ops-row"><button type="button" id="people-prev">' + t("上一页","Previous") + '</button><span id="people-page"></span><button type="button" id="people-next">' + t("下一页","Next") + '</button></div>' +
      '<p class="ops-muted">' + t("关/粉 = 关注数 ÷ 粉丝数 × 100%。7 天变化需要今天及 7 天前两份记录。仅有 ID 的账号可手动补上用户名后显示时间线标签。","Following / fans is shown as a percentage. Seven-day change requires both dates. Add handles to ID-only records for timeline labels.") + '</p></section></div>';

    let config = prefs();
    function dom(tag, parent, text, key, css) {
      const node = document.createElement(tag);
      if (key) node.id = "people-" + key;
      if (css) node.className = css;
      if (text) node.textContent = text;
      parent.append(node);
      return node;
    }
    function control(parent, key, title, options, type = "text") {
      const label = dom("label",parent,title);
      const input = dom(options ? "select" : "input",label,"",key);
      if (options) {
        for (const [id,name] of Object.entries(options)) input.add(new Option(name,id));
      } else {
        input.type = type;
        if (type === "number") { input.min = 0; input.step = "any"; }
        if (type === "checkbox") label.prepend(input);
      }
      return input;
    }
    const manual = find("manual").querySelector(".people-form");
    control(manual,"lists",t("本地名单 · 逗号分隔","Local lists · comma separated")).maxLength = 1600;
    control(manual,"bio",t("简介","Bio")).maxLength = 240;
    control(manual,"posts",t("帖子数","Posts"),null,"number");
    control(manual,"engagement",t("互动率 %","Engagement %"),null,"number");
    control(manual,"joined",t("注册日期","Joined"),null,"date");
    control(manual,"lastPost",t("最后发帖","Last post"),null,"date");
    control(manual,"recorded",t("粉丝记录日期","Follower count date"),null,"date");
    const profilePrefs = dom("details",find("manual").parentNode,"","prefs");
    dom("summary",profilePrefs,t("粉丝透镜 · 标签与回复机会","Follower lens · Labels and opportunities"));
    const settings = dom("div",profilePrefs,"",null,"people-form");
    // The embedded workspace delegates shared switches to the action popup.
    const standalone = !document.documentElement.hasAttribute("data-embedded");
    const toggles = {
      ...(standalone ? {
        quality:t("辅助标签","Profile labels"),
        ring:t("头像流速环","Velocity ring"),ringMotion:t("头像环动效","Animate velocity rings"),
        ...Object.fromEntries(tagDefinitions.map(([key,zh,en])=>[key,t(zh,en)]))
      } : {}),
      highlight:t("大号回复高亮","Highlight large accounts"),
      muted:t("淡化低活跃及粉关接近账号","Dim low activity and balanced counts")
    };
    const checks = dom("div",profilePrefs,"",null,"ops-row people-flags");
    for (const [key,label] of Object.entries(toggles)) control(checks,"opt-"+key,label,null,"checkbox");
    if (standalone) control(settings,"opt-place",t("徽标位置","Placement"),{right:t("作者名字下方靠左","Below author, left"),below:t("作者名字下方靠右","Below author, right"),bottom:t("底部","Bottom"),beside:t("名字同行（主页和名单）","Beside name on profiles and lists")});
    control(settings,"opt-font",t("字号","Size"),Object.fromEntries([10,11,12,13,14,15].map(n=>[n,n+" px"])));
    if (standalone) control(settings,"opt-max",t("最多辅助标签","Max labels"),{0:"0",1:"1",2:"2",3:"3",4:"4",5:"5",6:"6",7:t("不限","All")});
    control(settings,"opt-large",t("大号粉丝数","Large profile threshold"),null,"number");
    control(settings,"opt-minimum",t("回复机会 · 最少粉丝","Reply opportunity · min followers"),null,"number");
    control(settings,"opt-minutes",t("回复机会 · 发布时长","Reply opportunity · age"),{30:"30 min",60:"1 h",120:"2 h"});
    control(settings,"opt-directions",t("回复机会 · 方向，逗号分隔","Opportunity topics, comma separated")).maxLength=160;
    control(settings,"opt-bands",t("粉丝分档线，逗号分隔","Follower bands")).maxLength=70;
    const words = dom("label",profilePrefs,t("自定义方向（每行一个）","Topic rules (one per line)"),null,"ops-stack");
    const terms = dom("textarea",words,"","opt-topics");
    terms.maxLength=1400;
    terms.placeholder = t("电商=直播,带货,选品","Retail=shopping,commerce");
    dom("p",profilePrefs,t("在「阅读设置」开启页面增强，在「标签设置」管理作者标签。高互动指导入互动率达 3%，低活跃参考 90 天无发帖或注册半年后平均每月不足一帖。粉关接近指关注至少 1,000 且两者相差不超过 10%。新号不足 90 天，老号满约 5 年。仅作本地参考。",
      "Enable enhancements in Reading. Manage author labels in Tag settings. Engagement ≥3%, inactive ≥90 days or <1 monthly post after 180 days, balanced counts within 10% at 1,000+ following. New <90 days, long-standing ≥5 years. Local estimates."),null,"ops-muted");
    const apply = dom("button",profilePrefs,t("保存显示偏好","Save preferences"),"apply","accent");
    const optionsByKey = Object.keys(lensDefaults).map(key=>[key,find("opt-"+key)]).filter(([,input])=>input);
    function populate(latest = config, changedOnly = false) {
      for (const [key,input] of optionsByKey) {
        if (changedOnly && latest[key] === config[key]) continue;
        if (input.type === "checkbox") input.checked = latest[key] !== false;
        else input.value = latest[key];
      }
    }
    apply.onclick = async () => {
      const next = {};
      for (const [key,input] of optionsByKey) {
        next[key] = input.type === "checkbox" ? input.checked :
          typeof lensDefaults[key] === "number" ? Number(input.value) : input.value;
      }
      const bounds = bands(next);
      if (next.large < 1 || next.minimum < 1 || bounds.length !== next.bands.split(/[,，]/).length ||
          bounds.some((n,i)=>i && n <= bounds[i-1])) return notify(t("请填写正数，分档线最多六个并按升序排列。","Use positive thresholds and at most six increasing bands."));
      try {
        const stored = (await chrome.storage.local.get(PREFS))[PREFS];
        const merged = {...stored,...next};
        await chrome.storage.local.set({[PREFS]:merged});
        config = prefs(merged);
        render();
        notify(t("显示偏好已保存。","Saved preferences."));
      } catch { notify(t("显示偏好未保存。","Unable to save preferences.")); }
    };
    const section = find("count").parentNode;
    const stats = dom("div",section,"","stats","people-stats");
    section.prepend(stats);
    const explore = dom("details",section,"","explore");
    find("count").after(explore);
    dom("summary",explore,t("粉丝构成与七日走势","Follower composition and seven days"));
    const breakdown = dom("div",explore,"","breakdown","people-composition");
    const filters = dom("details",section,"","advanced");
    const tools = dom("div",section,"",null,"ops-row");
    section.querySelector(".people-scroll").before(filters,tools);
    dom("summary",filters,t("按名单、粉丝数、比例与活跃度筛选","List, range and activity filters"));
    const options = dom("div",filters,"",null,"people-form");
    control(options,"scope",t("范围","Scope"),{"":t("全部账号","All accounts"),following:t("我关注的","Following"),
      followers:t("关注我的","Followers"),recent:t("最近录入的 500 位粉丝","Last 500 followers recorded")});
    control(options,"list",t("本地名单","Local list"),{"":t("全部名单","All lists")});
    control(options,"check",t("认证状态","Verification"),{"":t("不限","Any"),no:t("未认证","Unverified"),unknown:t("未知","Unknown")});
    control(options,"language",t("简介或昵称","Bio or name"),{"":t("不限","Any"),zh:t("有中文字符","Includes Han text"),other:t("无中文字符","No Han text")});
    control(options,"min",t("最少粉丝","Min followers"),null,"number");
    control(options,"max",t("最多粉丝","Max followers"),null,"number");
    control(options,"minRatio",t("关/粉下限 (%)","Min following / fans (%)"),null,"number");
    control(options,"maxRatio",t("关/粉上限 (%)","Max following / fans (%)"),null,"number");
    control(options,"days",t("至少未发帖天数","Min inactive days"),null,"number");
    control(options,"sort",t("排序","Sort"),{"":t("常看优先","Starred"),followers:t("粉丝量","Followers"),engagement:t("互动率","Engagement"),
      recent:t("最近发帖","Recent post"),gain:t("七天涨粉","7d growth")});
    const checks2 = dom("div",filters,"",null,"ops-row");
    control(checks2,"noAvatar",t("无头像","No avatar"),null,"checkbox");
    control(checks2,"balanced",t("粉关接近","Balanced"),null,"checkbox");
    dom("button",checks2,t("重置筛选","Reset filters"),"clear");
    const choose = control(tools,"all",t("勾选当前页","Select page"),null,"checkbox");
    const listInput = dom("input",tools,"","nameList");
    listInput.setAttribute("list","people-names");
    listInput.placeholder = t("输入或选择本地名单","Local list name");
    listInput.setAttribute("aria-label",listInput.placeholder);
    listInput.maxLength = 32;
    const namesList = dom("datalist",tools,"","names");
    dom("button",tools,t("加入名单","Add to list"),"add");
    dom("button",tools,t("移出名单","Remove from list"),"remove");
    dom("span",tools,"","selected","ops-muted");
    const selected = new Set();
    const identityOf = p=>p.id ? "id:"+p.id : "user:"+p.handle;
    const selection = () => {
      const rows = filtered.slice(page*PAGE_SIZE, (page+1)*PAGE_SIZE);
      choose.checked = rows.length>0 && rows.every(p=>selected.has(identityOf(p)));
      choose.indeterminate = !choose.checked && rows.some(p=>selected.has(identityOf(p)));
      find("selected").textContent = t("已选 ","Selected ") + selected.size;
      find("add").disabled = find("remove").disabled = !selected.size;
    };
    choose.onchange = () => {
      for (const person of filtered.slice(page*PAGE_SIZE,(page+1)*PAGE_SIZE)) {
        if (choose.checked) selected.add(identityOf(person)); else selected.delete(identityOf(person));
      }
      render(false);
    };
    for (const op of ["add","remove"]) find(op).onclick = async () => {
      const name = listInput.value.trim();
      if (!name || listNames(name)[0]!==name) return notify(t("请填写一个名单名称。","Choose one list name."));
      if (await update(state=>{
        for (const person of state.people) if (selected.has(identityOf(person))) membership(person,name,op==="add");
      })) notify(t("已更新本机名单，未修改 X 账号。","Local lists updated. X unchanged."));
    };

    for (const label of [t("账号","Account"), t("关系","Relationship"), t("分组与名单","Groups and lists"), t("粉丝","Followers"), t("关注","Following"), t("关/粉","Following / fans"), t("7 天变化","7d change"), t("本机管理","Local tools")]) {
      const th = document.createElement("th");
      th.textContent = label;
      root.querySelector("thead tr").append(th);
    }
    let data = {people:[], coverage:{}, totals:{}};
    let filtered = [];
    let page = 0;
    let editing = null;
    const manualKeys = ["handle","id","name","group","relation","verified","followers","following","joined","posts","lastPost","engagement","bio","lists","recorded"];
    function edit(person = {}) {
      editing = person;
      for (const key of manualKeys) find(key).value = person[key] ?? "";
      find("recorded").value = person.history?.length ? new Date(person.history.at(-1)[0]*86400000).toISOString().slice(0,10) : "";
      find("manual").open = true;
      find("handle").focus();
    }
    function describe(person) {
      const label = relationship(person);
      if (label === "unknown" && person.youFollow) return t("已关注 · 待核对","Following · check");
      if (label === "unknown" && person.followsYou) return t("粉丝 · 待核对","Follower · check");
      if (person.followsYou === false && person.youFollow === false) return t("无关注关系","Neither");
      return names[label];
    }
    function render(reset = true) {
      const day = dayNumber();
      if (reset) selected.clear();
      const list = find("list");
      const previous = list.value;
      const all = [...new Set(data.people.flatMap(p=>p.lists||[]))].sort();
      if (previous && !all.includes(previous)) all.push(previous);
      list.replaceChildren(new Option(t("全部名单","All lists"),""),...all.map(name=>new Option(name,name)));
      list.value = previous;
      namesList.replaceChildren(...all.map(name=>new Option(name,name)));
      stats.replaceChildren();
      breakdown.replaceChildren();
      const fans = data.people.filter(p=>p.followsYou);
      const following = data.people.filter(p=>p.youFollow);
      const confirmed = following.filter(p=>typeof p.followsYou==="boolean");
      const mutual = confirmed.filter(p=>p.followsYou).length;
      const rate = confirmed.length ? +(mutual*100/confirmed.length).toFixed(1)+"%" : "—";
      const cards = [[t("已知关注","Following"),following.length],[t("已知粉丝","Followers"),fans.length],
        [t("互关","Mutual"),mutual],[t("已核对互关率","Confirmed mutual rate"),rate]];
      for (const [label,value] of cards) {
        const card = dom("div",stats);
        dom("span",card,label);
        dom("strong",card,value);
      }
      stats.lastChild.title=t("互关数 / 已核对双向状态的关注数","Mutual / following with confirmed status")+" · "+mutual+" / "+confirmed.length;
      const bounds = bands(config);
      const sizes = new Array(bounds.length+2).fill(0);
      for (const p of fans) sizes[p.followers==null ? sizes.length-1 : bounds.filter(n=>p.followers>=n).length]++;
      const bars = dom("div",breakdown);
      sizes.forEach((n,i)=>{
        const label = i===sizes.length-1?t("数据不足","Unknown"):i===0?"< "+bounds[0]:i===bounds.length?"≥ "+bounds.at(-1):bounds[i-1]+"–"+(bounds[i]-1);
        const line = dom("div",bars,"",null,"people-band");
        dom("span",line,label);
        const progress = dom("progress",line);
        progress.max = fans.length || 1;
        progress.value = n;
        dom("span",line,String(n));
      });
      const graphs = dom("div",breakdown,"",null,"ops-stack");
      for (const key of ["youFollow","followsYou"]) {
        const graph=dom("div",graphs,"",null,"ops-row");
        dom("span",graph,key==="youFollow"?t("关注","Following"):t("粉丝","Followers"));
        graph.append(trend(data.totals[key],t));
        dom("strong",graph,delta(data.totals[key],day));
      }
      dom("p",graphs,t("走势来自完整名单快照，灰点表示没有记录。互关率分母只含已核对双向状态的关注账号。","Charts need complete snapshots. Faint dots mean missing values. Mutual rate uses confirmed following only."),null,"ops-muted");
      const query = find("search").value.trim().replace(/^@/,"").toLowerCase();
      const filter = find("filter").value;
      const active = Object.fromEntries([...filters.querySelectorAll("input,select")].map(input=>[
        input.id.slice("people-".length), input.type==="checkbox"?input.checked:input.value
      ]));
      const stars = find("stars").checked, blue = find("blue").checked;
      const source = {following,followers:fans,recent:fans.filter(p=>p.seenFollower).sort((a,b)=>b.seenFollower-a.seenFollower).slice(0,500)}[active.scope] || data.people;
      const within = (value,min,max) => (!min || (value!=null && value>=Number(min))) && (!max || (value!=null && value<=Number(max)));
      const value = p => {
        if (active.sort==="recent") return p.lastPost?Date.parse(p.lastPost): -Infinity;
        if (active.sort==="gain") return Number(delta(p.history,day))|| (delta(p.history,day)==="0"?0:-Infinity);
        return active.sort ? p[active.sort]??-Infinity : Number(!!p.starred);
      };
      filtered = source.filter(p =>{
        if (query && ![p.handle,p.name,p.id,p.group,p.bio,...(p.lists||[])].some(s=>s?.toLowerCase().includes(query))) return false;
        if ((filter && relationship(p)!==filter) || (blue && !p.verified) || (stars && !p.starred)) return false;
        if (active.list && !p.lists?.includes(active.list)) return false;
        if ((active.check==="no" && p.verified!==false) || (active.check==="unknown" && p.verified!=null)) return false;
        if (active.language && ((!p.name && !p.bio) || /\p{Script=Han}/u.test((p.name||"")+(p.bio||""))!==(active.language==="zh"))) return false;
        if (active.noAvatar && !p.noAvatar) return false;
        if (active.balanced && !(p.following>=1000 && Math.abs(p.followers/p.following-1)<=.1)) return false;
        if (active.days && (!p.lastPost || day-Date.parse(p.lastPost)/86400000 < Number(active.days))) return false;
        return within(p.followers,active.min,active.max) &&
          within(followingPercent(p),active.minRatio,active.maxRatio);
      }).sort((a,b)=>value(b)-value(a));
      const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
      page = reset ? 0 : Math.max(0, Math.min(page, pages-1));
      find("prev").disabled = page === 0;
      find("next").disabled = page + 1 === pages;
      find("page").textContent = (page+1) + " / " + pages;
      find("export").disabled = !filtered.length;
      const summary = [t("筛选 ","Showing ") + filtered.length + " / " + data.people.length];
      for (const key of ["youFollow", "followsYou"]) {
        const history = data.totals[key];
        if (history?.length) {
          const label = key === "youFollow" ? t("关注","Following") : t("粉丝","Followers");
          summary.push(label + t("快照 "," snapshot ") + history.at(-1)[1] + t("（7 天 "," (7d ") + delta(history,day) + ")");
        }
      }
      find("count").textContent = summary.join("  ·  ");
      selection();
      const body = find("body");
      body.replaceChildren();
      for (const person of filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)) {
        const row = body.insertRow();
        const identity = person.handle ? "@" + person.handle : "ID " + person.id;
        const title = [identity, person.verified && "✓", person.name].filter(Boolean).join(" ");
        for (const value of ["", describe(person), [person.group,...(person.lists||[])].filter(Boolean).join(" · ") || "—", person.followers, person.following, followRate(person), delta(person.history,day)]) {
          row.insertCell().textContent = value ?? "—";
        }
        const label = dom("label",row.cells[0],"",null,"people-id");
        const check = dom("input",label);
        check.type="checkbox";
        check.checked=selected.has(identityOf(person));
        check.onchange=()=>{
          if(check.checked) selected.add(identityOf(person)); else selected.delete(identityOf(person));
          selection();
        };
        dom("strong",label,title);
        const flags = insights(person,config,"",t).flags;
        if (config.quality && flags.length) dom("small",row.cells[0],flags.slice(0,config.max).join(" · "));
        if (person.history?.length) row.cells[6].prepend(trend(person.history,t)," ");
        const actions = row.insertCell();
        const star = document.createElement("button");
        star.type = "button";
        if (globalThis.XOpsIcons) star.append(XOpsIcons.make(person.starred ? "star" : "star-off"));
        else star.textContent = person.starred ? "★" : "☆";
        star.setAttribute("aria-label", t("常看 ","Star ") + identity);
        star.setAttribute("aria-pressed", String(!!person.starred));
        star.onclick = () => update(state => {
          const latest = state.people.find(p => person.id ? p.id === person.id : p.handle === person.handle);
          if (latest) latest.starred = !latest.starred;
        }, false);
        const open = document.createElement("button");
        open.type = "button";
        open.textContent = t("编辑","Edit");
        open.onclick = () => edit(person);
        const card = document.createElement("button");
        card.textContent = t("名片","Card");
        card.title = t("下载本地账号名片 PNG","Download profile PNG");
        card.onclick = () => downloadCard(person,config,t);
        actions.append(star, open, card);
      }
    }
    async function update(change, reset = true) {
      try {
        data = await write(change);
        render(reset);
        return true;
      } catch (error) {
        notify(error instanceof RangeError ? t("名单过大，最多 25,000 个账号。","Lists can include up to 25,000 accounts.") :
          t("保存失败。请核对账号、ID、名单格式和本机剩余空间。","Could not save. Check handles, IDs, list format and local space."));
        return false;
      }
    }
    const importLists = (batches, complete = false) => update(state => merge(state, batches, complete, dayNumber()));
    api.receive("people", batch => importLists([batch]));
    find("import").onclick = () => find("files").click();
    find("files").onchange = async event => {
      const files = Array.from(event.target.files);
      event.target.value = "";
      if (!files.length) return;
      const type = find("type").value;
      const complete = find("complete").checked;
      find("complete").checked = false;
      if (files.reduce((sum,file) => sum + file.size,0) > 16 * 1024 ** 2) return notify(t("每次上限 16 MiB。","Maximum 16 MiB per import."));
      try {
        const batches = [];
        for (const file of files) batches.push(parseFile(await file.text(), type, file.name));
        if (await importLists(batches, complete)) notify(t("名单已保存在本机。","Lists saved locally."));
      } catch { notify(t("无法识别名单，请检查文件和列名。","Could not parse the lists. Check file format and headers.")); }
    };
    find("reset").onclick = () => edit();
    find("save").onclick = async () => {
      const item = Object.fromEntries(manualKeys.map(key => [key,find(key).value.trim()]));
      // A partial profile update should not erase existing notes or lists.
      const sameRow = editing && (editing.id ? item.id === editing.id :
        item.handle.replace(/^@/,"").toLowerCase() === editing.handle);
      if (!sameRow) for (const key of ["lists","bio","group"]) if (!item[key]) delete item[key];
      if (item.recorded && !dateOf(item.recorded) || item.joined && !dateOf(item.joined) || item.lastPost && !dateOf(item.lastPost))
        return notify(t("日期必须在今天或之前。","Use dates no later than today."));
      const parsed = normalize(item);
      if (!parsed || (item.id && !parsed.id) || (item.handle && !parsed.handle)) {
        return notify(t("请填写有效的 @账号或数字 ID。","Enter a valid @handle or numeric ID."));
      }
      if (["followers","following","posts","engagement"].some(k=>item[k] && parsed[k]===undefined)) {
        return notify(t("请检查数量和互动率。","Check profile counts and engagement."));
      }
      if (item.relation) {
        item.youFollow = item.relation !== "follower";
        item.followsYou = item.relation !== "following";
      }
      if (await importLists([{type:"visible",items:[item]}])) notify(t("账号资料已保存。","Profile saved."));
    };
    for (const name of ["search","filter","blue","stars"]) find(name).oninput = () => render();
    filters.oninput = event => {
      if (event.target===find("check") && event.target.value) find("blue").checked=false;
      render();
    };
    find("blue").oninput = () => { if (find("blue").checked) find("check").value=""; render(); };
    find("clear").onclick = () => {
      for (const input of filters.querySelectorAll("input,select")) {
        if (input.type==="checkbox") input.checked=false; else input.value="";
      }
      find("blue").checked=find("stars").checked=false;
      find("search").value=find("filter").value="";
      render();
    };
    find("prev").onclick = () => { page--; render(false); };
    find("next").onclick = () => { page++; render(false); };
    find("export").onclick = () => {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([toCSV(filtered,dayNumber())], {type:"text/csv;charset=utf-8"}));
      link.download = "x-relationships.csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    };
    chrome.storage.onChanged.addListener((changes,area)=>{
      if (area==="local" && changes[PREFS]) {
        const latest = prefs(changes[PREFS].newValue);
        // Patch changed controls only, so unsaved edits to other fields survive.
        populate(latest,true);
        config = latest;
        render(false);
      }
      if (area==="local" && changes[KEY]?.newValue) {
        data = changes[KEY].newValue;
        render(false);
      }
    });
    return navigator.locks.request(KEY, async () => {
      data = await read();
      config = prefs((await chrome.storage.local.get(PREFS))[PREFS]);
      populate();
      render();
    }).catch(() => notify(t("读取本机名单失败。","Could not open local lists.")));
  }
  return { mount, lens:{ PREFS, LISTS, tagGroups, prefs, quick, trend, insights, relationship, followRate, bands, delta, dayNumber, listNames } };
})();
