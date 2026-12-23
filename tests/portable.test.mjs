import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {fileURLToPath} from "node:url";
import {runInNewContext} from "node:vm";

const root=fileURLToPath(new URL("../",import.meta.url));
const run=(...args)=>spawnSync(process.execPath,args,{cwd:root,encoding:"utf8",windowsHide:true});
const load=createRequire(import.meta.url);
const built="dist/xops_example";
const file=name=>path.join(root,built,name);
const read=name=>fs.readFileSync(file(name),"utf8");
const success=r=>assert.equal(r.status,0,r.stderr);
test("velocity defaults and legacy saved scales",()=>{
  load(path.join(root,"extension/studio/icons.js"));
  const {scale,readIcons}=globalThis.XOpsIcons;
  assert.deepEqual(scale.readLimits(),[200,1000,5000,10000,50000]);
  assert.deepEqual(readIcons(),["leaf","plant","lightning","fire","rocket-launch"]);
  assert.deepEqual(scale.night,["#70ffc8","#fb9828","#ff5638","#fe2a2a","#fe20f6"]);
  assert.deepEqual(scale.readLimits([100,1000,10000,100000,7]),[0,100,1000,10000,100000]);
  assert.deepEqual(scale.readLimits([500,2000,5000,60000,4],25),[25,500,2000,5000,60000]);
});
test("rendered views belong to the linked post and author, including reposts",()=>{
  const listeners={};
  const document={addEventListener:(key,fn)=>{listeners[key]=fn;}};
  const location={origin:"https://x.com"};
  class CustomEvent { constructor(type,options){this.type=type;this.detail=options.detail;} }
  runInNewContext(fs.readFileSync(path.join(root,"extension/studio/post-fields.js"),"utf8"),{document,location,CustomEvent});
  const linked={id_str:"123",user:{screen_name:"sample"},views:{count:"480"}};
  const wrapper={id_str:"456",user:{screen_name:"other"},views:{count:"9999"}};
  function read(tweet){
    let views;
    const article={
      matches:selector=>selector.includes('article[data-testid="tweet"]'),
      getAttribute:key=>key==="data-testid"?"tweet":null,getClientRects:()=>[{}],
      closest:selector=>article.matches(selector)?article:null,
      querySelector:selector=>selector.includes("time[datetime]")?{closest:()=>({origin:location.origin,pathname:"/sample/status/123"})}:null,
      __reactFiber$test:{memoizedProps:{tweet}},
      dispatchEvent:event=>{views=JSON.parse(event.detail).metrics.views;}
    };
    listeners["xops:read-public-post"]({target:article});
    return views;
  }
  assert.equal(read(linked),480);
  assert.equal(read({...linked,views:{count:"0"}}),0);
  assert.equal(read({...wrapper,retweeted_status:linked}),480);
  assert.equal(read({...wrapper,legacy:{retweeted_status_result:{result:linked}}}),480);
  assert.equal(read({...wrapper,quoted_status:linked}),undefined);
  assert.equal(read({...linked,user:wrapper.user}),undefined);
  assert.equal(read({...linked,user:{...linked.user,protected:true}}),undefined);
  assert.equal(read({...linked,views:{count:"-1"}}),undefined);
});
test("invalid handles are rejected before building",()=>{
  for(const value of ["../escape","a b","1234567890123456"])assert.equal(run("scripts/build.mjs",value).status,2);
});
test("bind an unpacked extension to a single local handle",()=>{
  success(run("scripts/build.mjs","@XOps_Example"));
  const manifest=JSON.parse(read("manifest.json"));
  assert.equal(manifest.version,JSON.parse(fs.readFileSync(path.join(root,"package.json"))).version);
  assert.ok(read("studio/bridge.js").includes('"xops_example"'));
  assert.ok(read("studio/agent-actions.js").includes('owner="xops_example"'));
  assert.ok(read("studio/agent-worker.js").includes('reply:"off",publish:"off",schedule:"off"'));
  assert.deepEqual(JSON.parse(read("studio/agent-pair.json")),{});
  for(const name of [manifest.background.service_worker,manifest.action.default_popup,...Object.values(manifest.icons),
    ...manifest.content_scripts.flatMap(c=>[...c.js,...(c.css||[])])])assert.ok(fs.existsSync(file(name)),name);
  for(const entry of fs.readdirSync(file("."),{recursive:true})){
    if(!/\.(js|cjs|html|json|css|ps1)$/.test(entry))continue;
    assert.equal(read(entry).includes("__XOPS_ACCOUNT__"),false,entry);
    if(/\.(js|cjs)$/.test(entry))success(run("--check",file(entry)));
  }
});
test("offline Markdown and image handoff uses no browser",async()=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"xops-public-"));
  try {
    const md=path.join(temp,"example.md");
    fs.writeFileSync(md,"# Local sample\n\n![Logo](logo.png)\n");
    fs.copyFileSync(file("icons/studio-16.png"),path.join(temp,"logo.png"));
    const result=run(file("studio/agent.cjs"),md,temp,temp);
    success(result);
    const data=JSON.parse(result.stdout);
    assert.equal(data.status,"prepared_locally");
    assert.equal(data.images,1);
    const JSZip=load(file("studio/vendor/jszip.min.js"));
    const archive=await JSZip.loadAsync(fs.readFileSync(data.file));
    assert.deepEqual(Object.keys(archive.files).sort(),["example.md","logo.png"]);
    assert.equal(await archive.file("example.md").async("string"),fs.readFileSync(md,"utf8"));
    fs.writeFileSync(md,"# Invalid\n\n![Outside](../outside.png)\n");
    assert.notEqual(run(file("studio/agent.cjs"),md,temp,temp).status,0);
  }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
