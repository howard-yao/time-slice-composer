// UI, state, preview and export. The algorithms live in align.js / slicer.js / projection.js.
import { DEFAULT_PROJ, homographyFromQuad, invert3, applyH, quadPx, isIdentityProj } from './projection.js';
import { toGray, buildPyramid, pairShift } from './align.js';
import { mul3, eccPrep, eccAlign, warpPerspective, clipConvex, inscribedRect, trackPoint, fitPoints, snapCorner } from './ecc.js';
import { buildLabels, cyclePos, cycleLength } from './slicer.js';
import { GifWriter } from './gif.js';
import { DEMO_W, DEMO_H, DEMO_FRAMES } from './demo-frames.js';
import { t, getLang, setLang, applyLang } from './i18n.js';

const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
const PREV_MAX = 960, ALIGN_MAX = 480, MAX_FRAMES = 255, STORE = 'time-slice-v2';
const view = $('#view'), vctx = view.getContext('2d'), ov = $('#ov'), octx = ov.getContext('2d');
const maskC = document.createElement('canvas'), mctx = maskC.getContext('2d', { willReadFrequently: true });
const scratch = document.createElement('canvas'), sctx = scratch.getContext('2d', { willReadFrequently: true });

let frames = [], refFrame = null, W0 = 0, H0 = 0, PW = 0, PH = 0, uidSeq = 0;
let crop = { x0: 0, y0: 0, x1: 1, y1: 1 }, aligned = [], OW = 0, OH = 0;
let maskEmpty = true, isDemo = false, demoTok = 0, undo = [], alignTok = 0, busy = false;

const st = {
  mode: 'rect', n: 12, cx: 0.5, cy: 0.3, ang: 0, feather: 0, rev: false,
  rows: 4, cols: 6, order: 'snake', seed: 1, edge: 'mirror',
  alignModel: 'similarity', tool: 'center', brush: 36, base: -1, showMask: false,
  animFps: 6, animDir: 'out', animLoop: 'pingpong', animSmooth: true,
  proj: { ...DEFAULT_PROJ },
};
try {
  const saved = JSON.parse(localStorage.getItem(STORE) || '{}');
  Object.assign(st, saved, { proj: { ...DEFAULT_PROJ, ...(saved.proj || {}) } });
} catch (e) { /* private mode etc. — ignore */ }
const persist = () => { try { localStorage.setItem(STORE, JSON.stringify(st)); } catch (e) { /* ignore */ } };
const status = (t) => { $('#status').textContent = t; };
const tick = () => new Promise((r) => setTimeout(r, 0));
const clamp01 = (v) => Math.min(1, Math.max(0, v));

/* ---------- Loading photos ---------- */
function sizePreview() {
  const k = Math.min(1, PREV_MAX / Math.max(W0, H0));
  PW = Math.round(W0 * k); PH = Math.round(H0 * k);
  maskC.width = PW; maskC.height = PH; maskEmpty = true; undo = [];
  dropFull(); setZoom(1);
}
function makeFrame(name, src, extra) {
  const prev = document.createElement('canvas');
  prev.width = PW; prev.height = PH;
  prev.getContext('2d').drawImage(src, 0, 0, PW, PH);
  const k = Math.min(1, ALIGN_MAX / Math.max(W0, H0)), w = Math.round(W0 * k), h = Math.round(H0 * k);
  scratch.width = w; scratch.height = h; sctx.drawImage(prev, 0, 0, w, h);
  return Object.assign({ name, on: true, prev, gray: toGray(sctx.getImageData(0, 0, w, h).data, w, h), pyr: null, ecc: null, pts: new Map(), uid: ++uidSeq, W: [1, 0, 0, 0, 1, 0, 0, 0, 1] }, extra);
}
async function addFiles(list) {
  const files = [...list].filter((f) => /^image\//.test(f.type) || /\.(jpe?g|png|webp|tiff?|heic)$/i.test(f.name));
  if (!files.length) return;
  if (isDemo || !frames.length) { demoTok++; frames = []; W0 = H0 = 0; isDemo = false; $('#demoNote').hidden = true; }
  let bad = 0;
  for (let i = 0; i < files.length; i++) {
    if (frames.length >= MAX_FRAMES) { status(t('At most {n} photos; the rest were skipped', { n: MAX_FRAMES })); break; }
    status(t('Loading {i}/{n}…', { i: i + 1, n: files.length }));
    let bmp;
    try { bmp = await createImageBitmap(files[i]); } catch (e) { bad++; continue; }
    if (!W0) { W0 = bmp.width; H0 = bmp.height; sizePreview(); }
    const f = makeFrame(files[i].name, bmp, { file: files[i], time: files[i].lastModified });
    if (!refFrame || !frames.length) refFrame = f;
    frames.push(f);
    if (bmp.close) bmp.close();
    await tick();
  }
  if (bad) status(t('{n} file(s) could not be decoded (HEIC? convert to JPEG)', { n: bad }));
  frames.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  st.n = Math.min(64, Math.max(2, frames.length));
  syncInputs();
  await runAlign();
}

/* ---------- Alignment ---------- */
const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const pyramidOf = (f) => f.pyr || (f.pyr = buildPyramid(f.gray));
const eccOf = (f) => f.ecc || (f.ecc = eccPrep(pyramidOf(f)));
// Each frame keeps W: a 3×3 warp from reference coords to its own coords (normalized 0..1).
// Neighbouring frames are aligned pairwise (lighting changes little between them) and chained.
const pairCache = new Map();
function pairWarp(a, b, model) {
  const key = `${a.uid}>${b.uid}:${model}`;
  if (pairCache.has(key)) return pairCache.get(key);
  const d = pairShift(pyramidOf(a), pyramidOf(b));
  let H = [1, 0, d.x, 0, 1, d.y, 0, 0, 1], fell = false;
  if (model !== 'shift') {
    const r = eccAlign(eccOf(a), eccOf(b), H, model);
    if (r.ok) H = r.H; else fell = true;
  }
  const out = { H, fell };
  pairCache.set(key, out);
  return out;
}
async function runAlign() {
  if (!frames.length) { relayout(); return; }
  const tok = ++alignTok, model = st.alignModel;
  if (!frames.includes(refFrame)) refFrame = frames[0];
  let fell = 0;
  if (model === 'off' || frames.length < 2) frames.forEach((f) => { f.W = I3.slice(); });
  else if (model === 'pts' || model === 'ptsh') alignFromPoints(model === 'ptsh' ? 'homography' : 'similarity');
  else {
    status(t('Aligning…'));
    let M = I3.slice();
    frames[0].W = M;
    for (let i = 1; i < frames.length; i++) {
      const r = pairWarp(frames[i - 1], frames[i], model);
      if (r.fell) fell++;
      M = mul3(r.H, M);
      frames[i].W = M;
      status(t('Aligning {i}/{n}…', { i, n: frames.length - 1 })); await tick(); if (tok !== alignTok) return;
    }
    const R = invert3(refFrame.W);
    frames.forEach((f) => { const W = mul3(f.W, R); f.W = W.map((v) => v / W[8]); });
    status(fell ? t('Aligned · {n} pair(s) kept shift only', { n: fell }) : '');
  }
  relayout();
}
const isShiftW = (W) => Math.abs(W[0] - 1) < 1e-9 && Math.abs(W[4] - 1) < 1e-9 && Math.abs(W[1]) < 1e-9 && Math.abs(W[3]) < 1e-9 && Math.abs(W[6]) < 1e-12 && Math.abs(W[7]) < 1e-12;
function computeCrop() {
  const act = frames.filter((f) => f.on);
  let c = { x0: 0, y0: 0, x1: 1, y1: 1 };
  if (act.every((f) => isShiftW(f.W))) {
    for (const f of act) {
      c.x0 = Math.max(c.x0, -f.W[2]); c.x1 = Math.min(c.x1, 1 - f.W[2]);
      c.y0 = Math.max(c.y0, -f.W[5]); c.y1 = Math.min(c.y1, 1 - f.W[5]);
    }
  } else {
    // the part of the reference frame that every active photo covers
    let poly = [[0, 0], [1, 0], [1, 1], [0, 1]];
    for (const f of act) {
      const Wi0 = invert3(f.W), Wi = Wi0 && Wi0.map((v) => v / Wi0[8]);
      const q = Wi && [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => applyH(Wi, u, v));
      if (!q || q.some((p) => !(p[2] > 0))) { poly = []; break; }
      poly = clipConvex(poly, q.map((p) => [p[0], p[1]]));
      if (poly.length < 3) break;
    }
    c = inscribedRect(poly) || { x0: 0, y0: 0, x1: 0, y1: 0 };
  }
  if (c.x1 - c.x0 < 0.3 || c.y1 - c.y0 < 0.3) { status(t('Alignment looks off. Try a simpler Align mode.')); c = { x0: 0, y0: 0, x1: 1, y1: 1 }; }
  crop = c;
}
/**
 * Draws a frame (source drawn at sw×sh, frame coords) into ctx (ow×oh, the crop of reference space) through its warp W.
 * C (optional) maps output px → reference coords; the default covers the whole crop.
 */
function drawWarped(ctx, src, sw, sh, W, ow, oh, C) {
  const { x0, y0, x1, y1 } = crop;
  C = C || [(x1 - x0) / ow, 0, x0, 0, (y1 - y0) / oh, y0, 0, 0, 1];
  const A0 = mul3(mul3([sw, 0, 0, 0, sh, 0, 0, 0, 1], W), C), A = A0.map((v) => v / A0[8]); // output px → source px
  ctx.clearRect(0, 0, ow, oh);
  if (Math.abs(A[6]) < 1e-12 && Math.abs(A[7]) < 1e-12) {
    const B = invert3(A);
    if (Math.abs(A[1]) < 1e-9 && Math.abs(A[3]) < 1e-9 && Math.abs(A[0] - 1) < 5e-3 && Math.abs(A[4] - 1) < 5e-3) {
      ctx.drawImage(src, Math.round(B[2]), Math.round(B[5]), sw, sh); // pure shift: keep pixels crisp
    } else {
      ctx.save(); ctx.setTransform(B[0], B[3], B[1], B[4], B[2], B[5]); ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(src, 0, 0, sw, sh); ctx.restore();
    }
    return;
  }
  // perspective: canvas can't draw it, so sample per pixel
  const tmp = document.createElement('canvas');
  tmp.width = sw; tmp.height = sh;
  const tc = tmp.getContext('2d', { willReadFrequently: true });
  tc.drawImage(src, 0, 0, sw, sh);
  ctx.putImageData(new ImageData(warpPerspective(tc.getImageData(0, 0, sw, sh).data, sw, sh, A, ow, oh), ow, oh), 0, 0);
}
function rebuildAligned() {
  const { x0, y0, x1, y1 } = crop;
  OW = Math.max(1, Math.round((x1 - x0) * PW)); OH = Math.max(1, Math.round((y1 - y0) * PH));
  view.width = ov.width = scratch.width = OW; view.height = ov.height = scratch.height = OH;
  aligned = frames.map((f) => {
    drawWarped(sctx, f.prev, PW, PH, f.W, OW, OH);
    return sctx.getImageData(0, 0, OW, OH).data;
  });
}
function relayout() {
  const has = frames.length > 0;
  $('#empty').hidden = has; $('#wrap').hidden = $('#zoombar').hidden = !has;
  if (has) { computeCrop(); rebuildAligned(); } else aligned = [];
  listFrames(); render();
}

/* ---------- Slice configuration ---------- */
function active() { const a = []; frames.forEach((f, i) => { if (f.on) a.push(i); }); return a; }
function baseIdx(act) { return st.base >= 0 && st.base < frames.length ? st.base : act[act.length - 1]; }
const forwardH = (w, h) => homographyFromQuad(quadPx(st.proj, w, h));
function labelConfig(w, h, M) {
  const act = active();
  return { ...st, act, Hi: invert3(forwardH(w, h)), M, base: baseIdx(act) };
}
function maskAt(w, h, r = { x0: 0, y0: 0, x1: 1, y1: 1 }) {
  if (maskEmpty) return null;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true }), { x0, y0, x1, y1 } = crop, cw = (x1 - x0) * PW, ch = (y1 - y0) * PH;
  x.drawImage(maskC, x0 * PW + r.x0 * cw, y0 * PH + r.y0 * ch, (r.x1 - r.x0) * cw, (r.y1 - r.y0) * ch, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data, M = new Uint8Array(w * h);
  for (let i = 0; i < M.length; i++) M[i] = d[i * 4 + 3];
  return M;
}

