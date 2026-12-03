/* AppNest Studio · Comp core ("one song from several versions").
   Pure functions, no DOM: parse lyrics into sections, plan which part of which
   version plays where, align the beat at each join, find a quiet cut point,
   match loudness, compare keys, and render the final audio with crossfades.
   Works on AudioBuffer-like objects: {numberOfChannels, sampleRate, length, getChannelData(c)}. */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.StudioCompCore = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';
  const FPS = 100; // analysis frames per second (10 ms)

  /* ---------- lyrics -> sections ---------- */
  const NAMES = [
    [/^pre[-\s]?chorus/i, 'קדם-פזמון'], [/^post[-\s]?chorus/i, 'אחרי פזמון'], [/^chorus/i, 'פזמון'],
    [/^verse/i, 'בית'], [/^bridge/i, 'גשר'], [/^intro/i, 'פתיחה'], [/^outro/i, 'סיום'],
    [/^hook/i, 'הוק'], [/^(instrumental|break|interlude|solo|drop)/i, 'קטע נגינה'], [/^refrain/i, 'פזמון חוזר']
  ];
  const WHO = [[/\bmale\b/ig, 'זמר'], [/\bfemale\b/ig, 'זמרת'], [/\bduet\b/ig, 'דואט'], [/\bboth\b/ig, 'שניהם']];
  function hebLabel(tag) {
    let t = String(tag || '').trim();
    for (const [re, he] of NAMES) if (re.test(t)) { t = t.replace(re, he); break; }
    for (const [re, he] of WHO) t = t.replace(re, he);
    return t;
  }
  function parseSections(text) {
    const lines = String(text || '').split(/\r?\n/).map(s => s.trim());
    const tagRe = /^\[([^\]]+)\]$/;
    const hasTags = lines.some(l => tagRe.test(l));
    let out = [];
    if (hasTags) {
      let cur = null;
      for (const l of lines) {
        const m = l.match(tagRe);
        if (m) { cur = { tag: m[1].trim(), lines: [] }; out.push(cur); continue; }
        if (!l) continue;
        if (!cur) { cur = { tag: '', lines: [] }; out.push(cur); }
        cur.lines.push(l);
      }
      out = out.filter(s => !/^(end|fade\s*out|סוף)$/i.test(s.tag));
    } else {
      let cur = null;
      for (const l of lines) {
        if (!l) { cur = null; continue; }
        if (!cur) { cur = { tag: '', lines: [] }; out.push(cur); }
        cur.lines.push(l);
      }
    }
    let n = 0;
    const sections = out.map(s => ({ label: s.tag ? hebLabel(s.tag) : 'קטע ' + (++n), lines: s.lines, intro: /^(intro|פתיחה)/i.test(s.tag) }));
    if (!sections.length || !sections[0].intro) sections.unshift({ label: 'פתיחה', lines: [], intro: true });
    sections.forEach((s, i) => { if (i > 0) s.intro = false; });
    // number repeated labels: פזמון, פזמון 2 ...
    const seen = {};
    sections.forEach(s => { const k = s.label; seen[k] = (seen[k] || 0) + 1; if (seen[k] > 1 && !/\d/.test(k)) s.label = k + ' ' + seen[k]; });
    return sections;
  }

  /* ---------- analysis ---------- */
  function mono_(buf) { return mono(buf); }
  function mono(buf) {
    const n = buf.length, c = buf.numberOfChannels, out = new Float32Array(n);
    for (let ch = 0; ch < c; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < n; i++) out[i] += d[i] / c; }
    return out;
  }
  // rms: loudness per 10 ms frame. onset: rise in high-frequency energy (drum hits, consonants).
  function envelope(buf) {
    const x = mono(buf), sr = buf.sampleRate, hop = Math.round(sr / FPS), nf = Math.floor(x.length / hop);
    const rms = new Float32Array(nf), hf = new Float32Array(nf), onset = new Float32Array(nf);
    for (let f = 0; f < nf; f++) {
      let e = 0, h = 0; const s = f * hop;
      for (let i = s; i < s + hop; i++) { const v = x[i]; e += v * v; const d = v - (i > 0 ? x[i - 1] : 0); h += d * d; }
      rms[f] = Math.sqrt(e / hop); hf[f] = Math.sqrt(h / hop);
    }
    for (let f = 1; f < nf; f++) onset[f] = Math.max(0, hf[f] - hf[f - 1]);
    return { rms, onset, fps: FPS, duration: x.length / sr };
  }
  function activeRms(env) {
    let mx = 0; for (const v of env.rms) if (v > mx) mx = v;
    const floor = mx * 0.0056; // -45 dB under the loudest frame
    let s = 0, n = 0; for (const v of env.rms) if (v > floor) { s += v * v; n++; }
    return n ? Math.sqrt(s / n) : 0;
  }
  // How far B must move so its beat lines up with A around a join (seconds).
  function alignLag(envA, envB, ta, tb, opts) {
    opts = opts || {};
    const win = Math.round((opts.win || 3) * FPS), maxLag = Math.round((opts.maxLag || 0.25) * FPS);
    const A = envA.onset, B = envB.onset, ca = Math.round(ta * FPS), cb = Math.round(tb * FPS);
    const a0 = Math.max(0, ca - win), a1 = Math.min(A.length, ca + win);
    if (a1 - a0 < FPS) return { lag: 0, score: 0, base: 0, ok: false };
    const seg = A.subarray(a0, a1); let ma = 0; for (const v of seg) ma += v; ma /= seg.length;
    let na = 0; for (const v of seg) na += (v - ma) * (v - ma); na = Math.sqrt(na) || 1e-9;
    const corr = L => {
      const b0 = a0 - ca + cb + L; if (b0 < 0 || b0 + seg.length > B.length) return -1;
      let mb = 0; for (let i = 0; i < seg.length; i++) mb += B[b0 + i]; mb /= seg.length;
      let s = 0, nb = 0; for (let i = 0; i < seg.length; i++) { const d = B[b0 + i] - mb; s += (seg[i] - ma) * d; nb += d * d; }
      return s / (na * (Math.sqrt(nb) || 1e-9));
    };
    let best = -2, bl = 0; const scores = {};
    for (let L = -maxLag; L <= maxLag; L++) { const c = corr(L); scores[L] = c; if (c > best) { best = c; bl = L; } }
    let frac = 0;
    if (bl > -maxLag && bl < maxLag) { const y0 = scores[bl - 1], y1 = scores[bl], y2 = scores[bl + 1]; const den = y0 - 2 * y1 + y2; if (den < 0) frac = Math.max(-0.5, Math.min(0.5, 0.5 * (y0 - y2) / den)); }
    const base = scores[0];
    const ok = best > 0.3 && (bl === 0 || best - base > 0.04);
    return { lag: ok ? (bl + frac) / FPS : 0, score: best, base, ok };
  }
  // Best cut offset near a boundary where both versions are quiet (between words).
  function quietOffset(envA, envB, ta, tb, lo, hi) {
    lo = lo == null ? -0.35 : lo; hi = hi == null ? 0.15 : hi;
    const RA = envA.rms, RB = envB.rms, sm = (R, f) => { let s = 0, n = 0; for (let i = f - 2; i <= f + 2; i++) if (i >= 0 && i < R.length) { s += R[i]; n++; } return n ? s / n : 1; };
    let ref = 0, cnt = 0;
    for (let d = Math.round(lo * FPS); d <= Math.round(hi * FPS); d++) { ref += sm(RA, Math.round(ta * FPS) + d) + sm(RB, Math.round(tb * FPS) + d); cnt++; }
    ref = cnt ? ref / cnt : 1;
    let best = Infinity, bd = 0;
    for (let d = Math.round(lo * FPS); d <= Math.round(hi * FPS); d++) {
      const v = sm(RA, Math.round(ta * FPS) + d) + sm(RB, Math.round(tb * FPS) + d) + ref * 0.15 * Math.abs(d) / FPS;
      if (v < best) { best = v; bd = d; }
    }
    return bd / FPS;
  }

  /* ---------- key (pitch-class profile) ---------- */
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let j = 0; j < len / 2; j++) {
          const ar = re[i + j], ai = im[i + j], br = re[i + j + len / 2] * cr - im[i + j + len / 2] * ci, bi = re[i + j + len / 2] * ci + im[i + j + len / 2] * cr;
          re[i + j] = ar + br; im[i + j] = ai + bi; re[i + j + len / 2] = ar - br; im[i + j + len / 2] = ai - bi;
          const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
        }
      }
    }
  }
  function chroma(buf) {
    const x = mono(buf), sr = buf.sampleRate, k = Math.max(1, Math.round(sr / 11025)), fs = sr / k;
    const start = Math.min(Math.floor(15 * sr), Math.floor(x.length * 0.1)), end = Math.min(x.length, start + Math.floor(150 * sr));
    const N = 4096, out = new Float64Array(12), re = new Float64Array(N), im = new Float64Array(N);
    const bins = []; for (let b = 1; b < N / 2; b++) { const f = b * fs / N; if (f < 55 || f > 2000) continue; bins.push([b, ((Math.round(12 * Math.log2(f / 440)) + 69) % 12 + 12) % 12]); }
    for (let p = start; p + N * k <= end; p += N * k) {
      for (let i = 0; i < N; i++) { let s = 0; for (let j = 0; j < k; j++) s += x[p + i * k + j]; re[i] = s / k * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)); im[i] = 0; }
      fft(re, im);
      const frame = new Float64Array(12); for (const [b, pc] of bins) frame[pc] += Math.hypot(re[b], im[b]);
      let tot = 0; for (const v of frame) tot += v; if (tot > 1e-6) for (let c = 0; c < 12; c++) out[c] += frame[c] / tot;
    }
    let s = 0; for (const v of out) s += v; return Array.from(out, v => s ? v / s : 0);
  }
  function compareKey(ca, cb) {
    const corr = (a, b) => { const ma = a.reduce((s, v) => s + v, 0) / 12, mb = b.reduce((s, v) => s + v, 0) / 12; let s = 0, na = 0, nb = 0; for (let i = 0; i < 12; i++) { s += (a[i] - ma) * (b[i] - mb); na += (a[i] - ma) ** 2; nb += (b[i] - mb) ** 2; } return s / (Math.sqrt(na * nb) || 1e-9); };
    let best = -2, shift = 0; const at0 = corr(ca, cb);
    for (let s = 0; s < 12; s++) { const rb = cb.map((_, i) => cb[(i + s) % 12]); const c = corr(ca, rb); if (c > best) { best = c; shift = s; } }
    const semis = shift > 6 ? shift - 12 : shift;
    return { same: semis === 0 || best - at0 < 0.08, semitones: semis, score: best, at0 };
  }

  // Beat period from the onset envelope (autocorrelation, 0.3–1.2 s). Used to compare versions, not as an exact BPM.
  function beatPeriod(env) {
    const O = env.onset, n = O.length, from = Math.min(n - 1, Math.round(n * 0.08)), to = Math.min(n, from + 90 * FPS);
    if (to - from < 10 * FPS) return null;
    let m = 0; for (let i = from; i < to; i++) m += O[i]; m /= (to - from);
    const ac = L => { let s = 0; for (let i = from; i + L < to; i++) s += (O[i] - m) * (O[i + L] - m); return s / (to - from - L); };
    let best = -Infinity, bl = 0; const sc = {};
    for (let L = 30; L <= 120; L++) { sc[L] = ac(L); if (sc[L] > best) { best = sc[L]; bl = L; } }
    if (best <= 0) return null;
    // prefer the shorter period when its half is nearly as strong (avoid picking 2 beats)
    const half = Math.round(bl / 2); if (half >= 30 && sc[half] > 0.8 * best) bl = half;
    const y0 = ac(bl - 1), y1 = ac(bl), y2 = ac(bl + 1), den = y0 - 2 * y1 + y2; const frac = den < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (y0 - y2) / den)) : 0;
    let z = 0; for (let i = from; i < to; i++) z += (O[i] - m) ** 2; const conf = z ? Math.max(0, Math.min(1, best / (z / (to - from)))) : 0;
    return { period: (bl + frac) / FPS, bpm: 60 * FPS / (bl + frac), conf };
  }

  // More precise period: look for the peak near 4 and 8 beats and divide (8x finer resolution).
  function refinePeriod(env, period) {
    const O = env.onset, n = O.length, from = Math.min(n - 1, Math.round(n * 0.08)), to = Math.min(n, from + 150 * FPS);
    let m = 0; for (let i = from; i < to; i++) m += O[i]; m /= Math.max(1, to - from);
    const ac = L => { let s = 0; for (let i = from; i + L < to; i++) s += (O[i] - m) * (O[i + L] - m); return s; };
    let p = period * FPS;
    for (const mult of [4, 8, 16]) {
      const c = Math.round(p * mult), w = Math.max(2, Math.round(mult * 0.6)); let best = -Infinity, bl = c;
      for (let L = c - w; L <= c + w; L++) { const v = ac(L); if (v > best) { best = v; bl = L; } }
      const y0 = ac(bl - 1), y1 = ac(bl), y2 = ac(bl + 1), den = y0 - 2 * y1 + y2;
      const frac = den < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (y0 - y2) / den)) : 0;
      if (to - from > (bl + 1) * 3) p = (bl + frac) / mult;
    }
    return p / FPS;
  }
  // WSOLA time-stretch (keeps pitch). factor > 1 = longer/slower. Works per channel with a shared search on mono.
  function stretch(buf, factor, onProgress) {
    const sr = buf.sampleRate, ch = buf.numberOfChannels, inLen = buf.length;
    if (Math.abs(factor - 1) < 1e-4) return { channels: Array.from({ length: ch }, (_, c) => buf.getChannelData(c).slice()), sampleRate: sr };
    const N = Math.round(sr * 0.05) & ~1, Hs = N / 2, Ha = Hs / factor, tol = Math.round(sr * 0.012), D = 4;
    const win = new Float32Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
    const mono = mono_(buf), dm = new Float32Array(Math.ceil(inLen / D)); for (let i = 0; i < dm.length; i++) { let s = 0; for (let j = 0; j < D; j++) s += mono[i * D + j] || 0; dm[i] = s; }
    const outLen = Math.round(inLen * factor), out = Array.from({ length: ch }, () => new Float32Array(outLen + N)), norm = new Float32Array(outLen + N);
    const src = Array.from({ length: ch }, (_, c) => buf.getChannelData(c));
    let prev = 0, k = 0;
    for (let op = 0; op + N < outLen + N; op += Hs, k++) {
      const nominal = Math.round(k * Ha); let best = nominal;
      if (k > 0) {
        const target = prev + Hs, L = Math.floor(N / 2 / D), td = Math.floor(target / D);
        let bv = -Infinity, bd = 0;
        for (let d = -Math.floor(tol / D); d <= Math.floor(tol / D); d++) {
          const cd = Math.floor((nominal) / D) + d; if (cd < 0 || cd + L >= dm.length || td + L >= dm.length) continue;
          let s = 0; for (let i = 0; i < L; i++) s += dm[td + i] * dm[cd + i]; if (s > bv) { bv = s; bd = d; }
        }
        let cand = nominal + bd * D, bv2 = -Infinity, bp = cand;
        for (let d = -D; d <= D; d++) { const c = cand + d; if (c < 0 || c + N / 2 >= inLen || target + N / 2 >= inLen) continue; let s = 0; for (let i = 0; i < N / 2; i += 2) s += mono[target + i] * mono[c + i]; if (s > bv2) { bv2 = s; bp = c; } }
        best = Math.max(0, bp);
      }
      if (best + N > inLen) break;
      for (let c = 0; c < ch; c++) { const o = out[c], x = src[c]; for (let i = 0; i < N; i++) o[op + i] += x[best + i] * win[i]; }
      for (let i = 0; i < N; i++) norm[op + i] += win[i];
      prev = best;
      if (onProgress && (k & 255) === 0) onProgress(op / outLen);
    }
    for (let c = 0; c < ch; c++) { const o = out[c]; for (let i = 0; i < outLen; i++) o[i] = norm[i] > 1e-3 ? o[i] / norm[i] : 0; }
    return { channels: out.map(o => o.subarray(0, outLen)), sampleRate: sr };
  }
  function tempoMatch(a, b) {
    if (!a || !b) return null;
    const r = Math.max(a, b) / Math.min(a, b);
    return [1, 2].some(m => Math.abs(r / m - 1) < 0.02);
  }

  /* ---------- plan + render ---------- */
  // versions[v] = {marks:[0, t1, t2...] (section starts), duration, env}; picks[k] = version index.
  // joins[sectionIndex] = {nudge, slip} manual tweaks. Returns runs + joins + missing marks.
  function plan(sections, versions, picks, joinsCfg, opts) {
    opts = opts || {}; joinsCfg = joinsCfg || {};
    const S = sections.length, runs = [], missing = [];
    for (let k = 0; k < S; k++) { const v = picks[k]; if (runs.length && runs[runs.length - 1].v === v) runs[runs.length - 1].k1 = k; else runs.push({ v, k0: k, k1: k }); }
    const joins = [];
    for (let r = 1; r < runs.length; r++) {
      const k = runs[r].k0, a = runs[r - 1].v, b = runs[r].v, A = versions[a], B = versions[b];
      const ta0 = A.marks[k], tb0 = B.marks[k];
      if (ta0 == null) missing.push({ v: a, k }); if (tb0 == null) missing.push({ v: b, k });
      if (ta0 == null || tb0 == null) continue;
      const cfg = joinsCfg[sections[k].id] || {};
      let lag = 0, al = null;
      if (A.env && B.env && opts.align !== false) { al = alignLag(A.env, B.env, ta0, tb0, { maxLag: opts.maxLag || 0.25 }); lag = al.lag; }
      const tb1 = tb0 + lag + (cfg.slip || 0);
      const delta = (A.env && B.env && opts.quiet !== false) ? quietOffset(A.env, B.env, ta0, tb1) : 0;
      const n = cfg.nudge || 0;
      joins.push({ k, a, b, ta: ta0 + delta + n, tb: tb1 + delta + n, lag, aligned: !!(al && al.ok), alignScore: al ? al.score : 0, delta });
    }
    if (missing.length) return { ok: false, missing, runs, joins: [] };
    const segs = []; let ji = 0;
    for (let r = 0; r < runs.length; r++) {
      const from = r === 0 ? 0 : joins[ji - 1].tb, to = r === runs.length - 1 ? versions[runs[r].v].duration : joins[ji].ta;
      if (r < runs.length - 1) ji++;
      segs.push({ v: runs[r].v, k0: runs[r].k0, k1: runs[r].k1, from, to });
    }
    const bad = segs.filter(s => s.to - s.from < 0.2);
    if (bad.length) return { ok: false, overlap: bad, runs, joins, segs };
    let t = 0; segs.forEach(s => { s.outStart = t; t += s.to - s.from; });
    joins.forEach((j, i) => { j.out = segs[i + 1].outStart; });
    return { ok: true, runs, joins, segs, duration: t };
  }
  function gainsFor(versions, picks) {
    const levels = versions.map(v => v.env ? activeRms(v.env) : 0);
    const count = versions.map((_, i) => picks.filter(p => p === i).length);
    let ref = 0, refN = -1; count.forEach((c, i) => { if (c > refN && levels[i] > 0) { refN = c; ref = levels[i]; } });
    return levels.map(l => l > 0 && ref > 0 ? Math.max(0.5, Math.min(2, ref / l)) : 1);
  }
  // Equal-power crossfade of `fade` seconds centred on every join.
  function render(p, buffers, gains, fade) {
    const sr = buffers[p.segs[0].v].sampleRate, ch = Math.max(...p.segs.map(s => buffers[s.v].numberOfChannels));
    const F = Math.max(0.005, fade || 0.08), half = F / 2, total = Math.ceil(p.duration * sr);
    const out = Array.from({ length: ch }, () => new Float32Array(total));
    p.segs.forEach((s, i) => {
      const buf = buffers[s.v], g = gains ? gains[s.v] : 1, first = i === 0, last = i === p.segs.length - 1;
      const src0 = Math.max(0, s.from - (first ? 0 : half)), src1 = Math.min(buf.length / sr, s.to + (last ? 0 : half));
      const o0 = Math.round((s.outStart + (src0 - s.from)) * sr), n = Math.round((src1 - src0) * sr), i0 = Math.round(src0 * sr);
      for (let c = 0; c < ch; c++) {
        const d = buf.getChannelData(Math.min(c, buf.numberOfChannels - 1)), o = out[c];
        for (let j = 0; j < n; j++) {
          const op = o0 + j; if (op < 0 || op >= total) continue;
          const t = src0 + j / sr; let w = g;
          if (!first && t < s.from + half) { const u = Math.max(0, Math.min(1, (t - (s.from - half)) / F)); w *= Math.sin(u * Math.PI / 2); }
          if (!last && t > s.to - half) { const u = Math.max(0, Math.min(1, (t - (s.to - half)) / F)); w *= Math.cos(u * Math.PI / 2); }
          o[op] += d[i0 + j] * w;
        }
      }
    });
    let peak = 0; for (const o of out) for (const v of o) { const a = Math.abs(v); if (a > peak) peak = a; }
    if (peak > 0.989) { const k = 0.989 / peak; for (const o of out) for (let i = 0; i < o.length; i++) o[i] *= k; }
    return { channels: out, sampleRate: sr, peakReduced: peak > 0.989 };
  }
  // A new boundary inside section k at line j: estimate its time in a version from line counts.
  function estimateSplit(marks, k, j, nLines, duration) {
    const s = marks[k], e = marks[k + 1] != null ? marks[k + 1] : duration;
    if (s == null || e == null) return null;
    return s + (e - s) * (j / Math.max(1, nLines));
  }
  return Object.freeze({ refinePeriod, stretch, beatPeriod, FPS, hebLabel, parseSections, envelope, activeRms, alignLag, quietOffset, chroma, compareKey, tempoMatch, plan, gainsFor, render, estimateSplit, mono });
});
