/* gxr master — 8-band EQ -> 3-band multiband compressor -> limiter
   Pure Web Audio. Same chain is built for live preview (AudioContext)
   and for export (OfflineAudioContext), so what you hear is what you get. */
(() => {
'use strict';

/* ---------- config: edit these ---------- */
const LINKS = {
  website: 'https://samigxrrero.com',
  websiteLabel: 'samigxrrero.com',
  apps: 'https://samigxrrero.com/apps',
  instagram: 'https://instagram.com/samigxrrero',
  appStore: 'https://samigxrrero.com/apps/gxr-master' // swap for the App Store link once it's live
};

/* ---------- state ---------- */
const EQ_DEF = [
  { type: 'lc', f: 30,    g: 0, q: 0.71, on: false },
  { type: 'ls', f: 90,    g: 0, q: 0.71, on: true },
  { type: 'pk', f: 220,   g: 0, q: 1.0,  on: true },
  { type: 'pk', f: 500,   g: 0, q: 1.0,  on: true },
  { type: 'pk', f: 1200,  g: 0, q: 1.0,  on: true },
  { type: 'pk', f: 3200,  g: 0, q: 1.0,  on: true },
  { type: 'hs', f: 9000,  g: 0, q: 0.71, on: true },
  { type: 'hc', f: 19000, g: 0, q: 0.71, on: false },
];
const S = {
  eq:  { on: true, bands: EQ_DEF.map(b => ({ ...b })) },
  mb:  { on: true, x1: 180, x2: 2800, ratio: 2.5, attack: 10, release: 150,
         bands: [{ thr: -18, gain: 0 }, { thr: -18, gain: 0 }, { thr: -18, gain: 0 }] },
  lim: { on: true, gain: 0, ceil: -0.3, release: 60 },
  all: true, bits: 24, fmt: 'wav', sel: 0, panel: 'eq', loop: false,
};

/* ---------- helpers ---------- */
const $ = s => document.querySelector(s);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const db2a = d => Math.pow(10, d / 20);
const a2db = a => 20 * Math.log10(Math.max(a, 1e-9));
const fmtHz = f => f >= 1000 ? (f / 1000).toFixed(f >= 10000 ? 1 : 2).replace(/\.?0+$/, '') + 'k' : Math.round(f) + '';
const fmtHzU = f => f >= 1000 ? (f / 1000).toFixed(1).replace(/\.0$/, '') + ' kHz' : Math.round(f) + ' Hz';
const fmtDb = d => (d > 0 ? '+' : '') + d.toFixed(1);
const fmtT = s => { s = Math.max(0, s | 0); return (s / 60 | 0) + ':' + String(s % 60).padStart(2, '0'); };
const BIQ = { lc: 'highpass', ls: 'lowshelf', pk: 'peaking', nt: 'notch', hs: 'highshelf', hc: 'lowpass' };
const HAS_GAIN = { ls: 1, pk: 1, hs: 1 };
const HAS_Q = { lc: 1, pk: 1, nt: 1, hc: 1 };

let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 1800); }
function glitch() { document.body.classList.remove('glitching'); void document.body.offsetWidth; document.body.classList.add('glitching'); }

/* =========================================================
   DSP CHAIN
   ========================================================= */
function bypassBlock(ctx) {
  const input = ctx.createGain(), output = ctx.createGain(), wet = ctx.createGain(), dry = ctx.createGain();
  input.connect(dry); dry.connect(output); wet.connect(output);
  return { input, output, wet, dry };
}

function setFilter(bq, b, set) {
  if (!b.on) { bq.type = 'peaking'; set(bq.gain, 0); set(bq.frequency, b.f); return; }
  bq.type = BIQ[b.type];
  set(bq.frequency, b.f);
  if (b.type === 'lc' || b.type === 'hc') set(bq.Q, 20 * Math.log10(b.q)); // Web Audio LP/HP Q is in dB
  else set(bq.Q, b.q);
  set(bq.gain, HAS_GAIN[b.type] ? b.g : 0);
}

function buildChain(ctx) {
  const c = { ctx };
  c.input = ctx.createGain();

  // --- EQ ---
  c.eq = bypassBlock(ctx);
  c.eqF = S.eq.bands.map(() => ctx.createBiquadFilter());
  let prev = c.eq.input;
  c.eqF.forEach(f => { prev.connect(f); prev = f; });
  prev.connect(c.eq.wet);
  c.input.connect(c.eq.input);

  // --- Multiband (Linkwitz-Riley 4th order crossovers, phase-compensated) ---
  c.mb = bypassBlock(ctx);
  const bq = (type) => { const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = 0; return f; }; // Q=0dB ~ ... set later
  c.xo = { lp1: [bq('lowpass'), bq('lowpass')], hp1: [bq('highpass'), bq('highpass')],
           ap2: ctx.createBiquadFilter(), lp2: [bq('lowpass'), bq('lowpass')], hp2: [bq('highpass'), bq('highpass')] };
  c.xo.ap2.type = 'allpass';
  const chainN = (src, arr) => { arr.forEach(n => { src.connect(n); src = n; }); return src; };
  c.comp = [0, 1, 2].map(() => ctx.createDynamicsCompressor());
  c.mk = [0, 1, 2].map(() => ctx.createGain());
  const sum = ctx.createGain();
  // low: LP(x1) -> AP(x2) so its phase matches the mid/high split
  chainN(c.mb.input, [...c.xo.lp1, c.xo.ap2, c.comp[0], c.mk[0]]).connect(sum);
  const hiPart = chainN(c.mb.input, c.xo.hp1);
  chainN(hiPart, [...c.xo.lp2, c.comp[1], c.mk[1]]).connect(sum);
  chainN(hiPart, [...c.xo.hp2, c.comp[2], c.mk[2]]).connect(sum);
  sum.connect(c.mb.wet);
  c.eq.output.connect(c.mb.input);

  // --- Limiter: drive -> fast comp at ceiling -> hard safety clip at ceiling ---
  c.lim = bypassBlock(ctx);
  c.drive = ctx.createGain();
  c.lc = ctx.createDynamicsCompressor();
  c.pre = ctx.createGain(); c.post = ctx.createGain();
  c.clip = ctx.createWaveShaper();
  const N = 4097, curve = new Float32Array(N);
  for (let i = 0; i < N; i++) curve[i] = (i / (N - 1)) * 2 - 1; // identity, clamps beyond ±1
  c.clip.curve = curve; c.clip.oversample = 'none'; // 'none' keeps the ceiling exact (oversampling filters overshoot)
  chainN(c.lim.input, [c.drive, c.lc, c.pre, c.clip, c.post]).connect(c.lim.wet);
  c.mb.output.connect(c.lim.input);

  c.output = c.lim.output;
  apply(c, true);
  return c;
}

