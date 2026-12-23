"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs/promises");
const os = require("node:os");
const { chromium } = require("playwright");

async function main() {
  const owner = process.env.XOPS_USER || "xops_example";
  assert.match(owner,/^\w{1,15}$/);
  const dir = path.resolve(process.env.XOPS_DIR || path.join("dist",owner));
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(),"xops-account-"));
  const home = "https://x.com/home";
  const src = '<!doctype html><meta charset="utf-8"><div data-app-frame-nav><nav aria-label="主要">'+
    '<a aria-label="个人资料" href="/'+owner+'">Profile</a></nav>'+
    '<button aria-label="账号菜单" aria-haspopup="menu">@'+owner+'</button></div>'+
    '<main><div role="article" data-href="/example/status/12345" aria-labelledby="p-author p-time p-text p-counts">'+
    '<article role="none"><div style="display:flex"><div style="display:flex"><div data-anchor-to-hovered-child>'+
    '<div id="p-author"><a href="/example">Example</a><a href="/example">@example</a></div></div>'+
    '<span><a id="p-time" href="/example/status/12345">1h</a></span></div></div>'+
    '<span id="p-text">Sample text</span><div role="link"><article role="none"><a href="/someone/status/999">Quote</a></article></div>'+
    '<div role="group" id="p-counts" aria-label="2 条回复、3 转帖、4 次点赞"><div><button aria-label="4 次点赞。点赞">4</button></div></div>'+
    '</article></div><a aria-label="个人资料" href="/other">Other profile</a></main>';
  let context;
  try {
    context = await chromium.launchPersistentContext(tmp,{headless:true,channel:"chromium",locale:"zh-CN",
      proxy:{server:"http://127.0.0.1:9"}, args:["--disable-background-networking","--disable-extensions-except="+dir,"--load-extension="+dir]});
    await context.setOffline(true);
    await context.route(/^https?:/, route=>route.request().url()===home ?
      route.fulfill({contentType:"text/html;charset=utf-8",body:src}):route.abort());
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    await worker.evaluate(()=>chrome.storage.local.set({xOpsFeed:{enabled:true,badges:true,relations:true}}));
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror",error=>errors.push(error.message));
    await page.goto(home);
    await page.evaluate(()=>{
      const put=(id,props)=>document.getElementById(id).__reactFiber$test={memoizedProps:props};
      put("p-time",{timestamp:Date.now()-3600000});
      put("p-author",{user:{rest_id:"789"}});
      put("p-counts",{children:[{props:{tweet:{__id:btoa("Tweet:12345"),
        core:{user_results:{result:{user:{rest_id:"789"}}}},views:{count:"520"}}}}]});
    });
    const badge = page.locator("[data-xops-speed]");
    const expectOn = async()=>{await badge.waitFor();assert.equal(await badge.count(),1)};
    const expectOff = ()=>badge.waitFor({state:"detached"});
    await expectOn();
    assert.equal(await page.locator(".xops-view-total").getAttribute("data-views"),"520");
    const popup = await context.newPage();
    await popup.goto(await worker.evaluate(()=>chrome.action.getPopup({})));
    const snapshot = ()=>popup.evaluate(async()=>{
      const tab = (await chrome.tabs.query({url:"https://x.com/home"}))[0];
      return chrome.tabs.sendMessage(tab.id,{type:"xops:visible",listOnly:true});
    });
    const state = await snapshot();
    assert.equal(state.account,owner);
    assert.deepEqual(state.posts.map(p=>[p.author,p.displayName,p.text,p.views]),[["example","Example","Sample text",520]]);
    await page.bringToFront();
    await page.evaluate(()=>document.querySelector("nav a").href="/other");
    await expectOff();
    assert.equal((await snapshot()).posts.length,0);
    await page.evaluate(()=>document.querySelector("nav a").href="https://invalid.example/other");
    assert.equal((await snapshot()).account,"");
    await page.evaluate(()=>{document.querySelector("nav a").remove();document.querySelector("button[aria-haspopup]").ariaLabel="Kontomenü"});
    await expectOn();
    await page.evaluate(()=>document.querySelector("[data-app-frame-nav]").remove());
    await expectOff();
    assert.equal((await snapshot()).account,"");
    await page.evaluate(owner=>document.body.insertAdjacentHTML("afterbegin",'<a data-testid="AppTabBar_Profile_Link" href="/'+owner+'">Profile</a>'),owner);
    await expectOn();
    await page.evaluate(()=>{document.getElementById("p-counts").__reactFiber$test.memoizedProps.children[0].props.tweet.__id=btoa("Tweet:999");document.getElementById("p-text").textContent="Reused node"});
    await expectOff();
    assert.equal((await snapshot()).posts[0].views,null);
    assert.deepEqual(errors,[]);
    console.log("PASS: new navigation, account menu only, conflicts, false profile links, legacy switch, post identity, popup and speed.");
  } finally {
    await context?.close();
    await fs.rm(tmp,{recursive:true,force:true});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
