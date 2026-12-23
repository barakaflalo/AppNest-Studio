/* AppNest Studio · smart lyric sync (pure logic, no DOM)
   We already know the words. A speech engine tells us WHEN it heard each word.
   This file matches the two lists in order, so mistakes in hearing don't matter much.
   UMD: window.StudioSyncCore and module.exports. */
(function(root){
  'use strict';
  const FINAL={'ך':'כ','ם':'מ','ן':'נ','ף':'פ','ץ':'צ'};
  function norm(w){
    return String(w||'').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f\u0591-\u05C7]/g,'')
      .replace(/[^\p{L}\p{N}]/gu,'').replace(/[ךםןףץ]/g,c=>FINAL[c]);
  }
  function tokens(s){ return String(s||'').replace(/[-–—־\/]/g,' ').split(/\s+/).map(norm).filter(Boolean); }
  function lev(a,b){
    const n=a.length,m=b.length; let p=Array.from({length:m+1},(_,i)=>i);
    for(let i=1;i<=n;i++){ const c=[i]; for(let j=1;j<=m;j++) c[j]=Math.min(p[j]+1,c[j-1]+1,p[j-1]+(a[i-1]===b[j-1]?0:1)); p=c; }
    return p[m];
  }
  const cache=new Map();
  function sim(a,b){
    if(a===b) return 1;
    const k=a+'|'+b; if(cache.has(k)) return cache.get(k);
    const f=(x,y)=>{ const L=Math.max(x.length,y.length); return L?1-lev(x,y)/L:0; };
    let s=f(a,b);
    // Hebrew spelling: with/without vav-yod, א/ע/ה, ט/ת, כ/ק, ס/ש sound alike
    const sk=x=>x.replace(/[וי]/g,'').replace(/[עה]/g,'א').replace(/ט/g,'ת').replace(/ק/g,'כ').replace(/ש/g,'ס');
    const x=sk(a), y=sk(b); if(x.length>1&&y.length>1) s=Math.max(s,f(x,y)*0.95);
    if(Math.min(a.length,b.length)<=2) s=s>=0.99?s:0;
    if(cache.size>200000) cache.clear();
    cache.set(k,s); return s;
  }

  // Best in-order matching between lyric words and heard words; runs of consecutive matches are preferred
  // (this is what keeps a repeated chorus on the right repetition).
  function matchWords(lw,hw){
    const n=lw.length,m=hw.length,W=m+1,NEG=-1e9;
    const M=new Float32Array((n+1)*W).fill(NEG), G=new Float32Array((n+1)*W);
    for(let i=1;i<=n;i++) for(let j=1;j<=m;j++){
      const c=i*W+j, s=sim(lw[i-1],hw[j-1]);
      if(s>=0.6){ const len=Math.min(1,0.35+lw[i-1].length*0.16); M[c]=s*len+Math.max(M[c-W-1]+0.35,G[c-W-1]); }
      G[c]=Math.max(M[c],G[c-W],G[c-1]);
    }
    const out=new Array(n).fill(-1); let i=n,j=m,mustMatch=false;
    while(i>0&&j>0){
      const c=i*W+j;
      if(mustMatch||(M[c]>NEG/2&&M[c]===G[c]&&M[c]>G[c-W]&&M[c]>G[c-1])){
        out[i-1]=j-1; mustMatch=M[c-W-1]+0.35>G[c-W-1]; i--;j--;
      } else if(G[c-W]>=G[c-1]) i--; else j--;
    }
    return out;
  }

  function cleanHeard(words){
    const parts=[];
    (words||[]).forEach(w=>{ const t=tokens(w.word!=null?w.word:w.text), s=+w.start; let e=+w.end; if(!isFinite(e)||e<s) e=s+0.3; t.forEach((x,k)=>parts.push({t:x,s:s+(e-s)*k/t.length,e:s+(e-s)*(k+1)/t.length})); });
    return parts.filter(w=>w.t&&isFinite(w.s))
      .map(w=>{ if(w.e-w.s>3) w.s=w.e-1; return w; }) // a word "stretched" over an instrumental
      .sort((a,b)=>a.s-b.s);
  }

  /* lines: string[]; words: [{word,start,end}] → {times:number[], conf:number[] (0..1), matched} */
  function alignLines(lines,words,duration){
    const hw=cleanHeard(words), lw=[], owner=[], first=[];
    lines.forEach((l,i)=>{ const t=tokens(l); first[i]=lw.length; t.forEach(x=>{lw.push(x);owner.push(i);}); });
    const map=matchWords(lw,hw.map(w=>w.t));
    // typical singing pace: seconds between consecutive matched words
    const gaps=[]; for(let k=1;k<map.length;k++) if(map[k]>=0&&map[k-1]>=0&&owner[k]===owner[k-1]){ const d=hw[map[k]].s-hw[map[k-1]].s; if(d>0.05&&d<2) gaps.push(d); }
    gaps.sort((a,b)=>a-b); const pace=gaps.length?gaps[gaps.length>>1]:0.45;
    const times=new Array(lines.length).fill(null), ends=new Array(lines.length).fill(null), conf=new Array(lines.length).fill(0);
    lines.forEach((l,i)=>{
      const n=tokens(l).length; if(!n) return; const ks=[]; for(let k=first[i];k<first[i]+n;k++) if(map[k]>=0) ks.push(k);
      if(!ks.length) return;
      // keep the densest group when a stray word was matched far away
      let best=[ks[0]],cur=[ks[0]];
      for(let q=1;q<ks.length;q++){ const dt=hw[map[ks[q]]].s-hw[map[ks[q-1]]].s, dk=ks[q]-ks[q-1]; if(dt>4+dk*1.2) cur=[ks[q]]; else cur.push(ks[q]); if(cur.length>best.length) best=cur.slice(); }
      const score=best.length/n; if(score<0.34&&best.length<2) return;
      const k0=best[0], miss=k0-first[i], h=hw[map[k0]];
      times[i]=h.s-miss*pace; ends[i]=hw[map[best[best.length-1]]].e; conf[i]=Math.min(1,score)*(miss>1?0.7:1);
    });
    let matched=times.filter(t=>t!=null).length;
    // a back-estimated start may not begin before the previous line finished
    for(let i=1;i<lines.length;i++) if(times[i]!=null&&times[i-1]!=null){
      const h=hw[map[(()=>{let k=first[i];while(map[k]<0)k++;return k;})()]].s;
      if(times[i]<ends[i-1]) times[i]=Math.min(h,Math.max(times[i],Math.min(ends[i-1],h)));
    }
    const used=new Set(map.filter(x=>x>=0));
    fillGaps(lines,times,ends,conf,duration,hw.filter((_,j)=>!used.has(j)),pace);
    return {times,conf,matched,ratio:lines.length?matched/lines.length:0,heard:hw.length};
  }

  /* Fill unknown lines between known ones. If singing was heard there but not understood, spread over it. */
  function fillGaps(lines,times,ends,conf,duration,loose,pace){
    const N=lines.length, wt=lines.map(l=>Math.max(1,tokens(l).length)); pace=pace||0.45;
    let i=0;
    while(i<N){
      if(times[i]!=null){ i++; continue; }
      let j=i; while(j<N&&times[j]==null) j++;
      const need=[]; let sum=0; for(let k=i;k<j;k++){ need.push(sum); sum+=wt[k]; }
      const prevEnd=i>0?((ends&&ends[i-1]!=null)?ends[i-1]:times[i-1]+wt[i-1]*pace):0;
      const next=j<N?times[j]:(duration||prevEnd+sum*pace*1.3);
      const heard=(loose||[]).filter(w=>w.s>=prevEnd-0.05&&w.s<next-0.05);
      const natural=sum*pace*1.25;
      for(let k=i;k<j;k++){
        const f=need[k-i]/sum;
        if(heard.length>=j-i) times[k]=heard[Math.min(heard.length-1,Math.floor(f*heard.length))].s;
        else {
          const room=Math.max(0,next-prevEnd), use=Math.min(room,natural);
          const start=i===0?next-use:prevEnd; // before the first known line: sit right before it
          times[k]=start+use*f;
        }
        conf[k]=0;
      }
      i=j;
    }
    for(let k=0;k<N;k++){ times[k]=Math.max(0,Math.min(duration||1e9,times[k])); if(k&&times[k]<times[k-1]+0.05) times[k]=Math.min(duration||1e9,times[k-1]+0.05); }
    return times;
  }

  function parseClock(v){
    if(typeof v==='number') return isFinite(v)?v:null;
    const p=String(v==null?'':v).trim().split(':').map(x=>parseFloat(x)); if(!p.length||p.some(x=>!isFinite(x))) return null;
    return p.reduce((a,b)=>a*60+b,0);
  }
  /* Times given per line by a language model: keep the longest increasing chain, fill the rest. */
  function fromLineTimes(lines,list,duration){
    const raw=new Array(lines.length).fill(null);
    (list||[]).forEach(o=>{ const i=Number(o.i)-1, t=parseClock(o.t); if(i>=0&&i<lines.length&&t!=null&&t>=0&&t<=(duration||1e9)+1) raw[i]=t; });
    const idx=raw.map((t,i)=>t==null?-1:i).filter(i=>i>=0), best=[],from=[];
    idx.forEach((i,a)=>{ best[a]=1;from[a]=-1; for(let b=0;b<a;b++) if(raw[idx[b]]<raw[i]&&best[b]+1>best[a]){best[a]=best[b]+1;from[a]=b;} });
    let e=best.indexOf(Math.max(0,...best)); const keep=new Set(); while(e>=0&&idx.length){ keep.add(idx[e]); e=from[e]; }
    const times=raw.map((t,i)=>keep.has(i)?t:null), conf=times.map(t=>t==null?0:0.7), matched=keep.size;
    fillGaps(lines,times,null,conf,duration,[],0.45);
    return {times,conf,matched,ratio:lines.length?matched/lines.length:0};
  }
  const api={norm,tokens,sim,matchWords,alignLines,fromLineTimes,fillGaps,parseClock};
  if(typeof module!=='undefined'&&module.exports) module.exports=api;
  root.StudioSyncCore=api;
})(typeof window!=='undefined'?window:globalThis);
