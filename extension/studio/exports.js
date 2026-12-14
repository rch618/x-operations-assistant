"use strict";

// Local exports operate on a user-selected snapshot. No background data collection.
window.XOpsExports = (() => {
  const bookKey = "xOpsReadingFolders.v1";
  const historyKey = "xOpsExportDigests.v1";
  const day = iso => {
    const date = new Date(iso);
    return Number.isFinite(date.getTime()) ? new Date(date - date.getTimezoneOffset() * 60000).toISOString().slice(0,10) : "";
  };
  const clean = value => {
    const stem = value.normalize("NFKC").replace(/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,"_")
      .replace(/^[. ]+/,"").slice(0,120).replace(/[. ]+$/,"");
    return /^(?:con|prn|aux|nul|(?:lpt|com)[0-9])(?:\.|$)/i.test(stem) ? "_" + stem : stem;
  };
  const columns = {
    posts: [
      ["id","帖子 ID","Post ID"],["author","作者","Author"],["text","正文","Text"],["url","帖子链接","Post URL"],
      ["postedAt","发布时间","Published"],["views","浏览量","Views"],["likes","点赞","Likes"],["replies","回复","Replies"],
      ["reposts","转发","Reposts"],["bookmarks","收藏","Bookmarks"],["media","媒体链接","Direct media URLs"]
    ],
    users: [
      ["handle","账号","Handle"],["name","名称","Name"],["url","主页","Profile"],["verified","认证标记","Verified badge"],
      ["followsYou","关注你","Follows you"],["youFollow","你关注","Following"]
    ],
    saved: [["folder","文件夹","Folder"],["author","作者","Author"],["title","标题或摘要","Title or text"],["url","帖子链接","Post URL"],["time","发布时间","Published"]],
    media: [["author","作者","Author"],["date","日期","Date"],["post","来源","Post URL"],["url","素材链接","Media URL"],["type","类型","Type"],["width","宽度","Width"],["height","高度","Height"]]
  };
  function csv(rows) {
    const quote = value => {
      const raw = String(value ?? "").replace(/\u0000/g,"");
      const guard = typeof value === "string" && (/^[\s\u0000-\u001f]*[=+\-@＝＋－＠]/u.test(raw) || /^\d{16,}$/.test(raw));
      return '"' + (guard ? "'" : "") + raw.replace(/"/g,'""') + '"';
    };
    return "\ufeff" + rows.map(row=>row.map(quote).join(",")).join("\r\n");
  }

  async function spreadsheet(rows) {
    // Excel inline strings preserve 19-digit IDs and never interpret text as formulas.
    const xml = text => String(text ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,"")
      .replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
    const ns = "http://schemas.openxmlformats.org/";
    const office = ns + "officeDocument/2006/relationships";
    const sheet = ns + "spreadsheetml/2006/main";
    const zip = new JSZip();
    function add(path, value) { zip.file(path,'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + value); }
    function relation(kind,target) {
      return '<Relationships xmlns="'+ns+'package/2006/relationships"><Relationship Id="rId1" Type="'+office+'/'+kind+'" Target="'+target+'"/></Relationships>';
    }
    add("[Content_Types].xml",'<Types xmlns="'+ns+'package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>');
    add("_rels/.rels",relation("officeDocument","xl/workbook.xml"));
    add("xl/_rels/workbook.xml.rels",relation("worksheet","worksheets/sheet1.xml"));
    add("xl/workbook.xml",'<workbook xmlns="'+sheet+'" xmlns:r="'+office+'"><sheets><sheet name="X" sheetId="1" r:id="rId1"/></sheets></workbook>');
    const widths = rows[0].map((_,i) => {
      const width = Math.max(12, ...rows.slice(0,40).map(row=>Math.min(52, String(row[i] ?? "").length + 4)));
      return '<col min="' + (i+1) + '" max="' + (i+1) + '" width="' + width + '" customWidth="1"/>';
    });
    const data = rows.map((row,i) => '<row r="' + (i+1) + '">' + row.map((value,n) => {
      const start = '<c r="' + String.fromCharCode(65+n) + (i+1) + '"';
      if (typeof value === "number" && Number.isFinite(value)) return start + '><v>'+value+'</v></c>';
      if (String(value ?? "").length > 32767) throw new RangeError("Excel cell > 32,767. Use CSV / JSON.");
      return start + ' t="inlineStr"><is><t xml:space="preserve">' + xml(value) + '</t></is></c>';
    }).join("") + '</row>').join("");
    add("xl/worksheets/sheet1.xml",'<worksheet xmlns="'+sheet+'"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews><cols>' +
      widths.join("") + '</cols><sheetData>' + data + '</sheetData><autoFilter ref="A1:' + String.fromCharCode(rows[0].length+64) + rows.length + '"/></worksheet>');
    return zip.generateAsync({type:"blob",compression:"DEFLATE",mimeType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
  }

  async function history(items, identity, active) {
    if (!active) return {rows:items, commit:async()=>{}};
    const values = await Promise.all(items.map(async item => {
      const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity(item)));
      return Array.from(new Uint8Array(bytes).slice(0,16),v=>v.toString(16).padStart(2,"0")).join("");
    }));
    const read = async () => (await chrome.storage.local.get(historyKey))[historyKey] || [];
    const known = new Set(await read());
    const hashes = new Map(items.map((item,i)=>[item,values[i]]));
    return {
      rows:items.filter(item => !known.has(hashes.get(item))),
      async commit(done) {
        if (!done.length) return;
        await navigator.locks.request(historyKey, async () => {
          const next = new Set([...done.map(item => hashes.get(item)), ...await read()]);
          await chrome.storage.local.set({[historyKey]:Array.from(next).slice(0,4000)});
        });
      }
    };
  }

  function helpers({make,t}) {
    function field(tag,id,name,kind) {
      const el = make(tag);
      el.id = "xout-" + id;
      el.setAttribute("aria-label",name);
      if (kind) el.type = kind;
      return el;
    }
    function select(id,title,options) {
      const el = field("select",id,title);
      for (const [id,zh,en] of options) el.add(new Option(t(zh,en),id));
      return el;
    }
    function label(text,input) {
      const line = make("label","","xout-label");
      if (input.type === "checkbox") line.append(input,text);
      else line.append(text,input);
      return line;
    }
    function dates(prefix,change) {
      const bar = make("div","","ops-row xout-dates");
      const from = field("input",prefix+"from",t("开始日期","From"),"date");
      const to = field("input",prefix+"to",t("结束日期","To"),"date");
      bar.append(label(t("从","From"),from),label(t("至","To"),to));
      from.onchange = to.onchange = change;
      function contains(value) {
        return (!from.value || value && value >= from.value) && (!to.value || value && value <= to.value);
      }
      return {bar,contains};
    }
    return {select,field,label,dates};
  }
  function createTable(api) {
    const { t, make,action,download,source,notify } = api;
    const { select,field,label,dates } = helpers(api);
    const root = make("details","","xout-box");
    const title = make("summary",t("数据导出 · Excel / CSV / JSON","Export data · Excel / CSV / JSON"));
    const pane = make("div","","ops-stack");
    const options = make("div","","ops-row");
    const kind = select("source",t("数据来源","Source"),[
      ["posts","筛选后的帖子","Filtered posts"],["selected","已勾选帖子","Selected posts"],["users","本页用户","Users on page"],
      ["saved","本地书签","Local bookmarks"],["media","素材清单","Media inventory"]
    ]);
    const format = select("format",t("文件格式","File type"),[["xlsx","Excel (.xlsx)","Excel (.xlsx)"],["csv","CSV","CSV"],["json","JSON","JSON"]]);
    const verified = select("relation",t("用户条件","User filter"),[["all","全部用户","All users"],["verified","已认证用户","Verified"],["youFollow","已关注","Following"],["followsYou","关注你","Follows you"],["mutual","互关","Mutual"]]);
    const folder = select("folder",t("书签文件夹","Folder"),[["","所有文件夹","All folders"]]);
    const search = field("input","lookup",t("搜索用户或书签","Find a user or bookmark"),"search");
    search.placeholder = search.getAttribute("aria-label");
    options.append(kind,format,verified,folder,search);
    const datesFilter = dates("table-",refresh);
    const range = make("div","","ops-row");
    const start = field("input","start",t("起始行","Start row"),"number");
    const end = field("input","end",t("结束行","Last row"),"number");
    start.min=end.min="1"; start.placeholder="1"; end.placeholder=t("末尾","Last");
    range.append(label(t("起始行","Start row"),start),label(t("结束行","Last row"),end));
    const fields = make("div","","xout-fields");
    const checks = make("div","","ops-row");
    const incremental = field("input","incremental",t("仅新增","New only"),"checkbox");
    const status = make("span","","ops-muted");
    let books = [];
    const schema = () => kind.value === "selected" ? "posts" : kind.value;
    function dataset() {
      const {shown,selected,snapshot} = source();
      const q = search.value.trim().toLowerCase();
      if (schema() === "saved") return books.filter(row => (!folder.value || folder.value === row.folder) &&
        [row.author,row.title,row.url].join(" ").toLowerCase().includes(q) && datesFilter.contains(day(row.time)));
      if (schema() === "users") return snapshot.people.filter(row => (verified.value === "all" ||
        (verified.value === "mutual" ? row.followsYou && row.youFollow : row[verified.value])) &&
        [row.handle,row.name].join(" ").toLowerCase().includes(q)).map(row=>({...row,url:"https://x.com/"+row.handle}));
      const posts = shown.filter(p=>(kind.value !== "selected" || selected.has(p.url)) && datesFilter.contains(day(p.postedAt)));
      if (schema() === "media") return mediaRows(posts);
      return posts.map(post=>({...post,id:post.url.split("/").pop(),media:post.media.map(item=>item.url).join("\n")}));
    }
    function chosen() {
      return dataset().slice(Math.max(0,Math.trunc(start.valueAsNumber || 1)-1),end.value ? Math.max(0,Math.trunc(end.valueAsNumber || 0)) : undefined);
    }
    const selectedFields = () => columns[schema()].filter(([name])=>fields.querySelector("input[value="+name+"]").checked);
    const run = action(t("导出文件","Save file"),async () => {
      const data = chosen(), cols = selectedFields(), name = schema(), ext = format.value;
      if (!data.length || !cols.length) return notify(t("请先选择数据和字段。","Select data and fields first."));
      const batch = await history(data,row=>[name,ext,cols.map(c=>c[0]).join(","),row.folder || "",row.url].join("|"),incremental.checked);
      if (!batch.rows.length) return notify(t("没有新增条目。","No new entries."));
      const headers = cols.map(([,zh,en])=>t(zh,en));
      const values = batch.rows.map(row=>cols.map(([key])=>row[key] ?? null));
      let blob;
      if (ext === "json") {
        const records = values.map(row=>Object.fromEntries(row.map((value,i)=>[cols[i][0],value])));
        blob = new Blob([JSON.stringify(records,null,2)],{type:"application/json"});
      } else if (ext === "csv") blob = new Blob([csv([headers,...values])],{type:"text/csv;charset=utf-8"});
      else blob = await spreadsheet([headers,...values]);
      download("X-" + name + "-" + day(Date.now()) + "." + ext,blob);
      await batch.commit(batch.rows);
      notify(t("已请求下载 " + batch.rows.length + " 行数据。","Requested download for " + batch.rows.length + " rows."));
    });
    run.className = "accent";
    function refresh() {
      if (!root.open) return;
      const count = chosen().length;
      status.textContent = t("范围内 " + count + " 行 · " + selectedFields().length + " 个字段",count+" rows · "+selectedFields().length+" columns");
    }
    function rebuild() {
      const users = schema() === "users", saved = schema() === "saved";
      verified.hidden = !users; folder.hidden = !saved; datesFilter.bar.hidden = users; search.hidden = !users && !saved;
      search.value = start.value = end.value = "";
      fields.replaceChildren();
      for (const [key,zh,en] of columns[schema()]) {
        const box = field("input","col-"+key,t(zh,en),"checkbox");
        box.value = key; box.checked = true;
        fields.append(label(t(zh,en),box));
      }
      refresh();
    }
    async function refreshFolders() {
      books = (await chrome.storage.local.get(bookKey))[bookKey] || [];
      const current = folder.value;
      folder.length = 1;
      const names = new Set(books.map(x=>x.folder));
      for (const name of names) folder.add(new Option(name,name));
      if (names.has(current)) folder.value = current;
      refresh();
    }
    const footer = make("div","","ops-row");
    checks.append(action(t("全选字段","All fields"),()=>mark(true)),action(t("清空字段","No fields"),()=>mark(false)),
      label(t("增量导出","Incremental"),incremental));
    function mark(value) {fields.querySelectorAll("input").forEach(box=>{box.checked=value;}); refresh();}
    footer.append(run,status);
    pane.append(options,datesFilter.bar,range,checks,fields,footer,make("small",t(
      "行号从 1 开始。增量模式按来源、格式、字段和链接去重，在本机保留最近 4,000 个下载请求指纹。取消下载后可关闭增量再导出。",
      "Rows start at 1. Incremental mode tracks the last 4,000 request fingerprints locally by source, format, fields and URL. Disable to retry canceled downloads."),"ops-muted"));
    root.append(title,pane);
    root.ontoggle = () => { if (root.open) refreshFolders().catch(error=>notify(error.message)); };
    kind.onchange = () => {rebuild(); if (kind.value === "saved") refreshFolders().catch(error=>notify(error.message));};
    pane.oninput = event => { if (event.target !== kind) refresh(); };
    verified.onchange = folder.onchange = refresh;
    rebuild();
    return {root,refresh};
  }

  const origins = ["https://pbs.twimg.com/*","https://video.twimg.com/*"];
  const mime = new Map([["image/jpeg","jpg"],["image/png","png"],["image/webp","webp"],["image/gif","gif"],["image/avif","avif"],["video/mp4","mp4"]]);
  const direct = value => /^https:\/\/(?:pbs\.twimg\.com\/media\/|video\.twimg\.com\/[^?#]+\.mp4(?:[?]|$))/i.test(value);
  function mediaRows(posts) {
    const records = new Map();
    for (const post of posts) for (const item of post.media || []) {
      if (!direct(item.url)) continue;
      const u = new URL(item.url);
      const identity = u.origin + u.pathname;
      const prior = records.get(identity);
      if (prior && prior.width * prior.height >= item.width * item.height) continue;
      records.set(identity,{...item,identity,date:day(post.postedAt),author:post.author,id:post.url.split("/").pop(),post:post.url,text:post.text});
    }
    return [...records.values()];
  }
  async function permission(items,t) {
    if (!chrome.runtime.getManifest().optional_host_permissions) return;
    const requested = [...new Set(items.map(item => new URL(item.url).origin + "/*"))];
    if (!requested.every(origin=>origins.includes(origin)) || !await chrome.permissions.request({origins:requested})) {
      throw new Error(t("未取得所选素材的访问权限。","Media access was not granted."));
    }
  }
  async function retrieve(item,max,signal) {
    if (!direct(item.url) || !origins.includes(new URL(item.url).origin+"/*")) throw new Error("Unsupported URL");
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timer = setTimeout(abort,20000);
    signal?.addEventListener("abort",abort);
    try {
      const response = await fetch(item.url,{credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",signal:controller.signal});
      const type = response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
      if (!response.ok || !response.body || !mime.has(type) || !type.startsWith(item.type + "/") || Number(response.headers.get("Content-Length")) > max) {
        await response.body?.cancel();
        throw new Error("Invalid or oversized media");
      }
      const reader = response.body.getReader();
      let size = 0;
      const chunks = [];
      for (;;) {
        const {value,done} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > max) {await reader.cancel(); throw new Error("Media limit");}
        chunks.push(value);
      }
      if (!size) throw new Error("Empty media");
      return new Blob(chunks,{type});
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort",abort);
    }
  }
  function createMedia(api) {
    const {t,make,source,action,notify,download} = api;
    const {field,select,label,dates} = helpers(api);
    const root = make("section","","ops-panel ops-stack xout-media");
    const type = select("type",t("素材类型","Media type"),[["all","全部素材","All media"],["image","图片","Images"],["video","视频","Videos"]]);
    const shape = select("shape",t("素材方向","Orientation"),[["all","全部方向","All shapes"],["wide","横图","Landscape"],["tall","竖图","Portrait"],["square","方形","Square"]]);
    const min = select("min",t("短边尺寸","Shorter side"),[["0","不限尺寸","Any size"],...["480","720","1080","1440","2160"].map(n=>[n,"≥ "+n+" px","≥ "+n+" px"])]);
    const order = select("order",t("素材排序","Sort media"),[["source","按帖子顺序","Post order"],["date","最新优先","Recent first"],["size","大图优先","Largest first"]]);
    const only = field("input","media-selected",t("仅已勾选帖子","Selected posts only"),"checkbox");
    const advanced = make("details","","xout-box");
    const extra = make("div","","ops-stack");
    const date = dates("media-",refresh);
    const criteria = make("div","","ops-row");
    criteria.append(type,shape,min,order);
    const prefix = field("input","prefix",t("文件名前缀","Name prefix"));
    prefix.placeholder = prefix.getAttribute("aria-label"); prefix.maxLength = 40;
    const pattern = field("input","pattern",t("文件命名规则","Name template"));
    pattern.maxLength = 100; pattern.value = "{index}-{author}-{date}-{id}";
    const byAuthor = field("input","subfolders",t("按作者分文件夹","Folder per author"),"checkbox");
    const manifest = field("input","include",t("附来源与正文表","Include sources and text"),"checkbox");
    const incremental = field("input","skip",t("只打包新增素材","New media only"),"checkbox");
    const previewName = make("small","","ops-muted");
    const list = make("div","","ops-stack xout-files");
    const count = make("span","","ops-muted");
    const status = make("output","","ops-muted");
    const chosen = new Set();
    let items = [], batchController;
    const config = () => ({
      prefix:clean(prefix.value.trim() || "X-media") || "X-media",
      template:pattern.value.trim() || "{index}-{author}-{date}",
      grouped:byAuthor.checked, manifest:manifest.checked, incremental:incremental.checked
    });
    function filename(item,index,ext,settings) {
      const tokens = {author:item.author,date:item.date,id:item.id,index:String(index+1).padStart(2,"0"),type:item.type,width:item.width || 0,height:item.height || 0};
      const title = settings.template.replace(/\{(author|date|id|index|type|width|height)\}/g,(_,name)=>tokens[name]);
      const folder = settings.grouped ? clean(item.author) + "/" : "";
      return folder + clean(settings.prefix + "-" + title) + "." + ext;
    }
    function updateSelection() {
      const selected = items.filter(item=>chosen.has(item.identity));
      const sample = selected[0] || items[0];
      previewName.textContent = sample ? filename(sample,0,sample.type === "image" ? "jpg" : "mp4", config()) : "";
      count.textContent = t("已选 " + selected.length + " / " + items.length,selected.length + " / " + items.length + " selected");
    }
    function refresh(reset = false) {
      if (reset === true) chosen.clear();
      const {shown,selected} = source();
      items = mediaRows(shown.filter(post=>!only.checked || selected.has(post.url))).filter(item=>{
        if ((type.value !== "all" && type.value !== item.type) || !date.contains(item.date)) return false;
        if (!item.width || !item.height) return shape.value === "all" && min.value === "0";
        const ratio = item.width === item.height ? "square" : item.width > item.height ? "wide" : "tall";
        return (shape.value === "all" || shape.value === ratio) && Math.min(item.width,item.height) >= Number(min.value);
      });
      if (order.value === "date") items.sort((a,b)=>b.date.localeCompare(a.date));
      if (order.value === "size") items.sort((a,b)=>b.width*b.height - a.width*a.height);
      list.replaceChildren();
      for (const item of items) {
        const row = make("div","","ops-row xout-file");
        const box = make("input"); box.type = "checkbox"; box.checked = chosen.has(item.identity);
        box.onchange = () => {
          if (box.checked) chosen.add(item.identity); else chosen.delete(item.identity);
          updateSelection();
        };
        const tag = item.type === "image" ? t("图片","Image") : "MP4";
        const dimensions = item.width && item.height ? " · " + item.width + "×" + item.height : "";
        const info = make("span","@" + item.author + " · " + tag + dimensions);
        info.append(make("small",item.date,"ops-muted"));
        const entry = make("label");
        entry.append(box,info);
        row.append(entry,action(t("预览","Preview"),()=>preview(item)));
        list.append(row);
      }
      if (!items.length) list.textContent = t("没有匹配的图片或 MP4 直链。","No matching image or MP4 links.");
      updateSelection();
    }
    async function preview(item) {
      await permission([item],t);
      let blob;
      try {blob = await retrieve(item,16 * 1024 * 1024);}
      catch {throw new Error(t("预览不可用或文件超过 16 MiB。","No preview or file exceeds 16 MiB."));}
      const dialog = make("dialog","","xout-preview");
      const el = make(item.type === "image" ? "img" : "video");
      el.src = URL.createObjectURL(blob);
      if (item.type === "video") el.controls = true;
      else el.alt = "@" + item.author;
      dialog.append(make("p","@"+item.author+" · "+item.date),el,action(t("关闭预览","Close preview"),()=>dialog.close()));
      dialog.onclose = () => {URL.revokeObjectURL(el.src);dialog.remove();};
      document.body.append(dialog);
      dialog.showModal();
    }
    const cancel = make("button",t("停止","Stop"));
    cancel.hidden = true;
    cancel.onclick = () => batchController?.abort();
    async function pack() {
      const picked = items.filter(item=>chosen.has(item.identity)), settings = config();
      if (!picked.length || picked.length > 30) throw new Error(t("请勾选 1 至 30 项素材。","Select 1 to 30 media items."));
      await permission(picked,t);
      const batch = await history(picked,item=>"assets|" + item.identity,settings.incremental);
      if (!batch.rows.length) return notify(t("没有新增素材。","No new media."));
      const zip = new JSZip(), failed = [], done = [], used = new Set();
      const table = [["File","Author","Published","Source","Media","Text"]];
      let remaining = 64 * 1024 * 1024;
      batchController = new AbortController();
      const {signal} = batchController;
      cancel.hidden = false;
      try {
        for (const [index,item] of batch.rows.entries()) {
          if (signal.aborted) break;
          status.textContent = t("准备中 ","Preparing ") + (index+1) + " / " + batch.rows.length;
          try {
            if (!remaining) throw new Error("Size limit");
            const data = await retrieve(item,remaining,signal);
            if (signal.aborted) break;
            const ext = mime.get(data.type);
            const name = filename(item,index,ext,settings);
            let unique = name, i = 1;
            while (used.has(unique.toLowerCase())) unique = name.slice(0,-ext.length-1) + "-" + (++i) + "." + ext;
            used.add(unique.toLowerCase());
            zip.file(unique,data);
            remaining -= data.size;
            done.push(item);
            table.push([unique,item.author,item.date,item.post,item.url,item.text]);
          } catch { if (!signal.aborted) failed.push(item.url); }
        }
        if (signal.aborted) return notify(t("已停止，尚未生成 ZIP。","Stopped before saving ZIP."));
        if (!done.length) throw new Error(t("素材不可读或超过 64 MiB，请减少选择。","Media unavailable or larger than 64 MiB."));
        if (failed.length) zip.file("unavailable.txt",failed.join("\n"));
        if (settings.manifest) zip.file("sources.csv",csv(table));
        cancel.hidden = true;
        download(settings.prefix + ".zip",await zip.generateAsync({type:"blob"}));
        await batch.commit(done);
        notify(t("已打包 " + done.length + " 项，失败 " + failed.length + " 项。","Packed " + done.length + ", failed " + failed.length + "."));
      } finally {batchController = null; status.textContent = "";cancel.hidden = true;}
    }
    for (const input of [type,shape,min,order,only]) input.onchange = refresh;
    prefix.oninput = pattern.oninput = byAuthor.onchange = updateSelection;
    extra.append(date.bar,label(t("仅已勾选帖子","Selected posts only"),only),prefix,pattern,
      make("small","{index} {author} {date} {id} {type} {width} {height}","ops-muted"),previewName,
      label(t("按作者分文件夹","Folder per author"),byAuthor),label(t("附来源与正文表","Include sources and text"),manifest),
      label(t("跳过本机已打包的素材","Skip previously packed media"),incremental),
      make("small",t("仅在开启时记录下载请求指纹，取消后可关闭此项重试。","Only active mode records request fingerprints. Disable to retry canceled downloads."),"ops-muted"));
    advanced.append(make("summary",t("日期、命名与增量打包","Dates, naming & incremental ZIP")),extra);
    const selectRow = make("div","","ops-row");
    selectRow.append(action(t("选前 30 项","First 30"),()=>{chosen.clear();items.slice(0,30).forEach(item=>chosen.add(item.identity));refresh();}),
      action(t("取消选择","Clear"),()=>{chosen.clear();refresh();}),count);
    const controls = make("div","","ops-row");
    controls.append(action(t("打包选中素材","Save selected ZIP"),pack),cancel,status);
    root.append(make("h2",t("素材整理","Media archive")),criteria,advanced,selectRow,list,controls,
      make("div",t("仅主动预览或打包时访问 X 媒体直链。单次最多 30 项，共 64 MiB。","Only requests direct X media on preview or ZIP. 30 items, 64 MiB total."),"ops-muted"));
    return {root,refresh};
  }
  return {createTable,createMedia};
})();
