"use strict";
// A short-lived loopback rendezvous. The relay does not read manuscripts or X data.
const fs=require("node:fs/promises");
const path=require("node:path");
const os=require("node:os");
const crypto=require("node:crypto");
const http=require("node:http");
const random=()=>crypto.randomBytes(24).toString("hex");
const signature=(key,value)=>crypto.createHmac("sha256",key).update(value).digest("hex");
const valid=code=>/^\d{4,5}\.[0-9a-f]{48}$/.test(code);
function fileFor(id,profile) {
  const scope=crypto.createHash("sha256").update([os.homedir(),id,profile].join("|")).digest("hex").slice(0,28);
  return path.join(os.tmpdir(),"xops-"+scope+".json");
}
async function connect(id,profile,code,expectedPort=0) {
  const file=fileFor(id,profile);
  try {
    const {port,key}=JSON.parse(await fs.readFile(file,"utf8"));
    if(expectedPort && expectedPort!==port) return null;
    if(!Number.isInteger(port)||port<1024||port>65535||!/^[a-f0-9]{48}$/.test(key)) throw Error();
    const call=async body=>{
      const res=await fetch("http://127.0.0.1:"+port+"/send",{method:"POST",body,redirect:"error",
        signal:AbortSignal.timeout(2400),headers:{"X-Job":signature(key,body)}});
      return res.text();
    };
    const nonce=random();
    if(await call(nonce)!==signature(key,nonce+"session")) throw Error();
    const result=await call(code);
    if(result==="delivered") return {delivered:true};
    if(result==="busy") return {busy:true};
  } catch {}
  return expectedPort ? null : start(id,profile);
}
async function start(id,profile) {
  const child=require("node:child_process").fork(__filename,[],{
    detached:true,windowsHide:true,stdio:["ignore","ignore","ignore","ipc"],execArgv:[]
  });
  return new Promise(resolve=>{
    const timer=setTimeout(()=>done(null),3500);
    function done(result) {
      clearTimeout(timer);
      if(child.connected) child.disconnect();
      child.unref();
      resolve(result);
    }
    child.once("error",()=>done(null));
    child.once("message",done);
    child.send({id,profile});
  });
}
async function serve({id,profile}) {
  const file=fileFor(id,profile),key=random(),secret=random(),origin="chrome-extension://"+id;
  let port,waiting,seen=0,activeUntil=0,expires=Date.now()+600000;
  const server=http.createServer(async(req,res)=>{
    try {
      res.setHeader("Cache-Control","no-store");
      if(req.method!=="POST" || req.headers.host!=="127.0.0.1:"+port) return res.writeHead(403).end();
      if(req.url==="/"+secret+"/status" && req.headers.origin===origin) {
        res.setHeader("Access-Control-Allow-Origin",origin);
        return res.end(seen && Date.now()-seen<26000?"connected":"waiting");
      }
      if(req.url==="/"+secret && req.headers.origin===origin) {
        res.setHeader("Access-Control-Allow-Origin",origin);
        const first=!seen;
        seen=Date.now();
        if(first) expires=seen+8*3600000;
        if(first) await fs.writeFile(file,JSON.stringify({port,key}),{mode:0o600});
        if(waiting) waiting.end("");
        waiting=res;
        const t=setTimeout(()=>res.end(""),20000);
        res.once("close",()=>{clearTimeout(t); if(waiting===res) waiting=null;});
        return;
      }
      if(req.url!=="/send" || req.headers.origin) return res.writeHead(403).end();
      let body="";
      for await(const part of req) {
        body+=part;
        if(body.length>80) return res.writeHead(403).end();
      }
      if(req.headers["x-job"]!==signature(key,body)) return res.writeHead(403).end();
      if(/^[0-9a-f]{48}$/.test(body)) return res.end(signature(key,body+"session"));
      if(!valid(body)) return res.writeHead(400).end();
      if(!waiting || !waiting.writable || waiting.writableEnded)
        return res.end(Date.now()<activeUntil || Date.now()-seen<24000?"busy":"offline");
      waiting.end(body);
      waiting=null;
      activeUntil=Date.now()+5000;
      expires=Date.now()+8*3600000;
      res.end("delivered");
    } catch {res.writeHead(500).end();}
  });
  server.listen(0,"127.0.0.1");
  await require("node:events").once(server,"listening");
  port=server.address().port;
  process.send({channel:port+"."+secret});
  const started=Date.now();
  const tick=setInterval(async()=>{
    const now=Date.now();
    if(now<expires && now-started<8*3600000 && (!seen || now-seen<70000)) return;
    clearInterval(tick);
    waiting?.end("");
    server.close();
    try {
      if(JSON.parse(await fs.readFile(file,"utf8")).key===key) await fs.unlink(file);
    } catch {}
  },15000);
}
if(require.main===module && process.send) process.once("message",options=>serve(options).catch(()=>process.exit(1)));
module.exports={connect,start};
