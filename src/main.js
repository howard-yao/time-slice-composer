// UI, state, preview and export. The algorithms live in align.js / slicer.js / projection.js.
import { DEFAULT_PROJ, homographyFromQuad, invert3, applyH, quadPx, isIdentityProj } from './projection.js';
import { toGray, buildPyramid, pairShift } from './align.js';
import { buildLabels, cyclePos, cycleLength } from './slicer.js';
import { GifWriter } from './gif.js';
import { makeDemoScene } from './demo.js';

const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
const PREV_MAX = 960, ALIGN_MAX = 480, MAX_FRAMES = 255, STORE = 'time-slice-v2';
const view = $('#view'), vctx = view.getContext('2d'), ov = $('#ov'), octx = ov.getContext('2d');
const maskC = document.createElement('canvas'), mctx = maskC.getContext('2d', { willReadFrequently: true });
const scratch = document.createElement('canvas'), sctx = scratch.getContext('2d', { willReadFrequently: true });

let frames = [], refFrame = null, W0 = 0, H0 = 0, PW = 0, PH = 0;
let crop = { x0: 0, y0: 0, x1: 1, y1: 1 }, aligned = [], OW = 0, OH = 0;
let maskEmpty = true, isDemo = false, undo = [], alignTok = 0, busy = false;