/* ---------- Preview ---------- */
let rq = 0;
const schedule = () => { if (!rq) rq = requestAnimationFrame(() => { rq = 0; render(); }); };
let LBL = null; // slice labels for the preview (rebuilt only when settings change; playback only re-composites)
function render() {
  persist();
  if (st.tool === 'points' && frames.length) { hideSharp(); showPointsFrame(); return; }
  if (view.width !== OW || view.height !== OH) { view.width = ov.width = OW; view.height = ov.height = OH; }
  if (!frames.length || !aligned.length || !active().length) { LBL = null; vctx.clearRect(0, 0, view.width, view.height); drawOverlay(); return; }
  LBL = buildLabels(OW, OH, labelConfig(OW, OH, maskAt(OW, OH)));
  paint();
  drawOverlay();
  hideSharp(); queueSharp();
}

/* ---------- Playback: shift every slice’s photo along the timeline ---------- */
let playing = false, animPhase = 0, lastT = 0, animRaf = 0, lastShown = -1;
const animLoop = () => st.animLoop === 'loop';
const animPeriod = () => cycleLength(active().length, animLoop());
const shownPhase = () => (st.animSmooth ? animPhase : Math.floor(animPhase));
const gifSub = () => (st.animSmooth ? Math.max(1, Math.min(4, Math.floor(50 / st.animFps))) : 1);
/**
 * Which photo each photo (index into frames) turns into at step `phase`.
 * lo / hi are the two neighbouring whole steps; fr (0..255) is the blend weight between them.
 * "Outward" = photos move from inner slices to outer ones. With reversed time the slice
 * numbering is flipped, so the direction is flipped too.
 */
function remap(phase) {
  const act = active(), m = act.length, n = frames.length, loop = animLoop();
  const dir = (st.animDir === 'in' ? 1 : -1) * (st.rev ? -1 : 1), s = Math.floor(phase);
  const lo = new Uint8Array(n), hi = new Uint8Array(n);
  for (let i = 0; i < n; i++) lo[i] = hi[i] = i;
  act.forEach((fi, j) => { lo[fi] = act[cyclePos(j, dir * s, m, loop)]; hi[fi] = act[cyclePos(j, dir * (s + 1), m, loop)]; });
  return { lo, hi, fr: Math.round((phase - s) * 255) };
}
function composeTo(img, L, R, bufs = aligned) {
  const o = img.data, bs = bufs[L.base], { lo, hi, fr } = R, fa = 255 - fr;
  for (let p = 0, q = 0, n = img.width * img.height; p < n; p++, q += 4) {
    const wb = L.WB[p];
    let c = bufs[lo[L.A[p]]], r = c[q], g = c[q + 1], b = c[q + 2];
    if (fr) { c = bufs[hi[L.A[p]]]; r = (r * fa + c[q] * fr) / 255; g = (g * fa + c[q + 1] * fr) / 255; b = (b * fa + c[q + 2] * fr) / 255; }
    if (wb) {
      const wa = 255 - wb;
      let d = bufs[lo[L.B[p]]], r2 = d[q], g2 = d[q + 1], b2 = d[q + 2];
      if (fr) { d = bufs[hi[L.B[p]]]; r2 = (r2 * fa + d[q] * fr) / 255; g2 = (g2 * fa + d[q + 1] * fr) / 255; b2 = (b2 * fa + d[q + 2] * fr) / 255; }
      r = (r * wa + r2 * wb) / 255; g = (g * wa + g2 * wb) / 255; b = (b * wa + b2 * wb) / 255;
    }
    if (L.M && L.M[p]) { const k = L.M[p] / 255; r += (bs[q] - r) * k; g += (bs[q + 1] - g) * k; b += (bs[q + 2] - b) * k; }
    o[q] = r; o[q + 1] = g; o[q + 2] = b; o[q + 3] = 255;
  }
  return img;
}
function paint() {
  if (!LBL || st.tool === 'points') return;
  if (playing) hideSharp();
  lastShown = shownPhase();
  vctx.putImageData(composeTo(vctx.createImageData(OW, OH), LBL, remap(lastShown)), 0, 0);
}
function animStep(t) {
  if (!playing) return;
  const dt = lastT ? Math.min(0.25, (t - lastT) / 1000) : 0;
  lastT = t;
  animPhase = (animPhase + dt * st.animFps) % animPeriod();
  if (shownPhase() !== lastShown) paint();
  animRaf = requestAnimationFrame(animStep);
}
function setPlaying(on) {
  playing = on && active().length > 1;
  lastT = 0; cancelAnimationFrame(animRaf);
  if (playing) animRaf = requestAnimationFrame(animStep);
  else if (on) status(t('Playback needs at least two active photos'));
  if (!playing) queueSharp();
  $('#play').textContent = t(playing ? 'Pause' : 'Play');
  $('#play').setAttribute('aria-pressed', String(playing));
}
function animInfo() {
  const m = active().length, P = animPeriod();
  $('#animInfo').textContent = m > 1 ? t('{p} steps · {s}s', { p: P, s: (P / st.animFps).toFixed(1) }) : '';
  $('#gifInfo').textContent = m > 1 ? t('{n} frames', { n: P * gifSub() }) : '';
}
$('#play').onclick = () => setPlaying(!playing);
$('#animReset').onclick = () => { animPhase = 0; paint(); };