function apply(c, immediate) {
  const ctx = c.ctx, t = ctx.currentTime;
  const set = (p, v) => { if (immediate) p.value = v; else p.setTargetAtTime(v, t, 0.012); };
  const byp = (blk, on) => { on = on && S.all; set(blk.wet.gain, on ? 1 : 0); set(blk.dry.gain, on ? 0 : 1); };

  byp(c.eq, S.eq.on);
  S.eq.bands.forEach((b, i) => setFilter(c.eqF[i], b, set));

  const m = S.mb;
  byp(c.mb, m.on);
  const BW = 20 * Math.log10(Math.SQRT1_2); // Butterworth Q in dB for LP/HP
  c.xo.lp1.concat(c.xo.hp1).forEach(f => { set(f.frequency, m.x1); set(f.Q, BW); });
  c.xo.lp2.concat(c.xo.hp2).forEach(f => { set(f.frequency, m.x2); set(f.Q, BW); });
  set(c.xo.ap2.frequency, m.x2); set(c.xo.ap2.Q, Math.SQRT1_2);
  c.comp.forEach((cp, i) => {
    set(cp.threshold, m.bands[i].thr); set(cp.ratio, m.ratio); set(cp.knee, 6);
    set(cp.attack, m.attack / 1000); set(cp.release, m.release / 1000);
    set(c.mk[i].gain, db2a(m.bands[i].gain));
  });

  const L = S.lim;
  byp(c.lim, L.on);
  set(c.drive.gain, db2a(L.gain));
  set(c.lc.threshold, L.ceil - 0.5); set(c.lc.ratio, 20); set(c.lc.knee, 0);
  set(c.lc.attack, 0.001); set(c.lc.release, L.release / 1000);
  set(c.pre.gain, 1 / db2a(L.ceil)); set(c.post.gain, db2a(L.ceil));
}

/* =========================================================
   AUDIO ENGINE (live)
   ========================================================= */
let ctx, chain, eqTap, inTap, outTap, limTap, bandTaps = [], tracks = [], cur = -1, buffer = null, src = null, startAt = 0, offset = 0, playing = false, fileName = 'master';

function ensureCtx() {
  if (ctx) return;
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {} // iOS: ignore mute switch
  ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' });
  chain = buildChain(ctx);
  eqTap = ctx.createAnalyser(); eqTap.fftSize = 4096; eqTap.smoothingTimeConstant = 0.82;
  outTap = ctx.createAnalyser(); outTap.fftSize = 2048;
  chain.eq.output.connect(eqTap);
  inTap = ctx.createAnalyser(); inTap.fftSize = 4096; inTap.smoothingTimeConstant = 0.82; chain.eq.input.connect(inTap);
  const tap = n => { const a = ctx.createAnalyser(); a.fftSize = 1024; n.connect(a); return a; };
  bandTaps = [chain.xo.ap2, chain.xo.lp2[1], chain.xo.hp2[1]].map(tap);
  limTap = tap(chain.drive);
  chain.output.connect(outTap);
  chain.output.connect(ctx.destination);
}
let applyQ = false;
function update() { if (chain && !applyQ) { applyQ = true; requestAnimationFrame(() => { applyQ = false; apply(chain, false); }); } drawEQ(); }

function pos() { if (!buffer) return 0; let p = playing ? ctx.currentTime - startAt : offset; if (S.loop) p %= buffer.duration; return Math.min(p, buffer.duration); }
function play() {
  if (!buffer) return;
  ensureCtx(); ctx.resume();
  if (offset >= buffer.duration - 0.01) offset = 0;
  src = ctx.createBufferSource(); src.buffer = buffer; src.loop = S.loop;
  src.connect(chain.input);
  const me = src;
  src.onended = () => { if (src === me && playing) { playing = false; offset = 0; uiPlay(); } };
  src.start(0, offset); startAt = ctx.currentTime - offset; playing = true; uiPlay();
}
function stop(keep = true) { if (src) { const s = src; src = null; try { s.stop(); } catch (e) {} } if (keep) offset = pos(); playing = false; uiPlay(); }
function seek(t) { const was = playing; if (was) stop(false); offset = clamp(t, 0, buffer ? buffer.duration : 0); if (was) play(); }
function uiPlay() { $('#playBtn').classList.toggle('playing', playing); }

async function loadFiles(list) {
  const files = [...(list || [])]; if (!files.length) return;
  ensureCtx();
  let first = -1;
  for (const file of files) {
    try {
      const ab = await file.arrayBuffer();
      const buf = await new Promise((res, rej) => ctx.decodeAudioData(ab, res, rej));
      tracks.push({ name: file.name, buffer: buf });
      if (first < 0) first = tracks.length - 1;
    } catch (e) { console.error(e); toast("can't read " + file.name); }
  }
  if (first >= 0) selectTrack(first);
}
function selectTrack(i) {
  const t = tracks[i]; if (!t) return;
  const was = playing; stop(false);
  cur = i; buffer = t.buffer; offset = 0;
  fileName = t.name.replace(/\.[^.]+$/, '');
  const fb = $('#fileName'); fb.textContent = t.name; fb.classList.remove('dim'); fb.classList.toggle('many', tracks.length > 1);
  $('#playBtn').disabled = false; $('#exportBtn').disabled = false;
  renderTracks(); buildPeaks(); glitch();
  if (was) play();
}
function renderTracks() {
  const el = $('#tracks'); el.innerHTML = '';
  tracks.forEach((t, i) => {
    const b = document.createElement('button'); b.textContent = t.name; b.classList.toggle('cur', i === cur);
    b.onclick = () => { el.classList.remove('open'); if (i !== cur) selectTrack(i); };
    el.appendChild(b);
  });
}

/* =========================================================
   EXPORT
   ========================================================= */
async function exportWav(base) {
  if (!buffer) return;
  base = base || `${fileName}_master`;
  stop(); $('#busy').classList.add('show');
  try {
    const mp3 = S.fmt === 'mp3';
    if (mp3) await loadLame();
    // mp3 needs 32 / 44.1 / 48 kHz; anything else is rendered (resampled) at 44.1 kHz
    let sr = buffer.sampleRate; if (mp3 && ![32000, 44100, 48000].includes(sr)) sr = 44100;
    const len = Math.ceil(buffer.duration * sr) + Math.round(sr * 0.02);
    const off = new OfflineAudioContext(buffer.numberOfChannels, len, sr);
    const c = buildChain(off); // same settings + bypass states you're hearing
    const s = off.createBufferSource(); s.buffer = buffer; s.connect(c.input); c.output.connect(off.destination); s.start();
    const out = await off.startRendering();
    if (mp3) await deliver(await encodeMp3(out), `${base}.mp3`);
    else await deliver(encodeWav(out, S.bits), `${base}.wav`);
  } catch (e) { console.error(e); toast('export failed'); }
  $('#busy').classList.remove('show');
}

function encodeWav(buf, bits) {
  const ch = buf.numberOfChannels, sr = buf.sampleRate, n = buf.length, bps = bits / 8;
  const data = n * ch * bps, ab = new ArrayBuffer(44 + data), v = new DataView(ab);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + data, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true); v.setUint32(24, sr, true);
  v.setUint32(28, sr * ch * bps, true); v.setUint16(32, ch * bps, true); v.setUint16(34, bits, true);
  w(36, 'data'); v.setUint32(40, data, true);
  const chs = []; for (let c = 0; c < ch; c++) chs.push(buf.getChannelData(c));
  let o = 44;
  if (bits === 16) {
    for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) {
      const d = (Math.random() - Math.random()) / 32768; // TPDF dither
      v.setInt16(o, clamp(Math.round((chs[c][i] + d) * 32767), -32768, 32767), true); o += 2;
    }
  } else {
    for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) {
      const x = clamp(Math.round(chs[c][i] * 8388607), -8388608, 8388607);
      v.setUint8(o, x & 255); v.setUint8(o + 1, (x >> 8) & 255); v.setUint8(o + 2, (x >> 16) & 255); o += 3;
    }
  }
  return new Blob([ab], { type: 'audio/wav' });
}

