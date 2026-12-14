"use strict";
const {createHash}=require("node:crypto");

// Convert the parsed document to data only. X's editor and media controls stay in the tab.
function compile(source,name) {
  const doc=StudioPreview.analyze(source,name);
  const blocks=[],photos=[],posts=[];
  const tag=createHash("sha256").update(source).digest("hex").slice(0,12);
  const paragraph=(text,type="unstyled")=>blocks.push({type,runs:[{text}]});
  const atom=(kind,value)=>blocks.push({type:"atomic",kind,value});
  function image(token) {
    const data=token.href.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/i);
    if(!data) throw Error("Use a local PNG, JPEG or WebP image, or a separate GIF line");
    const bytes=Buffer.from(data[2],"base64");
    const offset=source.indexOf(token.href);
    const marker="XOPS"+tag+"Z"+(photos.length+1)+"X";
    if(offset<0||!bytes.length||source.includes(marker)) throw Error("Invalid image reference");
    photos.push({offset,length:token.href.length,name:"image-"+(photos.length+1)+"."+data[1],type:"image/"+data[1],
      marker,size:bytes.length,sha:createHash("sha256").update(bytes).digest("hex")});
    paragraph(marker);
  }
  function inline(tokens,type="unstyled",depth=0) {
    let runs=[];
    const flush=()=>{if(runs.length) blocks.push({type,runs,depth});runs=[];};
    function walk(list,styles=[],url) {
      for(const token of list) {
        if(token.type==="image") {flush();image(token);continue;}
        if(token.previewPost) {
          const id=token.href.match(/\/status\/(\d+)/)?.[1];
          if(!id) throw Error("Invalid post URL");
          flush();
          const marker="XOPS"+tag+"Z"+(100000+posts.length)+"X";
          if(source.includes(marker)) throw Error("Duplicate post marker");
          posts.push({kind:"post",marker,value:token.href,id});
          paragraph(marker);
          continue;
        }
        const style={strong:"Bold",em:"Italic",del:"Strikethrough",codespan:"Bold"}[token.type];
        const next=style?[...styles,style]:styles;
        if(token.type==="link" && /^https?:\/\//i.test(token.href)) url=token.href;
        const text=token.type==="br"?"\n":token.text??token.raw??"";
        if(token.tokens?.length) walk(token.tokens,next,url);
        else if(text) runs.push({text,styles:next,url});
        if(token.type==="link") url=undefined;
      }
    }
    walk(tokens);
    flush();
  }
  function visit(tokens,kind="unstyled",depth=0) {
    for(const token of tokens) {
      if(token===doc.titleHeading || token.type==="space") continue;
      switch(token.type) {
        case "heading": inline(token.tokens,token.depth<=2?"header-one":"header-two");break;
        case "hr": atom("DIVIDER","");break;
        case "code": {
          const fence=String.fromCharCode(96).repeat(3);
          atom("MARKDOWN",fence+(token.lang||"")+"\n"+token.text+"\n"+fence);
          break;
        }
        case "blockquote": visit(token.tokens,"blockquote",depth);break;
        case "list":
          for(const item of token.items) visit(item.tokens,token.ordered?"ordered-list-item":"unordered-list-item",kind.endsWith("list-item")?depth+1:0);
          break;
        default: inline(token.tokens||[token],kind,Math.min(4,depth));
      }
    }
  }
  if(doc.assets.some(a=>a.kind==="cover")) throw Error("Choose a cover in X or use a body image");
  visit(doc.tokens);
  if(!blocks.length) throw Error("The draft needs a body");
  if(blocks.at(-1).kind) paragraph("");
  return {title:doc.title,blocks,photos,posts};
}
module.exports={compile};