const st = {
  mode: 'rect', n: 12, cx: 0.5, cy: 0.3, ang: 0, feather: 0, rev: false,
  rows: 4, cols: 6, order: 'snake', seed: 1, edge: 'mirror',
  align: true, tool: 'center', brush: 36, base: -1, showMask: false,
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
}
function makeFrame(name, src, extra) {
  const prev = document.createElement('canvas');
  prev.width = PW; prev.height = PH;
  prev.getContext('2d').drawImage(src, 0, 0, PW, PH);
  const k = Math.min(1, ALIGN_MAX / Math.max(W0, H0)), w = Math.round(W0 * k), h = Math.round(H0 * k);
  scratch.width = w; scratch.height = h; sctx.drawImage(prev, 0, 0, w, h);
  return Object.assign({ name, on: true, prev, gray: toGray(sctx.getImageData(0, 0, w, h).data, w, h), pyr: null, s: { x: 0, y: 0 } }, extra);
}
async function addFiles(list) {
  const files = [...list].filter((f) => /^image\//.test(f.type) || /\.(jpe?g|png|webp|tiff?|heic)$/i.test(f.name));
  if (!files.length) return;
  if (isDemo || !frames.length) { frames = []; W0 = H0 = 0; isDemo = false; $('#demoNote').hidden = true; }
  let bad = 0;
  for (let i = 0; i < files.length; i++) {
    if (frames.length >= MAX_FRAMES) { status(`At most ${MAX_FRAMES} photos; the rest were skipped`); break; }
    status(`Loading ${i + 1}/${files.length}…`);
    let bmp;
    try { bmp = await createImageBitmap(files[i]); } catch (e) { bad++; continue; }
    if (!W0) { W0 = bmp.width; H0 = bmp.height; sizePreview(); }
    const f = makeFrame(files[i].name, bmp, { file: files[i], time: files[i].lastModified });
    if (!refFrame || !frames.length) refFrame = f;
    frames.push(f);
    if (bmp.close) bmp.close();
    await tick();
  }
  if (bad) status(`${bad} file(s) could not be decoded (HEIC? convert to JPEG)`);
  frames.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  st.n = Math.min(64, Math.max(2, frames.length));
  syncInputs();
  await runAlign();
}

/* ---------- Alignment ---------- */
const pyramidOf = (f) => f.pyr || (f.pyr = buildPyramid(f.gray));
async function runAlign() {
  if (!frames.length) { relayout(); return; }
  const tok = ++alignTok;
  if (!frames.includes(refFrame)) refFrame = frames[0];
  if (!st.align || frames.length < 2) frames.forEach((f) => { f.s = { x: 0, y: 0 }; });
  else {
    status('Aligning…');
    let ax = 0, ay = 0;
    frames[0].s = { x: 0, y: 0 };
    for (let i = 1; i < frames.length; i++) {
      const d = pairShift(pyramidOf(frames[i - 1]), pyramidOf(frames[i]));
      ax += d.x; ay += d.y; frames[i].s = { x: ax, y: ay };
      if (i % 2 === 0) { status(`Aligning ${i}/${frames.length - 1}…`); await tick(); if (tok !== alignTok) return; }
    }
    const { x: rx, y: ry } = refFrame.s;
    frames.forEach((f) => { f.s = { x: f.s.x - rx, y: f.s.y - ry }; });
    status('');
  }
  relayout();
}
function computeCrop() {
  let x0 = 0, y0 = 0, x1 = 1, y1 = 1;
  for (const f of frames.filter((f) => f.on)) {
    x0 = Math.max(x0, -f.s.x); x1 = Math.min(x1, 1 - f.s.x);
    y0 = Math.max(y0, -f.s.y); y1 = Math.min(y1, 1 - f.s.y);
  }
  if (x1 - x0 < 0.3 || y1 - y0 < 0.3) { status('Alignment looks off. Try turning auto-align off.'); x0 = y0 = 0; x1 = y1 = 1; }
  crop = { x0, y0, x1, y1 };
}
function rebuildAligned() {
  const { x0, y0, x1, y1 } = crop;
  OW = Math.max(1, Math.round((x1 - x0) * PW)); OH = Math.max(1, Math.round((y1 - y0) * PH));
  view.width = ov.width = scratch.width = OW; view.height = ov.height = scratch.height = OH;
  aligned = frames.map((f) => {
    sctx.clearRect(0, 0, OW, OH);
    sctx.drawImage(f.prev, -Math.round((x0 + f.s.x) * PW), -Math.round((y0 + f.s.y) * PH));
    return sctx.getImageData(0, 0, OW, OH).data;
  });
}
function relayout() {
  const has = frames.length > 0;
  $('#empty').hidden = has; $('#wrap').hidden = !has;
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
function maskAt(w, h) {
  if (maskEmpty) return null;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true }), { x0, y0, x1, y1 } = crop;
  x.drawImage(maskC, x0 * PW, y0 * PH, (x1 - x0) * PW, (y1 - y0) * PH, 0, 0, w, h);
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
  if (!frames.length || !aligned.length || !active().length) { LBL = null; vctx.clearRect(0, 0, view.width, view.height); drawOverlay(); return; }
  LBL = buildLabels(OW, OH, labelConfig(OW, OH, maskAt(OW, OH)));
  paint();
  drawOverlay();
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
function composeTo(img, L, R) {
  const o = img.data, bs = aligned[L.base], { lo, hi, fr } = R, fa = 255 - fr;
  for (let p = 0, q = 0, n = OW * OH; p < n; p++, q += 4) {
    const wb = L.WB[p];
    let c = aligned[lo[L.A[p]]], r = c[q], g = c[q + 1], b = c[q + 2];
    if (fr) { c = aligned[hi[L.A[p]]]; r = (r * fa + c[q] * fr) / 255; g = (g * fa + c[q + 1] * fr) / 255; b = (b * fa + c[q + 2] * fr) / 255; }
    if (wb) {
      const wa = 255 - wb;
      let d = aligned[lo[L.B[p]]], r2 = d[q], g2 = d[q + 1], b2 = d[q + 2];
      if (fr) { d = aligned[hi[L.B[p]]]; r2 = (r2 * fa + d[q] * fr) / 255; g2 = (g2 * fa + d[q + 1] * fr) / 255; b2 = (b2 * fa + d[q + 2] * fr) / 255; }
      r = (r * wa + r2 * wb) / 255; g = (g * wa + g2 * wb) / 255; b = (b * wa + b2 * wb) / 255;
    }
    if (L.M && L.M[p]) { const k = L.M[p] / 255; r += (bs[q] - r) * k; g += (bs[q + 1] - g) * k; b += (bs[q + 2] - b) * k; }
    o[q] = r; o[q + 1] = g; o[q + 2] = b; o[q + 3] = 255;
  }
  return img;
}
function paint() {
  if (!LBL) return;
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
  else if (on) status('Playback needs at least two active photos');
  $('#play').textContent = playing ? 'Pause' : 'Play';
  $('#play').setAttribute('aria-pressed', String(playing));
}
function animInfo() {
  const m = active().length, P = animPeriod();
  $('#animInfo').textContent = m > 1 ? `${P} steps · ${(P / st.animFps).toFixed(1)}s` : '';
  $('#gifInfo').textContent = m > 1 ? `${P * gifSub()} frames` : '';
}
$('#play').onclick = () => setPlaying(!playing);
$('#animReset').onclick = () => { animPhase = 0; paint(); };

/* ---------- Overlay: projection frame, grid lines, center, brush ---------- */
let hover = null;
const cssScale = () => OW / (ov.getBoundingClientRect().width || OW);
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
const pointerPos = (e) => { const r = ov.getBoundingClientRect(); return { x: ((e.clientX - r.left) * OW) / r.width, y: ((e.clientY - r.top) * OH) / r.height }; };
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
  if (!drag) { drawOverlay(); return; }
  if (drag.kind === 'center') setCenter(p);
  else if (drag.kind === 'proj') {
    const dx = (p.x - drag.start.x) / OW, dy = (p.y - drag.start.y) / OH;
    st.proj.quad = drag.orig.map(([u, v], i) => (drag.hit < 0 || drag.hit === i ? [u + dx, v + dy] : [u, v]));
    syncProjLabel(); schedule();
  } else { strokeTo(last, p); last = p; drawOverlay(); }
});
const endDrag = () => { if (drag && drag.kind === 'brush') schedule(); drag = null; };
ov.addEventListener('pointerup', endDrag);
ov.addEventListener('pointercancel', endDrag);
ov.addEventListener('pointerleave', () => { hover = null; if (!drag) drawOverlay(); });
$('#undo').onclick = () => { const u = undo.pop(); if (!u) return; mctx.putImageData(u.d, 0, 0); maskEmpty = u.e; schedule(); };
$('#clearMask').onclick = () => { if (!maskEmpty) pushUndo(); mctx.clearRect(0, 0, PW, PH); maskEmpty = true; schedule(); };
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !/INPUT|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); $('#undo').click(); }
});

