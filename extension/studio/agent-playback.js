"use strict";
// Collect frame counts and hashes only. No image bytes leave the tab.
globalThis.xopsPlayback=async function measurePlayback(editor,layout,current) {
  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const results=[];
  const scroll=window.scrollY;
  async function visible() {
    const until=Date.now()+180000;
    while(document.hidden && current() && Date.now()<until) await pause(400);
    return current() && !document.hidden;
  }
  try {


    for(const row of layout.filter(b=>b.type==="video" || b.type==="gif")) {
      if(!await visible()) break;
      const block=editor.querySelectorAll("[data-block]")[row.i];
      const stat={type:row.type,section:row.section,frames:0,wraps:0,distinct:0};
      results.push(stat);
      block?.scrollIntoView({block:"center",behavior:"instant"});
      await pause(750);
      const player=block?.querySelector("video");
      if(!player) {stat.error="no_player"; continue;}
      if(!await visible()) {stat.error="inactive";break;}
      const wasMuted=player.muted;
      const wasPaused=player.paused,wasTime=player.currentTime;
      let callback=0,active=true,last=-1;
      const pixels=new Set();
      const canvas=document.createElement("canvas");
      canvas.width=64;
      canvas.height=36;
      const ctx=canvas.getContext("2d",{willReadFrequently:true});
      function frame(t,m) {
        if(!active) return;
        const now=m.mediaTime;
        if(last>=0 && now<last-0.4) stat.wraps++;
        last=now;
        stat.first??=now;
        stat.max=Math.max(stat.max||0,now);
        stat.frames++;
        if(!stat.blocked) {
          try {
            ctx.drawImage(player,0,0,64,36);
            const data=ctx.getImageData(0,0,64,36).data;
            let hash=0;
            for(const x of data) hash=(Math.imul(hash,31)+x)>>>0;
            pixels.add(hash);
          } catch(err) {stat.blocked=err.name;}
        }
        callback=player.requestVideoFrameCallback(frame);
      }
      const ended=()=>stat.ended=true;
      try {
        player.muted=true;
        player.pause();
        if(player.readyState>0) player.currentTime=0;
        player.addEventListener("ended",ended,{once:true});
        const t0=performance.now();
        await Promise.race([player.play(),pause(7500).then(()=>{throw Error("play_timeout");})]);
        stat.played=true;
        stat.loop=player.loop;
        stat.seconds=player.duration;
        callback=player.requestVideoFrameCallback(frame);
        let deadline=t0+Math.min(37000,Math.max(6000,(player.duration||5)*1000+3500));
        while(performance.now()<deadline) {
          await pause(85);
          if(!player.isConnected || !current()) {stat.error="inactive";break;}
          if(document.hidden) {
            const start=performance.now();
            player.pause();
            if(!await visible() || !player.isConnected) {stat.error="inactive";break;}
            stat.visibilityPauses=(stat.visibilityPauses||0)+1;
            deadline+=performance.now()-start;
            if(!player.ended && stat.wraps===0) await player.play();
          }
          if(stat.ended || stat.wraps>0 || player.ended) break;
          if(player.duration>30 && stat.max>=5 && stat.frames>=4) { stat.sampled=true;break; }
          if(player.paused && performance.now()-t0>1200) break;
        }
        stat.ms=Math.round(performance.now()-t0);
        stat.distinct=pixels.size;
        stat.ended=!!stat.ended || player.ended;
        stat.stop=player.currentTime;
        stat.size=[player.videoWidth,player.videoHeight];
        stat.state=document.visibilityState;
      } catch(err) {stat.error=err.name+":"+err.message.slice(0,90);}
      finally {
        stat.passed=!!(!stat.error && !document.hidden && stat.frames>=2 &&
          (stat.distinct>=2 || stat.blocked && stat.max>stat.first) &&
          (stat.ended || stat.wraps>0 || stat.sampled));
        player.removeEventListener("ended",ended);
        active=false;
        if(callback) player.cancelVideoFrameCallback(callback);
        if(wasPaused || !wasMuted) player.pause();
        if(wasPaused && player.isConnected && Number.isFinite(wasTime)) player.currentTime=wasTime;
        player.muted=wasMuted;
      }
    }

  } finally {
    if(current()) window.scrollTo({top:scroll,behavior:"instant"});
  }
  return results;
};