/* ---------- Overlay: projection frame, grid lines, center, brush ---------- */
let hover = null;
const cssScale = () => ov.width / (ov.getBoundingClientRect().width || ov.width);
function line(H, u0, v0, u1, v1) {
  const [x0, y0, w0] = applyH(H, u0, v0), [x1, y1, w1] = applyH(H, u1, v1);
  if (w0 > 0 && w1 > 0) { octx.moveTo(x0, y0); octx.lineTo(x1, y1); }
}
function crossAt(x, y, k) {
  octx.beginPath(); octx.arc(x, y, 9 * k, 0, 7);
  for (const [a, b, c, d] of [[-20, 0, -5, 0], [5, 0, 20, 0], [0, -20, 0, -5], [0, 5, 0, 20]]) { octx.moveTo(x + a * k, y + b * k); octx.lineTo(x + c * k, y + d * k); }
  octx.stroke();
}
function drawOverlay() {
  octx.clearRect(0, 0, ov.width, ov.height);
  if (!frames.length) return;
  if (st.tool === 'points') { drawPoints(); return; }
  const { x0, y0, x1, y1 } = crop, k = cssScale();
  if ((st.showMask || st.tool === 'brush' || st.tool === 'erase') && !maskEmpty) {
    octx.globalAlpha = 0.42; octx.drawImage(maskC, x0 * PW, y0 * PH, (x1 - x0) * PW, (y1 - y0) * PH, 0, 0, OW, OH); octx.globalAlpha = 1;
  }
  const H = forwardH(OW, OH), q = quadPx(st.proj, OW, OH);
  if (st.tool === 'proj' || !isIdentityProj(st.proj)) {
    octx.save();
    for (const [lw, col] of [[3, 'rgba(0,0,0,.45)'], [1.2, 'rgba(255,255,255,.85)']]) {
      octx.lineWidth = lw * k; octx.strokeStyle = col; octx.beginPath();
      if (st.mode === 'grid') {
        const R = Math.min(64, st.rows), C = Math.min(64, st.cols);
        for (let i = 0; i <= C; i++) line(H, i / C, 0, i / C, 1);
        for (let j = 0; j <= R; j++) line(H, 0, j / R, 1, j / R);
      } else { line(H, 0, 0, 1, 0); line(H, 1, 0, 1, 1); line(H, 1, 1, 0, 1); line(H, 0, 1, 0, 0); }
      octx.stroke();
    }
    octx.restore();
  }
  if (st.tool === 'proj') {
    q.forEach(([x, y]) => {
      octx.beginPath(); octx.arc(x, y, 8 * k, 0, 7);
      octx.fillStyle = '#45cfc6'; octx.fill(); octx.lineWidth = 2 * k; octx.strokeStyle = '#fff'; octx.stroke();
    });
  }
  if (['rect', 'circle', 'angular'].includes(st.mode)) {
    const [x, y, w] = applyH(H, st.cx, st.cy);
    if (w > 0) {
      octx.lineWidth = 3.5 * k; octx.strokeStyle = 'rgba(0,0,0,.55)'; crossAt(x, y, k);
      octx.lineWidth = 1.5 * k; octx.strokeStyle = '#fff'; crossAt(x, y, k);
    }
  }
  if (hover && (st.tool === 'brush' || st.tool === 'erase')) {
    octx.lineWidth = 1.5 * k; octx.strokeStyle = '#fff'; octx.beginPath(); octx.arc(hover.x, hover.y, st.brush, 0, 7); octx.stroke();
  }
}