/* ---------- Photo list ---------- */
function listFrames() {
  const L = $('#frames');
  L.textContent = '';
  frames.forEach((f, i) => {
    const row = document.createElement('div'); row.className = 'fr';
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = f.on; cb.setAttribute('aria-label', 'Include in composite');
    cb.onchange = () => { f.on = cb.checked; relayout(); };
    const th = document.createElement('canvas'); th.width = 64; th.height = Math.max(1, Math.round((64 * PH) / PW));
    th.getContext('2d').drawImage(f.prev, 0, 0, th.width, th.height);
    const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = `${i + 1}. ${f.name}`; nm.title = f.name;
    const sh = document.createElement('span'); sh.className = 'sh'; sh.textContent = st.align ? `${Math.round(f.s.x * W0)}, ${Math.round(f.s.y * H0)}` : '';
    const up = document.createElement('button'); up.textContent = '↑'; up.setAttribute('aria-label', 'Move up'); up.disabled = i === 0;
    const dn = document.createElement('button'); dn.textContent = '↓'; dn.setAttribute('aria-label', 'Move down'); dn.disabled = i === frames.length - 1;
    up.onclick = () => { [frames[i - 1], frames[i]] = [frames[i], frames[i - 1]]; runAlign(); };
    dn.onclick = () => { [frames[i + 1], frames[i]] = [frames[i], frames[i + 1]]; runAlign(); };
    row.append(cb, th, nm, sh, up, dn);
    L.append(row);
  });
  $('#count').textContent = frames.length ? `${active().length}/${frames.length}` : '';
  const sel = $('#base');
  sel.textContent = '';
  const o0 = document.createElement('option'); o0.value = '-1'; o0.textContent = 'Last active photo'; sel.append(o0);
  frames.forEach((f, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = `${i + 1}. ${f.name}`; sel.append(o); });
  sel.value = String(st.base >= 0 && st.base < frames.length ? st.base : -1);
  animInfo();
}

