/* AppNest Studio · "שיר אחד מכמה גרסאות" — pick the best section from each Suno version.
   Steps: 1 versions + lyrics · 2 mark where each section starts · 3 pick a version per section · 4 check joins + save.
   Uses the app's globals: state, $, $$, go, actx, dbAll, dbGet, dbPut, toast, fmtTime, encodeWAV, encodeMP3, download, safeName. */
(function () {
  'use strict';
  const Core = window.StudioCompCore;
  if (!Core) return;
  const KEY = 'studio_comp_project';
  const T = (h, e) => (state.lang === 'he' ? h : e);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const fmt = t => { if (t == null || !isFinite(t)) return '—'; t = Math.max(0, t); const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1); };
  const COLORS = ['#e8b923', '#4ad8ff', '#ff6fb5', '#7dff8a', '#b18bff', '#ff9a3c'];
  const uid = () => 's' + Math.random().toString(36).slice(2, 9);

  /* ---------- project ---------- */
  let P = null;
  try { P = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { P = null; }
  const blank = () => ({ v: 1, name: '', lyrics: '', sections: [], versions: [], joins: {}, fade: 0.08 });
  if (!P || !Array.isArray(P.versions)) P = blank();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(P)); } catch (e) {} };
  const audio = new Map();   // library id -> {buf, env, bpm, chroma, loading, error}
  let step = 1;

  /* ---------- loading versions ---------- */
  async function ensure(v) {
    const id = v.id; let a = audio.get(id);
    if (a && (a.buf || a.loading)) return a.loading || a;
    a = { loading: null }; audio.set(id, a);
    a.loading = (async () => {
      try {
        const item = await dbGet(id);
        if (!item || !item.blob) throw new Error(T('הקובץ לא נמצא בספרייה (אולי נמחק)', 'Not found in the library (deleted?)'));
        a.buf = await actx().decodeAudioData(await item.blob.arrayBuffer());
        a.env = Core.envelope(a.buf);
        analyze(a);
      } catch (e) { a.error = e.message || String(e); }
      a.loading = null; return a;
    })();
    return a.loading;
  }
  function analyze(a) {
    setTimeout(() => {
      try { const t = Core.beatPeriod(a.env); if (t) { let bpm = t.bpm; while (bpm < 80) bpm *= 2; while (bpm > 170) bpm /= 2; a.bpm = bpm; a.bpmConf = t.conf; } } catch (e) {}
      try { a.chroma = Core.chroma(a.buf); } catch (e) {}
      refresh();
    }, 50);
  }
  const A = v => audio.get(v.id) || {};
  const sureTempo = (x, y) => !!(x && y && x.bpm && y.bpm && x.bpmConf >= 0.5 && y.bpmConf >= 0.5);
  async function ensureAll() { await Promise.all(P.versions.map(ensure)); }

  /* ---------- player ---------- */
  let src = null, t0 = 0, off = 0, end = 0, raf = 0, playKey = '';
  function stop() { if (src) { try { src.onended = null; src.stop(); } catch (e) {} } src = null; playKey = ''; cancelAnimationFrame(raf); paintPlay(); }
  function play(buf, from, to, key) {
    stop(); const c = actx(); if (c.state === 'suspended') c.resume();
    const s = c.createBufferSource(); s.buffer = buf; s.connect(c.destination);
    from = Math.max(0, Math.min(from, buf.duration - 0.05)); to = Math.min(to == null ? buf.duration : to, buf.duration);
    s.start(0, from, Math.max(0.05, to - from)); src = s; t0 = c.currentTime; off = from; end = to; playKey = key || '';
    s.onended = () => { if (src === s) stop(); };
    const tick = () => { paintPlay(); if (src === s) raf = requestAnimationFrame(tick); }; tick();
  }
  const now = () => (src ? off + (actx().currentTime - t0) : null);
  let paintHook = null;
  function paintPlay() { if (paintHook) paintHook(); document.querySelectorAll('[data-pk]').forEach(b => b.classList.toggle('on', !!src && b.dataset.pk === playKey)); }

  /* ---------- helpers on the model ---------- */
  const S = () => P.sections.length;
  function syncMarks() { P.versions.forEach(v => { v.marks = v.marks || []; v.est = v.est || []; while (v.marks.length < S()) { v.marks.push(null); v.est.push(false); } v.marks.length = S(); v.est.length = S(); v.marks[0] = 0; v.est[0] = false; }); }
  const marked = v => v.marks.filter((m, k) => k > 0 && m != null && !v.est[k]).length;
  const firstLine = s => (s.lines && s.lines[0]) || (s.intro ? T('עד שהשירה מתחילה', 'until the vocals start') : T('(בלי מילים)', '(no lyrics)'));
  const secEnd = (v, k) => (k + 1 < S() ? v.marks[k + 1] : (A(v).buf ? A(v).buf.duration : null));
  function setSections(list) {
    P.sections = list.map((s, i) => ({ id: uid(), label: s.label, lines: s.lines, intro: !!s.intro, pick: 0 }));
    P.versions.forEach(v => { v.marks = []; v.est = []; }); P.joins = {}; syncMarks(); save();
  }

  /* ---------- screen ---------- */
  function mount() {
    const scr = $('#screen-comp'); if (!scr || scr.dataset.ready) return; scr.dataset.ready = '1';
    scr.innerHTML = `<h2 class="section">🎚️ ${T('שיר אחד מכמה גרסאות', 'One song from several versions')}</h2>
      <div class="card"><div class="hint" style="margin-top:0">${T('בוחרים מכל גרסה של השיר את הקטעים שיצאו הכי טוב (למשל איפה שהזמר והזמרת שרים נכון), והאפליקציה מחברת אותם לשיר אחד: יישור הקצב בחיבור, חיתוך במקום שקט, מעבר רך והשוואת עוצמה.', 'Pick the best sections from each version; the app joins them into one song: beat alignment at each join, a cut in a quiet spot, a soft crossfade and matched loudness.')}</div>
      <div class="cmp-row" style="margin-top:10px"><input type="text" id="cmpName" placeholder="${T('שם השיר', 'Song name')}" style="flex:1;min-width:160px"><button class="btn ghost sm" id="cmpNew">${T('🆕 פרויקט חדש', '🆕 New project')}</button></div></div>
      <div class="cmp-steps" id="cmpSteps">
        <button data-st="1"><span class="n">1</span>${T('גרסאות ומילים', 'Versions & lyrics')}</button>
        <button data-st="2"><span class="n">2</span>${T('סימון קטעים', 'Mark sections')}</button>
        <button data-st="3"><span class="n">3</span>${T('בחירה', 'Choose')}</button>
        <button data-st="4"><span class="n">4</span>${T('חיבור ושמירה', 'Join & save')}</button></div>
      <div id="cmpBody"></div>`;
    $('#cmpName').addEventListener('input', e => { P.name = e.target.value; save(); });
    $('#cmpNew').addEventListener('click', () => { if (!confirm(T('להתחיל פרויקט חדש? הפרויקט הנוכחי יימחק (הקבצים בספרייה נשארים).', 'Start a new project? The current one is cleared (library files stay).'))) return; stop(); P = blank(); save(); step = 1; render(); });
    $$('#cmpSteps button').forEach(b => b.addEventListener('click', () => { stop(); step = +b.dataset.st; render(); }));
  }
  function render() {
    mount(); stop(); paintHook = null;
    $('#cmpName').value = P.name || '';
    $$('#cmpSteps button').forEach(b => b.classList.toggle('on', +b.dataset.st === step));
    const body = $('#cmpBody'); body.innerHTML = '';
    if (step === 1) stepVersions(body); else if (step === 2) stepMark(body); else if (step === 3) stepPick(body); else stepJoin(body);
  }
  let refreshT = 0;
  function refresh() { clearTimeout(refreshT); refreshT = setTimeout(() => { if (!$('#screen-comp') || $('#screen-comp').classList.contains('hide')) return; if (src) { refresh(); return; } if (step === 1 || step === 2) { const y = window.scrollY; render(); window.scrollTo(0, y); } }, 400); }
  const next = (label, to) => { const b = document.createElement('button'); b.className = 'btn'; b.style.marginTop = '6px'; b.textContent = label; b.addEventListener('click', () => { step = to; render(); window.scrollTo(0, 0); }); return b; };

  /* ===== step 1: versions + lyrics ===== */
  function badges(v) {
    const a = A(v), out = [];
    if (a.error) return `<span class="cmp-badge warn">⚠ ${esc(a.error)}</span>`;
    if (!a.buf) return `<span class="cmp-badge">${T('טוען…', 'loading…')}</span>`;
    out.push(`<span class="cmp-badge">${fmt(a.buf.duration)}</span>`);
    out.push(`<span class="cmp-badge" title="${T('הערכה אוטומטית', 'automatic estimate')}">${a.bpm ? (a.bpmConf < 0.5 ? '~' : '') + Math.round(a.bpm) + ' BPM' : T('מזהה קצב…', 'tempo…')}</span>`);
    const ref = P.versions[0] && A(P.versions[0]);
    if (v !== P.versions[0] && sureTempo(ref, a) && !Core.tempoMatch(ref.bpm, a.bpm)) out.push(`<span class="cmp-badge warn">${T('קצב שונה מגרסה 1', 'tempo differs from v1')}</span>`);
    if (v !== P.versions[0] && ref && ref.chroma && a.chroma) { const k = Core.compareKey(ref.chroma, a.chroma); out.push(k.same ? `<span class="cmp-badge ok">${T('סולם תואם', 'same key')}</span>` : `<span class="cmp-badge warn">${T('סולם שונה', 'different key')} (${k.semitones > 0 ? '+' : ''}${k.semitones})</span>`); }
    return out.join('');
  }
  function stepVersions(body) {
    const c1 = document.createElement('div'); c1.className = 'card';
    c1.innerHTML = `<b>${T('הגרסאות של השיר', 'Versions of the song')}</b><div class="hint">${T('2 עד 6 גרסאות של אותו שיר, מאותן מילים. גרסה 1 היא הבסיס.', '2–6 versions of the same song with the same lyrics. Version 1 is the base.')}</div><div id="cmpVers" style="margin-top:10px"></div>
      <div class="cmp-row"><button class="btn ghost sm" id="cmpAddLib" style="flex:1">📚 ${T('הוסף מהספרייה', 'Add from library')}</button><button class="btn ghost sm" id="cmpAddFile" style="flex:1">📂 ${T('קובץ מהמחשב', 'File from computer')}</button></div>`;
    body.appendChild(c1);
    const list = c1.querySelector('#cmpVers');
    if (!P.versions.length) list.innerHTML = `<div class="hint">${T('עוד לא נוספו גרסאות.', 'No versions yet.')}</div>`;
    P.versions.forEach((v, i) => {
      ensure(v).then(() => {});
      const el = document.createElement('div'); el.className = 'cmp-ver';
      el.innerHTML = `<span class="cmp-badge" style="background:${COLORS[i % 6]};color:#111">${i + 1}</span><div class="meta"><div class="nm">${esc(v.name)}</div><div>${badges(v)}</div></div>
        <button class="mini" data-a="up" ${i === 0 ? 'disabled' : ''} title="${T('הזז למעלה', 'Move up')}">↑</button><button class="mini" data-a="rm" title="${T('הסר', 'Remove')}">✕</button>`;
      el.querySelector('[data-a=up]').addEventListener('click', () => { [P.versions[i - 1], P.versions[i]] = [P.versions[i], P.versions[i - 1]]; P.sections.forEach(s => { if (s.pick === i) s.pick = i - 1; else if (s.pick === i - 1) s.pick = i; }); save(); render(); });
      el.querySelector('[data-a=rm]').addEventListener('click', () => { if (!confirm(T('להסיר את הגרסה מהפרויקט? (הקובץ נשאר בספרייה)', 'Remove this version from the project? (stays in library)'))) return; P.versions.splice(i, 1); P.sections.forEach(s => { if (s.pick === i) s.pick = 0; else if (s.pick > i) s.pick--; }); save(); render(); });
      list.appendChild(el);
    });
    c1.querySelector('#cmpAddLib').addEventListener('click', pickFromLibrary);
    c1.querySelector('#cmpAddFile').addEventListener('click', () => {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'audio/*,video/*'; inp.multiple = true;
      inp.onchange = async () => { for (const f of inp.files) { const item = { id: 'r' + Date.now() + Math.random().toString(36).slice(2, 6), kind: f.type.startsWith('video') ? 'video' : 'audio', type: f.type, blob: f, size: f.size, name: f.name.replace(/\.[^.]+$/, ''), created: Date.now() }; await dbPut(item); addVersion(item); } };
      inp.click();
    });
    const c2 = document.createElement('div'); c2.className = 'card';
    c2.innerHTML = `<b>${T('מילות השיר', 'Lyrics')}</b><div class="hint">${T('אם יש תגיות של סונו כמו [Verse] ו-[Chorus], הקטעים יתחלקו לפיהן. אחרת — לפי שורות ריקות.', 'Suno tags like [Verse] and [Chorus] define the sections; otherwise blank lines do.')}</div>
      <textarea id="cmpLyr" rows="7" style="width:100%;background:var(--bg2);border:1px solid var(--line);color:var(--txt);padding:11px;border-radius:10px;font-size:15px;font-family:inherit;resize:vertical;margin-top:8px"></textarea>
      <div class="cmp-row" style="margin-top:8px"><button class="btn ghost sm" id="cmpLoadLyr" style="flex:1">📝 ${T('טען מילים ששמרתי לשיר', 'Load saved lyrics')}</button><button class="btn sm" id="cmpSplit" style="flex:1">✂️ ${T('חלק לקטעים', 'Split into sections')}</button></div>
      <div class="cmp-chips" id="cmpChips"></div>`;
    body.appendChild(c2);
    const ta = c2.querySelector('#cmpLyr'); ta.value = P.lyrics || '';
    ta.addEventListener('input', () => { P.lyrics = ta.value; save(); });
    c2.querySelector('#cmpLoadLyr').addEventListener('click', async () => {
      for (const v of P.versions) { const it = await dbGet(v.id); if (it && it.lyrics && it.lyrics.trim()) { ta.value = P.lyrics = it.lyrics; save(); toast(T('נטענו המילים של ', 'Loaded lyrics of ') + v.name); return; } }
      toast(T('לאף גרסה אין מילים שמורות. אפשר לשמור מילים בספרייה (📝) או להדביק כאן.', 'No saved lyrics. Save them in the library (📝) or paste here.'));
    });
    c2.querySelector('#cmpSplit').addEventListener('click', () => {
      const list = Core.parseSections(ta.value);
      if (list.length < 2) { toast(T('צריך מילים עם לפחות קטע אחד', 'Need lyrics with at least one section')); return; }
      if (P.versions.some(v => v.marks && v.marks.some((m, k) => k > 0 && m != null)) && !confirm(T('חלוקה מחדש תמחק את הסימונים והבחירות. להמשיך?', 'Re-splitting clears marks and picks. Continue?'))) return;
      P.lyrics = ta.value; setSections(list); render();
    });
    const chips = c2.querySelector('#cmpChips');
    P.sections.forEach((s, k) => { const d = document.createElement('span'); d.className = 'cmp-chip'; d.textContent = (k + 1) + '. ' + s.label; chips.appendChild(d); });
    if (P.sections.length) { const h = document.createElement('div'); h.className = 'hint'; h.textContent = T(P.sections.length + ' קטעים. פתיחה נוספה לבד — היא מתחילה תמיד מההתחלה.', P.sections.length + ' sections. An intro was added — it always starts at 0.'); c2.appendChild(h); }
    if (P.versions.length >= 2 && P.sections.length >= 2) body.appendChild(next(T('המשך לסימון הקטעים ←', 'Continue to marking →'), 2));
  }
  async function addVersion(item) {
    if (P.versions.some(v => v.id === item.id)) return;
    if (P.versions.length >= 6) { toast(T('עד 6 גרסאות', 'Up to 6 versions')); return; }
    P.versions.push({ id: item.id, name: item.name || 'גרסה', marks: [], est: [] });
    if (!P.name) P.name = (item.name || '').replace(/^(הקלטת קול|ערוך:)\s*/, '').replace(/\s*[·\-–]?\s*(גרסה|version)\s*\d+\s*$/i, '').trim();
    if (!P.lyrics && item.lyrics) P.lyrics = item.lyrics;
    syncMarks(); save(); render();
  }
  async function pickFromLibrary() {
    let items = []; try { items = await dbAll(); } catch (e) {}
    items = items.filter(i => i.kind === 'audio' || i.kind === 'video').sort((a, b) => b.created - a.created);
    const bg = document.createElement('div'); bg.className = 'modal-bg';
    bg.innerHTML = `<div class="modal cmp-modal"><b>📚 ${T('בחר גרסאות מהספרייה', 'Pick versions from the library')}</b><div id="cmpLibList" style="margin-top:10px;max-height:55vh;overflow:auto"></div>
      <div class="row" style="margin-top:10px"><button class="btn sm" id="cmpLibOk" style="flex:2">${T('הוסף', 'Add')}</button><button class="btn ghost sm" id="cmpLibX" style="flex:1">${T('ביטול', 'Cancel')}</button></div></div>`;
    document.body.appendChild(bg);
    const L = bg.querySelector('#cmpLibList');
    if (!items.length) L.innerHTML = `<div class="hint">${T('הספרייה ריקה. הקלט קודם את הגרסאות מסונו.', 'Library is empty. Record the versions first.')}</div>`;
    items.forEach(it => { const row = document.createElement('label'); row.className = 'cmp-libitem'; const used = P.versions.some(v => v.id === it.id);
      row.innerHTML = `<input type="checkbox" value="${esc(it.id)}" ${used ? 'checked disabled' : ''}><span style="flex:1;min-width:0"><b>${esc(it.name)}</b><br><span class="hint" style="margin:0">${new Date(it.created).toLocaleDateString('he-IL')}${it.lyrics ? ' · 📝' : ''}</span></span>`; L.appendChild(row); });
    const close = () => bg.remove();
    bg.querySelector('#cmpLibX').addEventListener('click', close);
    bg.addEventListener('click', e => { if (e.target === bg) close(); });
    bg.querySelector('#cmpLibOk').addEventListener('click', async () => { const ids = [...L.querySelectorAll('input:checked:not(:disabled)')].map(i => i.value); close(); const chosen = items.filter(x => ids.includes(x.id)).sort((a, b) => a.created - b.created); for (const it of chosen) await addVersion(it); });
  }

  /* ===== step 2: marking ===== */
  function stepMark(body) {
    if (!P.sections.length || P.versions.length < 2) { body.innerHTML = `<div class="card"><div class="hint">${T('קודם מוסיפים לפחות 2 גרסאות ומחלקים את המילים לקטעים (שלב 1).', 'First add 2+ versions and split the lyrics (step 1).')}</div></div>`; return; }
    syncMarks();
    const tip = document.createElement('div'); tip.className = 'card';
    tip.innerHTML = `<div class="hint" style="margin-top:0">${T('בכל גרסה מסמנים איפה מתחיל כל קטע: לוחצים "סמן בהקשה", מנגנים, ומקישים בכל פעם שקטע חדש מתחיל. אפשר גם לגרור את הקווים על גל הקול, וללחוץ על גל הקול כדי לשמוע מאותו מקום. לא חייבים דיוק מושלם — בחיבור האפליקציה מיישרת את הקצב ומחפשת מקום שקט.', 'For each version, mark where each section starts: "Tap to mark", play, and tap whenever a new section begins. You can also drag the lines on the waveform, or click it to listen from there. Perfect accuracy is not needed — the join aligns the beat and finds a quiet spot.')}</div>`;
    body.appendChild(tip);
    const draws = [];
    P.versions.forEach((v, vi) => {
      const card = document.createElement('div'); card.className = 'card';
      const a = A(v), est = v.est.filter(Boolean).length;
      card.innerHTML = `<div class="cmp-row"><span class="cmp-badge" style="background:${COLORS[vi % 6]};color:#111">${vi + 1}</span><b style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(v.name)}</b>${badges(v)}</div>
        <canvas class="cmp-wave" style="margin-top:8px"></canvas>
        <div class="hint">${T('סומנו', 'Marked')} ${marked(v)} ${T('מתוך', 'of')} ${S() - 1}${est ? ' · <span style="color:#e8a33a">' + est + T(' משוערים (אחרי פיצול) — כדאי לסמן', ' estimated (after split) — mark them') + '</span>' : ''}</div>
        <div class="cmp-row" style="margin-top:6px"><button class="btn sm" data-a="tap" style="flex:2">🎯 ${T('סמן בהקשה', 'Tap to mark')}</button><button class="btn ghost sm" data-a="play" data-pk="v${vi}" style="flex:1">▶ ${T('נגן / עצור', 'Play / stop')}</button></div>`;
      body.appendChild(card);
      const cv = card.querySelector('canvas');
      ensure(v).then(() => draws.push(waveform(cv, v, vi)));
      card.querySelector('[data-a=tap]').addEventListener('click', () => ensure(v).then(x => { if (x.buf) tapModal(vi); }));
      card.querySelector('[data-a=play]').addEventListener('click', () => { if (playKey === 'v' + vi) { stop(); return; } const x = A(v); if (x.buf) play(x.buf, 0, null, 'v' + vi); });
    });
    paintHook = () => draws.forEach(d => d && d());
    body.appendChild(next(T('המשך לבחירת הקטעים ←', 'Continue to choosing →'), 3));
  }
  function waveform(cv, v, vi) {
    const a = A(v); if (!a.buf) return null;
    const dur = a.buf.duration; let drag = -1;
    const draw = () => {
      const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight; if (!w) return;
      cv.width = w * dpr; cv.height = h * dpr; const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
      const X = t => t / dur * w, cs = getComputedStyle(document.body), gold = cs.getPropertyValue('--gold').trim() || '#e8b923', muted = cs.getPropertyValue('--muted').trim() || '#888';
      for (let k = 0; k < S(); k++) { const s = v.marks[k], e = secEnd(v, k); if (s == null || e == null) continue; g.fillStyle = P.sections[k].pick === vi ? hexA(COLORS[vi % 6], 0.22) : (k % 2 ? 'rgba(127,127,127,.06)' : 'rgba(127,127,127,.12)'); g.fillRect(X(s), 0, X(e) - X(s), h); }
      const R = a.env.rms; let mx = 1e-6; for (const r of R) if (r > mx) mx = r;
      g.fillStyle = muted; for (let x = 0; x < w; x++) { const f0 = Math.floor(x / w * R.length), f1 = Math.max(f0 + 1, Math.floor((x + 1) / w * R.length)); let m = 0; for (let f = f0; f < f1; f++) if (R[f] > m) m = R[f]; const bh = m / mx * (h - 20); g.fillRect(x, 14 + (h - 20 - bh) / 2, 1, Math.max(1, bh)); }
      g.font = '10px system-ui'; g.textBaseline = 'top';
      for (let k = 1; k < S(); k++) { const m = v.marks[k]; if (m == null) continue; const x = X(m); g.strokeStyle = v.est[k] ? '#e8a33a' : gold; g.lineWidth = 2; g.setLineDash(v.est[k] ? [4, 3] : []); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); g.setLineDash([]); g.fillStyle = v.est[k] ? '#e8a33a' : gold; g.fillRect(x - 1, 0, 16, 12); g.fillStyle = '#111'; g.fillText(String(k + 1), x + 2, 1); }
      if (playKey === 'v' + vi && src) { const x = X(now()); g.strokeStyle = '#e5484d'; g.lineWidth = 2; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
    };
    const tAt = e => { const r = cv.getBoundingClientRect(); return Math.max(0, Math.min(dur, (e.clientX - r.left) / r.width * dur)); };
    cv.addEventListener('pointerdown', e => {
      const t = tAt(e), r = cv.getBoundingClientRect(), px = t / dur * r.width; drag = -1;
      for (let k = 1; k < S(); k++) { const m = v.marks[k]; if (m != null && Math.abs(m / dur * r.width - px) < 9) { drag = k; break; } }
      if (drag > 0) { cv.setPointerCapture(e.pointerId); return; }
      play(a.buf, t, null, 'v' + vi);
    });
    cv.addEventListener('pointermove', e => { if (drag < 1) return; const t = tAt(e); let lo = 0.3, hi = dur - 0.3; for (let k = drag - 1; k >= 0; k--) if (v.marks[k] != null) { lo = v.marks[k] + 0.3; break; } for (let k = drag + 1; k < S(); k++) if (v.marks[k] != null) { hi = v.marks[k] - 0.3; break; } v.marks[drag] = Math.max(lo, Math.min(hi, t)); v.est[drag] = false; draw(); });
    cv.addEventListener('pointerup', () => { if (drag > 0) { save(); drag = -1; } });
    new ResizeObserver(draw).observe(cv); draw();
    return draw;
  }
  function hexA(h, a) { const n = parseInt(h.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; }
  // Tap marking. onlyK: re-mark one boundary (starts a few seconds before it).
  function tapModal(vi, onlyK) {
    const v = P.versions[vi], a = A(v); syncMarks();
    const firstTodo = () => { for (let k = 1; k < S(); k++) if (v.marks[k] == null || v.est[k]) return k; return S(); };
    let target = onlyK || firstTodo(); const hist = [];
    const bg = document.createElement('div'); bg.className = 'modal-bg';
    bg.innerHTML = `<div class="modal cmp-modal"><b>🎯 ${T('סימון', 'Marking')}: ${T('גרסה', 'version')} ${vi + 1} · ${esc(v.name)}</b>
      <div class="cmp-time" id="tmT">0:00.0</div><div class="cmp-bar" id="tmBar"><div></div></div>
      <div class="hint" id="tmNext" style="text-align:center;font-size:15px;margin:10px 0"></div>
      <button class="btn cmp-tapbig" id="tmTap">⏱ ${T('עכשיו מתחיל!', 'Starts now!')}</button>
      <div class="row tight" style="margin-top:8px"><button class="btn ghost sm" id="tmBack" style="flex:1">⏪ 5</button><button class="btn ghost sm" id="tmPlay" style="flex:2">▶ ${T('נגן', 'Play')}</button><button class="btn ghost sm" id="tmFwd" style="flex:1">5 ⏩</button><button class="btn ghost sm" id="tmUndo" style="flex:1">↩ ${T('בטל', 'Undo')}</button></div>
      <div class="hint">${T('אפשר גם מקש רווח. לחיצה על שורה ברשימה = לסמן אותה מחדש.', 'Space also works. Click a row to re-mark it.')}</div>
      <div class="cmp-tlist" id="tmList"></div>
      <button class="btn sm" id="tmDone" style="width:100%;margin-top:10px">✓ ${T('סיום', 'Done')}</button></div>`;
    document.body.appendChild(bg);
    const q = s => bg.querySelector(s); let pos = 0, raf2 = 0;
    const cur = () => (src && playKey === 'tap' ? now() : pos);
    const ui = () => {
      const t = cur(); q('#tmT').textContent = fmt(t); q('#tmBar').firstElementChild.style.width = (t / a.buf.duration * 100) + '%';
      q('#tmPlay').textContent = src && playKey === 'tap' ? '⏸ ' + T('השהה', 'Pause') : '▶ ' + T('נגן', 'Play');
      q('#tmNext').innerHTML = target < S() ? `${T('הבא לסימון', 'Next to mark')}: <b>${esc(P.sections[target].label)}</b> — ${esc(firstLine(P.sections[target]))}` : `✓ ${T('כל הקטעים סומנו', 'All sections marked')}`;
      q('#tmTap').disabled = target >= S();
    };
    const list = () => { const L = q('#tmList'); L.innerHTML = '';
      P.sections.forEach((s, k) => { if (k === 0) return; const d = document.createElement('div'); d.className = (k === target ? 'cur ' : '') + (v.est[k] ? 'est' : ''); d.innerHTML = `<span>${k + 1}. ${esc(s.label)} — <span style="opacity:.7">${esc(firstLine(s)).slice(0, 34)}</span></span><span class="tm">${v.marks[k] == null ? '—' : fmt(v.marks[k]) + (v.est[k] ? ' ~' : '')}</span>`;
        d.addEventListener('click', () => { target = k; const back = v.marks[k] != null ? v.marks[k] - 4 : (v.marks[k - 1] != null ? v.marks[k - 1] : 0); seek(Math.max(0, back), true); list(); ui(); }); L.appendChild(d); }); };
    const seek = (t, autoplay) => { pos = Math.max(0, Math.min(a.buf.duration - 0.1, t)); if (autoplay || (src && playKey === 'tap')) play(a.buf, pos, null, 'tap'); ui(); };
    const loop = () => { ui(); raf2 = requestAnimationFrame(loop); }; loop();
    q('#tmPlay').addEventListener('click', () => { if (src && playKey === 'tap') { pos = now(); stop(); } else play(a.buf, pos, null, 'tap'); ui(); });
    q('#tmBack').addEventListener('click', () => seek(cur() - 5));
    q('#tmFwd').addEventListener('click', () => seek(cur() + 5));
    q('#tmBar').addEventListener('click', e => { const r = e.currentTarget.getBoundingClientRect(); seek((e.clientX - r.left) / r.width * a.buf.duration); });
    const tap = () => {
      if (target >= S()) return; const t = cur();
      let prev = 0; for (let k = target - 1; k >= 0; k--) if (v.marks[k] != null && !v.est[k]) { prev = v.marks[k]; break; }
      if (t <= prev + 0.3) { toast(T('מוקדם מדי — לפני הקטע הקודם', 'Too early — before the previous section')); return; }
      hist.push({ k: target, m: v.marks[target], e: v.est[target] }); v.marks[target] = t; v.est[target] = false;
      for (let k = target + 1; k < S(); k++) if (v.marks[k] != null && v.marks[k] <= t + 0.3) { v.marks[k] = null; v.est[k] = false; }
      save(); target = onlyK ? S() : firstTodo(); list(); ui();
    };
    q('#tmTap').addEventListener('click', tap);
    const key = e => { if (e.code === 'Space') { e.preventDefault(); tap(); } };
    document.addEventListener('keydown', key);
    q('#tmUndo').addEventListener('click', () => { const h = hist.pop(); if (!h) return; v.marks[h.k] = h.m; v.est[h.k] = h.e; target = h.k; save(); list(); ui(); });
    const close = () => { cancelAnimationFrame(raf2); document.removeEventListener('keydown', key); stop(); bg.remove(); render(); };
    q('#tmDone').addEventListener('click', close);
    list(); ui();
    if (onlyK) { const est = v.marks[onlyK]; seek(Math.max(0, (est != null ? est : (v.marks[onlyK - 1] || 0)) - 5), true); }
  }

  /* ===== step 3: choose ===== */
  async function stepPick(body) {
    if (!P.sections.length || P.versions.length < 2) { body.innerHTML = `<div class="card"><div class="hint">${T('קודם שלב 1.', 'Do step 1 first.')}</div></div>`; return; }
    syncMarks();
    if (P.versions.some(v => !A(v).buf && !A(v).error)) { body.innerHTML = `<div class="card"><div class="hint" style="margin-top:0">${T('טוען את הגרסאות…', 'Loading versions…')}</div></div>`; await ensureAll(); if (step !== 3) return; body.innerHTML = ''; }
    const card = document.createElement('div'); card.className = 'card'; card.style.overflowX = 'auto';
    card.innerHTML = `<div class="hint" style="margin-top:0">${T('לחץ ▶ כדי לשמוע קטע מגרסה מסוימת, ולחץ על המשבצת כדי לבחור אותה. ✂️ מפצל קטע לשורות כשרק חלק ממנו יצא טוב.', 'Press ▶ to hear a section from a version; click the box to choose it. ✂️ splits a section by lines when only part of it came out right.')}</div>`;
    const tbl = document.createElement('table'); tbl.className = 'cmp-grid';
    tbl.innerHTML = `<tr><th>${T('קטע', 'Section')}</th>${P.versions.map((v, i) => `<th><span class="cmp-badge" style="background:${COLORS[i % 6]};color:#111">${i + 1}</span></th>`).join('')}</tr>`;
    P.sections.forEach((s, k) => {
      const tr = document.createElement('tr');
      const td0 = document.createElement('td');
      td0.innerHTML = `<div class="cmp-sec"><div class="lb">${k + 1}. ${esc(s.label)}</div><div class="ln">${esc(firstLine(s))}</div><div class="acts">${s.lines.length > 1 ? `<button data-a="split">✂️ ${T('פצל', 'Split')}</button>` : ''}${k > 1 ? `<button data-a="merge">⤴ ${T('אחד עם הקודם', 'Merge up')}</button>` : ''}</div></div>`;
      const sp = td0.querySelector('[data-a=split]'); if (sp) sp.addEventListener('click', () => splitModal(k));
      const mg = td0.querySelector('[data-a=merge]'); if (mg) mg.addEventListener('click', () => merge(k));
      tr.appendChild(td0);
      P.versions.forEach((v, vi) => {
        const td = document.createElement('td'), st = v.marks[k], en = secEnd(v, k), ok = st != null && en != null && en > st;
        const pk = 'c' + k + '_' + vi;
        td.innerHTML = `<div class="cmp-cell ${s.pick === vi ? 'on' : ''} ${ok ? '' : 'off'}">${ok ? `<button class="play" data-pk="${pk}" title="${T('שמע', 'Listen')}">▶</button><span>${s.pick === vi ? '✓ ' + T('נבחר', 'chosen') : fmt(en - st)}${v.est[k] || (k + 1 < S() && v.est[k + 1]) ? ' ⚠' : ''}</span>` : `<span>${T('לא סומן', 'not marked')}</span>`}</div>`;
        const cell = td.firstElementChild;
        if (ok) {
          cell.querySelector('.play').addEventListener('click', e => { e.stopPropagation(); if (playKey === pk) { stop(); return; } ensure(v).then(x => x.buf && play(x.buf, st, en, pk)); });
          cell.addEventListener('click', () => { s.pick = vi; save(); stop(); const y = window.scrollY; render(); window.scrollTo(0, y); });
        } else cell.title = T('צריך לסמן את הקטע הזה בגרסה הזו (שלב 2)', 'Mark this section in this version (step 2)');
        tr.appendChild(td);
      });
      tbl.appendChild(tr);
    });
    card.appendChild(tbl); body.appendChild(card);
    body.appendChild(next(T('המשך לחיבור ושמירה ←', 'Continue to join & save →'), 4));
  }
  function splitModal(k) {
    const s = P.sections[k];
    const bg = document.createElement('div'); bg.className = 'modal-bg';
    bg.innerHTML = `<div class="modal cmp-modal"><b>✂️ ${T('פיצול', 'Split')}: ${esc(s.label)}</b><div class="hint">${T('בחר את השורה שממנה יתחיל קטע חדש. אחר כך כדאי לסמן את נקודת ההתחלה שלה בכל גרסה (יופיע ⚠).', 'Pick the line that starts a new section. Then mark its start in each version (shows ⚠).')}</div><div class="cmp-tlist" id="spl"></div><button class="btn ghost sm" id="splX" style="width:100%;margin-top:10px">${T('ביטול', 'Cancel')}</button></div>`;
    document.body.appendChild(bg);
    s.lines.forEach((l, j) => { if (j === 0) return; const d = document.createElement('div'); d.innerHTML = `<span>${j + 1}. ${esc(l)}</span><span class="tm">${T('פצל כאן', 'split here')}</span>`;
      d.addEventListener('click', () => {
        const nl = s.lines.length, ns = { id: uid(), label: s.label + ' · ' + T('חלק', 'part') + ' ' + 2, lines: s.lines.slice(j), intro: false, pick: s.pick };
        P.versions.forEach(v => { const est = Core.estimateSplit(v.marks, k, j, nl, A(v).buf ? A(v).buf.duration : null); v.marks.splice(k + 1, 0, est); v.est.splice(k + 1, 0, est != null); });
        s.lines = s.lines.slice(0, j); P.sections.splice(k + 1, 0, ns); save(); bg.remove(); render();
        toast(T('פוצל. עכשיו סמן את ההתחלה של החלק החדש בכל גרסה (⚠)', 'Split. Now mark the new part in each version (⚠)'));
      }); bg.querySelector('#spl').appendChild(d); });
    bg.querySelector('#splX').addEventListener('click', () => bg.remove());
  }
  function merge(k) {
    const a = P.sections[k - 1], b = P.sections[k];
    a.lines = a.lines.concat(b.lines);
    P.sections.splice(k, 1); P.versions.forEach(v => { v.marks.splice(k, 1); v.est.splice(k, 1); }); delete P.joins[b.id]; save(); render();
  }

  /* ===== step 4: join + save ===== */
  let lastPlan = null, resultBuf = null;
  function versionsForPlan() { return P.versions.map(v => { const a = A(v); return { marks: v.marks, duration: a.buf ? a.buf.duration : 0, env: a.env }; }); }
  function build() {
    const vs = versionsForPlan(), picks = P.sections.map(s => s.pick);
    const used = [...new Set(picks)];
    const bpms = used.map(i => A(P.versions[i]).bpm).filter(Boolean), minB = bpms.length ? Math.min(...bpms) : 0;
    const p = Core.plan(P.sections, vs, picks, P.joins, { maxLag: minB ? Math.min(0.25, 0.45 * 60 / minB) : 0.25 });
    lastPlan = p; resultBuf = null;
    if (!p.ok) return p;
    const r = Core.render(p, P.versions.map(v => A(v).buf), Core.gainsFor(vs, picks), P.fade || 0.08);
    const c = actx(), b = c.createBuffer(r.channels.length, r.channels[0].length, r.sampleRate);
    r.channels.forEach((d, i) => b.copyToChannel(d, i)); resultBuf = b; p.peakReduced = r.peakReduced;
    return p;
  }
  async function stepJoin(body) {
    if (!P.sections.length || P.versions.length < 2) { body.innerHTML = `<div class="card"><div class="hint">${T('קודם שלב 1.', 'Do step 1 first.')}</div></div>`; return; }
    body.innerHTML = `<div class="card"><div class="hint" style="margin-top:0">${T('מחבר…', 'Joining…')}</div></div>`;
    syncMarks(); await ensureAll();
    const errs = P.versions.map(v => A(v).error).filter(Boolean);
    if (errs.length) { body.innerHTML = `<div class="card"><div class="hint" style="color:var(--red)">${esc(errs[0])}</div></div>`; return; }
    const p = build(); body.innerHTML = '';
    const picks = P.sections.map(s => s.pick), used = [...new Set(picks)];
    // warnings
    const warn = []; const ref = A(P.versions[used[0]]);
    used.slice(1).forEach(i => { const a = A(P.versions[i]); if (sureTempo(ref, a) && !Core.tempoMatch(ref.bpm, a.bpm)) warn.push(T(`גרסה ${i + 1} בקצב שונה (${Math.round(a.bpm)} מול ${Math.round(ref.bpm)} BPM) — החיבור ממנה עלול להישמע צולע.`, `Version ${i + 1} has a different tempo.`)); if (ref.chroma && a.chroma) { const k = Core.compareKey(ref.chroma, a.chroma); if (!k.same) warn.push(T(`גרסה ${i + 1} נשמעת בסולם אחר (${k.semitones > 0 ? '+' : ''}${k.semitones} חצאי טונים) — חיבור ממנה יישמע צורם.`, `Version ${i + 1} sounds like a different key.`)); } });
    if (warn.length) { const w = document.createElement('div'); w.className = 'card'; w.innerHTML = warn.map(x => `<div class="hint" style="color:var(--red);margin:2px 0">⚠️ ${esc(x)}</div>`).join(''); body.appendChild(w); }
    if (!p.ok) {
      const c = document.createElement('div'); c.className = 'card';
      if (p.missing) { c.innerHTML = `<b>${T('חסרים סימונים', 'Missing marks')}</b><div class="hint">${T('כדי לחבר צריך לדעת איפה הקטעים האלה מתחילים:', 'To join, mark where these start:')}</div>`;
        const seen = new Set(); p.missing.forEach(m => { const key = m.v + '_' + m.k; if (seen.has(key)) return; seen.add(key); const b = document.createElement('button'); b.className = 'btn ghost sm'; b.style.margin = '4px'; b.textContent = `🎯 ${T('גרסה', 'v')} ${m.v + 1} · ${P.sections[m.k].label}`; b.addEventListener('click', () => tapModal(m.v, m.k)); c.appendChild(b); }); }
      else c.innerHTML = `<div class="hint" style="color:var(--red)">${T('יש קטע קצר מדי או סימונים בסדר הפוך. בדוק את הסימונים בשלב 2.', 'A section is too short or marks are out of order. Check step 2.')}</div>`;
      body.appendChild(c); return;
    }
    // overview + player
    const ov = document.createElement('div'); ov.className = 'card';
    ov.innerHTML = `<b>${T('השיר המחובר', 'Joined song')}</b> <span class="cmp-badge">${fmt(p.duration)}</span>${p.peakReduced ? `<span class="cmp-badge">${T('עוצמה הונמכה מעט למניעת עיוות', 'level lowered to avoid clipping')}</span>` : ''}
      <div class="cmp-runs" id="cmpRuns" style="margin-top:10px"></div>
      <div class="cmp-row" style="margin-top:8px"><button class="btn sm" id="cmpPlayAll" data-pk="all" style="flex:1">▶ ${T('נגן הכל / עצור', 'Play all / stop')}</button></div>
      <label class="field">${T('מעבר בחיבורים', 'Crossfade at joins')}</label><div class="seg" id="cmpFade"><button data-f="0.04">${T('קצר', 'Short')}</button><button data-f="0.08">${T('רגיל', 'Normal')}</button><button data-f="0.2">${T('רך', 'Soft')}</button></div>`;
    body.appendChild(ov);
    const runs = ov.querySelector('#cmpRuns');
    p.segs.forEach(s => { const d = document.createElement('div'); d.style.width = ((s.to - s.from) / p.duration * 100) + '%'; d.style.background = COLORS[s.v % 6]; d.textContent = (s.v + 1) + (s.to - s.from > p.duration * 0.08 ? ' · ' + P.sections[s.k0].label : ''); d.title = P.sections.slice(s.k0, s.k1 + 1).map(x => x.label).join(', '); runs.appendChild(d); });
    const ph = document.createElement('div'); ph.className = 'ph'; ph.style.display = 'none'; runs.appendChild(ph);
    runs.addEventListener('click', e => { const r = runs.getBoundingClientRect(); play(resultBuf, (e.clientX - r.left) / r.width * p.duration, null, 'all'); });
    paintHook = () => { if (src && (playKey === 'all' || playKey.startsWith('j'))) { ph.style.display = 'block'; ph.style.left = (now() / p.duration * 100) + '%'; } else ph.style.display = 'none'; };
    ov.querySelector('#cmpPlayAll').addEventListener('click', () => { if (playKey === 'all') stop(); else play(resultBuf, 0, null, 'all'); });
    ov.querySelectorAll('#cmpFade button').forEach(b => { b.classList.toggle('on', Math.abs(+b.dataset.f - (P.fade || 0.08)) < 1e-6); b.addEventListener('click', () => { P.fade = +b.dataset.f; save(); render(); }); });
    // joins
    const jc = document.createElement('div'); jc.className = 'card';
    jc.innerHTML = `<b>${T('החיבורים', 'Joins')} (${p.joins.length})</b><div class="hint">${T('שמע כל חיבור. אם נשמעת קפיצה או מילה חתוכה — הזז את נקודת החיבור מוקדם או מאוחר (למקום שבו אין שירה). אם הביט "מועד" בחיבור — כוונן את יישור הביט.', 'Listen to each join. If you hear a jump, move the join point slightly; if the beat stumbles, adjust the timing.')}</div>`;
    if (!p.joins.length) jc.innerHTML += `<div class="hint">${T('כל הקטעים מאותה גרסה — אין מה לחבר.', 'All sections come from one version.')}</div>`;
    p.joins.forEach((j, ji) => {
      const sec = P.sections[j.k], cfg = P.joins[sec.id] || {};
      const d = document.createElement('div'); d.className = 'cmp-join';
      d.innerHTML = `<div class="t">${T('לפני', 'Before')} «${esc(sec.label)}»: ${T('גרסה', 'v')} ${j.a + 1} → ${T('גרסה', 'v')} ${j.b + 1} <span class="hint" style="margin:0">· ${fmt(j.out)}</span></div>
        <div class="hint" style="margin:2px 0">${j.aligned ? '✓ ' + T('הקצב יושר אוטומטית', 'beat aligned automatically') + (Math.abs(j.lag) > 0.005 ? ` (${j.lag > 0 ? '+' : ''}${Math.round(j.lag * 1000)}ms)` : '') : '⚠ ' + T('לא נמצא יישור בטוח — לפי הסימון. אם הביט מועד, כוונן ידנית.', 'no reliable alignment — using your marks; adjust if the beat stumbles.')}</div>
        <div class="ctl"><button data-pk="j${ji}" data-a="ls">▶ ${T('שמע חיבור', 'Listen')}</button>
          <span class="hint" style="margin:0">${T('נקודת חיבור', 'Join point')}:</span><button data-a="n-">${T('מוקדם 0.1', '0.1 earlier')}</button><span class="val">${cfg.nudge ? (cfg.nudge > 0 ? '+' : '') + cfg.nudge.toFixed(1) + T(' שנ׳', 's') : T('במקום', 'as is')}</span><button data-a="n+">${T('מאוחר 0.1', '0.1 later')}</button>
          <span class="hint" style="margin:0">${T('יישור הביט', 'Beat')}:</span><button data-a="s-">${T('מוקדם 10ms', '10ms earlier')}</button><span class="val">${cfg.slip ? (cfg.slip > 0 ? '+' : '') + Math.round(cfg.slip * 1000) + 'ms' : T('אוטומטי', 'auto')}</span><button data-a="s+">${T('מאוחר 10ms', '10ms later')}</button>
          ${cfg.nudge || cfg.slip ? `<button data-a="rs">↺ ${T('איפוס', 'Reset')}</button>` : ''}</div>`;
      const set = (f, dv) => { const c = P.joins[sec.id] = P.joins[sec.id] || {}; c[f] = Math.round(((c[f] || 0) + dv) * 1000) / 1000; save(); const y = window.scrollY; render(); window.scrollTo(0, y); setTimeout(() => { if (lastPlan && lastPlan.ok && resultBuf) { const jj = lastPlan.joins[ji]; if (jj) play(resultBuf, Math.max(0, jj.out - 3.5), jj.out + 3, 'j' + ji); } }, 60); };
      d.querySelector('[data-a=ls]').addEventListener('click', () => { if (playKey === 'j' + ji) { stop(); return; } play(resultBuf, Math.max(0, j.out - 3.5), j.out + 3, 'j' + ji); });
      d.querySelector('[data-a="n-"]').addEventListener('click', () => set('nudge', -0.1));
      d.querySelector('[data-a="n+"]').addEventListener('click', () => set('nudge', 0.1));
      d.querySelector('[data-a="s-"]').addEventListener('click', () => set('slip', -0.01));
      d.querySelector('[data-a="s+"]').addEventListener('click', () => set('slip', 0.01));
      const rs = d.querySelector('[data-a=rs]'); if (rs) rs.addEventListener('click', () => { delete P.joins[sec.id]; save(); render(); });
      jc.appendChild(d);
    });
    body.appendChild(jc);
    // save
    const sv = document.createElement('div'); sv.className = 'card';
    sv.innerHTML = `<b>${T('שמירה', 'Save')}</b><label class="field">${T('פורמט', 'Format')}</label><div class="seg" id="cmpFmt"><button data-x="mp3" class="on">MP3</button><button data-x="wav">WAV</button></div>
      <button class="btn" id="cmpSave" style="margin-top:8px">💾 ${T('שמור לספרייה והורד', 'Save to library & download')}</button><div class="prog hide" id="cmpProg"><div></div></div><div class="hint" id="cmpSt">${T('המילים נשמרות יחד עם השיר, כך שאפשר לעבור ישר לקליף.', 'Lyrics are saved with the song, ready for a clip.')}</div>`;
    body.appendChild(sv);
    let fmtX = 'mp3'; sv.querySelectorAll('#cmpFmt button').forEach(b => b.addEventListener('click', () => { fmtX = b.dataset.x; sv.querySelectorAll('#cmpFmt button').forEach(x => x.classList.toggle('on', x === b)); }));
    sv.querySelector('#cmpSave').addEventListener('click', async () => {
      if (!resultBuf) return; stop();
      const bar = sv.querySelector('#cmpProg'), st = sv.querySelector('#cmpSt'); bar.classList.remove('hide'); bar.firstElementChild.style.width = '10%';
      try {
        const blob = fmtX === 'wav' ? encodeWAV(resultBuf) : await encodeMP3(resultBuf, q => { bar.firstElementChild.style.width = (10 + q * 90) + '%'; }, 320);
        const name = (P.name || T('שיר מחובר', 'Joined song')).trim();
        const item = { id: 'c' + Date.now(), kind: 'audio', type: blob.type, blob, size: blob.size, name: name + ' · ' + T('מחובר', 'comp'), created: Date.now() };
        if (P.lyrics && P.lyrics.trim()) item.lyrics = P.lyrics;
        await dbPut(item); download(blob, safeName(name) + '_comp.' + fmtX);
        bar.firstElementChild.style.width = '100%'; st.textContent = T('✓ נשמר בספרייה. משם אפשר ליצור קליף (📝 ← "צור קליף מהשיר הזה").', '✓ Saved to the library.');
        toast(T('נשמר בספרייה ✓', 'Saved ✓'));
      } catch (e) { st.textContent = '✗ ' + (e.message || e); }
      setTimeout(() => bar.classList.add('hide'), 800);
    });
  }

  window.studioComp = { show() { render(); }, stop };
})();