/* ---------- Pointer interaction on the preview ---------- */
const pointerPos = (e) => { const r = ov.getBoundingClientRect(); return { x: ((e.clientX - r.left) * ov.width) / r.width, y: ((e.clientY - r.top) * ov.height) / r.height }; };
const toMask = (p) => ({ x: crop.x0 * PW + (p.x * (crop.x1 - crop.x0) * PW) / OW, y: crop.y0 * PH + (p.y * (crop.y1 - crop.y0) * PH) / OH });
function setCenter(p) {
  const Hi = invert3(forwardH(OW, OH));
  if (!Hi) return;
  const [u, v, w] = applyH(Hi, p.x, p.y);
  if (w <= 0) return;
  st.cx = +clamp01(u).toFixed(3); st.cy = +clamp01(v).toFixed(3);
  syncInputs(); schedule();
}
function dab(p) {
  const m = toMask(p), r = (st.brush * (crop.x1 - crop.x0) * PW) / OW;
  mctx.globalCompositeOperation = st.tool === 'erase' ? 'destination-out' : 'source-over';
  const g = mctx.createRadialGradient(m.x, m.y, 0, m.x, m.y, r);
  g.addColorStop(0, 'rgba(69,207,198,1)'); g.addColorStop(0.65, 'rgba(69,207,198,.95)'); g.addColorStop(1, 'rgba(69,207,198,0)');
  mctx.fillStyle = g; mctx.beginPath(); mctx.arc(m.x, m.y, r, 0, 7); mctx.fill();
  mctx.globalCompositeOperation = 'source-over';
  if (st.tool !== 'erase') maskEmpty = false;
}
function strokeTo(a, b) {
  const d = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.ceil(d / Math.max(1, st.brush / 4)));
  for (let i = 1; i <= n; i++) dab({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n });
}
function pushUndo() { undo.push({ d: mctx.getImageData(0, 0, PW, PH), e: maskEmpty }); if (undo.length > 15) undo.shift(); }
function insideQuad(q, p) {
  let inside = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
    const [xi, yi] = q[i], [xj, yj] = q[j];
    if ((yi > p.y) !== (yj > p.y) && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

let drag = null, last = null;
ov.addEventListener('pointerdown', (e) => {
  if (!frames.length) return;
  const p = pointerPos(e); hover = p;
  if (st.tool === 'points') { pointsDown(e, p); return; }
  if (st.tool === 'proj') {
    const q = quadPx(st.proj, OW, OH), k = cssScale();
    let hit = -1, best = 18 * k;
    q.forEach(([x, y], i) => { const d = Math.hypot(x - p.x, y - p.y); if (d < best) { best = d; hit = i; } });
    if (hit < 0 && !insideQuad(q, p)) return;
    if (!st.proj.quad) st.proj.quad = q.map(([x, y]) => [x / OW, y / OH]);
    drag = { kind: 'proj', hit, start: p, orig: st.proj.quad.map((a) => a.slice()) };
  } else if (st.tool === 'center') { drag = { kind: 'center' }; setCenter(p); }
  else { drag = { kind: 'brush' }; pushUndo(); last = p; dab(p); drawOverlay(); }
  ov.setPointerCapture(e.pointerId);
});
ov.addEventListener('pointermove', (e) => {
  const p = pointerPos(e); hover = p;
  if (!drag) { if (st.tool !== 'points') drawOverlay(); return; }
  if (drag.kind === 'pt') { movePoint(drag.id, p); return; }
  if (drag.kind === 'center') setCenter(p);
  else if (drag.kind === 'proj') {
    const dx = (p.x - drag.start.x) / OW, dy = (p.y - drag.start.y) / OH;
    st.proj.quad = drag.orig.map(([u, v], i) => (drag.hit < 0 || drag.hit === i ? [u + dx, v + dy] : [u, v]));
    syncProjLabel(); schedule();
  } else { strokeTo(last, p); last = p; drawOverlay(); }
});
const endDrag = () => { if (drag && drag.kind === 'brush') schedule(); if (drag && drag.kind === 'pt') pointMoved(drag.id); drag = null; };
ov.addEventListener('contextmenu', (e) => { if (st.tool === 'points') e.preventDefault(); });
ov.addEventListener('pointerup', endDrag);
ov.addEventListener('pointercancel', endDrag);
ov.addEventListener('pointerleave', () => { hover = null; if (!drag) drawOverlay(); });
/* ---------- Zoom & pan: wheel zooms at the cursor; sideways swipe, Space-drag or middle-drag pans ---------- */
const stageEl = $('.stage'), wrapEl = $('#wrap');
let zoom = 1, panX = 0, panY = 0, spaceDown = false, pan = null;
function applyZoom() {
  // keep the zoomed image covering its fitted box, so it can't be dragged off screen
  const w = wrapEl.offsetWidth, h = wrapEl.offsetHeight;
  panX = Math.min(0, Math.max(w - w * zoom, panX)); panY = Math.min(0, Math.max(h - h * zoom, panY));
  wrapEl.style.transform = zoom === 1 ? '' : `translate(${panX}px,${panY}px) scale(${zoom})`;
  $('#zoomFit').textContent = `${Math.round(zoom * 100)}%`;
  $('#zoomOut').disabled = zoom <= 1; $('#zoomIn').disabled = zoom >= 8;
  drawOverlay(); // line widths follow the on-screen scale
  queueSharp();
}
// cx, cy: the screen point that stays put (default: centre of the image box)
function setZoom(z, cx, cy) {
  const r = wrapEl.getBoundingClientRect(), nz = Math.min(8, Math.max(1, z));
  if (cx === undefined) { cx = r.left + r.width / 2; cy = r.top + r.height / 2; }
  const ox = r.left - panX, oy = r.top - panY; // untransformed top-left
  const u = (cx - r.left) / zoom, v = (cy - r.top) / zoom; // point under the cursor, in unzoomed px
  panX = cx - ox - u * nz; panY = cy - oy - v * nz; zoom = nz;
  if (zoom === 1) panX = panY = 0;
  applyZoom();
}
stageEl.addEventListener('wheel', (e) => {
  if (!frames.length) return;
  e.preventDefault();
  const px = e.deltaMode === 1 ? 16 : 1;
  // sideways swipe (trackpad) or Shift+wheel pans left/right; up/down and pinch zoom at the cursor
  const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
  if (!e.ctrlKey && (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY))) { panX -= dx * px; applyZoom(); return; }
  setZoom(zoom * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015)), e.clientX, e.clientY);
}, { passive: false });
stageEl.addEventListener('pointerdown', (e) => {
  if (!(e.button === 1 || (e.button === 0 && spaceDown)) || zoom === 1) return;
  e.preventDefault(); e.stopPropagation(); // don't let the tool under the cursor act
  pan = { x: e.clientX - panX, y: e.clientY - panY };
  stageEl.setPointerCapture(e.pointerId); stageEl.classList.add('panning');
}, true);
stageEl.addEventListener('pointermove', (e) => { if (pan) { panX = e.clientX - pan.x; panY = e.clientY - pan.y; applyZoom(); } });
const endPan = () => { pan = null; stageEl.classList.remove('panning'); };
stageEl.addEventListener('pointerup', endPan);
stageEl.addEventListener('pointercancel', endPan);
stageEl.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); }); // no autoscroll
stageEl.addEventListener('dblclick', (e) => { if (e.target === stageEl) setZoom(1); });
$('#zoomIn').onclick = () => setZoom(zoom * 1.5);
$('#zoomOut').onclick = () => setZoom(zoom / 1.5);
$('#zoomFit').onclick = () => setZoom(1);
const typing = () => /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
document.addEventListener('keydown', (e) => {
  if (typing() || !frames.length) return;
  if (e.code === 'Space') { e.preventDefault(); if (!spaceDown) { spaceDown = true; stageEl.classList.add('pan'); } }
  else if (e.key === '0' && !e.ctrlKey && !e.metaKey) setZoom(1);
  else if ((e.key === '+' || e.key === '=') && !e.ctrlKey && !e.metaKey) setZoom(zoom * 1.5);
  else if (e.key === '-' && !e.ctrlKey && !e.metaKey) setZoom(zoom / 1.5);
});
document.addEventListener('keyup', (e) => { if (e.code === 'Space') { spaceDown = false; stageEl.classList.remove('pan'); } });
window.addEventListener('resize', () => applyZoom());

/* ---------- Sharp zoom: once zoom / pan settles, re-composite the visible part from the full-size photos ---------- */
const hiC = $('#hi'), hctx = hiC.getContext('2d');
let sharpTimer = 0, sharpTok = 0;
// Decoded originals of added photos, least recently used first, capped by total pixels
const fullCache = new Map(), FULL_BUDGET = 120e6;
let fullPx = 0;
async function fullImage(f) {
  if (f.demo) return f.demo;
  let b = fullCache.get(f.uid);
  if (b) { fullCache.delete(f.uid); fullCache.set(f.uid, b); return b; }
  b = await createImageBitmap(f.file);
  fullCache.set(f.uid, b); fullPx += b.width * b.height;
  for (const [k, v] of fullCache) {
    if (fullPx <= FULL_BUDGET || k === f.uid) break;
    fullCache.delete(k); fullPx -= v.width * v.height; v.close();
  }
  return b;
}
function dropFull() { for (const b of fullCache.values()) b.close(); fullCache.clear(); fullPx = 0; }
function hideSharp() { sharpTok++; clearTimeout(sharpTimer); hiC.style.display = 'none'; }
function queueSharp() {
  clearTimeout(sharpTimer);
  if (zoom < 1.05) { hideSharp(); return; }
  sharpTimer = setTimeout(renderSharp, 180);
}
async function renderSharp() {
  if (zoom < 1.05 || !LBL || playing || busy || st.tool === 'points' || !frames.length) { hideSharp(); return; }
  const tok = ++sharpTok;
  // visible part of the image, as fractions of the output
  const r = wrapEl.getBoundingClientRect(), s = stageEl.getBoundingClientRect();
  const sx0 = Math.max(r.left, s.left), sy0 = Math.max(r.top, s.top), sx1 = Math.min(r.right, s.right), sy1 = Math.min(r.bottom, s.bottom);
  if (sx1 - sx0 < 2 || sy1 - sy0 < 2) return;
  const { x0, y0, x1, y1 } = crop, FW = (x1 - x0) * W0, FH = (y1 - y0) * H0; // the output at full size
  // render at screen resolution, but never beyond the photos' own resolution
  const k = Math.min(1, ((sx1 - sx0) * (window.devicePixelRatio || 1)) / (((sx1 - sx0) / r.width) * FW));
  const SW = Math.round(FW * k), SH = Math.round(FH * k);
  if (SW <= OW * 1.1) { hideSharp(); return; } // no sharper than the preview
  const rx0 = Math.max(0, Math.floor(((sx0 - r.left) / r.width) * SW)), rx1 = Math.min(SW, Math.ceil(((sx1 - r.left) / r.width) * SW));
  const ry0 = Math.max(0, Math.floor(((sy0 - r.top) / r.height) * SH)), ry1 = Math.min(SH, Math.ceil(((sy1 - r.top) / r.height) * SH));
  const rw = rx1 - rx0, rh = ry1 - ry0;
  // slice labels for just this window of the full output
  const act = active(), Hi = mul3(invert3(forwardH(SW, SH)), [1, 0, rx0, 0, 1, ry0, 0, 0, 1]);
  const L = buildLabels(rw, rh, { ...st, act, Hi, ar: OW / OH, M: maskAt(rw, rh, { x0: rx0 / SW, y0: ry0 / SH, x1: rx1 / SW, y1: ry1 / SH }), base: baseIdx(act) });
  const R = remap(shownPhase()), seen = new Uint8Array(256), used = new Set();
  for (let p = 0; p < rw * rh; p++) { seen[L.A[p]] = 1; seen[L.B[p]] = 1; }
  seen.forEach((v, i) => { if (v) { used.add(R.lo[i]); if (R.fr) used.add(R.hi[i]); } });
  if (L.M) used.add(L.base);
  // each photo, warped into this window
  const C = [(x1 - x0) / SW, 0, x0 + (rx0 * (x1 - x0)) / SW, 0, (y1 - y0) / SH, y0 + (ry0 * (y1 - y0)) / SH, 0, 0, 1];
  const cv = document.createElement('canvas'); cv.width = rw; cv.height = rh;
  const cx = cv.getContext('2d', { willReadFrequently: true }), bufs = [];
  for (const fi of used) {
    const f = frames[fi];
    let src;
    try { src = await fullImage(f); } catch (e) { return; }
    if (tok !== sharpTok) return;
    drawWarped(cx, src, W0, H0, f.W, rw, rh, C);
    bufs[fi] = cx.getImageData(0, 0, rw, rh).data;
    await tick(); if (tok !== sharpTok) return;
  }
  const img = composeTo(new ImageData(rw, rh), L, R, bufs);
  hiC.width = rw; hiC.height = rh; hctx.putImageData(img, 0, 0);
  const ww = wrapEl.offsetWidth, wh = wrapEl.offsetHeight; // the layer sits in the unzoomed box; the zoom transform scales it
  Object.assign(hiC.style, { display: 'block', left: `${(rx0 / SW) * ww}px`, top: `${(ry0 / SH) * wh}px`, width: `${(rw / SW) * ww}px`, height: `${(rh / SH) * wh}px` });
}