// export sheet: rename the file, then render + save
const cleanName = v => v.replace(/\.(wav|mp3)$/i, '').replace(/[\/\\:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
function exportSheet() {
  if (!buffer) return;
  let el = $('#exportSheet');
  if (!el) {
    el = document.createElement('div'); el.id = 'exportSheet'; el.className = 'sheet';
    el.innerHTML = `<div class="sheet-card plate" data-label="EXPORT"><label class="ex-name"><input id="exName" class="mono" type="text" spellcheck="false" autocomplete="off" autocapitalize="off" enterkeyhint="done"><span class="mono" id="exExt"></span></label><div class="mono ex-info" id="exInfo"></div><div class="ex-row"><button class="sheet-close mono" id="exCancel">CANCEL</button><button class="sheet-close ex-go mono" id="exGo">EXPORT</button></div></div>`;
    document.body.appendChild(el);
    const close = () => { el.classList.remove('open'); $('#exName').blur(); };
    const go = () => { const n = cleanName($('#exName').value) || `${fileName}_master`; close(); exportWav(n); };
    el.addEventListener('pointerdown', e => { if (e.target === el) close(); });
    $('#exCancel').onclick = close; $('#exGo').onclick = go;
    $('#exName').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go(); } else if (e.key === 'Escape') close(); });
  }
  const mp3 = S.fmt === 'mp3';
  $('#exName').value = `${fileName}_master`;
  $('#exExt').textContent = mp3 ? '.mp3' : '.wav';
  $('#exInfo').textContent = mp3 ? 'mp3 · 320 kbps' : `wav · ${S.bits} bit · ${(buffer.sampleRate / 1000).toFixed(1).replace('.0', '')} khz`;
  requestAnimationFrame(() => { el.classList.add('open'); const i = $('#exName'); i.focus(); i.select(); });
}

// MP3: LAME (lamejs, LGPL, vendor/lamejs.js), 320 kbps CBR, encoded on-device
function loadLame() {
  if (window.lamejs) return Promise.resolve();
  return new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = 'vendor/lamejs.js'; sc.onload = res; sc.onerror = () => rej(new Error('mp3 encoder missing')); document.head.appendChild(sc); });
}
async function encodeMp3(buf) {
  const ch = Math.min(2, buf.numberOfChannels), n = buf.length, enc = new lamejs.Mp3Encoder(ch, buf.sampleRate, 320);
  const toI16 = f => { const o = new Int16Array(f.length); for (let i = 0; i < f.length; i++) o[i] = clamp(Math.round((f[i] + (Math.random() - Math.random()) / 32768) * 32767), -32768, 32767); return o; };
  const L = toI16(buf.getChannelData(0)), R = ch > 1 ? toI16(buf.getChannelData(1)) : null;
  const parts = [], F = 1152;
  for (let i = 0; i < n; i += F) {
    const d = R ? enc.encodeBuffer(L.subarray(i, i + F), R.subarray(i, i + F)) : enc.encodeBuffer(L.subarray(i, i + F));
    if (d.length) parts.push(new Uint8Array(d));
    if (i % (F * 400) === 0) await new Promise(r => setTimeout(r)); // keep the ui alive
  }
  const end = enc.flush(); if (end.length) parts.push(new Uint8Array(end));
  return new Blob(parts, { type: 'audio/mpeg' });
}

// Inside the iOS app (Capacitor) use native Filesystem + Share sheet; in a browser fall back to Web Share / download.
const Native = () => {
  const C = window.Capacitor;
  if (!C || !C.isNativePlatform || !C.isNativePlatform()) return null;
  const get = n => (C.Plugins && C.Plugins[n]) || (C.registerPlugin && C.registerPlugin(n));
  return { Filesystem: get('Filesystem'), Share: get('Share') };
};

async function deliver(blob, name) {
  const P = Native();
  if (P && P.Filesystem && P.Share) {
    // write in chunks to keep the native bridge happy with big files
    const bytes = new Uint8Array(await blob.arrayBuffer()), CH = 3 * 1024 * 1024;
    for (let i = 0; i < bytes.length; i += CH) {
      const b64 = b64of(bytes.subarray(i, i + CH));
      const opts = { path: name, data: b64, directory: 'DOCUMENTS' }; // shows in Files › On My iPhone › gxr master
      if (i === 0) await P.Filesystem.writeFile(opts); else await P.Filesystem.appendFile(opts);
    }
    toast('saved to files');
    const { uri } = await P.Filesystem.getUri({ path: name, directory: 'DOCUMENTS' });
    try { await P.Share.share({ title: name, files: [uri] }); } catch (e) {} // sheet: Save to Files, AirDrop, etc.
    return;
  }
  const file = new File([blob], name, { type: blob.type || 'audio/wav' });
  if (navigator.canShare && navigator.canShare({ files: [file] }) && matchMedia('(pointer:coarse)').matches) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  if (window.claude && window.claude.use && window.top !== window) { toast('export works in the app / local preview'); return; } // claude.ai preview can't save .wav
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('saved ' + name);
}
function b64of(u8) { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }

