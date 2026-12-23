/* AppNest Studio · smart lyric sync — engines + correction screen
   Uses page globals: $, state, toast, go, AI, cleanKey, actx, encodeMP3, fileToBase64, StudioAudio, StudioSyncCore,
   tvAudio, tvLyricTimes, tvLines, updateSyncStatus, saveLyricDraft, openAiSetup, fmtTime. */
(function(){
  'use strict';
  const Core=window.StudioSyncCore, he=()=>state.lang!=='en', T=(a,b)=>he()?a:b;
  let conf=[], confFor='';                                   // confidence of the last smart sync
  const sig=lines=>lines.join('\n');

  async function speechAudio(file){                          // 16 kHz mono — what speech engines use anyway, small upload
    const buf=await actx().decodeAudioData(await file.arrayBuffer());
    const oc=new OfflineAudioContext(1,Math.ceil(buf.duration*16000),16000), src=oc.createBufferSource(), hp=oc.createBiquadFilter();
    hp.type='highpass'; hp.frequency.value=110; src.buffer=buf; src.connect(hp); hp.connect(oc.destination); src.start();
    return {buf:await oc.startRendering(),duration:buf.duration};
  }
  function langOf(text){
    const n=r=>(text.match(r)||[]).length, h=n(/[א-ת]/g), a=n(/[\u0621-\u064A]/g), c=n(/[а-яё]/gi), l=n(/[a-z]/gi), m=Math.max(h,a,c,l);
    return !m?'':m===h?'he':m===a?'ar':m===c?'ru':'';
  }
  function httpError(status,msg,name){
    if(status===401||status===403) return new Error(T('המפתח של '+name+' לא תקין. בדוק אותו בהגדרות.','Invalid '+name+' key.'));
    if(status===429) return new Error(T('נגמרה המכסה החינמית של '+name+' כרגע. נסה שוב מאוחר יותר.',name+' free quota used up for now. Try later.'));
    if(status===413) return new Error(T('הקובץ גדול מדי ל-'+name,'File too large for '+name));
    return new Error(name+': '+(msg||'HTTP '+status));
  }
  async function whisperWords(base,key,model,name,speech,lines){
    let blob=new Blob([StudioAudio.encodeWav(speech.buf,{bitDepth:16})],{type:'audio/wav'}), fn='song.wav';
    if(blob.size>24e6){ blob=await encodeMP3(speech.buf,null,64); fn='song.mp3'; }
    const fd=new FormData(), lang=langOf(lines.join(' '));
    fd.append('file',blob,fn); fd.append('model',model); fd.append('response_format','verbose_json'); fd.append('temperature','0');
    fd.append('timestamp_granularities[]','word'); if(lang) fd.append('language',lang);
    fd.append('prompt',[...new Set(lines)].join(' ').slice(0,280));      // spelling hints from the real lyrics
    const r=await fetch(base+'/audio/transcriptions',{method:'POST',headers:{Authorization:'Bearer '+key},body:fd});
    const d=await r.json().catch(()=>({})); if(!r.ok) throw httpError(r.status,d.error&&d.error.message,name);
    if(!Array.isArray(d.words)||!d.words.length) throw new Error(T('לא זוהו מילים בשיר','No words were heard'));
    return d.words;
  }
  const GEMINI=['gemini-4-hydrogen','gemini-3.8-flash','gemini-flash-latest','gemini-3.6-flash','gemini-3.5-flash-lite'];
  async function geminiLines(key,speech,lines){
    const mp3=await encodeMP3(speech.buf,null,64), b64=await fileToBase64(mp3);
    const prompt='You get a song and its exact lyrics, one numbered line per row, in the order they are sung. Listen and find when the singer STARTS each line. '+
      'Return ONLY a JSON array like [{"i":1,"t":"00:14.2"}] — i is the line number, t is MM:SS.s from the beginning of the audio. Times must increase. '+
      'Repeated lines are separate rows and are sung at separate times. Take instrumental breaks into account. Skip a row only if it is not sung.\nAudio length: '+
      Math.floor(speech.duration/60)+':'+String(Math.floor(speech.duration%60)).padStart(2,'0')+'\n\n'+lines.map((l,i)=>(i+1)+'. '+l).join('\n');
    let last; const models=[...new Set((AI.geminiModel?[AI.geminiModel]:[]).concat(GEMINI))];
    for(const m of models){
      const r=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+m+':generateContent?key='+encodeURIComponent(key),{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({contents:[{parts:[{inline_data:{mime_type:'audio/mp3',data:b64}},{text:prompt}]}],generationConfig:{temperature:0,responseMimeType:'application/json'}})});
      const d=await r.json().catch(()=>({}));
      if(!r.ok){ last=httpError(r.status,d.error&&d.error.message,'Gemini'); if(r.status===401||r.status===403) break; continue; }
      const txt=((((d.candidates||[])[0]||{}).content||{}).parts||[]).map(p=>p.text||'').join(''), mm=txt.match(/\[[\s\S]*\]/);
      try{ const arr=JSON.parse(mm[0]); if(arr.length) return arr; }catch(e){}
      last=new Error(T('Gemini החזיר תשובה לא ברורה','Gemini returned an unclear answer'));
    }
    throw last||new Error('Gemini');
  }

  function engines(){
    const g=cleanKey(AI.groqKey), m=cleanKey(AI.geminiKey), o=cleanKey(AI.openaiKey), list=[];
    if(g) list.push({name:'Groq',run:async(s,l,d)=>Core.alignLines(l,await whisperWords('https://api.groq.com/openai/v1',g,'whisper-large-v3','Groq',s,l),d)});
    if(o) list.push({name:'OpenAI',run:async(s,l,d)=>Core.alignLines(l,await whisperWords('https://api.openai.com/v1',o,'whisper-1','OpenAI',s,l),d)});
    if(m) list.push({name:'Gemini',run:async(s,l,d)=>Core.fromLineTimes(l,await geminiLines(m,s,l),d)});
    return list;
  }
  let busy=false;
  async function run(lines){
    if(busy) return; const list=engines(), st=$('#tvSyncStatus');
    if(!list.length){ toast(T('צריך מפתח חינמי אחד — Groq, בלי כרטיס אשראי','One free key needed — Groq, no card')); openAiSetup('groq'); return; }
    busy=true; const btn=$('#tvSyncBtn'); btn.disabled=true; const file=tvAudio;
    try{
      st.textContent=T('מכין את השיר…','Preparing the song…');
      const speech=await speechAudio(file); let res=null, best=null, err=null;
      for(const e of list){
        st.textContent=T('🎧 '+e.name+' מאזין לשיר… (עד דקה)','🎧 '+e.name+' is listening… (up to a minute)');
        try{ res=await e.run(speech,lines,speech.duration); res.name=e.name; if(!best||res.ratio>best.ratio) best=res; if(res.ratio>=0.5) break; }
        catch(x){ console.warn('sync',e.name,x); err=err||x; }
      }
      if(!best) throw err;
      if(!best.matched) throw new Error(T('לא הצלחתי להתאים את המילים לשיר. בדוק שאלה המילים של הגרסה הזאת.','Could not match these lyrics to the song.'));
      if(file!==tvAudio||sig(tvLines())!==sig(lines)) throw new Error(T('השיר או המילים השתנו באמצע. הפעל שוב.','Song or lyrics changed. Run again.'));
      tvLyricTimes=best.times; conf=best.conf; confFor=sig(lines); updateSyncStatus(); saveLyricDraft();
      const bad=conf.filter(c=>c<0.5).length;
      st.textContent=T('✓ '+best.name+' סנכרן '+(lines.length-bad)+' מתוך '+lines.length+' שורות'+(bad?' · '+bad+' מסומנות ⚠️ לבדיקה':''),'✓ '+best.name+' synced '+(lines.length-bad)+' of '+lines.length+(bad?' · '+bad+' to check':''));
      openReview(lines);
    }catch(e){ console.error(e); st.textContent='✗ '+(e&&e.message||e); }
    finally{ busy=false; btn.disabled=false; }
  }

  /* ---- correction screen: play, see the current line, fix only what is wrong ---- */
  async function openReview(lines){
    if(!tvAudio){ toast(T('בחר קודם קובץ שמע','Pick an audio file first')); return; }
    let file=tvAudio; try{ if(window.StudioWebmFix) file=(await StudioWebmFix.ensureSeekable(file,'audio')).blob; }catch(e){}
    const url=URL.createObjectURL(file), times=lines.map((_,i)=>isFinite(tvLyricTimes[i])&&tvLyricTimes[i]!=null?tvLyricTimes[i]:null);
    const c=confFor===sig(lines)&&conf.length===lines.length?conf.slice():times.map(t=>t==null?0:1);
    const bg=document.createElement('div'); bg.className='modal-bg';
    bg.innerHTML=`<div class="modal sy-modal"><b>✏️ ${T('בדיקה ותיקון הסנכרון','Check and fix the sync')}</b>
      <div class="hint">${T('נגן ועקוב אחרי השורה המסומנת. שורה לא במקום? לחץ ⏱ ברגע שהיא מתחילה. ⚠️ = זמן משוער.','Play and follow the marked line. Wrong? Tap ⏱ the moment it starts. ⚠️ = estimated.')}</div>
      <audio controls src="${url}" style="width:100%;margin-top:8px"></audio>
      <div class="row tight sy-tools"><button class="btn ghost sm" data-x="bad"></button><button class="btn ghost sm" data-x="-">${T('הכל מוקדם 0.1','All earlier 0.1')}</button><button class="btn ghost sm" data-x="+">${T('הכל מאוחר 0.1','All later 0.1')}</button></div>
      <div class="sy-list"></div>
      <div class="row" style="margin-top:10px"><button class="btn sm" data-x="save" style="flex:2">✓ ${T('שמור','Save')}</button><button class="btn ghost sm" data-x="close" style="flex:1">${T('ביטול','Cancel')}</button></div></div>`;
    document.body.appendChild(bg);
    const au=bg.querySelector('audio'), box=bg.querySelector('.sy-list'), q=x=>bg.querySelector('[data-x="'+x+'"]');
    const f=t=>Math.floor(t/60)+':'+(t%60<10?'0':'')+(Math.floor(t%60*10)/10).toFixed(1);
    const dur=()=>isFinite(au.duration)?au.duration:1e6;
    const refill=()=>{ // lines still marked ⚠️ move along with their corrected neighbours
      const t=times.map((x,i)=>c[i]>=0.5?x:null); if(!t.some(x=>x!=null)) return;
      const cc=c.slice(); Core.fillGaps(lines,t,null,cc,isFinite(au.duration)?au.duration:0,[],0.45); t.forEach((x,i)=>{ if(c[i]<0.5) times[i]=x; });
    };
    if(times.some(t=>t==null)) refill(); times.forEach((t,i)=>{ if(t==null) times[i]=0; });
    const rows=lines.map((l,i)=>{ const r=document.createElement('div'); r.className='sy-row';
      r.innerHTML=`<button class="sy-play" title="${T('נגן מכאן','Play from here')}"></button><span class="sy-txt"></span><button data-d="-0.2" title="${T('מוקדם','Earlier')}">−</button><button data-d="0.2" title="${T('מאוחר','Later')}">+</button><button class="sy-set" title="${T('השורה מתחילה עכשיו','This line starts now')}">⏱</button>`;
      r.querySelector('.sy-txt').textContent=l;
      r.querySelector('.sy-play').onclick=()=>{ au.currentTime=Math.max(0,times[i]-0.7); au.play(); };
      r.querySelectorAll('[data-d]').forEach(b=>b.onclick=()=>set(i,times[i]+(+b.dataset.d),true));
      r.querySelector('.sy-set').onclick=()=>set(i,au.currentTime);
      box.appendChild(r); return r; });
    function set(i,t,replay){
      times[i]=Math.max(0,Math.min(dur(),t)); c[i]=1;
      // a confident neighbour that now contradicts this fix becomes a question mark
      for(let k=i-1;k>=0;k--) if(c[k]>=0.5&&times[k]>times[i]) c[k]=0; for(let k=i+1;k<lines.length;k++) if(c[k]>=0.5&&times[k]<times[i]) c[k]=0;
      refill(); paint(); if(replay){ au.currentTime=Math.max(0,times[i]-0.7); au.play(); }
    }
    function paint(){ rows.forEach((r,i)=>{ r.classList.toggle('bad',c[i]<0.5); r.querySelector('.sy-play').textContent='▶ '+f(times[i]); }); const n=c.filter(x=>x<0.5).length; q('bad').textContent=n?T('⚠️ הבא לבדיקה ('+n+')','⚠️ Next to check ('+n+')'):T('✓ הכל מסודר','✓ All set'); q('bad').disabled=!n; }
    let cur=-1; const tick=()=>{ if(!bg.isConnected) return; let k=-1; for(let i=0;i<times.length;i++) if(times[i]<=au.currentTime+0.02) k=i; if(k!==cur){ cur=k; rows.forEach((r,i)=>r.classList.toggle('cur',i===k)); if(k>=0&&!au.paused){ const r=rows[k]; box.scrollTop=r.offsetTop-box.offsetTop-box.clientHeight/2+r.clientHeight; } } requestAnimationFrame(tick); };
    let badAt=-1; q('bad').onclick=()=>{ let i=c.findIndex((x,k)=>k>badAt&&x<0.5); if(i<0) i=c.findIndex(x=>x<0.5); badAt=i; if(i<0) return; box.scrollTop=rows[i].offsetTop-box.offsetTop-60; au.currentTime=Math.max(0,times[i]-3); au.play(); };
    const shift=d=>{ times.forEach((t,i)=>times[i]=Math.max(0,Math.min(dur(),t+d))); paint(); }; q('-').onclick=()=>shift(-0.1); q('+').onclick=()=>shift(0.1);
    const close=()=>{ au.pause(); URL.revokeObjectURL(url); bg.remove(); };
    q('save').onclick=()=>{ tvLyricTimes=times.slice(); conf=c.slice(); confFor=sig(lines); updateSyncStatus(); saveLyricDraft(); toast(T('הסנכרון נשמר ✓','Sync saved ✓')); close(); };
    q('close').onclick=close;
    paint(); tick();
  }
  window.StudioSync={run,openReview:()=>{ const l=tvLines(); if(l.length) openReview(l); }};
})();