/* ---------- Settings bindings ---------- */
const KEYS = ['n', 'cx', 'cy', 'ang', 'feather', 'rev', 'rows', 'cols', 'order', 'edge', 'align', 'brush', 'showMask', 'base', 'animFps', 'animDir', 'animLoop', 'animSmooth'];
const PKEYS = ['roll', 'pitch', 'yaw', 'persp', 'scale', 'ox', 'oy'];
// Number boxes next to the sliders show values in display units (percent keys as 0..100)
const PCT = ['cx', 'cy', 'feather', 'ox', 'oy'];
const disp = (k, v) => (PCT.includes(k) ? String(Math.round(v * 100)) : k === 'scale' ? (+v).toFixed(2) : String(+(+v).toFixed(2)));
const setBox = (box, k, v) => { if (box && document.activeElement !== box) box.value = disp(k, v); };
function syncProjLabel() { $('#projState').innerHTML = st.proj.quad ? '<span class="tag">custom</span>' : ''; }
function syncInputs() {
  for (const k of KEYS) {
    const el = $('#' + k); if (!el) continue;
    if (el.type === 'checkbox') el.checked = !!st[k]; else if (k !== 'base') el.value = st[k];
    setBox($('#o-' + k), k, st[k]);
  }
  for (const k of PKEYS) { $('#p-' + k).value = st.proj[k]; setBox($('#o-p-' + k), k, st.proj[k]); }
  $('#panel').dataset.mode = st.mode;
  $$('[data-mode-btn]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.modeBtn === st.mode)));
  $$('[data-tool]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === st.tool)));
  ov.style.cursor = st.tool === 'center' ? 'crosshair' : st.tool === 'proj' ? 'move' : 'none';
  syncProjLabel();
  animInfo();
}
for (const k of KEYS) {
  const el = $('#' + k); if (!el) continue;
  el.addEventListener(el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input', () => {
    st[k] = el.type === 'checkbox' ? el.checked : ['order', 'edge', 'animDir', 'animLoop'].includes(k) ? el.value : +el.value;
    syncInputs();
    if (k === 'align') runAlign(); else if (k === 'brush' || k === 'showMask') drawOverlay(); else schedule();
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
$$('[data-tool]').forEach((b) => { b.onclick = () => { st.tool = b.dataset.tool; syncInputs(); drawOverlay(); }; });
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
$('#clear').onclick = () => { setPlaying(false); animPhase = 0; frames = []; refFrame = null; isDemo = false; maskEmpty = true; $('#demoNote').hidden = true; status(''); relayout(); };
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
  $('#vStep').textContent = e > s ? `one every ${((e - s) / (n - 1)).toFixed(2)} s` : 'End must be after start';
  $('#vGo').disabled = vBusy || !(e > s);
  ['vStart', 'vEnd', 'vCount', 'vSetStart', 'vSetEnd', 'vReplace'].forEach((id) => { $('#' + id).disabled = vBusy; });
  $('#vCancel').textContent = vBusy ? 'Stop' : 'Cancel';
}
function openVideo(file) {
  if (vBusy) return;
  if (vURL) URL.revokeObjectURL(vURL);
  vFile = file; vURL = URL.createObjectURL(file); vid.src = vURL;
  $('#vInfo').textContent = file.name; $('#vMsg').textContent = 'Loading video…'; $('#vStep').textContent = ''; $('#vGo').disabled = true;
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
  if (!Number.isFinite(d) || d <= 0) { $('#vMsg').textContent = 'Could not read the video duration. Try MP4 or WebM.'; return; }
  $('#vStart').value = 0; $('#vEnd').value = +d.toFixed(2); $('#vStart').max = $('#vEnd').max = d.toFixed(2);
  $('#vCount').value = 24;
  $('#vInfo').textContent = `${vFile.name} · ${vid.videoWidth}×${vid.videoHeight} · ${fmtT(d)}`;
  $('#vMsg').textContent = ''; vUpdate();
});
vid.addEventListener('error', () => {
  if (!vFile) return;
  $('#vMsg').textContent = 'Can’t decode this video. Convert to H.264 MP4 and try again.';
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
      const t = Math.max(0, Math.min(s + ((e - s) * i) / (n - 1), d - 0.04));
      $('#vMsg').textContent = `Extracting ${i + 1}/${n} (${fmtT(t)})…`;
      await seekTo(t);
      g.drawImage(vid, 0, 0, W, H);
      const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.95));
      if (!blob) throw new Error('JPEG encoding failed');
      out.push(new File([blob], `${stem}_${String(i + 1).padStart(3, '0')}_${t.toFixed(2)}s.jpg`, { type: 'image/jpeg', lastModified: t0 + Math.round(t * 1000) }));
    }
  } catch (x) { err = x; }
  vBusy = false; vid.controls = true; vUpdate();
  if (err) { $('#vMsg').textContent = 'Extraction failed: ' + (err.message || err); return; }
  if (vAbort) { $('#vMsg').textContent = `Stopped (${out.length} frames extracted, none added)`; return; }
  const replace = $('#vReplace').checked;
  closeVideo();
  if (replace) { frames = []; refFrame = null; }
  await addFiles(out);
  status(`Extracted ${out.length} frames from the video`);
};