// share sheet: Instagram, socials, messages, copy link, plus the phone's own share sheet
const SHARE_TEXT = 'GXR MASTER: master your tracks on iPhone. 8-band EQ, multiband, limiter.';
const SHARE_ICONS = {
  ig: '<rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.3" cy="6.7" r=".9" class="fill"/>',
  x: '<path d="M4 4l16 16M20 4L4 20"/>',
  th: '<path d="M16.5 11.2c-.6-3-4.8-3.6-6.4-1.2-1.4 2.2.2 5.2 3 4.8 3.4-.5 3.7-5.6.4-6.8M12 21a9 9 0 1 1 8.4-12"/>',
  fb: '<path d="M14 21v-8h3l.5-3.5H14V7.6c0-1 .4-1.6 1.7-1.6h1.9V3.1A23 23 0 0 0 15 3c-2.6 0-4.4 1.6-4.4 4.5v2H7.7V13h2.9v8"/>',
  wa: '<path d="M4 20l1.3-4A8.5 8.5 0 1 1 8.3 19z"/><path d="M9 9c0 3 3 6 6 6l1-1.5-2-1-1 .8c-1-.5-1.8-1.3-2.3-2.3l.8-1-1-2z" class="fill"/>',
  sms: '<path d="M4 5h16v11H9l-5 4z"/>',
  mail: '<rect x="3" y="5" width="18" height="14"/><path d="M3 6l9 7 9-7"/>',
  link: '<path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"/>',
  more: '<circle cx="6" cy="12" r="1.4" class="fill"/><circle cx="12" cy="12" r="1.4" class="fill"/><circle cx="18" cy="12" r="1.4" class="fill"/>',
};
function shareTargets() {
  const u = encodeURIComponent(LINKS.appStore), t = encodeURIComponent(SHARE_TEXT), tu = encodeURIComponent(SHARE_TEXT + ' ' + LINKS.appStore);
  return [
    { id: 'ig', label: 'Instagram', run: async () => { await copyLink(true); openExt('instagram://story-camera', 'https://instagram.com/'); toast('link copied, paste it in your story or bio'); } },
    { id: 'x', label: 'X', href: `https://x.com/intent/post?text=${t}&url=${u}` },
    { id: 'th', label: 'Threads', href: `https://www.threads.net/intent/post?text=${tu}` },
    { id: 'fb', label: 'Facebook', href: `https://www.facebook.com/sharer/sharer.php?u=${u}` },
    { id: 'wa', label: 'WhatsApp', href: `https://wa.me/?text=${tu}` },
    { id: 'sms', label: 'Messages', href: `sms:&body=${tu}` },
    { id: 'mail', label: 'Email', href: `mailto:?subject=${encodeURIComponent('GXR MASTER')}&body=${tu}` },
    { id: 'link', label: 'Copy link', run: () => copyLink() },
    { id: 'more', label: 'More', run: nativeShare, hide: () => !(Native() || navigator.share) },
  ];
}
async function copyLink(quiet) {
  try { await navigator.clipboard.writeText(LINKS.appStore); }
  catch (e) { const i = document.createElement('textarea'); i.value = LINKS.appStore; document.body.appendChild(i); i.select(); try { document.execCommand('copy'); } catch (_) {} i.remove(); }
  if (!quiet) toast('link copied');
}
function openExt(appUrl, webUrl) {
  // try the app first, fall back to the web if nothing opened
  const t = setTimeout(() => window.open(webUrl, '_blank'), 900);
  addEventListener('blur', () => clearTimeout(t), { once: true });
  location.href = appUrl;
}
async function nativeShare() {
  const data = { title: 'GXR MASTER', text: SHARE_TEXT, url: LINKS.appStore }, P = Native();
  try { if (P && P.Share) await P.Share.share(data); else if (navigator.share) await navigator.share(data); } catch (e) {}
}
function shareApp() {
  let el = $('#shareSheet');
  if (!el) {
    el = document.createElement('div'); el.id = 'shareSheet'; el.className = 'sheet';
    el.innerHTML = '<div class="sheet-card plate" data-label="SHARE GXR MASTER"><div class="share-grid"></div><button class="sheet-close mono">CLOSE</button></div>';
    const grid = el.querySelector('.share-grid');
    shareTargets().forEach(s => {
      if (s.hide && s.hide()) return;
      const b = document.createElement(s.href ? 'a' : 'button');
      b.className = 'share-btn';
      if (s.href) { b.href = s.href; b.target = '_blank'; b.rel = 'noopener'; }
      b.innerHTML = `<svg viewBox="0 0 24 24">${SHARE_ICONS[s.id]}</svg><span></span>`;
      b.querySelector('span').textContent = s.label;
      b.addEventListener('click', e => { if (s.run) { e.preventDefault(); s.run(); } close(); });
      grid.appendChild(b);
    });
    const close = () => el.classList.remove('open');
    el.addEventListener('click', e => { if (e.target === el) close(); });
    el.querySelector('.sheet-close').onclick = close;
    document.body.appendChild(el);
  }
  requestAnimationFrame(() => el.classList.add('open'));
}

/* =========================================================
   UI: knobs + faders
   ========================================================= */
function knob(o) {
  // o: {label,min,max,log,get,set,fmt,def,big}
  const el = document.createElement('div'); el.className = 'knob';
  const TICKS = 25, A0 = 135, A1 = 405, RD = 27.5;
  let svg = '<svg viewBox="0 0 60 60">';
  for (let i = 0; i < TICKS; i++) { // dot scale, like a hardware panel
    const a = (A0 + (A1 - A0) * i / (TICKS - 1)) * Math.PI / 180, big = i % 6 === 0;
    svg += `<circle class="dot" cx="${(30 + RD * Math.cos(a)).toFixed(2)}" cy="${(30 + RD * Math.sin(a)).toFixed(2)}" r="${big ? 1.6 : 1.05}" stroke="none"/>`;
  }
  svg += '<circle cx="30" cy="31.2" r="21" fill="#000" stroke="none" opacity=".7"/>'; // drop shadow
  svg += '<circle cx="30" cy="30" r="21" fill="url(#kring)" stroke="#000" stroke-width="1"/>';
  let knurl = ''; for (let i = 0; i < 48; i++) { const a = i / 48 * Math.PI * 2; knurl += `M${(30 + 18.2 * Math.cos(a)).toFixed(2)} ${(30 + 18.2 * Math.sin(a)).toFixed(2)}L${(30 + 20.6 * Math.cos(a)).toFixed(2)} ${(30 + 20.6 * Math.sin(a)).toFixed(2)}`; }
  svg += `<g class="rot"><path d="${knurl}" stroke="#000" stroke-width=".9" opacity=".8"/><circle cx="30" cy="30" r="17" fill="url(#kcap)" stroke="#000" stroke-width=".8"/><line class="ptr" x1="30" y1="22" x2="30" y2="11.5" stroke-width="2.2" stroke-linecap="round"/></g>`;
  svg += '<circle cx="30" cy="30" r="16.5" fill="none" stroke="rgba(255,255,255,.07)" stroke-width=".8"/></svg>';
  el.innerHTML = svg + '<span class="v"></span><span class="l"></span>';
  el.querySelector('.l').textContent = o.label;
  const lines = [...el.querySelectorAll('.dot')], ptr = el.querySelector('.rot'), vEl = el.querySelector('.v');
  const toN = v => o.log ? Math.log(v / o.min) / Math.log(o.max / o.min) : (v - o.min) / (o.max - o.min);
  const fromN = n => o.log ? o.min * Math.pow(o.max / o.min, n) : o.min + n * (o.max - o.min);
  el.render = () => {
    const n = clamp(toN(o.get()), 0, 1), on = Math.round(n * (TICKS - 1));
    lines.forEach((l, i) => l.setAttribute('fill', i <= on ? '#f2f2f2' : '#333'));
    ptr.setAttribute('transform', `rotate(${-135 + n * 270} 30 30)`);
    vEl.textContent = o.fmt(o.get());
  };
  let y0, n0, lastTap = 0;
  el.addEventListener('pointerdown', e => {
    const now = Date.now();
    if (now - lastTap < 300 && o.def !== undefined) { o.set(o.def); el.render(); update(); lastTap = 0; return; }
    lastTap = now; y0 = e.clientY; n0 = toN(o.get()); el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', e => {
    if (!el.hasPointerCapture(e.pointerId)) return;
    const n = clamp(n0 + (y0 - e.clientY) / (e.shiftKey ? 600 : 160), 0, 1);
    o.set(fromN(n)); el.render(); update();
  });
  // mac: trackpad / mouse wheel turns the knob
  el.addEventListener('wheel', e => {
    e.preventDefault();
    const n = clamp(toN(o.get()) - e.deltaY / (e.shiftKey ? 2400 : 600), 0, 1);
    o.set(fromN(n)); el.render(); update();
  }, { passive: false });
  el.render();
  return el;
}

/* =========================================================
   UI: EQ
   ========================================================= */
const TYPE_ICON = {
  lc: 'M2 15C6 15 7 3 11 3h17',
  ls: 'M2 13h8c3 0 4-8 7-8h11',
  pk: 'M2 13h7c3 0 3-10 5-10s2 10 5 10h9',
  nt: 'M2 4h9c2 0 2 11 3 11s1-11 3-11h11',
  hs: 'M2 5h11c3 0 4 8 7 8h8',
  hc: 'M2 3h17c4 0 5 12 9 12',
};
const TYPES = Object.keys(TYPE_ICON);
const typeBtns = {}, bandBtns = [];
let eqKnobs = [];