$('#undo').onclick = () => { const u = undo.pop(); if (!u) return; mctx.putImageData(u.d, 0, 0); maskEmpty = u.e; schedule(); };
$('#clearMask').onclick = () => { if (!maskEmpty) pushUndo(); mctx.clearRect(0, 0, PW, PH); maskEmpty = true; schedule(); };
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !/INPUT|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); $('#undo').click(); }
  if (st.tool === 'points' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) {
    e.preventDefault(); stepFrame(e.key === 'ArrowLeft' ? -1 : 1);
  }
});

/* ---------- Control points ---------- */
// Points are added on the reference frame and tracked outward frame by frame (each frame from its
// neighbour, starting at neighbour position + global shift). Dragging a point marks it manual: it stays
// put and frames further out are re-tracked from it. Each frame's warp is fitted from its points.
let points = [], ptSeq = 0, ptFrame = 0, alignTimer = 0;
const refIdx = () => Math.max(0, frames.indexOf(refFrame));
const ptsMode = () => st.alignModel === 'pts' || st.alignModel === 'ptsh';
function chainTrack(id, start, dir) {
  for (let i = start + dir; i >= 0 && i < frames.length; i += dir) {
    const a = frames[i - dir], b = frames[i], pa = a.pts.get(id);
    if (!pa) return;
    const pb = b.pts.get(id);
    if (pb && pb.manual) continue;
    const sh = pairWarp(a, b, 'shift').H, gu = pa.u + sh[2], gv = pa.v + sh[5];
    const t = trackPoint(eccOf(a), eccOf(b), pa.u, pa.v, gu, gv);
    b.pts.set(id, t ? { u: t.u, v: t.v, score: t.score } : { u: gu, v: gv, score: 0 });
  }
}
function trackAll(id) { const r = refIdx(); chainTrack(id, r, 1); chainTrack(id, r, -1); }
function prunePoints() { points = points.filter((p) => refFrame && refFrame.pts.has(p.id)); }
function alignFromPoints(model) {
  prunePoints();
  for (const p of points) if (frames.some((f) => !f.pts.has(p.id))) trackAll(p.id);
  const D = [W0, 0, 0, 0, H0, 0, 0, 0, 1], Di = invert3(D), thr = 0.008 * Math.max(W0, H0);
  let bare = 0;
  for (const f of frames) {
    if (f === refFrame) { f.W = I3.slice(); continue; }
    const src = [], dst = [], ids = [], keep = [];
    for (const p of points) {
      const a = refFrame.pts.get(p.id), b = f.pts.get(p.id);
      if (a && b) { src.push([a.u * W0, a.v * H0]); dst.push([b.u * W0, b.v * H0]); ids.push(p.id); keep.push(!!b.manual); }
    }
    if (!src.length) { f.W = I3.slice(); bare++; continue; }
    const r = fitPoints(src, dst, model, thr, keep), W = mul3(mul3(Di, r.H), D); // your fixes are trusted
    ids.forEach((id, k) => { f.pts.get(id).out = !r.inliers[k]; });
    f.W = W.map((v) => v / W[8]);
  }
  if (st.tool !== 'points') status(points.length ? '' : t('No points yet: add some with Reference points'));
}
function scheduleAlign() {
  clearTimeout(alignTimer);
  alignTimer = setTimeout(() => { if (ptsMode()) runAlign(); }, 150);
}
function ptInfo() {
  const f = frames[ptFrame];
  $('#ptInfo').textContent = f ? t('Frame {i}/{n}', { i: ptFrame + 1, n: frames.length }) + (f === refFrame ? ' · ' + t('ref') : '') + ' · ' + t(points.length === 1 ? '{n} pt' : '{n} pts', { n: points.length }) : '';
}
function showPointsFrame() {
  ptFrame = Math.min(Math.max(0, ptFrame), frames.length - 1);
  view.width = ov.width = PW; view.height = ov.height = PH;
  vctx.drawImage(frames[ptFrame].prev, 0, 0);
  drawOverlay(); ptInfo();
  $('#ptRef').disabled = frames[ptFrame] === refFrame;
  $$('#frames .fr').forEach((r, i) => r.classList.toggle('cur', i === ptFrame));
  status(t(frames[ptFrame] === refFrame ? 'Click to add a point · drag to move · Alt-click to delete' : 'Drag a point that’s off to fix it · ←/→ change frame'));
}
function stepFrame(d) { if (!frames.length) return; ptFrame = (ptFrame + d + frames.length) % frames.length; render(); }
function drawPoints() {
  const f = frames[ptFrame], k = cssScale(), isRef = f === refFrame;
  if (!f) return;
  octx.font = `600 ${12 * k}px system-ui, sans-serif`;
  points.forEach((p, i) => {
    const q = f.pts.get(p.id);
    if (!q) return;
    const x = q.u * PW, y = q.v * PH;
    const col = q.out ? '#ff6b6b' : isRef || q.manual ? '#ffffff' : q.score < 0.5 ? '#ffb347' : '#4fd1c5';
    for (const [lw, c] of [[3.5 * k, 'rgba(0,0,0,.6)'], [1.6 * k, col]]) {
      octx.lineWidth = lw; octx.strokeStyle = c; octx.beginPath();
      octx.arc(x, y, 7 * k, 0, 7);
      octx.moveTo(x - 12 * k, y); octx.lineTo(x - 3 * k, y); octx.moveTo(x + 3 * k, y); octx.lineTo(x + 12 * k, y);
      octx.moveTo(x, y - 12 * k); octx.lineTo(x, y - 3 * k); octx.moveTo(x, y + 3 * k); octx.lineTo(x, y + 12 * k);
      octx.stroke();
    }
    octx.lineWidth = 3 * k; octx.strokeStyle = 'rgba(0,0,0,.7)'; octx.strokeText(String(i + 1), x + 10 * k, y - 10 * k);
    octx.fillStyle = col; octx.fillText(String(i + 1), x + 10 * k, y - 10 * k);
  });
}
function hitPoint(p) {
  const f = frames[ptFrame], r = 14 * cssScale();
  let best = null, bd = r;
  for (const pt of points) {
    const q = f.pts.get(pt.id);
    if (!q) continue;
    const d = Math.hypot(q.u * PW - p.x, q.v * PH - p.y);
    if (d < bd) { bd = d; best = pt; }
  }
  return best;
}
function pointsDown(e, p) {
  const f = frames[ptFrame], hit = hitPoint(p);
  if (e.altKey || e.button === 2) { if (hit) removePoint(hit.id); return; }
  if (hit) drag = { kind: 'pt', id: hit.id };
  else if (f === refFrame) {
    // snap to the strongest corner within ~12 preview px, so the point lands on something trackable
    const s = snapCorner(f.gray, clamp01(p.x / PW), clamp01(p.y / PH), Math.max(2, Math.round((12 * f.gray.w) / PW)));
    if (s.strength < 2) { status(t('Not much detail here. Pick a corner, e.g. a roof or window edge')); return; }
    const id = ++ptSeq;
    points.push({ id });
    f.pts.set(id, { u: s.u, v: s.v, score: 1, manual: true });
    if (!ptsMode()) { st.alignModel = 'pts'; syncInputs(); }
    drag = { kind: 'pt', id };
  } else { status(t('Add new points on the reference frame (frame {n})', { n: refIdx() + 1 })); return; }
  ov.setPointerCapture(e.pointerId);
  drawOverlay(); ptInfo();
}
function movePoint(id, p) {
  frames[ptFrame].pts.set(id, { u: clamp01(p.x / PW), v: clamp01(p.y / PH), score: 1, manual: true });
  drawOverlay();
}
function pointMoved(id) {
  const r = refIdx();
  if (ptFrame === r) trackAll(id); else chainTrack(id, ptFrame, ptFrame > r ? 1 : -1);
  drawOverlay(); scheduleAlign();
}
function removePoint(id) {
  frames.forEach((f) => f.pts.delete(id));
  points = points.filter((p) => p.id !== id);
  drawOverlay(); ptInfo(); scheduleAlign();
}
// Changing the reference moves the output framing to that frame. The mask was painted in the old
// reference's coords, so it is resampled through the new reference's current warp.
function setReference(i) {
  const nf = frames[i];
  if (!nf || nf === refFrame) return;
  const Wi = invert3(nf.W);
  if (!maskEmpty && Wi) {
    const D = [PW, 0, 0, 0, PH, 0, 0, 0, 1], A0 = mul3(mul3(D, Wi), invert3(D)), A = A0.map((v) => v / A0[8]);
    const moved = warpPerspective(mctx.getImageData(0, 0, PW, PH).data, PW, PH, A, PW, PH);
    mctx.putImageData(new ImageData(moved, PW, PH), 0, 0);
    undo = []; // old strokes were in the old reference's coords
  }
  refFrame = nf;
  runAlign();
}
$('#ptRef').onclick = () => setReference(ptFrame);
$('#ptPrev').onclick = () => stepFrame(-1);
$('#ptNext').onclick = () => stepFrame(1);
$('#ptTrack').onclick = () => {
  frames.forEach((f) => f.pts.forEach((q, id) => { if (f !== refFrame && !q.manual) f.pts.delete(id); })); // manual fixes stay
  points.forEach((p) => trackAll(p.id));
  drawOverlay(); scheduleAlign();
};
$('#ptClear').onclick = () => { frames.forEach((f) => f.pts.clear()); points = []; drawOverlay(); ptInfo(); scheduleAlign(); };

