"use strict";
// The EGO task receives only a request identifier. The manuscript and its
// one-use loopback credential stay between the CLI and the extension worker.
const path=require("node:path");
const fs=require("node:fs/promises");
const {pathToFileURL}=require("node:url");
const {randomUUID}=require("node:crypto");
const run=require("node:util").promisify(require("node:child_process").execFile);
const space="XOps Community Desk";

async function round(source) {
  const script=path.join(require("node:os").tmpdir(),"xops-"+randomUUID()+".mjs");
  await fs.writeFile(script,source,{flag:"wx",mode:0o600});
  try {
    const uri=pathToFileURL(script).href.replaceAll("'","%27");
    const result=await run(process.platform==="win32"?"ego-browser.exe":"ego-browser",["nodejs","-e","await import('"+uri+"')"],{
      windowsHide:true,timeout:45000,maxBuffer:256*1024
    });
    return result.stdout;
  } catch(e) {
    const msg=String(e.stderr||e.message).match(/XOPS_[A-Z_]+|EGO_[A-Z_]+|ENOENT/);
    throw Error(msg?.[0]||"EGO_UNAVAILABLE");
  } finally {await fs.unlink(script).catch(()=>{});}
}


async function selectPage(name,nonce) {
  const entry=(await listTaskSpaces()).find(e=>e.name===name);
  if(entry?.ownership==="agentDelegatedToUser") throw Error("XOPS_USER_CONTROL");
  const task=!entry ? await createTaskSpace(name)
    : entry.ownership==="user" ? await claimTaskSpace(name) : await useTaskSpace(name);
  const tabs=await task.tabs();
  const candidates=[];
  for(const tab of tabs) {
    const page=task.page(tab.label);
    const url=await page.url();
    if(/^https:\/\/x\.com\/compose\/articles(?:\/edit\/\d+)?\/?(?:\?.*)?$/.test(url))
      candidates.push({page,list:!url.includes("/edit/")});
  }
  let page=candidates.find(t=>t.list)?.page;
  if(!page && candidates.length>1) throw Error("XOPS_MULTIPLE_EDITORS");
  page??=candidates[0]?.page;
  const reused=!!page;
  if(!page) {
    page=entry ? await task.newPage() : task.page("p1");
    await page.goto("https://x.com/compose/articles");
  }
  const wait=await page.waitForFunction(()=>!!document.querySelector('a[data-testid="AppTabBar_Profile_Link"]'),undefined,{timeout:12000}).catch(()=>false);
  if(!wait || !await page.evaluate(()=>document.querySelector('a[data-testid="AppTabBar_Profile_Link"]')?.getAttribute("href")?.toLowerCase()==="/__XOPS_ACCOUNT__"))
    throw Error("XOPS_ACCOUNT_NOT_READY");
  const shown=await page.evaluate(key=>new Promise(resolve=>{
    const timer=setTimeout(()=>resolve(false),7000);
    document.addEventListener("xops-ego-ready-"+key,()=>{clearTimeout(timer);resolve(true);},{once:true});
    document.dispatchEvent(new CustomEvent("xops-ego-request",{detail:key}));
  }),nonce);
  if(!shown) throw Error("XOPS_BRIDGE_NOT_READY");
  const button="#xops-ego-"+nonce;
  const snapshot=await page.snapshot();
  if(!snapshot.includes("EGO") || !await page.evaluate(selector=>document.querySelector(selector)?.tagName==="BUTTON",button)) throw Error("XOPS_NO_BUTTON");
  await page.click(button,{label:"Accept this EGO draft job"});
  console.log("XOPS_EGO_CLICKED "+JSON.stringify({label:page.label,reused,initial:tabs.length}));
}
async function connect(code) {
  const nonce=randomUUID();
  const invite=path.join(__dirname,"agent-ego-"+nonce+".json");
  await fs.writeFile(invite,JSON.stringify({code,until:Date.now()+60000}),{flag:"wx",mode:0o600});
  try {
    const result=await round("await ("+selectPage.toString()+")("+JSON.stringify(space)+","+JSON.stringify(nonce)+");");
    const match=result.match(/XOPS_EGO_CLICKED (\{[^\n]+\})/);
    if(!match) throw Error("XOPS_NO_CONFIRMATION");
    return JSON.parse(match[1]);
  } finally {
    await fs.unlink(invite).catch(()=>{});
  }
}
async function finish() {
  return round("const task=await useTaskSpace("+JSON.stringify(space)+");\nconst tabs=await task.tabs();await task.finish({keep:tabs.map(t=>t.label)});");
}
module.exports={connect,finish};
