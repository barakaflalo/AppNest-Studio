/* AppNest Studio · songs: MP3 download, saving to USB, lyrics + style, sending to SunoPrep
   Uses page globals: $, state, toast, dbAll, dbPut, decodeFile, encodeMP3, download, renderLibrary, extForItem. */
(function(){
  'use strict';
  const he=()=>state.lang!=='en', T=(a,b)=>he()?a:b;
  const SUNOPREP='https://sunoprep.pages.dev/';

  /* ---------- file names + MP3 ---------- */
  function fileName(s){ return (String(s||'').replace(/(\d):(\d)/g,'$1.$2').replace(/[\\\/:*?"<>|\u0000-\u001f\u200e\u200f\u202a-\u202e]+/g,' ').replace(/\s+/g,' ').trim().replace(/\.+$/,'')||'song').slice(0,120); }
  function id3(title,artist){ // song title for the car display (ID3v2.3, UTF-16)
    const frame=(id,txt)=>{ const b=new Uint8Array(10+3+txt.length*2), n=b.length-10; for(let i=0;i<4;i++) b[i]=id.charCodeAt(i); b[4]=n>>>24;b[5]=n>>>16;b[6]=n>>>8;b[7]=n; b[10]=1;b[11]=0xFF;b[12]=0xFE; for(let i=0;i<txt.length;i++){const c=txt.charCodeAt(i);b[13+i*2]=c&255;b[14+i*2]=c>>8;} return b; };
    const fr=[frame('TIT2',title)]; if(artist) fr.push(frame('TPE1',artist)); const n=fr.reduce((a,f)=>a+f.length,0);
    return [new Uint8Array([0x49,0x44,0x33,3,0,0,(n>>21)&127,(n>>14)&127,(n>>7)&127,n&127]),...fr];
  }
  async function toMp3(it,onProgress){
    if(/mpeg|mp3/i.test(it.type||'')) return it.blob;
    const buf=await decodeFile(it.blob), mp3=await encodeMP3(buf,onProgress,320);
    return new Blob([...id3(it.name||'',state.name||''),mp3],{type:'audio/mpeg'});
  }
  let working=false;
  async function downloadItem(it,btn){
    if(it.kind!=='audio'){ download(it.blob,fileName(it.name)+'.'+extForItem(it)); return; }
    if(working){ toast(T('רגע, עוד שיר בהמרה…','Another song is being converted…')); return; }
    working=true; const old=btn&&btn.innerHTML;
    try{
      if(btn){ btn.disabled=true; btn.textContent='…'; }
      const b=await toMp3(it,p=>{ if(btn) btn.textContent=Math.round(p*100)+'%'; });
      download(b,fileName(it.name)+'.mp3'); toast(T('ירד כ-MP3 ✓','Saved as MP3 ✓'));
    }catch(e){ console.error(e); toast(T('ההמרה ל-MP3 נכשלה','MP3 conversion failed')); }
    finally{ working=false; if(btn){ btn.disabled=false; btn.innerHTML=old; } }
  }

  /* ---------- choose songs → USB ---------- */
  let selecting=false; const picked=new Set();
  async function saveMany(items,bar){
    if(!items.length||working) return; let dir=null;
    if(window.showDirectoryPicker){
      try{ dir=await showDirectoryPicker({id:'usb',mode:'readwrite'}); }
      catch(e){ if(e.name==='AbortError') return; console.warn(e); toast(T('אי אפשר לשמור שם. הקבצים ירדו לתיקיית ההורדות.','Cannot save there. Using Downloads.')); }
    }
    working=true; let ok=0,skip=0; const bad=[], used=new Set(), msg=bar.querySelector('.sg-msg'); bar.querySelectorAll('button').forEach(b=>b.disabled=true);
    for(let i=0;i<items.length;i++){
      const it=items[i]; let base=fileName(it.name), n=2; while(used.has(base.toLowerCase())) base=fileName(it.name)+' '+(n++); used.add(base.toLowerCase());
      const label=p=>{ msg.textContent=(i+1)+' / '+items.length+' · '+it.name+(p!=null?' · '+Math.round(p*100)+'%':''); }; label();
      try{
        if(dir){
          let there=false; try{ await dir.getFileHandle(base+'.mp3'); there=true; }catch(e){}
          if(there){ skip++; continue; }                     // never overwrite a file that is already on the USB
        }
        const b=await toMp3(it,label);
        if(dir){ const h=await dir.getFileHandle(base+'.mp3',{create:true}); try{ const w=await h.createWritable(); await w.write(b); await w.close(); }catch(e){ try{ await dir.removeEntry(base+'.mp3'); }catch(_){} throw e; } }
        else { download(b,base+'.mp3'); await new Promise(r=>setTimeout(r,500)); }
        ok++;
      }catch(e){ console.error(e); bad.push(it.name); }
    }
    working=false; bar.querySelectorAll('button').forEach(b=>b.disabled=false);
    msg.textContent=T('✓ נשמרו '+ok+' שירים כ-MP3'+(skip?' · '+skip+' כבר היו שם':'')+(bad.length?' · לא הצליחו: '+bad.join(', '):''),'✓ Saved '+ok+(skip?' · '+skip+' already there':'')+(bad.length?' · failed: '+bad.join(', '):''));
  }

  /* ---------- lyrics ↔ style ---------- */
  const MUSIC=/\b(pop|rock|vocals?|guitar|beats?|tempo|drums?|mizrahi|ballad|oud|piano|synths?|hip.?hop|rap|trap|acoustic|strings|bass|melod\w*|groove|oriental|darbuka|violins?|duet|dance|edm|house|jazz|blues|folk|reggae|r&b|soul|cinematic|orchestra\w*|bouzouki|mediterranean|electronic|chorus|emotional|upbeat|slow|production)\b/i;
  function splitStyle(text){ // → {style,lyrics} or null when there is nothing that looks like a style
    const L=String(text||'').split(/\r?\n/), tag=l=>/^\s*[\[(].*[\])]\s*$/.test(l), cnt=(s,r)=>(s.match(r)||[]).length;
    const done=(a,b,style)=>{ const lyrics=L.slice(0,a).concat(L.slice(b)).join('\n').replace(/\n{3,}/g,'\n\n').trim(); style=style.replace(/\s+/g,' ').trim(); return style&&lyrics?{style,lyrics}:null; };
    for(let i=0;i<L.length;i++){
      const m=L[i].match(/^\s*[\[(]?\s*(?:style(?:s| of music| prompt)?|סגנון(?: מוזיקלי| השיר)?|סטייל)\s*[:：]\s*(.*?)\s*[\])]?\s*$/i); if(!m) continue;
      if(m[1]) return done(i,i+1,m[1]);
      let j=i+1; while(j<L.length&&L[j].trim()&&!tag(L[j])) j++; return j>i+1?done(i,j,L.slice(i+1,j).join(' ')):null;
    }
    const blocks=[]; let s=-1; for(let i=0;i<=L.length;i++){ const t=i<L.length&&L[i].trim()&&!tag(L[i]); if(t&&s<0) s=i; if(!t&&s>=0){ blocks.push([s,i]); s=-1; } }
    // only a [description in brackets]: copy it, but leave it in the lyrics too — Suno uses it there
    const inTag=()=>{ const d=L.map(l=>(l.match(/^\s*\[(.*)\]\s*$/)||[])[1]).find(x=>x&&cnt(x,/,/g)>=2&&(MUSIC.test(x)||/bpm/i.test(x))); return d?{style:d.trim(),lyrics:String(text).trim(),kept:true}:null; };
    if(!blocks.length) return null; const all=L.join(' '), hebSong=cnt(all,/[א-ת]/g)>cnt(all,/[a-z]/gi)*0.5||cnt(all,/[א-ת]/g)>80, firstTag=L.findIndex(tag);
    const looks=b=>{ const x=L.slice(b[0],b[1]).join(' '), lat=cnt(x,/[a-z]/gi), h=cnt(x,/[א-ת]/g), commas=cnt(x,/,/g), bpm=/\d{2,3}\s*bpm/i.test(x), before=firstTag>=0&&b[1]<=firstTag;
      if(hebSong&&lat>12&&h<lat*0.15&&(bpm||MUSIC.test(x)&&(commas>=1||x.length>60))) return true;
      return (before||b[1]-b[0]===1)&&(bpm||commas>=4)&&(b[1]-b[0])<=3; };
    for(const b of [blocks[0],blocks[blocks.length-1]]) if(looks(b)) return done(b[0],b[1],L.slice(b[0],b[1]).join(' '));
    // style glued to the first/last lyric line without an empty line between
    if(hebSong){ const eng=i=>L[i].trim()&&!tag(L[i])&&cnt(L[i],/[a-z]/gi)>12&&!cnt(L[i],/[א-ת]/g);
      let a=blocks[0][0],b=a; while(b<L.length&&eng(b)) b++; if(b>a&&looks([a,b])) return done(a,b,L.slice(a,b).join(' '));
      let e=blocks[blocks.length-1][1],k=e; while(k>0&&eng(k-1)) k--; if(e>k&&looks([k,e])) return done(k,e,L.slice(k,e).join(' ')); }
    return inTag();
  }
  const area='width:100%;background:var(--bg2);border:1px solid var(--line);color:var(--txt);padding:11px;border-radius:10px;font-size:15px;font-family:inherit;resize:vertical';
  function stars(n,on){ const w=document.createElement('span'); w.className='sg-stars'; const paint=()=>{ w.innerHTML=''; for(let i=1;i<=5;i++){ const b=document.createElement('button'); b.type='button'; b.textContent=i<=n?'★':'☆'; b.setAttribute('aria-label',i+'/5'); b.onclick=()=>{ n=n===i?0:i; paint(); on(n); }; w.appendChild(b); } }; paint(); return w; }
  async function copy(s,msg){ try{ await navigator.clipboard.writeText(s); toast(msg); }catch(e){ toast(T('ההעתקה נחסמה בדפדפן','Copy was blocked')); } }

  function openSong(it,toVideo,after){
    const bg=document.createElement('div'); bg.className='modal-bg';
    bg.innerHTML=`<div class="modal" style="max-width:520px"><b>📝 <span id="sgT"></span></b>
      <div id="sgFound" class="sg-found hide"><span></span> <button class="btn ghost sm" id="sgBack" style="width:auto">↩️ ${T('החזר','Undo')}</button></div>
      <label class="field">🎼 ${T('הסגנון (כמו בסונו)','Style (as in Suno)')}</label>
      <textarea id="sgStyle" rows="3" dir="auto" placeholder="Mizrahi pop, oud, darbuka, 95 BPM" style="${area}"></textarea>
      <button class="btn ghost sm" id="sgCopyS">📋 ${T('העתק סגנון','Copy style')}</button>
      <label class="field">📝 ${T('מילות השיר','Lyrics')}</label>
      <textarea id="lnText" rows="9" dir="auto" placeholder="${T('הדבק כאן רק את המילים…','Paste only the lyrics…')}" style="${area}"></textarea>
      <button class="btn ghost sm" id="sgCopyL">📋 ${T('העתק מילים','Copy lyrics')}</button>
      <div style="margin-top:10px">${T('כמה אני אוהב אותו:','My rating:')} <span id="sgStars"></span></div>
      <div class="row" style="margin-top:12px"><button class="btn sm" id="lnSave" style="flex:2">💾 ${T('שמור','Save')}</button><button class="btn ghost sm" id="lnClose" style="flex:1">${T('סגור','Close')}</button></div>
      ${it.kind==='audio'&&toVideo?`<button class="btn ghost sm" id="lnToVideo" style="width:100%;margin-top:8px">🎬 ${T('צור קליפ מהשיר הזה','Make a clip from this song')}</button>`:''}</div>`;
    document.body.appendChild(bg); const q=s=>bg.querySelector(s); let rating=it.rating||0;
    q('#sgT').textContent=it.name; q('#lnText').value=it.lyrics||''; q('#sgStyle').value=it.style||''; q('#sgStars').appendChild(stars(rating,n=>rating=n));
    if(!it.style){ const sp=splitStyle(it.lyrics); if(sp){ q('#sgStyle').value=sp.style; q('#lnText').value=sp.lyrics; q('#sgFound').classList.remove('hide'); q('#sgFound span').textContent=sp.kept?T('מילאתי את הסגנון מהתיאור שבתוך המילים. המילים לא השתנו. בדוק ולחץ "שמור".','Filled the style from the description in the lyrics. Check and press Save.'):T('מצאתי את הסגנון בתוך המילים והפרדתי אותו. בדוק ולחץ "שמור".','Found the style inside the lyrics and separated it. Check and press Save.'); q('#sgBack').onclick=()=>{ q('#sgStyle').value=''; q('#lnText').value=it.lyrics; q('#sgFound').classList.add('hide'); }; } }
    const dirty=()=>q('#lnText').value!==(it.lyrics||'')||q('#sgStyle').value!==(it.style||'')||rating!==(it.rating||0);
    const save=async()=>{ it.lyrics=q('#lnText').value; it.style=q('#sgStyle').value.trim(); it.rating=rating; await dbPut(it); renderLibrary(); after&&after(); };
    const close=force=>{ if(!force&&q('#sgFound').classList.contains('hide')&&dirty()&&!confirm(T('לסגור בלי לשמור את השינויים?','Close without saving?'))) return; bg.remove(); };
    q('#sgCopyS').onclick=()=>copy(q('#sgStyle').value,T('הסגנון הועתק ✓','Style copied ✓')); q('#sgCopyL').onclick=()=>copy(q('#lnText').value,T('המילים הועתקו ✓','Lyrics copied ✓'));
    q('#lnSave').onclick=async()=>{ try{ await save(); toast(T('נשמר ✓','Saved ✓')); close(true); }catch(e){ toast(T('שגיאת שמירה','Save error')); } };
    q('#lnClose').onclick=()=>close(); bg.addEventListener('click',e=>{ if(e.target===bg) close(); });
    const v=q('#lnToVideo'); if(v) v.onclick=async()=>{ await save(); close(true); toVideo(it); };
  }

  /* ---------- song book ---------- */
  const has=x=>(x.lyrics&&x.lyrics.trim())||(x.style&&x.style.trim());
  const baseName=n=>String(n||'').replace(/^(ערוך|Edited): /,'').trim();
  function collect(items){ // several recordings of one song → one entry; the best rated wins
    const map=new Map();
    items.filter(x=>x.lyrics&&x.lyrics.trim()).sort((a,b)=>(b.rating||0)-(a.rating||0)||b.created-a.created).forEach(x=>{
      const sp=x.style?null:splitStyle(x.lyrics), s={title:baseName(x.name).slice(0,60),lyrics:(sp?sp.lyrics:x.lyrics).trim(),style:((sp?sp.style:x.style)||'').replace(/\s+/g,' ').trim(),rating:x.rating||0,created:x.created};
      const k=s.lyrics.replace(/\s+/g,' ')+'|'+s.style.toLowerCase(); if(!map.has(k)) map.set(k,s);
    }); return [...map.values()];
  }
  function toText(songs){ // the format SunoPrep's "מקבצי טקסט" already reads. The last === keeps a single song parsed the same way.
    return songs.map(s=>'# '+s.title.replace(/\s+/g,' ')+'\n'+(s.style?'Style: '+s.style+'\n':'')+s.lyrics.replace(/^\s*(?:={3,}|-{3,}|\*{3,}|_{3,})\s*$/gm,'').trim()).join('\n===\n')+'\n===\n';
  }
  async function packLink(songs){
    const cs=new Blob([JSON.stringify({app:'appnest-studio',v:1,songs})]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    const u=new Uint8Array(await new Response(cs).arrayBuffer()); let b=''; for(let i=0;i<u.length;i+=8192) b+=String.fromCharCode.apply(null,u.subarray(i,i+8192));
    return SUNOPREP+'#studio='+btoa(b).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  }
  let filter='all', search=''; const chosen=new Set();
  async function renderBook(box,toVideo){
    const items=(await dbAll()).filter(has).sort((a,b)=>b.created-a.created), again=()=>renderBook(box,toVideo);
    box.innerHTML='';
    if(!items.length){ box.innerHTML=`<div class="card"><div class="empty"><span class="em">📒</span>${T('עוד אין שירים עם מילים או סגנון. לחץ 📝 ליד שיר בספרייה כדי להוסיף.','No songs with lyrics or style yet. Tap 📝 next to a song.')}</div></div>`; return; }
    const bar=document.createElement('div'); bar.className='card';
    bar.innerHTML=`<div class="hint" style="margin:0 0 8px">${T('סמן שירים כדי לשלוח רק אותם. בלי סימון נשלחים כל השירים שברשימה.','Tick songs to send only those. With none ticked, all listed songs are sent.')}</div>
      <input type="text" id="sbQ" placeholder="🔎 ${T('חיפוש בשם, במילים או בסגנון','Search')}">
      <div class="row tight" style="margin-top:8px"><button class="btn ghost sm" id="sbAll">${T('הכל','All')}</button><button class="btn ghost sm" id="sbFav">★ ${T('אהובים (4+)','Loved (4+)')}</button></div>
      <button class="btn" id="sbSend" style="margin-top:10px"></button><button class="btn ghost sm" id="sbFile" style="width:100%;margin-top:6px">💾 ${T('שמור לקובץ (גיבוי / ייבוא ידני)','Save to a file (backup / manual import)')}</button>`;
    const list=document.createElement('div'); box.append(bar,list); const q=s=>bar.querySelector(s); q('#sbQ').value=search;
    const shown=()=>items.filter(x=>(filter==='all'||(x.rating||0)>=4)&&(!search||[x.name,x.lyrics,x.style].join(' ').toLowerCase().includes(search.toLowerCase())));
    const target=()=>{ const s=shown(), c=s.filter(x=>chosen.has(x.id)); return collect(c.length?c:s); };
    const count=()=>{ const n=target().length; q('#sbSend').textContent=T('📤 שלח ל-SunoPrep ('+n+' שירים)','📤 Send to SunoPrep ('+n+')'); q('#sbSend').disabled=q('#sbFile').disabled=!n; q('#sbAll').classList.toggle('sg-on',filter==='all'); q('#sbFav').classList.toggle('sg-on',filter==='fav'); };
    const draw=()=>{ list.innerHTML=''; shown().forEach(x=>{
      const el=document.createElement('div'); el.className='lib-item sg-song'; el.innerHTML=`<input type="checkbox" aria-label="${T('בחר','Select')}"><div class="meta"><div class="nm"></div><div class="sub" dir="auto"></div></div><span class="st"></span><button class="mini" data-a="c" title="${T('העתק סגנון','Copy style')}">🎼</button><button class="mini" data-a="o" title="${T('פתח','Open')}">📝</button>`;
      const cb=el.querySelector('input'); cb.checked=chosen.has(x.id); cb.onchange=()=>{ cb.checked?chosen.add(x.id):chosen.delete(x.id); count(); };
      const sp=x.style?null:splitStyle(x.lyrics), sty=x.style||(sp&&sp.style)||'';
      el.querySelector('.nm').textContent=x.name; el.querySelector('.sub').textContent=sty||T('(בלי סגנון)','(no style)');
      el.querySelector('.st').appendChild(stars(x.rating||0,async n=>{ x.rating=n; await dbPut(x); count(); }));
      el.querySelector('[data-a=c]').onclick=()=>sty?copy(sty,T('הסגנון הועתק ✓','Style copied ✓')):toast(T('לשיר הזה אין סגנון','No style')); el.querySelector('[data-a=o]').onclick=()=>openSong(x,toVideo,again);
      list.appendChild(el); }); count(); };
    q('#sbQ').oninput=e=>{ search=e.target.value.trim(); draw(); }; q('#sbAll').onclick=()=>{ filter='all'; draw(); }; q('#sbFav').onclick=()=>{ filter='fav'; draw(); };
    const file=s=>{ download(new Blob([toText(s)],{type:'text/plain;charset=utf-8'}),T('השירים שלי','my songs')+' '+new Date().toISOString().slice(0,10)+'.txt'); };
    q('#sbFile').onclick=()=>{ file(target()); toast(T('נשמר קובץ. ב-SunoPrep: השירים שלי ← 📂 מקבצי טקסט','Saved. In SunoPrep: My songs → from text files')); };
    q('#sbSend').onclick=async()=>{ const s=target(); let url=''; try{ url=await packLink(s); }catch(e){ console.warn(e); }
      if(!url||url.length>1500000){ file(s); toast(T('יותר מדי שירים לשליחה ישירה — נשמר קובץ לייבוא','Too many for direct send — saved a file')); return; }
      const w=document.createElement('a'); w.href=url; w.target='_blank'; w.rel='noopener'; document.body.appendChild(w); w.click(); w.remove(); };
    draw();
  }

  /* ---------- library toolbar ---------- */
  let view='files';
  function toolbar(list,items,toVideo){ // called by renderLibrary; returns true when the song book took over
    const top=$('#libTop'); top.innerHTML=`<div class="seg" style="margin-bottom:10px"><button data-v="files">🎵 ${T('הקבצים','Files')}</button><button data-v="book">📒 ${T('מילים וסגנונות','Lyrics & styles')}</button></div><div class="sg-bar"></div>`;
    top.querySelectorAll('[data-v]').forEach(b=>{ b.classList.toggle('on',b.dataset.v===view); b.onclick=()=>{ if(working) return; view=b.dataset.v; renderLibrary(); }; });
    if(view==='book'){ renderBook(list,toVideo); return true; }
    const bar=top.querySelector('.sg-bar'), songs=items.filter(x=>x.kind==='audio'); if(!songs.length) return false;
    [...picked].forEach(id=>{ if(!songs.some(x=>x.id===id)) picked.delete(id); });
    if(!selecting){ bar.innerHTML=`<button class="btn ghost sm" style="width:100%;margin-bottom:10px">🚗 ${T('שמור כמה שירים ל-USB (MP3)','Save several songs to USB (MP3)')}</button>`; bar.firstChild.onclick=()=>{ selecting=true; renderLibrary(); }; return false; }
    bar.innerHTML=`<div class="card" style="margin-bottom:10px"><div class="hint" style="margin:0 0 8px">${T('סמן שירים, לחץ "שמור" ובחר את ה-USB (או תיקייה בתוכו). הכל נשמר שם ישר כ-MP3.','Tick songs, press Save and choose the USB (or a folder in it).')}</div><div class="row tight"><button class="btn sm" data-b="go" style="flex:2"></button><button class="btn ghost sm" data-b="all" style="flex:1">${T('סמן הכל','All')}</button><button class="btn ghost sm" data-b="x" style="flex:1">${T('סיום','Done')}</button></div><div class="hint sg-msg"></div></div>`;
    const b=k=>bar.querySelector('[data-b='+k+']'), upd=()=>{ b('go').textContent=T('⬇️ שמור '+picked.size+' שירים','⬇️ Save '+picked.size); b('go').disabled=!picked.size; }; upd(); toolbar.upd=upd;
    b('go').onclick=()=>saveMany(songs.filter(x=>picked.has(x.id)),bar).then(upd); b('all').onclick=()=>{ if(picked.size===songs.length) picked.clear(); else songs.forEach(x=>picked.add(x.id)); renderLibrary(); }; b('x').onclick=()=>{ selecting=false; picked.clear(); renderLibrary(); };
    return false;
  }
  function decorate(el,it){ if(!selecting||it.kind!=='audio') return; const cb=document.createElement('input'); cb.type='checkbox'; cb.className='sg-cb'; cb.checked=picked.has(it.id); cb.setAttribute('aria-label',it.name); cb.onchange=()=>{ cb.checked?picked.add(it.id):picked.delete(it.id); toolbar.upd&&toolbar.upd(); }; el.prepend(cb); }

  window.StudioSongs={fileName,toMp3,downloadItem,splitStyle,collect,toText,packLink,openSong,toolbar,decorate};
})();