/* ---------- Photo list ---------- */
// offset of the image center in original pixels, plus rotation when there is any
function describeW(W) {
  const [u, v] = applyH(W, 0.5, 0.5), rot = (Math.atan2((W[3] * H0) / W0, W[0]) * 180) / Math.PI;
  return `${Math.round((u - 0.5) * W0)}, ${Math.round((v - 0.5) * H0)}` + (Math.abs(rot) >= 0.05 ? ` · ${rot.toFixed(1)}°` : '');
}
function listFrames() {
  const L = $('#frames');
  L.textContent = '';
  frames.forEach((f, i) => {
    const row = document.createElement('div'); row.className = 'fr' + (st.tool === 'points' ? ' pick' : '') + (st.tool === 'points' && i === ptFrame ? ' cur' : '');
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = f.on; cb.setAttribute('aria-label', t('Include in composite'));
    cb.onchange = () => { f.on = cb.checked; relayout(); };
    const th = document.createElement('canvas'); th.width = 64; th.height = Math.max(1, Math.round((64 * PH) / PW));
    th.getContext('2d').drawImage(f.prev, 0, 0, th.width, th.height);
    const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = `${i + 1}. ${f.name}`; nm.title = f.name;
    const sh = document.createElement('span'); sh.className = 'sh'; sh.textContent = st.alignModel === 'off' ? '' : f === refFrame ? t('ref') : describeW(f.W);
    const up = document.createElement('button'); up.textContent = '↑'; up.setAttribute('aria-label', t('Move up')); up.disabled = i === 0;
    const dn = document.createElement('button'); dn.textContent = '↓'; dn.setAttribute('aria-label', t('Move down')); dn.disabled = i === frames.length - 1;
    up.onclick = () => { [frames[i - 1], frames[i]] = [frames[i], frames[i - 1]]; runAlign(); };
    dn.onclick = () => { [frames[i + 1], frames[i]] = [frames[i], frames[i + 1]]; runAlign(); };
    th.onclick = nm.onclick = () => { if (st.tool === 'points') { ptFrame = i; render(); } };
    row.append(cb, th, nm, sh, up, dn);
    L.append(row);
  });
  $('#count').textContent = frames.length ? `${active().length}/${frames.length}` : '';
  const sel = $('#base');
  sel.textContent = '';
  const o0 = document.createElement('option'); o0.value = '-1'; o0.textContent = t('Last active photo'); sel.append(o0);
  frames.forEach((f, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = `${i + 1}. ${f.name}`; sel.append(o); });
  sel.value = String(st.base >= 0 && st.base < frames.length ? st.base : -1);
  animInfo();
}

/* ---------- Settings bindings ---------- */
const KEYS = ['n', 'cx', 'cy', 'ang', 'feather', 'rev', 'rows', 'cols', 'order', 'edge', 'alignModel', 'brush', 'showMask', 'base', 'animFps', 'animDir', 'animLoop', 'animSmooth'];
const PKEYS = ['roll', 'pitch', 'yaw', 'persp', 'scale', 'ox', 'oy'];
// Number boxes next to the sliders show values in display units (percent keys as 0..100)
const PCT = ['cx', 'cy', 'feather', 'ox', 'oy'];
const disp = (k, v) => (PCT.includes(k) ? String(Math.round(v * 100)) : k === 'scale' ? (+v).toFixed(2) : String(+(+v).toFixed(2)));
const setBox = (box, k, v) => { if (box && document.activeElement !== box) box.value = disp(k, v); };
function syncProjLabel() { $('#projState').innerHTML = st.proj.quad ? `<span class="tag">${t('custom')}</span>` : ''; }
function syncInputs() {
  for (const k of KEYS) {
    const el = $('#' + k); if (!el) continue;
    if (el.type === 'checkbox') el.checked = !!st[k]; else if (k !== 'base') el.value = st[k];
    setBox($('#o-' + k), k, st[k]);
  }
  for (const k of PKEYS) { $('#p-' + k).value = st.proj[k]; setBox($('#o-p-' + k), k, st.proj[k]); }
  $('#panel').dataset.mode = st.mode;
  $('#panel').dataset.tool = st.tool;
  $$('[data-mode-btn]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.modeBtn === st.mode)));
  $$('[data-tool]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === st.tool)));
  ov.style.cursor = st.tool === 'center' || st.tool === 'points' ? 'crosshair' : st.tool === 'proj' ? 'move' : 'none';
  // Re-track / Clear points only change the result when Align uses the points
  $('#ptTrack').disabled = $('#ptClear').disabled = !ptsMode();
  $('#ptHint').hidden = ptsMode();
  syncProjLabel();
  animInfo();
}
for (const k of KEYS) {
  const el = $('#' + k); if (!el) continue;
  el.addEventListener(el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input', () => {
    st[k] = el.type === 'checkbox' ? el.checked : ['order', 'edge', 'animDir', 'animLoop', 'alignModel'].includes(k) ? el.value : +el.value;
    syncInputs();
    if (k === 'alignModel') runAlign(); else if (k === 'brush' || k === 'showMask') drawOverlay(); else schedule();
  });
}
for (const k of PKEYS) {
  $('#p-' + k).addEventListener('input', (e) => { st.proj[k] = +e.target.value; st.proj.quad = null; syncInputs(); schedule(); });
}
// Typing a value: Enter or blur commits; ↑/↓ nudge by one slider step (Shift = ×10); junk reverts
function bindNumBox(k, proj) {
  const range = $('#' + (proj ? 'p-' : '') + k), box = $('#o-' + (proj ? 'p-' : '') + k);
  if (!range || !box) return;
  const commit = (raw) => {
    let v = parseFloat(String(raw).replace(',', '.'));
    if (Number.isFinite(v)) {
      if (PCT.includes(k)) v /= 100;
      v = Math.min(+range.max, Math.max(+range.min, v));
      if (+range.step >= 1) v = Math.round(v);
      if (proj) { st.proj[k] = v; st.proj.quad = null; } else st[k] = v;
      syncInputs();
      if (k === 'brush') drawOverlay(); else schedule();
    }
    box.value = disp(k, proj ? st.proj[k] : st[k]);
  };
  box.addEventListener('focus', () => box.select());
  box.addEventListener('change', () => commit(box.value));
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { box.blur(); return; }
    if (e.key === 'Escape') { box.value = disp(k, proj ? st.proj[k] : st[k]); box.blur(); return; }
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const step = +range.step * (PCT.includes(k) ? 100 : 1) * (e.shiftKey ? 10 : 1) * (e.key === 'ArrowUp' ? 1 : -1);
    commit((parseFloat(box.value) || 0) + step);
    box.select();
  });
}
KEYS.forEach((k) => bindNumBox(k, false));
PKEYS.forEach((k) => bindNumBox(k, true));
const PROJ_PRESETS = {
  reset: {},
  tilt45: { roll: 45, scale: 1.6 },
  ceiling: { pitch: -65, persp: 1, scale: 1.6, oy: 0.15 },
  floor: { pitch: 65, persp: 1, scale: 1.6, oy: 0.85 },
  wall: { yaw: 58, persp: 0.8, scale: 2, ox: 0.45 },
};
$$('[data-proj]').forEach((b) => { b.onclick = () => { st.proj = { ...DEFAULT_PROJ, ...PROJ_PRESETS[b.dataset.proj] }; syncInputs(); schedule(); }; });
$$('[data-mode-btn]').forEach((b) => { b.onclick = () => { st.mode = b.dataset.modeBtn; syncInputs(); schedule(); }; });
$$('[data-tool]').forEach((b) => {
  b.onclick = () => {
    const was = st.tool;
    st.tool = b.dataset.tool === 'points' && was === 'points' ? 'center' : b.dataset.tool; // the points button toggles
    if (st.tool === 'points' && was !== 'points') { setPlaying(false); ptFrame = refIdx(); }
    syncInputs();
    if ((was === 'points') !== (st.tool === 'points')) { listFrames(); render(); if (st.tool !== 'points') status(''); } else drawOverlay();
  };
});
$('#shuffle').onclick = () => { st.seed++; st.order = 'random'; syncInputs(); schedule(); };
const PRESETS = {
  same: { mode: 'rect', cx: 0.5, cy: 0.3, feather: 0 },
  strips: { mode: 'linear', ang: 0, feather: 0 },
  soft: { mode: 'linear', ang: 90, feather: 1 },
  grid: { mode: 'grid', rows: 4, cols: 6, order: 'snake' },
  clock: { mode: 'angular', cx: 0.5, cy: 0.5, ang: 270, feather: 0 },
};
$$('[data-preset]').forEach((b) => {
  b.onclick = () => {
    Object.assign(st, PRESETS[b.dataset.preset]);
    if (st.mode !== 'grid') st.n = Math.min(64, Math.max(2, active().length || 12));
    syncInputs(); schedule();
  };
});
$$('[data-sort]').forEach((b) => {
  b.onclick = () => {
    const k = b.dataset.sort;
    if (k === 'name') frames.sort((a, c) => a.name.localeCompare(c.name, undefined, { numeric: true }));
    else if (k === 'time') frames.sort((a, c) => (a.time || 0) - (c.time || 0));
    else frames.reverse();
    runAlign();
  };
});
$('#file').onchange = (e) => { addFiles(e.target.files); e.target.value = ''; };
$('#demo').onclick = () => loadDemo();
$('#clear').onclick = () => { demoTok++; dropFull(); setPlaying(false); animPhase = 0; frames = []; refFrame = null; isDemo = false; maskEmpty = true; $('#demoNote').hidden = true; status(''); relayout(); };
let dragDepth = 0;
document.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; document.body.classList.add('drag'); });
document.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('drag'); } });
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  e.preventDefault(); dragDepth = 0; document.body.classList.remove('drag');
  const fs = e.dataTransfer ? [...e.dataTransfer.files] : [], v = fs.find(isVideo);
  if (v) openVideo(v); else if (fs.length) addFiles(fs);
});