/* ---------- Export: decode each original, accumulate integer weights ---------- */
$('#export').onclick = async () => {
  if (busy || !frames.length || !active().length) return;
  busy = true; const btn = $('#export'); btn.disabled = true;
  try {
    const lim = +$('#exSize').value, sc = lim ? Math.min(1, lim / Math.max(W0, H0)) : 1;
    const EW = Math.round(W0 * sc), EH = Math.round(H0 * sc), { x0, y0, x1, y1 } = crop;
    const ow = Math.round((x1 - x0) * EW), oh = Math.round((y1 - y0) * EH), n = ow * oh;
    status(`Computing slices ${ow}×${oh}…`); await tick();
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
      status(`Compositing ${++done}/${used.size}…`); await tick();
      const f = frames[fi], src = f.demo || (await createImageBitmap(f.file));
      cx.clearRect(0, 0, ow, oh);
      cx.drawImage(src, -(x0 + f.s.x) * EW, -(y0 + f.s.y) * EH, EW, EH);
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
    status('Export failed: ' + ((err && err.message) || err));
  }
  busy = false; btn.disabled = false;
};
/* ---------- GIF export: composite every playback step, quantize and encode per frame ---------- */
$('#gifExport').onclick = async () => {
  if (busy || !LBL) return;
  if (active().length < 2) { status('A GIF needs at least two active photos'); return; }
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
      status(`Rendering GIF ${i + 1}/${total}…`); await tick();
      fctx.putImageData(composeTo(img, LBL, remap(i / sub)), 0, 0);
      gctx.drawImage(full, 0, 0, gw, gh);
      gif.addFrame(gctx.getImageData(0, 0, gw, gh).data, delay, dither);
    }
    const blob = new Blob(gif.end(), { type: 'image/gif' });
    await deliver(blob, `timeslice-${st.mode}-${gw}x${gh}.gif`);
    status(`Exported GIF · ${gw}×${gh} · ${total} frames · ${(blob.size / 1048576).toFixed(1)} MB`);
  } catch (err) {
    status('GIF export failed: ' + ((err && err.message) || err));
  }
  busy = false; btn.disabled = false;
  if (was) setPlaying(true);
};
// In a claude.ai artifact use the platform download capability; on GitHub Pages / locally use a plain <a download>
const claudeDownloads = window.claude && window.claude.use ? Promise.resolve(window.claude.use('downloads')).catch(() => null) : Promise.resolve(null);
async function deliver(blob, name) {
  const dl = await claudeDownloads;
  if (dl) {
    try { await dl.save({ filename: name, data: blob }); status('Exported ' + name); return; }
    catch (e) { if (e && e.code === 'declined') { status('Save cancelled'); return; } }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  status('Exported ' + name);
  if (dl !== null || window.top !== window) { $('#dlgImg').src = url; try { $('#dlg').showModal(); } catch (e) { /* ignore */ } }
}

/* ---------- Demo ---------- */
function loadDemo() {
  W0 = 1200; H0 = 900; sizePreview(); isDemo = true; $('#demoNote').hidden = false;
  const scene = makeDemoScene(W0, H0, 12);
  frames = scene.frames.map((f, i) => makeFrame(f.name, f.canvas, { demo: f.canvas, time: i }));
  refFrame = frames[0];
  scene.paintMask(mctx, PW / W0); maskEmpty = false;
  Object.assign(st, { mode: 'rect', n: 12, cx: 0.5, cy: 0.3, feather: 0, rev: false, base: -1, showMask: false, tool: 'center', proj: { ...DEFAULT_PROJ } });
  syncInputs(); runAlign();
}
syncInputs();
loadDemo();
