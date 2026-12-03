/* AppNest Studio · WebM duration fix
   Browser recordings (MediaRecorder) are saved without a Duration field, so the
   <audio>/<video> player cannot seek until the whole file has been played.
   fixWebmDuration() writes the missing Duration into the file header.
   UMD: window.StudioWebmFix and module.exports. */
(function(root){
  'use strict';
  const ID_SEGMENT=0x18538067, ID_INFO=0x1549A966, ID_DURATION=0x4489, ID_TIMECODESCALE=0x2AD7B1,
        ID_SEEKHEAD=0x114D9B74, ID_SEEK=0x4DBB, ID_SEEKPOS=0x53AC, ID_VOID=0xEC;

  function readId(b,p){
    const x=b[p]; let len=x&0x80?1:x&0x40?2:x&0x20?3:x&0x10?4:0;
    if(!len||p+len>b.length)return null;
    let v=0; for(let i=0;i<len;i++)v=v*256+b[p+i];
    return {id:v,len};
  }
  function readSize(b,p){
    const x=b[p]; let len=1,mask=0x80;
    while(len<=8&&!(x&mask)){len++;mask>>=1;}
    if(len>8||p+len>b.length)return null;
    let v=x&(mask-1), allOnes=v===mask-1;
    for(let i=1;i<len;i++){v=v*256+b[p+i];if(b[p+i]!==0xFF)allOnes=false;}
    return {size:allOnes?-1:v,len};
  }
  function writeSize8(v){ // 8-byte vint
    const out=new Uint8Array(8); out[0]=0x01; let x=v;
    for(let i=7;i>=1;i--){out[i]=x%256;x=Math.floor(x/256);} return out;
  }
  function readUInt(b,p,n){let v=0;for(let i=0;i<n;i++)v=v*256+b[p+i];return v;}
  function floatBytes(v){const a=new Uint8Array(8);new DataView(a.buffer).setFloat64(0,v);return a;}

  // Returns patched bytes (Uint8Array) or null if not needed/possible.
  function patchBytes(bytes,durationMs){
    const b=bytes;
    let p=0;
    let h=readId(b,p); if(!h||h.id!==0x1A45DFA3)return null;
    let s=readSize(b,p+h.len); if(!s||s.size<0)return null;
    p+=h.len+s.len+s.size;
    h=readId(b,p); if(!h||h.id!==ID_SEGMENT)return null;
    s=readSize(b,p+h.len); if(!s)return null;
    const segSizePos=p+h.len, segSizeLen=s.len, segSize=s.size;
    const segData=p+h.len+s.len;
    p=segData;
    let seekHead=null, info=null;
    while(p<b.length-12){
      h=readId(b,p); if(!h)return null;
      s=readSize(b,p+h.len); if(!s)return null;
      const dataStart=p+h.len+s.len;
      if(h.id===ID_SEEKHEAD) seekHead={start:p,dataStart,size:s.size};
      if(h.id===ID_INFO){ info={start:p,idLen:h.len,sizePos:p+h.len,sizeLen:s.len,dataStart,size:s.size}; break; }
      if(h.id===0x1F43B675||h.id===0x1654AE6B||s.size<0)break; // Cluster / Tracks before Info → give up
      p=dataStart+s.size;
    }
    if(!info||info.size<0||info.dataStart+info.size>b.length)return null;
    // scan Info children
    let scale=1000000, durPos=-1, durLen=0;
    p=info.dataStart; const end=info.dataStart+info.size;
    while(p<end){
      h=readId(b,p); if(!h)break; s=readSize(b,p+h.len); if(!s)break;
      const d=p+h.len+s.len;
      if(h.id===ID_TIMECODESCALE) scale=readUInt(b,d,s.size)||1000000;
      if(h.id===ID_DURATION){durPos=d;durLen=s.size;}
      p=d+s.size;
    }
    const value=durationMs*1000000/scale; // in TimecodeScale units
    if(durPos>=0){
      const dv=new DataView(b.buffer,b.byteOffset,b.byteLength);
      const cur=durLen===8?dv.getFloat64(durPos):durLen===4?dv.getFloat32(durPos):0;
      if(cur>0&&isFinite(cur))return null; // already has a duration
      const out=b.slice();
      const ov=new DataView(out.buffer);
      if(durLen===8)ov.setFloat64(durPos,value); else if(durLen===4)ov.setFloat32(durPos,value); else return null;
      return out;
    }
    // insert Duration element (11 bytes) at end of Info, rewrite Info size as 8-byte vint
    const durEl=new Uint8Array(11); durEl[0]=0x44;durEl[1]=0x89;durEl[2]=0x88; durEl.set(floatBytes(value),3);
    const newSizeBytes=writeSize8(info.size+11);
    const delta=11+(8-info.sizeLen);
    const out=new Uint8Array(b.length+delta);
    let o=0;
    out.set(b.subarray(0,info.sizePos),o); o+=info.sizePos;
    out.set(newSizeBytes,o); o+=8;
    out.set(b.subarray(info.dataStart,end),o); o+=end-info.dataStart;
    out.set(durEl,o); o+=11;
    out.set(b.subarray(end),o);
    // a known (not "unknown") Segment size must grow too
    if(segSize>=0){
      const ns=segSize+delta; let x=ns;
      for(let i=segSizeLen-1;i>=1;i--){out[segSizePos+i]=x%256;x=Math.floor(x/256);}
      const marker=0x80>>(segSizeLen-1); out[segSizePos]=marker|(x&(marker-1));
    }
    // SeekHead positions (relative to Segment data) of elements after Info move by delta
    if(seekHead&&seekHead.start<info.start){
      const infoRel=info.start-segData;
      let q=seekHead.dataStart; const qe=seekHead.dataStart+seekHead.size;
      while(q<qe){
        h=readId(out,q); if(!h)break; s=readSize(out,q+h.len); if(!s)break;
        const d=q+h.len+s.len;
        if(h.id===ID_SEEK){
          let r=d; const re=d+s.size;
          while(r<re){
            const h2=readId(out,r); if(!h2)break; const s2=readSize(out,r+h2.len); if(!s2)break;
            const d2=r+h2.len+s2.len;
            if(h2.id===ID_SEEKPOS){
              const pos=readUInt(out,d2,s2.size);
              if(pos>infoRel){ let x=pos+delta; for(let i=s2.size-1;i>=0;i--){out[d2+i]=x%256;x=Math.floor(x/256);} }
            }
            r=d2+s2.size;
          }
        }
        q=d+s.size;
      }
    }
    return out;
  }

  // Measure duration of a media blob through a media element (works without Duration field)
  function measureDuration(blob,kind){
    return new Promise(resolve=>{
      if(typeof document==='undefined')return resolve(0);
      const el=document.createElement(kind==='video'?'video':'audio');
      el.preload='metadata'; el.muted=true;
      const url=URL.createObjectURL(blob); let done=false;
      const finish=v=>{if(done)return;done=true;clearTimeout(timer);el.removeAttribute('src');try{el.load();}catch(e){}URL.revokeObjectURL(url);resolve(v);};
      const timer=setTimeout(()=>finish(0),20000);
      el.onloadedmetadata=()=>{
        if(isFinite(el.duration)&&el.duration>0)return finish(el.duration);
        el.ondurationchange=()=>{if(isFinite(el.duration)&&el.duration>0)finish(el.duration);};
        try{el.currentTime=1e101;}catch(e){finish(0);}
      };
      el.onerror=()=>finish(0);
      el.src=url;
    });
  }

  const HEAD=1024*1024; // Info lives in the first bytes; patch only the head
  async function fixWebmDuration(blob,durationMs){
    if(!blob||!durationMs||!(durationMs>0))return blob;
    const headBlob=blob.slice(0,Math.min(blob.size,HEAD));
    const head=new Uint8Array(await headBlob.arrayBuffer());
    let patched;
    try{patched=patchBytes(head,durationMs);}catch(e){patched=null;}
    if(!patched)return blob;
    return new Blob([patched,blob.slice(head.length)],{type:blob.type});
  }
  function isWebm(blob){return /webm|matroska/i.test(blob&&blob.type||'');}
  async function needsFix(blob){
    if(!isWebm(blob))return false;
    const head=new Uint8Array(await blob.slice(0,Math.min(blob.size,HEAD)).arrayBuffer());
    try{return !!patchBytes(head,1000);}catch(e){return false;}
  }
  // Ensure a blob is seekable; returns {blob, changed, duration}
  async function ensureSeekable(blob,kind,knownSec){
    if(!(await needsFix(blob)))return {blob,changed:false};
    const sec=knownSec>0?knownSec:await measureDuration(blob,kind);
    if(!(sec>0))return {blob,changed:false};
    const fixed=await fixWebmDuration(blob,sec*1000);
    return {blob:fixed,changed:fixed!==blob,duration:sec};
  }
  const api={patchBytes,fixWebmDuration,measureDuration,needsFix,ensureSeekable,isWebm};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  root.StudioWebmFix=api;
})(typeof window!=='undefined'?window:globalThis);