/* ---------- Extract frames from a video ---------- */
// Each frame is drawn to a canvas and encoded as a JPEG File, then follows the same path as photos (addFiles → align → slice → export).
const vdlg = $('#vdlg'), vid = $('#vid');
let vFile = null, vURL = '', vBusy = false, vAbort = false;
const isVideo = (f) => /^video\//.test(f.type) || /\.(mp4|m4v|mov|webm|mkv|ogv)$/i.test(f.name);
const fmtT = (t) => { const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s.toFixed(2).padStart(5, '0')}`; };
const vNum = (id, lo, hi) => Math.min(hi, Math.max(lo, +$('#' + id).value || 0));
const vRange = () => { const d = vid.duration || 0; return { d, s: vNum('vStart', 0, d), e: vNum('vEnd', 0, d), n: Math.round(vNum('vCount', 2, MAX_FRAMES)) }; };
function vUpdate() {
  const { s, e, n } = vRange();
  $('#vStep').textContent = e > s ? t('one every {s} s', { s: ((e - s) / (n - 1)).toFixed(2) }) : t('End must be after start');
  $('#vGo').disabled = vBusy || !(e > s);
  ['vStart', 'vEnd', 'vCount', 'vSetStart', 'vSetEnd', 'vReplace'].forEach((id) => { $('#' + id).disabled = vBusy; });
  $('#vCancel').textContent = t(vBusy ? 'Stop' : 'Cancel');
}
function openVideo(file) {
  if (vBusy) return;
  if (vURL) URL.revokeObjectURL(vURL);
  vFile = file; vURL = URL.createObjectURL(file); vid.src = vURL;
  $('#vInfo').textContent = file.name; $('#vMsg').textContent = t('Loading video…'); $('#vStep').textContent = ''; $('#vGo').disabled = true;
  if (!vdlg.open) { try { vdlg.showModal(); } catch (e) { vdlg.setAttribute('open', ''); } }
}
function closeVideo() {
  vid.pause(); vid.removeAttribute('src'); vid.load();
  if (vURL) URL.revokeObjectURL(vURL);
  vURL = ''; vFile = null;
  if (vdlg.open) vdlg.close();
}
vid.addEventListener('loadedmetadata', () => {
  const d = vid.duration;
  if (!Number.isFinite(d) || d <= 0) { $('#vMsg').textContent = t('Could not read the video duration. Try MP4 or WebM.'); return; }
  $('#vStart').value = 0; $('#vEnd').value = +d.toFixed(2); $('#vStart').max = $('#vEnd').max = d.toFixed(2);
  $('#vCount').value = 24;
  $('#vInfo').textContent = `${vFile.name} · ${vid.videoWidth}×${vid.videoHeight} · ${fmtT(d)}`;
  $('#vMsg').textContent = ''; vUpdate();
});
vid.addEventListener('error', () => {
  if (!vFile) return;
  $('#vMsg').textContent = t('Can’t decode this video. Convert to H.264 MP4 and try again.');
  $('#vGo').disabled = true;
});
['vStart', 'vEnd', 'vCount'].forEach((id) => $('#' + id).addEventListener('input', vUpdate));
$('#vSetStart').onclick = () => { $('#vStart').value = vid.currentTime.toFixed(2); vUpdate(); };
$('#vSetEnd').onclick = () => { $('#vEnd').value = vid.currentTime.toFixed(2); vUpdate(); };
$('#vCancel').onclick = () => { if (vBusy) vAbort = true; else closeVideo(); };
vdlg.addEventListener('cancel', (e) => { e.preventDefault(); if (vBusy) vAbort = true; else closeVideo(); });
$('#vfile').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) openVideo(f); };

function seekTo(t) {
  return new Promise((res, rej) => {
    const done = () => { clearTimeout(to); vid.removeEventListener('seeked', done); res(); };
    const to = setTimeout(() => { vid.removeEventListener('seeked', done); rej(new Error('seek timed out')); }, 10000);
    vid.addEventListener('seeked', done);
    vid.currentTime = t;
  });
}
$('#vGo').onclick = async () => {
  if (vBusy || !vFile) return;
  const { d, s, e, n } = vRange();
  if (!(e > s)) return;
  vBusy = true; vAbort = false; vid.pause(); vid.controls = false; vUpdate();
  const W = vid.videoWidth, H = vid.videoHeight, cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d'), stem = vFile.name.replace(/\.[^.]+$/, ''), t0 = vFile.lastModified || Date.now(), out = [];
  let err = null;
  try {
    for (let i = 0; i < n && !vAbort; i++) {
      // Don’t seek to exactly the end: some browsers return no image at `duration`
      const at = Math.max(0, Math.min(s + ((e - s) * i) / (n - 1), d - 0.04));
      $('#vMsg').textContent = t('Extracting {i}/{n} ({t})…', { i: i + 1, n, t: fmtT(at) });
      await seekTo(at);
      g.drawImage(vid, 0, 0, W, H);
      const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.95));
      if (!blob) throw new Error('JPEG encoding failed');
      out.push(new File([blob], `${stem}_${String(i + 1).padStart(3, '0')}_${at.toFixed(2)}s.jpg`, { type: 'image/jpeg', lastModified: t0 + Math.round(at * 1000) }));
    }
  } catch (x) { err = x; }
  vBusy = false; vid.controls = true; vUpdate();
  if (err) { $('#vMsg').textContent = t('Extraction failed: {e}', { e: err.message || err }); return; }
  if (vAbort) { $('#vMsg').textContent = t('Stopped ({n} frames extracted, none added)', { n: out.length }); return; }
  const replace = $('#vReplace').checked;
  closeVideo();
  if (replace) { frames = []; refFrame = null; }
  await addFiles(out);
  status(t('Extracted {n} frames from the video', { n: out.length }));
};

/* ---------- Export: decode each original, accumulate integer weights ---------- */
$('#export').onclick = async () => {
  if (busy || !frames.length || !active().length) return;
  busy = true; const btn = $('#export'); btn.disabled = true;
  try {
    const lim = +$('#exSize').value, sc = lim ? Math.min(1, lim / Math.max(W0, H0)) : 1;
    const EW = Math.round(W0 * sc), EH = Math.round(H0 * sc), { x0, y0, x1, y1 } = crop;
    const ow = Math.round((x1 - x0) * EW), oh = Math.round((y1 - y0) * EH), n = ow * oh;
    status(t('Computing slices {w}×{h}…', { w: ow, h: oh })); await tick();
    const L = buildLabels(ow, oh, labelConfig(ow, oh, maskAt(ow, oh)));
    const ph = Math.round(shownPhase()); // export the step playback is currently on
    if (ph) { const R = remap(ph); for (let p = 0; p < n; p++) { L.A[p] = R.lo[L.A[p]]; L.B[p] = R.lo[L.B[p]]; } }
    const WA = new Uint8Array(n), WB = new Uint8Array(n);
    for (let p = 0; p < n; p++) {
      const m = L.M ? L.M[p] : 0, wb = L.WB[p];
      WA[p] = Math.round(((255 - wb) * (255 - m)) / 255); WB[p] = Math.round((wb * (255 - m)) / 255);
    }
    const used = new Set();
    for (let p = 0; p < n; p++) { used.add(L.A[p]); used.add(L.B[p]); }
    if (L.M) used.add(L.base);
    const acc = new Uint16Array(n * 3), cv = document.createElement('canvas');
    cv.width = ow; cv.height = oh;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    let done = 0;
    for (const fi of used) {
      status(t('Compositing {i}/{n}…', { i: ++done, n: used.size })); await tick();
      const f = frames[fi], src = f.demo || (await createImageBitmap(f.file));
      drawWarped(cx, src, EW, EH, f.W, ow, oh);
      if (!f.demo && src.close) src.close();
      const d = cx.getImageData(0, 0, ow, oh).data, isBase = L.M && fi === L.base;
      for (let p = 0, q = 0, a = 0; p < n; p++, q += 4, a += 3) {
        let wt = 0;
        if (L.A[p] === fi) wt += WA[p];
        if (L.B[p] === fi) wt += WB[p];
        if (isBase && L.M[p]) wt += Math.max(0, 255 - WA[p] - WB[p]);
        if (wt) { acc[a] += d[q] * wt; acc[a + 1] += d[q + 1] * wt; acc[a + 2] += d[q + 2] * wt; }
      }
    }
    const out = cx.createImageData(ow, oh), o = out.data;
    for (let p = 0, q = 0, a = 0; p < n; p++, q += 4, a += 3) {
      o[q] = acc[a] / 255 + 0.5; o[q + 1] = acc[a + 1] / 255 + 0.5; o[q + 2] = acc[a + 2] / 255 + 0.5; o[q + 3] = 255;
    }
    cx.putImageData(out, 0, 0);
    const ext = $('#fmt').value;
    const blob = await new Promise((r) => cv.toBlob(r, ext === 'png' ? 'image/png' : 'image/jpeg', 0.93));
    await deliver(blob, `timeslice-${st.mode}-${ow}x${oh}.${ext}`);
  } catch (err) {
    status(t('Export failed: {e}', { e: (err && err.message) || err }));
  }
  busy = false; btn.disabled = false;
};
/* ---------- GIF export: composite every playback step, quantize and encode per frame ---------- */
$('#gifExport').onclick = async () => {
  if (busy || !LBL) return;
  if (active().length < 2) { status(t('A GIF needs at least two active photos')); return; }
  busy = true;
  const btn = $('#gifExport'), was = playing;
  btn.disabled = true; setPlaying(false);
  try {
    const P = animPeriod(), sub = gifSub(), total = P * sub, delay = Math.max(2, Math.round(100 / (st.animFps * sub)));
    const lim = +$('#gifSize').value, k = lim ? Math.min(1, lim / Math.max(OW, OH)) : 1;
    const gw = Math.max(1, Math.round(OW * k)), gh = Math.max(1, Math.round(OH * k));
    const full = document.createElement('canvas'); full.width = OW; full.height = OH;
    const small = document.createElement('canvas'); small.width = gw; small.height = gh;
    const fctx = full.getContext('2d'), gctx = small.getContext('2d', { willReadFrequently: true });
    gctx.imageSmoothingQuality = 'high';
    const gif = new GifWriter(gw, gh), img = fctx.createImageData(OW, OH), dither = $('#gifDither').checked;
    for (let i = 0; i < total; i++) {
      status(t('Rendering GIF {i}/{n}…', { i: i + 1, n: total })); await tick();
      fctx.putImageData(composeTo(img, LBL, remap(i / sub)), 0, 0);
      gctx.drawImage(full, 0, 0, gw, gh);
      gif.addFrame(gctx.getImageData(0, 0, gw, gh).data, delay, dither);
    }
    const blob = new Blob(gif.end(), { type: 'image/gif' });
    await deliver(blob, `timeslice-${st.mode}-${gw}x${gh}.gif`);
    status(t('Exported GIF · {w}×{h} · {n} frames · {mb} MB', { w: gw, h: gh, n: total, mb: (blob.size / 1048576).toFixed(1) }));
  } catch (err) {
    status(t('GIF export failed: {e}', { e: (err && err.message) || err }));
  }
  busy = false; btn.disabled = false;
  if (was) setPlaying(true);
};
// In a claude.ai artifact use the platform download capability; on GitHub Pages / locally use a plain <a download>
const claudeDownloads = window.claude && window.claude.use ? Promise.resolve(window.claude.use('downloads')).catch(() => null) : Promise.resolve(null);
async function deliver(blob, name) {
  const dl = await claudeDownloads;
  if (dl) {
    try { await dl.save({ filename: name, data: blob }); status(t('Exported {name}', { name })); return; }
    catch (e) { if (e && e.code === 'declined') { status(t('Save cancelled')); return; } }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  status(t('Exported {name}', { name }));
  if (dl !== null || window.top !== window) { $('#dlgImg').src = url; try { $('#dlg').showModal(); } catch (e) { /* ignore */ } }
}

/* ---------- Demo ---------- */
// Default photos: 24 frames of a Taipei day-to-night time-lapse (see src/demo-frames.js)
async function loadDemo() {
  const tok = ++demoTok;
  status(t('Loading demo…'));
  let imgs;
  try {
    imgs = await Promise.all(DEMO_FRAMES.map(async (url) => { const im = new Image(); im.src = url; await im.decode(); return im; }));
  } catch (e) { status(t('Could not load the demo frames')); return; }
  if (tok !== demoTok) return; // photos were added or cleared while decoding
  setPlaying(false); animPhase = 0;
  W0 = DEMO_W; H0 = DEMO_H; sizePreview(); isDemo = true; $('#demoNote').hidden = false;
  frames = imgs.map((im, i) => makeFrame(`Taipei ${String(i + 1).padStart(2, '0')}`, im, { demo: im, time: i }));
  refFrame = frames[0];
  Object.assign(st, { mode: 'angular', n: frames.length, cx: 0.48, cy: 0.5, ang: 0, feather: 0, rev: false, base: -1, showMask: false, tool: 'center', proj: { ...DEFAULT_PROJ } });
  status('');
  syncInputs(); runAlign();
}
/* ---------- Language ---------- */
function syncLangButton() {
  const zh = getLang() === 'zh', b = $('#lang');
  b.textContent = zh ? 'EN' : '中文';
  b.setAttribute('aria-label', zh ? 'Switch to English' : '切换到中文');
}
$('#lang').onclick = () => {
  setLang(getLang() === 'zh' ? 'en' : 'zh'); syncLangButton();
  // Redraw what scripts write, so it picks up the new language
  status(''); listFrames(); syncInputs(); setPlaying(playing); if (st.tool === 'points' && frames.length) render();
};
applyLang(); syncLangButton();
syncInputs();
loadDemo();