function buildEQ() {
  const bs = $('#bandSel');
  S.eq.bands.forEach((b, i) => {
    const btn = document.createElement('button'); btn.textContent = i + 1;
    btn.onclick = () => { if (S.sel === i) b.on = !b.on; S.sel = i; refreshEQ(); update(); };
    bs.appendChild(btn); bandBtns.push(btn);
  });
  const ts = $('#typeSel');
  TYPES.forEach(t => {
    const btn = document.createElement('button');
    btn.innerHTML = `<svg viewBox="0 0 30 18"><path d="${TYPE_ICON[t]}"/></svg>`;
    btn.onclick = () => { const b = S.eq.bands[S.sel]; b.type = t; b.on = true; if (t === 'lc' || t === 'hc') b.q = Math.min(b.q, 2); refreshEQ(); update(); };
    ts.appendChild(btn); typeBtns[t] = btn;
  });
  $('#bandPwr').onclick = () => { const b = S.eq.bands[S.sel]; b.on = !b.on; refreshEQ(); update(); };
  const B = () => S.eq.bands[S.sel];
  eqKnobs = [
    knob({ label: 'hz', min: 20, max: 20000, log: true, get: () => B().f, set: v => B().f = v, fmt: fmtHz }),
    knob({ label: 'db', min: -18, max: 18, get: () => B().g, set: v => B().g = Math.round(v * 10) / 10, fmt: fmtDb, def: 0 }),
    knob({ label: 'q', min: 0.1, max: 18, log: true, get: () => B().q, set: v => B().q = v, fmt: v => v.toFixed(2), def: 0.71 }),
  ];
  eqKnobs.forEach(k => $('#eqKnobs').appendChild(k));
  graphEvents();
  refreshEQ();
}
function refreshEQ() {
  const b = S.eq.bands[S.sel];
  bandBtns.forEach((btn, i) => { btn.classList.toggle('on', S.eq.bands[i].on); btn.classList.toggle('sel', i === S.sel); });
  TYPES.forEach(t => typeBtns[t].classList.toggle('on', b.type === t));
  $('#bandPwr').classList.toggle('on', b.on);
  eqKnobs[1].classList.toggle('disabled', !HAS_GAIN[b.type]);
  eqKnobs[2].classList.toggle('disabled', !HAS_Q[b.type]);
  eqKnobs.forEach(k => k.render());
  drawEQ();
}

// display-only filters for the curve (no audio flows through them)
const dispCtx = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 128, 48000);
const dispF = S.eq.bands.map(() => dispCtx.createBiquadFilter());
const NP = 300, fArr = new Float32Array(NP), mag = new Float32Array(NP), ph = new Float32Array(NP);
for (let i = 0; i < NP; i++) fArr[i] = 20 * Math.pow(1000, i / (NP - 1));
const GMAX = 18;

const g = $('#eqGraph'); let gx, GW, GH, DPR = 1;
function sizeCanvas(cv) { DPR = window.devicePixelRatio || 1; const r = cv.getBoundingClientRect(); cv.width = Math.max(1, r.width * DPR); cv.height = Math.max(1, r.height * DPR); return [r.width, r.height]; }
function resizeGraph() { [GW, GH] = sizeCanvas(g); gx = g.getContext('2d'); gx.setTransform(DPR, 0, 0, DPR, 0, 0); drawEQ(); }
const fx = f => Math.log10(f / 20) / 3 * GW;
const xf = x => 20 * Math.pow(1000, clamp(x / GW, 0, 1));
const gy = d => GH / 2 - d / GMAX * (GH / 2 - 14);
const yg = y => (GH / 2 - y) / (GH / 2 - 14) * GMAX;
function nodeY(b) { return HAS_GAIN[b.type] && b.on ? gy(b.g) : GH / 2; }

let specData = null;
const specMem = {};
function specCurve(data, key) {
  const bins = data.length, sr = ctx.sampleRate, hz = sr / 2 / bins, STEP = 4, OCT = 1 / 12;
  const out = [], mem = specMem[key] || (specMem[key] = []);
  let k = 0;
  for (let x = 0; x <= GW; x += STEP, k++) {
    const f = xf(x), lo = Math.max(1, Math.floor(f * Math.pow(2, -OCT) / hz)), hi = Math.min(bins - 1, Math.ceil(f * Math.pow(2, OCT) / hz));
    let p = 0, n = 0;
    for (let i = lo; i <= hi; i++) { p += Math.pow(10, data[i] / 10); n++; } // average power, not dB, so peaks stay honest
    let d = 10 * Math.log10(p / Math.max(n, 1) + 1e-12) + 4.5 * Math.log2(f / 1000);
    const prev = mem[k] ?? d; d = d > prev ? prev + (d - prev) * 0.6 : prev + (d - prev) * 0.18; // fast rise, slow fall
    mem[k] = d; out.push([x, d]);
  }
  return out;
}
function smoothPath(c, p, cont) { // Catmull-Rom style smoothing through the points
  if (!p.length) return;
  cont ? c.lineTo(p[0][0], p[0][1]) : c.moveTo(p[0][0], p[0][1]);
  for (let i = 0; i < p.length - 1; i++) {
    const p0 = p[i - 1] || p[i], p1 = p[i], p2 = p[i + 1], p3 = p[i + 2] || p2;
    c.bezierCurveTo(p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]);
  }
}
function drawEQ() {
  if (!gx || S.panel !== 'eq') return;
  const set = (p, v) => p.value = v;
  gx.clearRect(0, 0, GW, GH);
  // grid
  gx.lineWidth = 1; gx.strokeStyle = '#161616'; gx.beginPath();
  [50, 100, 200, 500, 1000, 2000, 5000, 10000].forEach(f => { const x = Math.round(fx(f)) + .5; gx.moveTo(x, 0); gx.lineTo(x, GH); });
  [-12, -6, 6, 12].forEach(d => { const y = Math.round(gy(d)) + .5; gx.moveTo(0, y); gx.lineTo(GW, y); });
  gx.stroke();
  gx.strokeStyle = '#2c2c2c'; gx.beginPath(); gx.moveTo(0, Math.round(GH / 2) + .5); gx.lineTo(GW, Math.round(GH / 2) + .5); gx.stroke();
  gx.fillStyle = '#3a3a3a'; gx.font = `10px ${getComputedStyle(document.body).getPropertyValue('--mono')}`;
  [[100, '100'], [1000, '1k'], [10000, '10k']].forEach(([f, t]) => gx.fillText(t, fx(f) + 3, GH - 4));

  // spectrum: 1/12-octave smoothing (accurate but not blocky) + time smoothing, drawn as a smooth curve
  if (specData && playing) {
    const pts = specCurve(specData, 'post'), ipts = inSpec ? specCurve(inSpec, 'pre') : null;
    const toY = d => clamp(GH - (d + 90) / 80 * GH, 0, GH);
    gx.beginPath(); gx.moveTo(0, GH); smoothPath(gx, pts.map(([x, d]) => [x, toY(d)]), true);
    gx.lineTo(GW, GH); gx.closePath();
    const grd = gx.createLinearGradient(0, 0, 0, GH); grd.addColorStop(0, 'rgba(242,242,242,.16)'); grd.addColorStop(1, 'rgba(242,242,242,.02)');
    gx.fillStyle = grd; gx.fill();
    gx.beginPath(); smoothPath(gx, pts.map(([x, d]) => [x, toY(d)])); gx.strokeStyle = 'rgba(242,242,242,.35)'; gx.lineWidth = 1; gx.stroke();
    if (ipts) { gx.beginPath(); smoothPath(gx, ipts.map(([x, d]) => [x, toY(d)])); gx.strokeStyle = 'rgba(77,255,143,.35)'; gx.lineWidth = 1; gx.stroke(); }
  }

  // curve
  const total = new Float32Array(NP);
  S.eq.bands.forEach((b, i) => {
    setFilter(dispF[i], b, set);
    dispF[i].getFrequencyResponse(fArr, mag, ph);
    for (let k = 0; k < NP; k++) total[k] += a2db(mag[k]);
    if (i === S.sel && b.on) { // selected band shading
      gx.beginPath(); gx.moveTo(0, gy(0));
      for (let k = 0; k < NP; k++) gx.lineTo(fx(fArr[k]), gy(clamp(a2db(mag[k]), -GMAX * 1.5, GMAX * 1.5)));
      gx.lineTo(GW, gy(0)); gx.fillStyle = 'rgba(255,255,255,.08)'; gx.fill();
    }
  });
  gx.beginPath();
  for (let k = 0; k < NP; k++) { const x = fx(fArr[k]), y = gy(clamp(total[k], -GMAX * 1.6, GMAX * 1.6)); k ? gx.lineTo(x, y) : gx.moveTo(x, y); }
  gx.strokeStyle = S.eq.on ? '#f2f2f2' : '#555'; gx.lineWidth = 1.6; gx.stroke();

  // nodes
  gx.font = `11px ${getComputedStyle(document.body).getPropertyValue('--mono')}`; gx.textAlign = 'center'; gx.textBaseline = 'middle';
  S.eq.bands.forEach((b, i) => {
    const x = fx(b.f), y = nodeY(b), r = 10;
    gx.beginPath(); gx.arc(x, y, r, 0, Math.PI * 2);
    if (i === S.sel) { gx.fillStyle = b.on ? '#f2f2f2' : '#555'; gx.fill(); gx.fillStyle = '#000'; }
    else { gx.fillStyle = '#000'; gx.fill(); gx.strokeStyle = b.on ? '#f2f2f2' : '#444'; gx.lineWidth = 1.2; gx.stroke(); gx.fillStyle = b.on ? '#f2f2f2' : '#555'; }
    gx.fillText(String(i + 1), x, y + 1);
  });
  gx.textAlign = 'start'; gx.textBaseline = 'alphabetic';
}

