"use strict";
(() => {
  if(window!==window.top||location.origin!=="https://x.com")return;
  const owner="__XOPS_ACCOUNT__";
  const fail=message=>{throw Error(message);};
  const visible=el=>el.isConnected && el.getClientRects().length && !el.closest("[hidden],[aria-hidden=true]") &&
    getComputedStyle(el).visibility!=="hidden";
  const find=(scope,selector)=>Array.from(scope.querySelectorAll(selector)).filter(visible);
  const single=(items,error)=>items.length===1?items[0]:fail(error);
  const text=el=>el?.innerText?.trim()||"";
  const enabled=el=>!el.disabled&&el.getAttribute("aria-disabled")!=="true";
  const handle=path=>path?.match(/^\/(\w{1,15})\/?$/)?.[1]?.toLowerCase();
  function guard(url) {
    const links=find(document,'a[data-testid="AppTabBar_Profile_Link"]');
    const account=handle(links[0]?.getAttribute("href"));
    const switcher=text(document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]')).match(/(?:^|\s)@(\w{1,15})\b/)?.[1]?.toLowerCase();
    if(document.hidden || url!==location.href || (account||switcher)!==owner || (switcher&&switcher!==owner))
      fail("请保持当前页可见，并核对登录账号 @__XOPS_ACCOUNT__。");
  }
  function detail() {
    const match=location.pathname.match(/^\/(\w{1,15})\/status\/(\d+)\/?$/);
    if(!match)fail("请打开单条帖子的详情页。");
    const posts=find(document,'article[data-testid="tweet"]').filter(a=>
      a.querySelector('a[href*="/status/"] time')?.closest("a")?.getAttribute("href")?.toLowerCase()===("/"+match[1]+"/status/"+match[2]).toLowerCase());
    return {node:single(posts,"无法确认唯一原帖。"),author:match[1].toLowerCase(),id:match[2]};
  }
  function inspect(key) {
    const dialogs=find(document,'[role="dialog"]');
    if(key==="reply") {
      const editors=find(document,'[contenteditable="true"][data-testid^="tweetTextarea_"],[data-testid^="tweetTextarea_"] [contenteditable="true"]');
      const editor=single(editors.filter(el=>text(el)),"请先在 X 回复框中填好一条文字回复。");
      const dialog=editor.closest('[role="dialog"]');
      const scope=dialog||editor.closest("main");
      if(!scope || (!dialog&&dialogs.length) || !scope.querySelector("[data-xops-comments]") ||
        scope.querySelector('[data-testid="attachments"],[data-testid="pollCreator"]'))fail("请只保留一个已识别原帖的文字回复框。");
      const post=dialog||detail().node;
      const author=handle(post.querySelector('[data-testid="User-Name"] a[href]')?.getAttribute("href")) ||
        text(post.querySelector('[data-testid="User-Name"]')).match(/@(\w{1,15})\b/)?.[1];
      const source=text(post.querySelector('[data-testid="tweetText"]'));
      const send=single(find(scope,'[data-testid="tweetButton"],[data-testid="tweetButtonInline"]').filter(b=>enabled(b)&&/^(回复|回覆|Reply)$/i.test(text(b))),"未找到唯一可用的回复按钮。");
      if(!author||!source||!text(editor)||!scope.contains(send))fail("原帖不明确，已停止。");
      const recipients=find(scope,'[role=button],button').filter(b=>/^(回复|回覆|Replying to)\s*@/i.test(text(b))).map(text);
      return {node:editor,button:send,target:"@"+author,verb:"发送回复",preview:source.slice(0,95)+"\n"+recipients.join(" ")+"\n\n"+text(editor),
        proof:[source,recipients,text(editor),editor.innerHTML,post.querySelector("time")?.dateTime]};
    }
    if(dialogs.length)fail("请先关闭 X 上的对话框。");
    if(key==="follow") {
      const name=handle(location.pathname);
      if(!name||name===owner)fail("请打开目标用户的个人主页。");
      const header=single(find(document,'main [data-testid="UserName"]').filter(n=>!n.closest('article,[data-testid="UserCell"]')),"无法确认主页用户。");
      if(!text(header).split(/\s+/).some(s=>s.toLowerCase()==="@"+name))fail("主页账号与地址不符。");
      const button=single(find(document,'main [data-testid$="-follow"],main [data-testid$="-unfollow"]').filter(b=>enabled(b)&&!b.closest('article,[data-testid="UserCell"],aside')&&/^\d+-(un)?follow$/.test(b.dataset.testid)),"无法确认唯一的关注按钮。");
      const undo=button.dataset.testid.endsWith("-unfollow");
      return {node:header,button,target:"@"+name,verb:undo?"取消关注":"关注",preview:text(header),proof:[button.dataset.testid]};
    }
    if(key==="delete") {
      const post=detail();
      if(post.author!==owner||!find(post.node,'[data-testid="User-Name"] a[href="/__XOPS_ACCOUNT__"]').length)fail("仅可操作自己发布的单条帖子。");
      const button=single(find(post.node,'[data-testid="caret"]').filter(enabled),"请打开自己的帖子详情页。");
      const preview=text(post.node.querySelector('[data-testid="tweetText"]'));
      return {node:post.node,button,verb:"删除帖子",target:"@"+owner+" · "+post.id,preview:preview||"媒体帖",proof:[post.id,preview]};
    }
    if(key==="dm") {
      if(!/^\/(?:messages|i\/chat)\/[a-zA-Z0-9_-]+\/?$/.test(location.pathname)||/\/(?:compose|requests|settings|new|search)\/?$/.test(location.pathname))
        fail("请打开一个 X 私信会话。");
      const node=single(find(document,'[data-testid="DmScrollerContainer"],[data-testid="conversation"],[data-testid="DMConversation"],[data-testid="chatMessages"]').filter(el=>!el.querySelector('[data-testid="DmScrollerContainer"],[data-testid="chatMessages"]')),"当前会话未加载或暂不支持此私信布局。");
      return {node,verb:"读取私信",target:location.pathname.split("/").filter(Boolean).at(-1),preview:"仅在弹窗显示当前会话已加载的最近 20 条文字，不保存、不转发。",proof:[location.pathname]};
    }
    fail("未知操作。");
  }
  let pending;
  async function run(m) {
    guard(m.url);
    const view=inspect(m.key);
    const stamp=JSON.stringify([m.key,m.url,view.target,view.verb,view.proof]);
    if(m.phase==="preview") {
      pending={token:m.token,stamp,node:view.node,button:view.button,until:Date.now()+60000};
      return {verb:view.verb,target:view.target,preview:view.preview};
    }
    const check=pending;
    pending=null;
    if(m.phase!=="execute"||!check||check.token!==m.token||check.stamp!==stamp||check.node!==view.node||
      check.button!==view.button||check.until<=Date.now())fail("页面或内容已变化，请重新核对。");
    if(m.key==="dm") {
      const messages=find(view.node,'[data-testid="messageEntry"],[data-testid="messageText"],[data-testid="message-text"]')
        .filter(el=>!el.querySelector('[data-testid="messageText"],[data-testid="message-text"]')).map(text).filter(Boolean).slice(-20);
      if(!messages.length)fail("没有可读取的私信文字。");
      return {messages:messages.map(s=>s.slice(0,4000)),status:"read"};
    }
    if(m.key==="delete") {
      const items=()=>find(document,'[role="menuitem"]').filter(n=>enabled(n)&&/^(删除|删除帖子|Delete|Delete post)$/i.test(text(n)));
      if(find(document,'[role="menu"],[role="menuitem"]').length)fail("请先关闭已打开的菜单。");
      view.button.click();
      for(let i=0;i<20&&!items().length;i++)await new Promise(resolve=>setTimeout(resolve,60));
      guard(m.url);
      if(!view.node.isConnected||detail().node!==view.node)fail("帖子已变更。");
      single(items(),"未找到唯一的删除选项。").click();
      return {status:"confirm"};
    }
    view.button.click();
    return {status:view.verb==="取消关注"?"confirm":"requested"};
  }
  chrome.runtime.onMessage.addListener((message,sender,respond)=>{
    if(message?.type!=="xops:page-operation"||sender.id!==chrome.runtime.id||sender.tab||
      (sender.url&&sender.url!==chrome.runtime.getURL("launch.js")))return;
    run(message).then(res=>respond({ok:true,...res}),err=>respond({ok:false,error:err.message}));
    return true;
  });
})();
