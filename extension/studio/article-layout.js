"use strict";
// Draft.js state is owned by the article editor in the page's world.
// Only named placeholders in this editor can be replaced. No network operations.
(() => {
  const valid=/^XOPS[a-f0-9]{12}Z\d+X$/;
  function instance(editor) {
    const key=Object.keys(editor).find(k=>k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
    let fiber=editor[key];
    for(let depth=0;fiber && depth<60;depth++,fiber=fiber.return) {
      const node=fiber.stateNode;
      if(node?.props?.editorState?.getCurrentContent && typeof node.props.onChange==="function") return node;
    }
    throw Error("editor_unavailable");
  }
  function describe(content,b) {
    const marker=b.getText().trim();
    if(valid.test(marker)) return {marker};
    if(b.getType()!=="atomic") return {text:true,heading:b.getType().startsWith("header-")};
    const key=b.getEntityAt(0);
    const entity=key && content.getEntity(key);
    const data=entity?.getData()||{};
    const kind=entity?.getType()||"unknown";
    let type=kind;
    if(kind==="MARKDOWN") {
      const md=String(data.markdown||"").trim();
      type=/^(\x60{3}|~~~)/.test(md)?"code":/^\$\$/.test(md)?"latex":md.includes("|")?"table":"markdown";
    }
    if(kind==="MEDIA") {
      const el=document.querySelector('main [data-offset-key^="'+CSS.escape(b.getKey())+'-"]')?.closest("[data-block]");
      const str=JSON.stringify(data);
      type=/gif/i.test(str)?"gif":/video/i.test(str) || el?.querySelector("video")?"video":"image";
    }
    return {id:b.getKey(),type,kind};
  }
  function insertDocument(owner,state,content,seed,rows) {
    const model=content.getFirstBlock();
    if(content.getBlockMap().size!==1 || model.getText()!==seed || !seed || seed.length>2 ||
      !Array.isArray(rows) || !rows.length || rows.length>10000) throw Error("draft_not_empty");
    const base=model.getCharacterList().first();
    if(!base) throw Error("missing_text_style");
    const allowed=new Set(["unstyled","header-one","header-two","unordered-list-item","ordered-list-item","blockquote","atomic"]);
    const fresh=base.set("entity",null).set("style",base.getStyle().clear());
    const map=content.getBlockMap().clear().asMutable();
    for(const row of rows) {
      if(!allowed.has(row.type)) throw Error("invalid_block");
      const key=crypto.randomUUID().replaceAll("-","").slice(0,8);
      let text="",characters=model.getCharacterList().clear().asMutable();
      const entity=(kind,props)=>{
        content=content.createEntity(kind,kind==="LINK"?"MUTABLE":"IMMUTABLE",props);
        return content.getLastCreatedEntityKey();
      };
      if(row.type==="atomic") {
        let props;
        if(row.kind==="DIVIDER") props={};
        else if(row.kind==="MARKDOWN" && /^\x60{3}/.test(row.value)) props={markdown:row.value};
        else throw Error("invalid_embed");
        text=" ";
        characters.push(fresh.set("entity",entity(row.kind,props)));
      } else {
        for(const run of row.runs) {
          let sample=fresh;
          for(const style of run.styles||[]) {
            if(["Bold","Italic","Strikethrough"].includes(style)) sample=sample.set("style",sample.getStyle().add(style));
          }
          if(run.url && /^https?:\/\//i.test(run.url)) sample=sample.set("entity",entity("LINK",{url:run.url}));
          text+=run.text;
          for(let i=0;i<run.text.length;i++) characters.push(sample);
        }
      }
      map.set(key,model.merge({key,type:row.type,depth:row.depth||0,text,characterList:characters.asImmutable()}));
    }
    const ordered=map.asImmutable();
    const selection=state.getSelection().constructor.createEmpty(ordered.last().getKey());
    const changed=content.merge({blockMap:ordered,selectionBefore:state.getSelection(),selectionAfter:selection});
    owner.props.onChange(state.constructor.push(state,changed,"insert-fragment"));
    return {};
  }
  function process(editor,request) {
    const owner=instance(editor);
    const state=owner.props.editorState;
    let content=state.getCurrentContent();
    let map=content.getBlockMap();
    const blocks=map.valueSeq().toArray();
    const layout=blocks.map(b=>describe(content,b));
    if(request.op==="read") return {layout};
    if(request.op==="document") return insertDocument(owner,state,content,request.seed,request.rows);
    if(request.op==="placePhoto") {
      const index=blocks.findIndex(b=>b.getKey()===request.id);
      if(index<0 || layout[index].kind!=="MEDIA" || layout[index].type!=="image") throw Error("missing_image");
      const remaining=blocks.filter((_,i)=>i!==index);
      const find=text=>text ? remaining.filter(b=>b.getText().trim()===text) : [];
      const left=find(request.after),right=find(request.before);
      let dest=-1;
      if(request.first) dest=0;
      else if(left.length===1) dest=remaining.indexOf(left[0])+1;
      else if(right.length===1) dest=remaining.indexOf(right[0]);
      if(dest<0) throw Error("image_anchor_ambiguous");
      if(left.length===1 && right.length===1 && remaining.indexOf(right[0])<dest) throw Error("image_context_changed");
      if(index===dest) return {};
      remaining.splice(dest,0,blocks[index]);
      const ordered=map.clear().withMutations(out=>remaining.forEach(b=>out.set(b.getKey(),b)));
      const end=state.getSelection().constructor.createEmpty(remaining.at(-1).getKey());
      owner.props.onChange(state.constructor.push(state,content.merge({blockMap:ordered,selectionAfter:end}),"insert-fragment"));
      return {};
    }
    if(!valid.test(request.marker)) throw Error("invalid_marker");
    if(request.op==="restorePostSlot") {
      const b=blocks[request.index];
      if(!b || layout[request.index]?.kind!=="TWEET" || b.getKey()!==request.id ||
         blocks.some(item=>item.getText().trim()===request.marker)) throw Error("post_slot_changed");
      const node=editor.querySelectorAll("[data-block]")[request.index];
      if(!node || node.offsetHeight || node.innerText.trim() || node.children.length) throw Error("post_not_empty");
      const chars=b.getCharacterList();
      const sample=chars.first().set("entity",null);
      const restored=b.merge({type:"unstyled",text:request.marker,characterList:chars.clear().concat(Array(request.marker.length).fill(sample))});
      const end=state.getSelection().constructor.createEmpty(b.getKey());
      const changed=content.merge({blockMap:map.set(b.getKey(),restored),selectionAfter:end});
      owner.props.onChange(state.constructor.push(state,changed,"insert-fragment"));
      return {};
    }
    const hits=blocks.filter(b=>b.getText().trim()===request.marker);
    if(hits.length!==1) throw Error("marker_missing");
    const slot=hits[0],key=slot.getKey();
    const selection=state.getSelection().constructor.createEmpty(key);
    const State=state.constructor;
    if(request.op==="focus") {
      owner.props.onChange(State.forceSelection(state,selection));
      return {};
    }
    let next;
    if(request.op==="move") {
      const add=blocks.filter(b=>b.getType()==="atomic" && b.getKey()===request.id);
      if(add.length!==1) throw Error("component_missing");
      // Keep the block identity used by the GIF player and late transcoding updates.
      if(request.keepGifKey) {
        const source=layout.find(b=>b.id===request.id);
        if(source?.kind!=="MEDIA" || source.type!=="gif") throw Error("gif_not_ready");
        const ordered=blocks.filter(b=>b!==add[0]).map(b=>b===slot?add[0]:b);
        const moved=map.clear().withMutations(out=>ordered.forEach(b=>out.set(b.getKey(),b)));
        const anchor=ordered.findLast(b=>b.getType()!=="atomic") || add[0];
        const end=state.getSelection().constructor.createEmpty(anchor.getKey());
        const changed=content.merge({blockMap:moved,selectionBefore:selection,selectionAfter:end});
        owner.props.onChange(State.push(state,changed,"insert-fragment"));
        return {};
      }
      next=add[0].set("key",key);
      map=map.remove(request.id);
    } else if(request.op==="table" && typeof request.value==="string" && request.value.includes("|") && request.value.length<100000) {
      content=content.createEntity("MARKDOWN","MUTABLE",{markdown:request.value});
      const id=content.getLastCreatedEntityKey();
      const list=slot.getCharacterList().slice(0,1);
      next=slot.merge({type:"atomic",text:" ",depth:0,characterList:list.set(0,list.get(0).set("entity",id))});
    } else throw Error("invalid_component");
    const safe=map.findLast(b=>b.getType()!=="atomic" && b.getKey()!==key) || next;
    const end=state.getSelection().constructor.createEmpty(safe.getKey());
    const changed=content.merge({blockMap:map.set(key,next),selectionBefore:selection,selectionAfter:end});
    owner.props.onChange(State.push(state,changed,"insert-fragment"));
    return {};
  }
  document.addEventListener("xops-layout-command",event=>{
    if(location.origin!=="https://x.com" || !/^\/compose\/articles\/edit\/\d+\/?$/.test(location.pathname)) return;
    const editor=event.target;
    if(!editor.matches?.('main .public-DraftEditor-content[contenteditable="true"]')) return;
    let result;
    try { result=process(editor,JSON.parse(event.detail)); }
    catch(error) {result={error:String(error.message).slice(0,80)};}
    editor.dispatchEvent(new CustomEvent("xops-layout-answer",{detail:JSON.stringify(result)}));
  });
})();