function graphEvents() {
  let drag = null, lastTap = { t: 0, i: -1 };
  g.addEventListener('pointerdown', e => {
    const r = g.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    let best = -1, bd = 30 * 30;
    S.eq.bands.forEach((b, i) => { const d = (fx(b.f) - x) ** 2 + (nodeY(b) - y) ** 2; if (d < bd) { bd = d; best = i; } });
    if (best < 0) return;
    const now = Date.now();
    if (lastTap.i === best && now - lastTap.t < 300) { S.eq.bands[best].on = !S.eq.bands[best].on; lastTap.t = 0; refreshEQ(); update(); return; }
    lastTap = { t: now, i: best };
    S.sel = best; drag = { i: best, y0: y, q0: S.eq.bands[best].q }; g.setPointerCapture(e.pointerId); refreshEQ();
  });
  g.addEventListener('pointermove', e => {
    if (!drag || !g.hasPointerCapture(e.pointerId)) return;
    const r = g.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, b = S.eq.bands[drag.i];
    b.on = true;
    b.f = clamp(xf(x), 20, 20000);
    if (HAS_GAIN[b.type]) b.g = Math.round(clamp(yg(y), -GMAX, GMAX) * 10) / 10;
    else b.q = clamp(drag.q0 * Math.exp((drag.y0 - y) * 0.015), 0.1, 18);
    eqKnobs.forEach(k => k.render()); bandBtns[drag.i].classList.add('on'); $('#bandPwr').classList.add('on'); update();
  });
  const end = () => { drag = null; };
  g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
}

/* =========================================================
   UI: live scope with a draggable threshold line
   mirrored level "waveform" scrolls right->left, the part over the
   threshold lights up white, gain reduction is the line from the top
   ========================================================= */
const SC_RANGE = 48;
function makeScope(cv, o) {
  const s = { hist: [], W: 0, H: 0, x: null, drag: false };
  s.resize = () => { [s.W, s.H] = sizeCanvas(cv); s.x = cv.getContext('2d'); s.x.setTransform(DPR, 0, 0, DPR, 0, 0); };
  let acc = null, tick = 0;
  s.push = (lvl, gr) => { // original bar look; scrolls every 2nd frame (half the old speed) keeping the peak of each pair
    if (!acc) acc = [lvl, gr]; else { acc[0] = Math.max(acc[0], lvl); acc[1] = Math.min(acc[1], gr); }
    if (++tick % 2) return;
    s.hist.push(acc); acc = null; const max = Math.ceil((s.W || 400) / 3); while (s.hist.length > max) s.hist.shift();
  };
  const half = () => s.H / 2 - 6;
  const R = o.range || SC_RANGE, amp = d => clamp((d + R) / R, 0, 1) * half();
  s.draw = () => {
    const x = s.x, W = s.W, H = s.H, c = H / 2; if (!x || !W) return;
    x.clearRect(0, 0, W, H);
    x.fillStyle = '#1c1c1c'; x.fillRect(0, Math.round(c), W, 1);
    const t = amp(o.get()), n = s.hist.length, x0 = W - n * 3;
    for (let i = 0; i < n; i++) {
      const a = amp(s.hist[i][0]), xx = x0 + i * 3;
      x.fillStyle = '#3d3d3d'; x.fillRect(xx, c - Math.min(a, t), 2, 2 * Math.min(a, t));
      if (a > t) { x.fillStyle = '#f2f2f2'; x.fillRect(xx, c - a, 2, a - t); x.fillRect(xx, c + t, 2, a - t); }
    }
    // gain reduction trace
    x.beginPath(); let started = false;
    for (let i = 0; i < n; i++) { const yy = 2 + clamp(-s.hist[i][1] / 24, 0, 1) * half(), xx = x0 + i * 3; started ? x.lineTo(xx, yy) : (x.moveTo(xx, yy), started = true); }
    x.strokeStyle = '#f2f2f2'; x.lineWidth = 1; x.stroke();
    // threshold lines (mirrored)
    x.setLineDash(s.drag ? [] : [4, 3]); x.strokeStyle = s.drag ? '#f2f2f2' : '#8a8a8a'; x.lineWidth = s.drag ? 1.5 : 1;
    x.beginPath(); x.moveTo(0, Math.round(c - t) + .5); x.lineTo(W, Math.round(c - t) + .5); x.moveTo(0, Math.round(c + t) + .5); x.lineTo(W, Math.round(c + t) + .5); x.stroke(); x.setLineDash([]);
    // handle
    x.fillStyle = s.drag ? '#f2f2f2' : '#8a8a8a'; x.beginPath(); x.arc(W - 8, c - t, s.drag ? 5 : 4, 0, Math.PI * 2); x.fill();
  };
  const setY = e => {
    const r = cv.getBoundingClientRect(), dy = Math.abs(e.clientY - r.top - r.height / 2);
    o.set(Math.round(clamp(dy / (r.height / 2 - 6) * R - R, o.min, o.max) * 10) / 10);
    update(); o.after && o.after(); s.draw();
  };
  let lastTap = 0;
  cv.addEventListener('pointerdown', e => {
    const now = Date.now();
    if (now - lastTap < 300 && o.def !== undefined) { o.set(o.def); update(); o.after && o.after(); lastTap = 0; s.draw(); return; }
    lastTap = now; s.drag = true; cv.setPointerCapture(e.pointerId); setY(e);
  });
  cv.addEventListener('pointermove', e => { if (s.drag && cv.hasPointerCapture(e.pointerId)) setY(e); });
  const end = () => { s.drag = false; o.after && o.after(); s.draw(); };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
  return s;
}
let limScope, limKnobs = [], limLed = () => {};
const levelOf = (an, buf) => { an.getFloatTimeDomainData(buf); let p = 0; for (let i = 0; i < buf.length; i++) { const a = Math.abs(buf[i]); if (a > p) p = a; } return a2db(p); };

