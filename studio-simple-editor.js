/* AppNest Studio · Simple audio editor ("עריכה פשוטה")
   The original easy editor (v1.9) restored next to Studio 2, with zoom and MP3 as default.
   Uses page globals: $, $$, toast, state, go, dbPut, download, encodeMP3, fmtTime, actx, decodeFile. */
(function(){
  'use strict';
  const he=()=>state.lang!=='en';
  let clips=[];          // {buffer,name}
  let active=null;       // clips[0]
  let sel={a:0,b:0};
  let view={v0:0,v1:0};  // visible window (seconds)
  let undoStack=[];
  let playSrc=null, playTimer=0, playhead=-1, loop=false;
  let expFmt='mp3', expBitrate=320, sourceName='', srcSong={};

  const c=$('#seWave'), g=c.getContext('2d');

  function pickAudioFile(cb){const i=document.createElement('input');i.type='file';i.accept='audio/*,video/*';i.onchange=()=>{if(i.files[0])cb(i.files[0]);};i.click();}
  async function loadFile(file){
    try{toast(he()?'טוען…':'Loading…');const buf=await decodeFile(file);start(buf,file.name.replace(/\.[^.]+$/,''));}
    catch(e){console.error(e);toast(he()?'לא ניתן לפענח את הקובץ':'Cannot decode file');}
  }
  async function loadItem(item){
    try{toast(he()?'טוען…':'Loading…');const buf=await decodeFile(item.blob);start(buf,item.name);srcSong={lyrics:item.lyrics,style:item.style,rating:item.rating};go('simple');}
    catch(e){console.error(e);toast(he()?'לא ניתן לפתוח את ההקלטה':'Cannot open recording');}
  }
  function start(buffer,name){
    stop();
    clips=[{buffer,name}]; active=clips[0]; sel={a:0,b:buffer.duration}; view={v0:0,v1:buffer.duration};
    undoStack=[]; sourceName=name||''; srcSong={};
    $('#seEmpty').classList.add('hide'); $('#seMain').classList.remove('hide');
    $('#seName').textContent=name||'';
    draw(); renderClips(); updUndo(); updSize();
  }

  /* undo */
  function snap(){return {clips:clips.map(x=>({buffer:x.buffer,name:x.name})),sel:{...sel}};}
  function pushUndo(){undoStack.push(snap());if(undoStack.length>40)undoStack.shift();updUndo();}
  function updUndo(){$('#seUndo').disabled=!undoStack.length;}
  function undo(){if(!undoStack.length)return;stop();const s=undoStack.pop();clips=s.clips;active=clips[0];sel=s.sel;fitView();draw();renderClips();updUndo();updSize();toast(he()?'בוטל ↩️':'Undone ↩️');}
  function fitView(){const d=active.buffer.duration;view.v0=Math.max(0,Math.min(view.v0,d));view.v1=Math.min(d,view.v1);if(view.v1-view.v0<0.05){view={v0:0,v1:d};}}

  /* buffers */
  function makeBuf(ch,len,rate){return actx().createBuffer(ch,Math.max(1,len),rate);}
  function cloneBuffer(b){const o=makeBuf(b.numberOfChannels,b.length,b.sampleRate);for(let ch=0;ch<b.numberOfChannels;ch++)o.getChannelData(ch).set(b.getChannelData(ch));return o;}
  function slice(b,from,to){const r=b.sampleRate,s=Math.max(0,Math.floor(from*r)),e=Math.min(b.length,Math.floor(to*r));const o=makeBuf(b.numberOfChannels,e-s,r);for(let ch=0;ch<b.numberOfChannels;ch++)o.getChannelData(ch).set(b.getChannelData(ch).subarray(s,Math.max(s+1,e)));return o;}
  function concat(list){
    const rate=list[0].sampleRate, ch=Math.max(...list.map(b=>b.numberOfChannels));
    // resample-free: all buffers come from the same 48k context
    const total=list.reduce((a,b)=>a+b.length,0); const o=makeBuf(ch,total,rate);
    for(let k=0;k<ch;k++){let off=0;const od=o.getChannelData(k);list.forEach(b=>{od.set(b.getChannelData(Math.min(k,b.numberOfChannels-1)),off);off+=b.length;});}
    return o;
  }
  // join with a tiny 10 ms crossfade-free click guard (short fades at the seam)
  function deleteRegion(b,from,to){
    if(from<=0)return slice(b,to,b.duration); if(to>=b.duration)return slice(b,0,from);
    const L=slice(b,0,from),R=slice(b,to,b.duration); seamFade(L,'out');seamFade(R,'in'); return concat([L,R]);
  }
  function seamFade(b,dir){const n=Math.min(b.length,Math.floor(0.006*b.sampleRate));for(let ch=0;ch<b.numberOfChannels;ch++){const d=b.getChannelData(ch);for(let i=0;i<n;i++){const gg=i/n;d[dir==='in'?i:b.length-1-i]*=gg;}}}

  /* waveform */
  function draw(){
    if(!active)return;
    const dpr=window.devicePixelRatio||1, w=c.clientWidth||600, h=130;
    c.width=w*dpr; c.height=h*dpr; g.setTransform(dpr,0,0,dpr,0,0);
    const cs=getComputedStyle(document.body); g.clearRect(0,0,w,h);
    const buf=active.buffer, data=buf.getChannelData(0), rate=buf.sampleRate, mid=h/2;
    const span=view.v1-view.v0;
    // second grid
    g.fillStyle=cs.getPropertyValue('--line').trim()||'#333'; g.font='10px sans-serif';
    const step=span>120?30:span>40?10:span>12?2:span>4?1:span>1.2?0.25:0.1;
    for(let t=Math.ceil(view.v0/step)*step;t<view.v1;t+=step){const x=(t-view.v0)/span*w;g.fillRect(x,0,1,h);}
    g.fillStyle=cs.getPropertyValue('--muted').trim()||'#888';
    for(let t=Math.ceil(view.v0/step)*step;t<view.v1;t+=step){const x=(t-view.v0)/span*w;if(x<w-30)g.fillText(fmt(t,step<1),x+2,h-3);}
    g.strokeStyle=cs.getPropertyValue('--muted').trim()||'#888'; g.globalAlpha=.9; g.lineWidth=1; g.beginPath();
    const s0=Math.floor(view.v0*rate), s1=Math.floor(view.v1*rate), N=s1-s0;
    for(let x=0;x<w;x++){
      const i0=s0+Math.floor(x/w*N), i1=Math.max(i0+1,s0+Math.floor((x+1)/w*N)); let mn=1,mx=-1;
      for(let i=i0;i<i1&&i<data.length;i++){const v=data[i];if(v<mn)mn=v;if(v>mx)mx=v;}
      if(mn>mx){mn=mx=0;} g.moveTo(x+.5,mid+mn*mid*.9); g.lineTo(x+.5,mid+mx*mid*.9+.5);
    }
    g.stroke(); g.globalAlpha=1;
    const X=t=>(t-view.v0)/span*w, xa=X(sel.a), xb=X(sel.b);
    const gold=cs.getPropertyValue('--gold').trim()||'#e8b923';
    g.fillStyle=gold; g.globalAlpha=.15; g.fillRect(Math.min(xa,xb),0,Math.abs(xb-xa),h); g.globalAlpha=1;
    g.fillRect(xa-2,0,4,h); g.fillRect(xb-2,0,4,h);
    g.beginPath(); g.arc(xa,10,7,0,7); g.arc(xb,h-10,7,0,7); g.fill();
    if(playhead>=0){const xp=X(playhead);g.strokeStyle='#e5484d';g.lineWidth=2;g.beginPath();g.moveTo(xp,0);g.lineTo(xp,h);g.stroke();}
    const a=Math.min(sel.a,sel.b), b=Math.max(sel.a,sel.b);
    $('#seSelInfo').textContent=(he()?'התחלה ':'start ')+fmt(a,1)+'  ·  '+(he()?'סוף ':'end ')+fmt(b,1)+'  ·  '+(he()?'אורך ':'len ')+fmt(b-a,1)+(playhead>=0?('  ·  ▶ '+fmt(playhead,1)):'');
    $('#seViewInfo').textContent=(span<buf.duration-0.01)?((he()?'מוצג: ':'Showing: ')+fmt(view.v0)+' – '+fmt(view.v1)):(he()?'מוצג כל השיר':'Whole song');
  }
  function fmt(sec,dec){sec=Math.max(0,sec);const m=Math.floor(sec/60),s=sec%60;return m+':'+(s<10?'0':'')+(dec?s.toFixed(1):Math.floor(s));}

  /* pointer */
  let drag=null;
  function xToTime(cx){const r=c.getBoundingClientRect();const x=Math.max(0,Math.min(r.width,cx-r.left));return view.v0+x/r.width*(view.v1-view.v0);}
  function down(e){
    if(!active)return; const cx=e.touches?e.touches[0].clientX:e.clientX; const t=xToTime(cx);
    const tol=(view.v1-view.v0)*0.03, da=Math.abs(t-sel.a), db=Math.abs(t-sel.b);
    if(da<=db&&da<tol)drag='a'; else if(db<tol)drag='b'; else {sel.a=t;sel.b=t;drag='b';}
    draw();
  }
  function move(e){if(!drag||!active)return;const cx=e.touches?e.touches[0].clientX:e.clientX;sel[drag]=xToTime(cx);draw();}
  function up(){if(!drag)return;if(sel.a>sel.b){const t=sel.a;sel.a=sel.b;sel.b=t;}drag=null;draw();}
  c.addEventListener('mousedown',down); window.addEventListener('mousemove',move); window.addEventListener('mouseup',up);
  c.addEventListener('touchstart',down,{passive:true}); c.addEventListener('touchmove',e=>{if(drag){move(e);e.preventDefault();}},{passive:false}); c.addEventListener('touchend',up);
  c.addEventListener('wheel',e=>{ if(!active)return; e.preventDefault(); const t=xToTime(e.clientX); zoomAround(t,e.deltaY<0?0.7:1/0.7); },{passive:false});

  /* zoom */
  function setView(v0,v1){const d=active.buffer.duration;let span=Math.max(0.2,Math.min(d,v1-v0));v0=Math.max(0,Math.min(d-span,v0));view={v0,v1:v0+span};draw();}
  function zoomAround(t,f){const span=(view.v1-view.v0)*f;const r=(t-view.v0)/(view.v1-view.v0);setView(t-r*span,t-r*span+span);}
  $('#seZoomIn').addEventListener('click',()=>{if(active)zoomAround((sel.a+sel.b)/2,0.5);});
  $('#seZoomOut').addEventListener('click',()=>{if(active)zoomAround((view.v0+view.v1)/2,2);});
  $('#seZoomSel').addEventListener('click',()=>{if(!active)return;const a=Math.min(sel.a,sel.b),b=Math.max(sel.a,sel.b);if(b-a<0.05){toast(he()?'בחר קטע':'Select a region');return;}const pad=(b-a)*0.08;setView(a-pad,b+pad);});
  $('#seZoomAll').addEventListener('click',()=>{if(active)setView(0,active.buffer.duration);});
  $('#seLeft').addEventListener('click',()=>{if(active){const s=view.v1-view.v0;setView(view.v0-s*0.5,view.v1-s*0.5);}});
  $('#seRight').addEventListener('click',()=>{if(active){const s=view.v1-view.v0;setView(view.v0+s*0.5,view.v1+s*0.5);}});

  $$('#seNudge [data-edge]').forEach(btn=>btn.addEventListener('click',()=>{
    if(!active)return; const edge=btn.dataset.edge, st=+$('#seStep').value*(+btn.dataset.dir);
    sel[edge]=Math.max(0,Math.min(active.buffer.duration,sel[edge]+st));
    if(edge==='a')sel.a=Math.min(sel.a,sel.b); else sel.b=Math.max(sel.b,sel.a);
    draw();
    // hear the result of the nudge right away: 2 s from the moved edge
    const t=sel[edge]; playRegion(edge==='a'?t:Math.max(0,t-2),edge==='a'?Math.min(active.buffer.duration,t+2):t,false);
  }));

  /* edit ops */
  $('#seTrim').addEventListener('click',()=>{if(!active)return;const a=Math.min(sel.a,sel.b),b=Math.max(sel.a,sel.b);if(b-a<0.05){toast(he()?'בחר קטע':'Select a region');return;}stop();pushUndo();active.buffer=slice(active.buffer,a,b);sel={a:0,b:active.buffer.duration};view={v0:0,v1:active.buffer.duration};draw();renderClips();updSize();toast(he()?'נשאר רק הקטע שבחרת ✓':'Trimmed ✓');});
  $('#seDel').addEventListener('click',()=>{if(!active)return;const a=Math.min(sel.a,sel.b),b=Math.max(sel.a,sel.b);if(b-a<0.01){toast(he()?'אין בחירה':'No selection');return;}stop();pushUndo();active.buffer=deleteRegion(active.buffer,a,b);sel={a,b:a};fitView();draw();renderClips();updSize();toast(he()?'הקטע נמחק ✓':'Deleted ✓');});
  $('#seSplit').addEventListener('click',()=>{if(!active)return;const p=sel.b;if(p<=0.01||p>=active.buffer.duration-0.01){toast(he()?'הזז את הידית הימנית לנקודת הפיצול':'Move the end handle to the split point');return;}stop();pushUndo();const L=slice(active.buffer,0,p),R=slice(active.buffer,p,active.buffer.duration);const nm=active.name||'';clips.splice(0,1,{buffer:L,name:(he()?'חלק 1 · ':'Part 1 · ')+nm},{buffer:R,name:(he()?'חלק 2 · ':'Part 2 · ')+nm});active=clips[0];sel={a:0,b:L.duration};view={v0:0,v1:L.duration};draw();renderClips();toast(he()?'פוצל לשני קטעים ✓':'Split ✓');});
  function fade(b,dir,dur){const o=cloneBuffer(b),n=Math.min(o.length,Math.floor(dur*o.sampleRate));for(let ch=0;ch<o.numberOfChannels;ch++){const d=o.getChannelData(ch);for(let i=0;i<n;i++){d[dir==='in'?i:o.length-1-i]*=i/n;}}return o;}
  $('#seFadeIn').addEventListener('click',()=>{if(!clips.length)return;pushUndo();const x=clips[0];x.buffer=fade(x.buffer,'in',Math.min(3,x.buffer.duration/3));active=clips[0];draw();toast(he()?'Fade In הוחל על ההתחלה ✓':'Fade in ✓');});
  $('#seFadeOut').addEventListener('click',()=>{if(!clips.length)return;pushUndo();const x=clips[clips.length-1];x.buffer=fade(x.buffer,'out',Math.min(3,x.buffer.duration/3));active=clips[0];draw();toast(he()?'Fade Out הוחל על הסוף ✓':'Fade out ✓');});
  $('#seNorm').addEventListener('click',()=>{
    if(!clips.length)return; let peak=0;
    clips.forEach(x=>{for(let ch=0;ch<x.buffer.numberOfChannels;ch++){const d=x.buffer.getChannelData(ch);for(let i=0;i<d.length;i++){const a=Math.abs(d[i]);if(a>peak)peak=a;}}});
    if(peak<1e-4){toast(he()?'שקט — אין מה לנרמל':'Silent');return;} const gain=0.98/peak; if(Math.abs(gain-1)<0.01){toast(he()?'כבר בעוצמה מלאה':'Already at full level');return;}
    pushUndo(); clips.forEach(x=>{const o=cloneBuffer(x.buffer);for(let ch=0;ch<o.numberOfChannels;ch++){const d=o.getChannelData(ch);for(let i=0;i<d.length;i++)d[i]*=gain;}x.buffer=o;});
    active=clips[0]; draw(); toast(gain>1?((he()?'העוצמה הוגברה ×':'Gain ×')+gain.toFixed(2)+' ✓'):(he()?'העוצמה הונמכה ✓':'Lowered ✓'));
  });
  function findSound(b,th){const d=b.getChannelData(0);let s=0,e=d.length-1;while(s<d.length&&Math.abs(d[s])<th)s++;while(e>s&&Math.abs(d[e])<th)e--;return {from:s/b.sampleRate,to:(e+1)/b.sampleRate};}
  $('#seSilence').addEventListener('click',()=>{if(!clips.length)return;pushUndo();const f=clips[0],l=clips[clips.length-1];const a=findSound(f.buffer,0.015);f.buffer=slice(f.buffer,Math.max(0,a.from-0.05),f.buffer.duration);const b=findSound(l.buffer,0.015);l.buffer=slice(l.buffer,0,Math.min(l.buffer.duration,b.to+0.05));active=clips[0];sel={a:0,b:active.buffer.duration};view={v0:0,v1:active.buffer.duration};draw();renderClips();updSize();toast(he()?'שקט נגזר מהקצוות ✓':'Silence trimmed ✓');});
  $('#seUndo').addEventListener('click',undo);

  /* playback */
  function stop(){if(playSrc){const s=playSrc;playSrc=null;try{s.stop();}catch(e){}}cancelAnimationFrame(playTimer);playhead=-1;$('#sePlay')&&($('#sePlay').textContent=he()?'▶︎ נגן בחירה':'▶︎ Play selection');if(active)draw();}
  function playRegion(from,to,lp){
    stop(); const ctx=actx(); if(ctx.state==='suspended')ctx.resume();
    const src=ctx.createBufferSource(); src.buffer=active.buffer; src.connect(ctx.destination);
    const t0=ctx.currentTime, span=Math.max(0.02,to-from); src.start(0,Math.max(0,from),span); playSrc=src;
    $('#sePlay').textContent=he()?'⏸ עצור':'⏸ Stop';
    const tick=()=>{if(playSrc!==src)return;const el=ctx.currentTime-t0;if(el>=span){if(lp&&loop){playRegion(from,to,true);}else stop();return;}playhead=from+el;
      if(playhead>view.v1||playhead<view.v0){const s=view.v1-view.v0;setView(playhead-s*0.1,playhead+s*0.9);}else draw();
      playTimer=requestAnimationFrame(tick);};
    tick();
  }
  function playBuffer(buffer){stop();const ctx=actx();if(ctx.state==='suspended')ctx.resume();const src=ctx.createBufferSource();src.buffer=buffer;src.connect(ctx.destination);src.start(0);playSrc=src;src.onended=()=>{if(playSrc===src)stop();};}
  function playSelOrAll(){if(!active)return;if(playSrc){stop();return;}const a=Math.min(sel.a,sel.b),b=Math.max(sel.a,sel.b);if(b-a<0.05)playRegion(a,active.buffer.duration,false);else playRegion(a,b,loop);}
  $('#sePlay').addEventListener('click',playSelOrAll);
  $('#sePlayAll').addEventListener('click',()=>{if(!clips.length)return;if(playSrc){stop();return;}playBuffer(clips.length>1?concat(clips.map(x=>x.buffer)):clips[0].buffer);});
  $('#seStop').addEventListener('click',stop);
  $('#seLoop').addEventListener('click',()=>{loop=!loop;$('#seLoop').classList.toggle('on',loop);});
  document.addEventListener('keydown',e=>{
    if(e.code!=='Space')return; const tag=(e.target&&e.target.tagName||'').toLowerCase();
    if(tag==='input'||tag==='textarea'||tag==='select'||e.target.isContentEditable)return;
    if($('#screen-simple').classList.contains('hide')||$('#seMain').classList.contains('hide'))return;
    e.preventDefault(); playSelOrAll();
  });

  /* clips */
  function renderClips(){
    const box=$('#seClips'); box.innerHTML='';
    clips.forEach((x,i)=>{
      const el=document.createElement('div'); el.className='clip';
      el.innerHTML=`<span>${i+1}.</span><span class="ci"></span><button class="mini" data-a="up" ${i===0?'disabled':''}>↑</button><button class="mini" data-a="dn" ${i===clips.length-1?'disabled':''}>↓</button><button class="mini" data-a="pl">▶︎</button><button class="mini" data-a="rm" ${clips.length<=1?'disabled':''}>🗑</button>`;
      el.querySelector('.ci').textContent=(x.name||((he()?'קטע ':'Clip ')+(i+1)))+' · '+fmtTime(x.buffer.duration);
      const re=()=>{active=clips[0];sel={a:0,b:active.buffer.duration};view={v0:0,v1:active.buffer.duration};renderClips();draw();updSize();};
      el.querySelector('[data-a=up]').onclick=()=>{if(i>0){pushUndo();[clips[i-1],clips[i]]=[clips[i],clips[i-1]];re();}};
      el.querySelector('[data-a=dn]').onclick=()=>{if(i<clips.length-1){pushUndo();[clips[i+1],clips[i]]=[clips[i],clips[i+1]];re();}};
      el.querySelector('[data-a=pl]').onclick=()=>playBuffer(x.buffer);
      el.querySelector('[data-a=rm]').onclick=()=>{if(clips.length>1){pushUndo();clips.splice(i,1);re();}};
      box.appendChild(el);
    });
    $('#seClipHint').classList.toggle('hide',clips.length<2);
  }
  async function addClipFrom(buf,name){pushUndo();clips.push({buffer:buf,name});renderClips();updSize();toast(he()?'קטע נוסף בסוף ✓':'Clip added ✓');}
  $('#seAddFile').addEventListener('click',()=>pickAudioFile(async f=>{try{addClipFrom(await decodeFile(f),f.name.replace(/\.[^.]+$/,''));}catch(e){toast(he()?'לא ניתן לפענח את הקובץ':'Cannot decode');}}));
  $('#seAddLib').addEventListener('click',async()=>{
    const items=(await dbAll()).filter(x=>x.kind==='audio').sort((a,b)=>b.created-a.created);
    if(!items.length){toast(he()?'אין שירים בספרייה':'Library is empty');return;}
    const box=$('#seLibList'); box.innerHTML=''; box.classList.toggle('hide');
    items.forEach(it=>{const b=document.createElement('button');b.className='btn ghost sm';b.style.cssText='width:100%;margin-bottom:4px;text-align:start';b.textContent=it.name;
      b.onclick=async()=>{box.classList.add('hide');try{toast(he()?'טוען…':'Loading…');addClipFrom(await decodeFile(it.blob),it.name);}catch(e){toast(he()?'לא ניתן לפתוח':'Cannot open');}};box.appendChild(b);});
  });

  /* export */
  function totalDur(){return clips.reduce((a,x)=>a+x.buffer.duration,0);}
  function updSize(){
    if(!clips.length)return; const d=totalDur(), ch=Math.min(2,Math.max(...clips.map(x=>x.buffer.numberOfChannels)));
    const bytes=expFmt==='wav'?d*48000*ch*2:d*expBitrate*1000/8;
    $('#seSize').textContent=(he()?'אורך ':'Length ')+fmtTime(d)+' · '+(he()?'גודל משוער ':'approx. ')+(bytes/1048576).toFixed(1)+' MB';
  }
  $$('#seFmt button').forEach(b=>b.addEventListener('click',()=>{$$('#seFmt button').forEach(x=>x.classList.remove('on'));b.classList.add('on');expFmt=b.dataset.fmt;$('#seBrWrap').style.display=expFmt==='mp3'?'block':'none';updSize();}));
  $$('#seBr button').forEach(b=>b.addEventListener('click',()=>{$$('#seBr button').forEach(x=>x.classList.remove('on'));b.classList.add('on');expBitrate=+b.dataset.br;updSize();}));
  $('#seExport').addEventListener('click',async()=>{
    if(!clips.length)return; stop();
    const prog=$('#seProg'); prog.classList.remove('hide'); prog.firstElementChild.style.width='10%';
    try{
      const merged=clips.length>1?concat(clips.map(x=>x.buffer)):clips[0].buffer;
      let blob,ext;
      if(expFmt==='wav'){blob=new Blob([StudioAudio.encodeWav(merged,{bitDepth:16})],{type:'audio/wav'});ext='wav';prog.firstElementChild.style.width='100%';}
      else{blob=await encodeMP3(merged,p=>{prog.firstElementChild.style.width=(10+p*90)+'%';},expBitrate);ext='mp3';}
      const nm=($('#seName').textContent||'edit').trim();
      download(blob,safeName(nm)+'_edit.'+ext);
      await dbPut({...(srcSong.lyrics||srcSong.style?srcSong:{}),id:'e'+Date.now(),kind:'audio',type:blob.type,blob,size:blob.size,name:(he()?'ערוך: ':'Edited: ')+nm,created:Date.now()});
      toast((he()?'יוצא ונשמר בספרייה ✓ ':'Exported & saved ✓ ')+(blob.size/1048576).toFixed(1)+' MB');
    }catch(e){console.error(e);toast(he()?'שגיאת ייצוא':'Export error');}
    setTimeout(()=>{prog.classList.add('hide');prog.firstElementChild.style.width='0%';},800);
  });

  /* move to Studio 2 */
  $('#seToStudio').addEventListener('click',async()=>{
    stop();
    if(!clips.length){go('editor');return;}
    const merged=clips.length>1?concat(clips.map(x=>x.buffer)):clips[0].buffer;
    try{await window.studioEditor.openBuffer(merged,$('#seName').textContent||'');go('editor');}catch(e){console.error(e);go('editor');}
  });
  $('#seLoad').addEventListener('click',()=>pickAudioFile(loadFile));
  $('#seLoadLib').addEventListener('click',()=>go('library'));
  $('#seClose').addEventListener('click',()=>{stop();$('#seMain').classList.add('hide');$('#seEmpty').classList.remove('hide');});
  window.addEventListener('resize',()=>{if(active&&!$('#screen-simple').classList.contains('hide'))draw();});

  window.simpleEditor={loadFile,loadItem,stop,draw:()=>active&&draw()};
})();
