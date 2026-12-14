"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const http = require("node:http");
const {parseArgs} = require("node:util");
const mib = 1024 * 1024;
const hash = data => crypto.createHash("sha256").update(data).digest("hex");

async function pack(input, options, inside) {
  const doc = await fs.realpath(input);
  const dir = path.dirname(doc);
  const root = await fs.realpath(options.root || dir);
  const article = inside(root, doc);
  if (!/\.(md|markdown|mdown|mkd)$/i.test(article)) throw Error("Expected a Markdown file");
  async function read(file, limit) {
    inside(root, file);
    const actual = await fs.realpath(file);
    inside(root, actual);
    const stat = await fs.stat(actual);
    if (!stat.isFile() || !stat.size || stat.size > limit) throw Error("Invalid file size: " + path.basename(file));
    return fs.readFile(actual);
  }
  const md = new TextDecoder("utf8",{fatal:true}).decode(await read(doc, 8*mib)).replace(/\r\n?/g,"\n");
  if (!md.trim() || md.includes("\0")) throw Error("Invalid manuscript");
  const videos = [], files = new Map(), lines = md.split("\n"), blocks=[];
  const docPlan=StudioPreview.analyze(md,article);
  const tag=hash(md).slice(0,12);
  function place(token,kind,value="") {
    const marker="XOPS"+tag+"Z"+token.previewLine+"X";
    const count=token.raw.trimEnd().split("\n").length;
    const start=token.previewLine-1;
    if (md.includes(marker) || lines.slice(start,start+count).join("\n").trim()!==token.raw.trim())
      throw Error("Cannot place component at line "+token.previewLine);
    lines.fill("",start,start+count);
    lines[start]="\n"+marker+"\n";
    blocks.push({kind,marker,value,line:token.previewLine});
    return marker;
  }
  for (const token of docPlan.tokens) {
    const body=token.raw.trim();
    if (token.type==="table") place(token,"table",body);
    if (token.type!=="paragraph") continue;
    if (/^\$\$[\s\S]+\$\$$/.test(body) && !body.slice(2,-2).includes("$$"))
      place(token,"latex",body.slice(2,-2).trim());
    else if (/^https?:\/\/[^\s<>]+$/i.test(body) && !token.tokens?.some(t=>t.previewPost)) {
      const link=new URL(body);
      if (link.username || link.password || /^(localhost|127\.|0\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[|.*\.local$)/i.test(link.hostname))
        throw Error("Use a public URL for link previews");
      place(token,"link",body);
    }
  }
  const local = src => {
    const ref = decodeURIComponent(src.split(/[?#]/,1)[0]);
    if (/^([\\/]|[a-z][\w+.-]*:)/i.test(ref) || ref.includes(":")) throw Error("Relative media paths only");
    return path.resolve(dir,ref);
  };
  function video(filename,marker="",gif=false) {
    inside(root, filename);
    if (!(gif ? /\.gif$/i : /\.mp4$/i).test(filename)) throw Error("Expected an MP4 or GIF file");
    if (!marker && [...files.values()].some(v=>v.filename===filename)) return;
    files.set(marker||filename,{filename,marker,gif});
  }
  for (const item of docPlan.assets) {
    if (!["image","cover"].includes(item.kind) || /^data:image\//i.test(item.src)) continue;
    if (/^https?:/i.test(item.src)) {
      if (/\.(mp4|webm|mov)([?#]|$)/i.test(item.src)) throw Error("Use a local MP4");
      continue;
    }
    const file = local(item.src);
    const gif=/\.gif$/i.test(file) && item.kind==="image";
    if (!gif && !/\.mp4$/i.test(file)) continue;
    if (item.kind !== "image" || !/^ {0,3}!\[[^\]]*\]\([^\n]+\)\s*$/.test(lines[item.line-1])
        || !lines[item.line-1].includes(item.src) || lines[item.line-1].includes("](",lines[item.line-1].indexOf("](")+2))
      throw Error("Use a standalone ![video](clip.mp4) line or --video");
    const token=docPlan.tokens.find(t=>t.previewLine===item.line && t.type==="paragraph");
    if (!token || token.raw.trim()!==lines[item.line-1].trim()) throw Error("Separate media with blank lines");
    video(file,place(token,gif?"gif":"video"),gif);
  }
  for (const file of options.video || []) video(path.resolve(dir,file));
  if (files.size > 4) throw Error("At most four MP4 or GIF files");
  const raw = lines.join("\n");
  const analysis = StudioPreview.analyze(raw,article);
  let budget = Buffer.byteLength(raw);
  const edits = [], images = new Map();
  let photo;
  const first=analysis.assets.find(x=>x.kind==="image");
  for (const item of analysis.assets) {
    if (!["image","cover"].includes(item.kind) || /^(https?:\/\/|data:image\/)/i.test(item.src)) continue;
    const file = local(item.src);
    const ext = path.extname(file).slice(1).toLowerCase().replace(/^jpg$/, "jpeg");
    if (!item.edit || !/^(png|jpeg|webp|gif|avif|bmp)$/.test(ext)) throw Error("Unsupported image at line " + item.line);
    if (!images.has(file)) {
      const bytes = await read(file, 16*mib);
      images.set(file,"data:image/"+ext+";base64,"+bytes.toString("base64"));
      if(item===first && ["jpeg","png","webp"].includes(ext)) {
        const tokens=docPlan.tokens.filter(t=>t.type!=="space" && t!==docPlan.titleHeading);
        const at=tokens.findIndex(t=>t.tokens?.some(i=>i.type==="image" && i.href===item.src));
        if(at>=0) {
          const text=t=>t && ["heading","paragraph"].includes(t.type)?t.tokens?.map(i=>i.text).join("").trim():"";
          photo={name:path.basename(file),size:bytes.length,sha:hash(bytes),type:"image/"+ext,
            after:text(tokens[at-1]),before:text(tokens[at+1]),first:at===0};
        }
      }
    }
    const target = images.get(file);
    if ((budget += target.length) > 24*mib) throw Error("Inline article exceeds 24 MiB");
    edits.push({edit:item.edit,label:item.label,target,inline:true});
  }
  const source = edits.length ? StudioPreview.applyReferences(raw,edits) : raw;
  if (!source.trim() || Buffer.byteLength(JSON.stringify(source)) > 28*mib) throw Error("Invalid article size");
  let total = 0;
  const media=[];
  for (const {filename:file,marker,gif} of files.values()) {
    const bytes = await read(file,100*mib-total);
    total += bytes.length;
    if (bytes.length < 16 || (gif ? !/^GIF8[79]a$/.test(bytes.toString("ascii",0,6)) : bytes.toString("ascii",4,8) !== "ftyp")) throw Error("Invalid MP4 or GIF header");
    videos.push({name:path.basename(file),size:bytes.length,sha:hash(bytes),marker,type:gif?"image/gif":"video/mp4"});
    media.push(bytes);
  }
  blocks.sort((a,b)=>a.line-b.line);
  const key = hash(JSON.stringify([source,videos.map(v=>v.sha),blocks]));
  if(photo) {
    const encoded=images.get(local(first.src));
    photo.offset=source.indexOf(encoded);
    photo.length=encoded.length;
    const start=source.lastIndexOf("\n",photo.offset)+1;
    const end=source.indexOf("\n",photo.offset);
    const line=source.slice(start,end<0?source.length:end);
    // Reserve a standalone body slot before the importer can promote the only image to a cover.
    if(photo.offset>=0 && analysis.assets.filter(a=>a.kind==="image").length===1 &&
        (photo.after || photo.first) && /^ {0,3}!\[[^\]]*\]\([^\n]+\)\s*$/.test(line)) {
      const slot="XOPS"+tag+"Z"+first.line+"X";
      if(!source.includes(slot)) Object.assign(photo,{slot,start,end:start+line.length});
    }
  }
  const sequence=[...docPlan.assets.filter(a=>a.kind!=="cover" && !blocks.some(b=>b.line===a.line)),
    ...blocks].sort((a,b)=>a.line-b.line);
  const expected=sequence.map(a=>({post:"TWEET",divider:"DIVIDER",latex:"LATEX",link:"LINK"}[a.kind]||a.kind));
  const headings=docPlan.tokens.filter(t=>t.type==="heading" && t!==docPlan.titleHeading);
  const sections=sequence.map(a=>headings.filter(h=>h.previewLine<a.line).length);
  for(const v of videos) if(!v.marker) {expected.push("video"); sections.push(headings.length);}
  return {meta:{name:path.basename(doc),title:analysis.title,source,images:expected.filter(x=>x==="image").length,videos,key,blocks,expected,sections,photo},media};
}

async function run(args,inside) {
  const {values:o,positionals} = parseArgs({args,allowPositionals:true,options:{
    id:{type:"string"}, profile:{type:"string",default:"Profile 1"}, root:{type:"string"},
    browser:{type:"string"},"tab-id":{type:"string"},manual:{type:"boolean"},reload:{type:"boolean"},resume:{type:"boolean"},verify:{type:"boolean"},video:{type:"string",multiple:true}
  }});
  if (positionals.length!==1 || !/^(Default|Profile \d+)$/.test(o.profile)) throw Error("Expected one Markdown path and a Chrome profile directory");
  const browser=o.browser || (o.manual || o.profile!=="Profile 1" ? "chrome" : "ego");
  if(!["ego","chrome"].includes(browser) || (browser==="ego" && (o.manual || o["tab-id"]))) throw Error("Use --browser ego or --browser chrome");
  const folder = path.dirname(__dirname);
  const unpackedId = hash(Buffer.from(folder,process.platform==="win32"?"utf16le":"utf8")).slice(0,32)
    .replace(/./g,c=>String.fromCharCode(97+parseInt(c,16)));
  const id=o.id||unpackedId;
  if (!/^[a-p]{32}$/.test(id)) throw Error("Invalid extension ID");
  const {meta,media} = await pack(positionals[0],o,inside);
  const manifest=JSON.parse(await fs.readFile(path.join(folder,"manifest.json"),"utf8"));
  if(manifest.background?.service_worker==="launch.js" && !o.reload) {
    meta.document=require("./agent-markdown.cjs").compile(meta.source,meta.name);
    if(meta.document.photos.length!==meta.images) throw Error("Image plan mismatch");
    meta.blocks.push(...meta.document.photos.map(p=>({kind:"image",marker:p.marker})));
    meta.blocks.push(...meta.document.posts);
    meta.photo=null;
  }
  if(o["tab-id"]!=null) {
    if(!/^[1-9][0-9]{0,9}$/.test(o["tab-id"])) throw Error("Invalid tab id");
    meta.tabId=Number(o["tab-id"]);
  }
  meta.browser=browser;
  meta.reload=!!o.reload;
  meta.resume=!!o.resume;
  meta.verify=!!o.verify;
  if ([o.resume,o.verify,o.reload].filter(Boolean).length>1) throw Error("Choose one operation");
  const origin = "chrome-extension://"+id;
  const token = crypto.randomBytes(24).toString("hex");
  const print = record => console.log(JSON.stringify(record));
  let timer,claimed=false,port,finished=false;
  function end(stage,code,draftUrl="") {
    if (finished) return;
    finished=true;
    clearTimeout(timer);
    print({stage,draftUrl});
    process.exitCode=code;
    server.close();
    if(browser==="ego" && stage==="draft_reopened")
      require("./agent-ego.cjs").finish().then(()=>print({stage:"desk_kept"}),()=>print({stage:"desk_finish_unconfirmed"}));
  }
  const server = http.createServer(async (req,res)=>{
    try {
      if (req.method!=="POST" || req.headers.host!=="127.0.0.1:"+port ||
          req.headers.origin!==origin || !req.url.startsWith("/"+token+"/")) return res.writeHead(403).end();
      res.setHeader("Access-Control-Allow-Origin",origin);
      res.setHeader("Cache-Control","no-store");
      const action=req.url.slice(token.length+2);
      if (action==="claim" && !claimed) {
        claimed=true;
        clearTimeout(timer);
        timer=setTimeout(()=>end("unconfirmed",4),900000);
        print({stage:"claimed",images:meta.images,videos:media.length});
        return res.writeHead(200,{"Content-Type":"application/json"}).end(JSON.stringify(meta));
      }
      if (claimed && /^video\/[0-3]$/.test(action)) {
        const i=Number(action.at(-1)),bytes=media[i];
        if (bytes) {
          // The same authenticated session can reread a chunk after a tab reconnect.
          return res.writeHead(200,{"Content-Type":meta.videos[i].type}).end(bytes);
        }
      }
      if (claimed && action==="result") {
        let body="";
        for await (const part of req) {
          body+=part;
          if (body.length>65536) return res.writeHead(413).end();
        }
        const {stage,draftUrl,checks}=JSON.parse(body);
        if (["progress","playback","tabs","retry","verified","resume","checkpoint"].includes(stage)) {
          print(JSON.parse(body));
          return res.end("ok");
        }
        if (stage==="layout") {
          const {layout}=JSON.parse(body);
          print({stage,layout});
          return res.end("ok");
        }
        if (stage==="draft_check" && Array.isArray(checks) && checks.length===6 && checks.every(Number.isSafeInteger)) {
          const [text,images,videos,headings,bold,lists]=checks;
          print({stage,text,images,videos,headings,bold,lists});
          return res.end("ok");
        }
        if (!/^(editor_verified|draft_reopened|playback_failed|agent_paused|workbench_busy|no_workspace|verification_failed|duplicate|reloading|login_required|page_unavailable|reload_required|account_unavailable|importer_missing|importer_busy|wrong_account|import_failed|media_unconfirmed|not_ready|interrupted|dispatched|draft_created|video_selected)$/.test(stage)) throw Error();
        const url=/^https:\/\/x\.com\/compose\/articles\/edit\/\d+\/?$/.test(draftUrl)?draftUrl:"";
        res.end("ok");
        if (["dispatched","draft_created","video_selected"].includes(stage)) print({stage,draftUrl:url});
        else end(stage,stage==="reloading" || (["editor_verified","draft_reopened"].includes(stage) && url) ? 0:4,url);
        return;
      }
      res.writeHead(409).end();
    } catch {res.writeHead(400).end();}
  });
  server.requestTimeout=10000;
  server.listen(0,"127.0.0.1");
  await require("node:events").once(server,"listening");
  port=server.address().port;
  const code=port+"."+token;
  timer=setTimeout(()=>end("not_claimed",3),240000);
  if(browser==="ego") {
    print({stage:"connecting",browser,desk:"XOps Community Desk"});
    try {
      const selection=await require("./agent-ego.cjs").connect(code);
      print({stage:"desk",...selection});
      if(!claimed && !finished) {
        clearTimeout(timer);
        timer=setTimeout(()=>end("not_claimed",3),15000);
      }
    } catch(error) {
      if(!claimed && !finished) {
        print({stage:"connection_error",reason:error.message.slice(0,90)});
        end("not_claimed",3);
      }
    }
    return;
  }
  const session=require("./agent-session.cjs");
  const target=o.manual ? null : await session.connect(id,o.profile,code).catch(()=>null);
  if (target?.delivered) {
    print({stage:"session_reused"});
    return;
  }
  if (target?.busy) return end("workbench_busy",4);
  if (target?.channel) {
    meta.channel=target.channel;
    // Only the locally installed, unpacked extension can receive this short-lived invitation.
    if(unpackedId===id) {
      const file=path.join(__dirname,"agent-pair.json");
      let ours=false;
      try {
        const info=await fs.lstat(file).catch(()=>null);
        if(info && (!info.isFile() || info.isSymbolicLink() || info.nlink!==1 || info.size>256))
          throw Error("Unsafe pairing path");
        if(info && JSON.parse(await fs.readFile(file,"utf8")).until>Date.now())
          return end("workbench_busy",4);
        const until=Date.now()+230000;
        const entry={channel:target.channel,until};
        const tmp=file+"."+crypto.randomUUID()+".tmp";
        await fs.writeFile(tmp,JSON.stringify(entry),{flag:"wx",mode:0o600});
        await fs.rename(tmp,file);
        ours=true;
        print({stage:"waiting_for_tab",url:origin+"/studio/agent-link.html#connect"});
        while(Date.now()<until && !claimed && !finished) {
          await new Promise(resolve=>setTimeout(resolve,1250));
          const value=JSON.parse(await fs.readFile(file,"utf8"));
          if(value.channel!==entry.channel) return end("workbench_busy",4);
          const live=await session.connect(id,o.profile,code,Number(entry.channel.split(".")[0]));
          if(live?.delivered) {print({stage:"session_connected"});return;}
        }
        return;
      } catch {
        if(ours) return end("not_claimed",3);
      } finally {
        if(ours) {
          const record=await fs.readFile(file,"utf8").then(JSON.parse).catch(()=>null);
          if(record?.channel===target.channel) await fs.writeFile(file,"{}").catch(()=>{});
        }
      }
    }
  }
  print({stage:"waiting",code});
}
module.exports={run};