/* =========================================================
   UI: multiband + limiter
   ========================================================= */
const BAND_ICON = ['M2 12h6c4 0 6-9 20-9', 'M2 12c6 0 7-9 13-9s7 9 13 9', 'M2 3c14 0 16 9 20 9h6'];
const mbScopes = [], mbLeds = [];
const LED_DB = [20, 16, 10, 7, 5, 4, 3, 2, 1];
function ledLadder(el) {
  el.classList.add('leds'); el.innerHTML = '<span class="gr">GR</span>' + LED_DB.map(d => `<span><i></i>${d}</span>`).join('');
  const dots = [...el.querySelectorAll('i')];
  return gr => dots.forEach((d, i) => d.classList.toggle('lit', gr >= LED_DB[i]));
}
function buildMB() {
  const wrap = $('#mbBands');
  S.mb.bands.forEach((bd, i) => {
    const col = document.createElement('div'); col.className = 'mb-band';
    col.innerHTML = `<div class="head"><svg viewBox="0 0 30 14"><path d="${BAND_ICON[i]}"/></svg>${['LOW', 'MID', 'HIGH'][i]}</div><div class="ladder"></div><canvas class="mb-scope"></canvas><span class="mono thr"></span>`;
    mbLeds.push(ledLadder(col.querySelector('.ladder')));
    const val = col.querySelector('.thr');
    const show = () => val.textContent = bd.thr.toFixed(0) + ' db';
    mbScopes.push(makeScope(col.querySelector('canvas'), { min: -48, max: 0, def: -18, get: () => bd.thr, set: v => bd.thr = v, after: show }));
    col.appendChild(knob({ label: 'db', min: -12, max: 12, get: () => bd.gain, set: v => bd.gain = Math.round(v * 10) / 10, fmt: fmtDb, def: 0 }));
    show(); wrap.appendChild(col);
  });
  const m = S.mb, k = $('#mbKnobs');
  [
    knob({ label: 'low', min: 40, max: 1000, log: true, get: () => m.x1, set: v => m.x1 = Math.min(v, m.x2 / 1.5), fmt: fmtHzU, def: 180 }),
    knob({ label: 'high', min: 800, max: 12000, log: true, get: () => m.x2, set: v => m.x2 = Math.max(v, m.x1 * 1.5), fmt: fmtHzU, def: 2800 }),
    knob({ label: 'ratio', min: 1, max: 10, log: true, get: () => m.ratio, set: v => m.ratio = v, fmt: v => v.toFixed(1) + ':1', def: 2.5 }),
    knob({ label: 'atk', min: 0.5, max: 100, log: true, get: () => m.attack, set: v => m.attack = v, fmt: v => v.toFixed(v < 10 ? 1 : 0), def: 10 }),
    knob({ label: 'rel', min: 20, max: 1000, log: true, get: () => m.release, set: v => m.release = v, fmt: v => v.toFixed(0), def: 150 }),
  ].forEach(x => k.appendChild(x));
}
function buildLim() {
  const L = S.lim, k = $('#limKnobs');
  limLed = ledLadder($('#limGR'));
  const tag = () => $('#limTag').textContent = 'CEILING ' + L.ceil.toFixed(1);
  limScope = makeScope($('#limScope'), { range: 24, min: -12, max: 0, def: -0.3, get: () => L.ceil, set: v => L.ceil = v, after: () => { tag(); limKnobs.forEach(x => x.render()); } });
  tag();
  limKnobs = [
    knob({ label: 'gain', min: 0, max: 24, get: () => L.gain, set: v => L.gain = Math.round(v * 10) / 10, fmt: fmtDb, def: 0 }),
    knob({ label: 'ceiling', min: -12, max: 0, get: () => L.ceil, set: v => { L.ceil = Math.round(v * 10) / 10; tag(); }, fmt: v => v.toFixed(1), def: -0.3 }),
    knob({ label: 'release', min: 5, max: 500, log: true, get: () => L.release, set: v => L.release = v, fmt: v => v.toFixed(0), def: 60 }),
  ];
  limKnobs.forEach(x => k.appendChild(x));
}

/* =========================================================
   UI: chain strip, transport, waveform, meters
   ========================================================= */
function buildChainUI() {
  document.querySelectorAll('.slot').forEach(sl => {
    sl.querySelector('.slot-main').onclick = () => {
      S.panel = sl.dataset.p;
      document.querySelectorAll('.slot').forEach(x => x.classList.toggle('active', x === sl));
      document.querySelectorAll('.panel').forEach(p => p.classList.toggle('active', p.id === 'panel-' + S.panel));
      if (S.panel === 'eq') resizeGraph(); if (S.panel === 'lim') limScope.resize(); if (S.panel === 'mb') mbScopes.forEach(s => s.resize());
    };
  });
  document.querySelectorAll('.pwr[data-p]').forEach(btn => {
    btn.onclick = () => {
      const p = btn.dataset.p; S[p].on = !S[p].on;
      btn.classList.toggle('on', S[p].on);
      btn.closest('.slot').classList.toggle('off', !S[p].on);
      $('#panel-' + p).classList.toggle('bypassed', !S[p].on);
      update();
    };
  });
}

let peaks = null;
const wv = $('#wave'); let wx, WW, WH;
function resizeWave() { [WW, WH] = sizeCanvas(wv); wx = wv.getContext('2d'); wx.setTransform(DPR, 0, 0, DPR, 0, 0); buildPeaks(); }
function buildPeaks() {
  if (!buffer || !WW) { peaks = null; return; }
  const cols = Math.floor(WW / 2), step = Math.floor(buffer.length / cols), d0 = buffer.getChannelData(0), d1 = buffer.getChannelData(buffer.numberOfChannels > 1 ? 1 : 0);
  peaks = new Float32Array(cols);
  for (let c = 0; c < cols; c++) { let m = 0; const s = c * step; for (let j = 0; j < step; j += 16) { const v = Math.max(Math.abs(d0[s + j] || 0), Math.abs(d1[s + j] || 0)); if (v > m) m = v; } peaks[c] = m; }
}
function drawWave() {
  if (!wx) return;
  wx.clearRect(0, 0, WW, WH);
  if (!peaks) { wx.strokeStyle = '#222'; wx.beginPath(); wx.moveTo(0, WH / 2); wx.lineTo(WW, WH / 2); wx.stroke(); return; }
  const p = pos() / buffer.duration, px = p * WW;
  for (let c = 0; c < peaks.length; c++) {
    const x = c * 2, h = Math.max(1, peaks[c] * (WH - 8));
    wx.fillStyle = x < px ? '#f2f2f2' : '#3a3a3a';
    wx.fillRect(x, (WH - h) / 2, 1, h);
  }
  wx.fillStyle = '#f2f2f2'; wx.fillRect(Math.floor(px), 0, 1, WH);
}

