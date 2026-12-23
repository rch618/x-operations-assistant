"use strict";

// Optional browser regression. Use an unpacked build and a fresh, offline profile.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const {chromium} = require("playwright");

async function run() {
  const user = process.env.XOPS_USER || "xops_example";
  assert.match(user,/^\w{1,15}$/);
  const dir = path.resolve(process.env.XOPS_DIR || path.join("dist",user));
  await fs.access(path.join(dir,"manifest.json"));
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(),"xops-scrolling-"));
  const home = "https://x.com/home";
  const errors = [], unexpected = [];
  let context;
  try {
    context = await chromium.launchPersistentContext(tmp,{
      channel:"chromium", headless:true, offline:true, proxy:{server:"http://127.0.0.1:9"},
      viewport:{width:1400,height:800}, args:["--disable-background-networking",
        "--disable-extensions-except="+dir,"--load-extension="+dir]
    });
    await context.route(/^https?:/,route=>{
      if (route.request().url()!==home) {
        unexpected.push(route.request().url());
        return route.abort();
      }
      return route.fulfill({contentType:"text/html;charset=utf-8",body:
        '<!doctype html><style>main{width:600px}article{padding:10px}header,[role=group]{display:flex;gap:8px}button{height:20px}section{height:2000px}</style>'+
        '<a data-testid="AppTabBar_Profile_Link" href="/'+user+'">Profile</a><main></main><aside></aside><section></section>'});
    });
    const worker=context.serviceWorkers()[0]||await context.waitForEvent("serviceworker");
    await worker.evaluate(()=>chrome.storage.local.set({xOpsFeed:{enabled:true,badges:true,relations:true,reading:true}}));
    const page=await context.newPage();
    page.setDefaultTimeout(4500);
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(home);
    await page.evaluate(()=>{
      window.addPost=(id,views)=>{
        const post=document.createElement("article");
        post.dataset.testid="tweet";
        post.id="p"+id;
        post.innerHTML='<header><div><div data-testid="User-Name"><a href="/sample/status/'+id+'"><time datetime="'+
          new Date(Date.now()-3600000).toISOString()+'">1h</time></a></div></div><button data-testid="caret">...</button></header>'+
          '<p data-testid="tweetText">Example '+id+'</p><div role="group" aria-label="1 reply, 3 likes, 4 bookmarks">'+
          '<div><button data-testid="like">3</button></div><div><button data-testid="bookmark"></button></div></div>';
        post.__reactFiber$fixture={memoizedProps:{tweet:{
          id_str:String(id),user:{screen_name:"sample",followers_count:6500},views:{count:String(views)}
        }}};
        document.querySelector("main").append(post);
        return post;
      };
      window.addPost(101,3000);
    });
    await page.locator("#p101 .xops-read-entry").waitFor();
    await page.locator("#p101 .xops-view-total").click();
    await page.locator("[data-xops-board]").waitFor();
    // Settle the board-open notification before measuring incremental work.
    await page.waitForTimeout(350);
    const series=await page.evaluate(async()=>{
      const frame=()=>new Promise(requestAnimationFrame);
      const heights=[];
      const size=new ResizeObserver(entries=>{
        for(const e of entries) heights.push([Math.round(e.contentRect.height),
          ...["[data-xops-speed]",".xops-view-total",".xops-read-entry",".xops-read-count"]
            .map(selector=>e.target.querySelectorAll(selector).length)]);
      });
      // Mount during the frame, not only between frames. Waiting for a second
      // animation frame would let the virtualizer record the wrong height.
      await new Promise(resolve=>requestAnimationFrame(()=>{
        size.observe(window.addPost(102,1400));
        resolve();
      }));
      await frame();
      await new Promise(resolve=>setTimeout(resolve,420));
      size.disconnect();
      return heights;
    });
    assert.equal(series.length,1,"A newly inserted row resized after first display: "+JSON.stringify(series));
    assert.deepEqual(series[0].slice(1),[1,1,1,1]);
    const watched=await page.evaluate(async()=>{
      let unrelatedReads=0;
      const earlier=document.querySelector("#p101");
      const count=()=>unrelatedReads++;
      earlier.addEventListener("xops:read-public-post",count);
      const p=document.querySelector("#p102");
      const sample=p.querySelector("[data-xops-speed]");
      const before=sample.textContent;
      for (let i=0;i<6;i++) {
        window.scrollBy(0,50);
        document.querySelector("aside").textContent=String(i);
        await new Promise(requestAnimationFrame);
      }
      p.__reactFiber$fixture.memoizedProps.tweet.views.count="8900";
      p.querySelector('[role="group"]').setAttribute("aria-label","2 replies, 3 likes, 4 bookmarks");
      await new Promise(resolve=>setTimeout(resolve,390));
      earlier.removeEventListener("xops:read-public-post",count);
      return [unrelatedReads,sample.isConnected,sample.textContent!==before,p.querySelector(".xops-view-total").dataset.views];
    });
    assert.deepEqual(watched,[0,true,true,"8900"]);
    // Mount a row and change counters during fast scrolling, then reverse direction
    // before the board has flushed. The final state must match the live rows.
    await page.evaluate(async()=>{
      for (const y of [0,400,800,1200,800,400,0]) {
        window.scrollTo(0,y);
        await new Promise(requestAnimationFrame);
        if (y===1200) window.addPost(104,12600);
        const p=document.querySelector("#p104");
        if (!p) continue;
        p.__reactFiber$fixture.memoizedProps.tweet.views.count=String(13900-y);
        p.querySelector('[role="group"]').setAttribute("aria-label",(y+3)+" replies, 3 likes, 4 bookmarks");
      }
    });
    await page.waitForFunction(()=>document.querySelector("#p104 .xops-view-total")?.dataset.views==="13900");
    const inspect=await context.newCDPSession(page);
    try {
      let synced=false;
      for(let i=0;i<20 && !synced;i++){
        await page.waitForTimeout(60);
        const tree=await inspect.send("Accessibility.getFullAXTree");
        synced=tree.nodes.some(n=>n.name?.value?.includes("本页 3 条"));
      }
      assert.ok(synced,"The board did not catch up with the feed");
    } finally {
      await inspect.detach();
    }
    assert.deepEqual(await page.evaluate(()=>[
      window.scrollY,...["[data-xops-speed]",".xops-view-total",".xops-read-entry",".xops-read-count","[data-xops-actions]"]
        .map(selector=>document.querySelectorAll("main "+selector).length)
    ]),[0,3,3,3,3,3]);
    // A reused element must not inherit a previous post's counters.
    await page.evaluate(()=>{document.querySelector("#p102 time").parentNode.href="/sample/status/103";});
    await page.locator("#p102 .xops-view-total").waitFor({state:"detached"});
    await page.evaluate(()=>{document.querySelector("a").href="/other";});
    await page.locator("[data-xops-board],.xops-read-entry,[data-xops-speed]").first().waitFor({state:"detached"});
    assert.deepEqual(errors,[]);
    assert.deepEqual(unexpected,[]);
    console.log("PASS: first-frame height, scroll isolation, rapid reversals, live metrics, recycled posts, account guard");
  } finally {
    await context?.close();
    await fs.rm(tmp,{recursive:true,force:true});
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