function buildTransport() {
  $('#loadBtn').onclick = () => $('#fileIn').click();
  $('#fileIn').onchange = e => { loadFiles(e.target.files); e.target.value = ''; };
  $('#playBtn').onclick = () => playing ? stop() : play();
  $('#loopBtn').onclick = () => { S.loop = !S.loop; $('#loopBtn').classList.toggle('on', S.loop); if (src) { const p = pos(); src.loop = S.loop; if (playing) { stop(false); offset = p; play(); } } };
  $('#allPwr').onclick = () => { S.all = !S.all; $('#allPwr').classList.toggle('on', S.all); document.body.classList.toggle('all-off', !S.all); update(); toast(S.all ? 'chain on' : 'all bypassed'); };
  $('#fileName').onclick = () => { if (tracks.length > 1) $('#tracks').classList.toggle('open'); else $('#fileIn').click(); };
  wv.addEventListener('pointerdown', e => { if (!buffer) return; wv.setPointerCapture(e.pointerId); const r = wv.getBoundingClientRect(); seek((e.clientX - r.left) / r.width * buffer.duration); });
  wv.addEventListener('pointermove', e => { if (!buffer || !wv.hasPointerCapture(e.pointerId)) return; const r = wv.getBoundingClientRect(); offset = clamp((e.clientX - r.left) / r.width, 0, 1) * buffer.duration; if (playing) seek(offset); });
  document.querySelectorAll('#bitSel button').forEach(b => b.onclick = () => { S.fmt = b.dataset.b === 'mp3' ? 'mp3' : 'wav'; if (S.fmt === 'wav') S.bits = +b.dataset.b; $('#exportFmt').textContent = S.fmt === 'mp3' ? 'mp3 320' : 'wav'; document.querySelectorAll('#bitSel button').forEach(x => x.classList.toggle('on', x === b)); });
  $('#exportBtn').onclick = exportSheet;
  $('#shareBtn').onclick = shareApp;
  // keyboard (mac + hardware keyboards on iphone): space play/pause, arrows seek / switch track, L loop, B bypass all
  const typing = t => t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  addEventListener('keydown', e => {
    if (typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    if (k === ' ' || e.code === 'Space') {
      e.preventDefault();
      if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
      if (!e.repeat) { if (!buffer) $('#fileIn').click(); else if (playing) stop(); else play(); }
    } else if (!buffer) return;
    else if (k === 'ArrowLeft' || k === 'ArrowRight') { e.preventDefault(); seek(pos() + (k === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 15 : 5)); }
    else if ((k === 'ArrowUp' || k === 'ArrowDown') && tracks.length > 1) { e.preventDefault(); selectTrack((cur + (k === 'ArrowUp' ? -1 : 1) + tracks.length) % tracks.length); }
    else if (k === 'l' || k === 'L') $('#loopBtn').click();
    else if (k === 'b' || k === 'B') $('#allPwr').click();
    else if (k === 'Home' || k === '0') seek(0);
  });
  // stop a focused button from also firing on the space key-up
  addEventListener('keyup', e => { if ((e.key === ' ' || e.code === 'Space') && !typing(e.target)) e.preventDefault(); });
  // desktop drag & drop for previewing
  addEventListener('dragover', e => e.preventDefault());
  addEventListener('drop', e => { e.preventDefault(); loadFiles(e.dataTransfer.files); });
  // footer links
  $('#siteLink').href = LINKS.website; $('#siteLink').textContent = LINKS.websiteLabel; $('#igLink').href = LINKS.instagram; $('#appsLink').href = LINKS.apps;
  // footer font preview: add #forum or #mono to the URL
  const ff = { forum: '"Forum", serif', mono: 'var(--mono)' }[location.hash.slice(1)]; if (ff) document.documentElement.style.setProperty('--foot', ff);
}

let td = null, lvBuf = null, inSpec = null, peakHold = -90, holdT = 0;
function loop() {
  requestAnimationFrame(loop);
  drawWave();
  if (buffer) $('#time').textContent = fmtT(pos()) + ' / ' + fmtT(buffer.duration);
  if (!ctx) return;
  if (S.panel === 'eq' && playing) { if (!specData) { specData = new Float32Array(eqTap.frequencyBinCount); inSpec = new Float32Array(inTap.frequencyBinCount); } eqTap.getFloatFrequencyData(specData); inTap.getFloatFrequencyData(inSpec); drawEQ(); }
  // output meter
  if (!td) td = new Float32Array(outTap.fftSize);
  outTap.getFloatTimeDomainData(td);
  let pk = 0; for (let i = 0; i < td.length; i++) { const a = Math.abs(td[i]); if (a > pk) pk = a; }
  const d = a2db(pk), now = performance.now();
  if (d > peakHold || now - holdT > 1500) { peakHold = d; holdT = now; }
  const pct = v => clamp((v + 48) / 48, 0, 1) * 100 + '%';
  $('#outMeter i').style.width = pct(d); $('#outMeter b').style.left = pct(peakHold);
  $('#outPeak').textContent = peakHold < -89 ? '-inf' : peakHold.toFixed(1);
  // gain reduction
  if (!lvBuf) lvBuf = new Float32Array(1024);
  if (playing) {
    chain.comp.forEach((c, i) => mbScopes[i].push(levelOf(bandTaps[i], lvBuf), c.reduction));
    limScope.push(levelOf(limTap, lvBuf), chain.lc.reduction);
  }
  if (S.panel === 'mb') mbScopes.forEach(s => s.draw());
  const lr = chain.lc.reduction;
  limLed(-lr); chain.comp.forEach((c, i) => mbLeds[i](-c.reduction));
  $('#limGRv').textContent = (-lr).toFixed(1);
  if (S.panel === 'lim') limScope.draw();
}

window.__gx = { S, buildChain, encodeWav, loadFiles }; // handy for debugging in Safari Web Inspector

/* ---------- title: static, sized to sit beside the [+] box ---------- */
const tEl = $('#title');
function fitTitle() {
  tEl.style.fontSize = '46px';
  const avail = tEl.parentElement.clientWidth, w = tEl.scrollWidth;
  const room = avail * 0.9; if (w > room) tEl.style.fontSize = Math.floor(46 * room / w) + 'px';
}

/* ---------- boot ---------- */
document.querySelectorAll('.pwr').forEach(b => b.insertAdjacentHTML('beforeend', '<i class="led"></i>'));
buildChainUI(); buildEQ(); buildMB(); buildLim(); buildTransport();
const onResize = () => { fitTitle(); resizeGraph(); resizeWave(); limScope.resize(); mbScopes.forEach(s => s.resize()); };
addEventListener('resize', onResize);
document.fonts && document.fonts.ready.then(onResize);
onResize(); loop();
})();
