import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPyramid, pairShift } from '../src/align.js';
import { eccPrep, eccAlign, warpPerspective, clipConvex, inscribedRect, mul3 } from '../src/ecc.js';
import { applyH, invert3 } from '../src/projection.js';

// A textured test scene: random soft blobs plus hard-edged boxes, like buildings against a sky
function scene(w, h, seed = 3) {
  let s = seed;
  const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const d = new Float32Array(w * h).fill(90);
  for (let k = 0; k < 40; k++) {
    const cx = r() * w, cy = r() * h, rad = 6 + r() * 30, v = (r() - 0.5) * 160;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const q = ((x - cx) ** 2 + (y - cy) ** 2) / (rad * rad); if (q < 4) d[y * w + x] += v * Math.exp(-q); }
  }
  for (let k = 0; k < 14; k++) {
    const x0 = r() * w, y0 = r() * h, bw = 10 + r() * 60, bh = 10 + r() * 60, v = (r() - 0.5) * 120;
    for (let y = Math.max(0, y0 | 0); y < Math.min(h, y0 + bh); y++) for (let x = Math.max(0, x0 | 0); x < Math.min(w, x0 + bw); x++) d[y * w + x] += v;
  }
  return d;
}
const toRGBA = (d) => { const o = new Uint8ClampedArray(d.length * 4); d.forEach((v, i) => { o[i * 4] = o[i * 4 + 1] = o[i * 4 + 2] = v; o[i * 4 + 3] = 255; }); return o; };
const fromRGBA = (o, w, h, gain = 1, bias = 0) => { const d = new Float32Array(w * h); for (let i = 0; i < d.length; i++) d[i] = o[i * 4] * gain + bias; return d; };

// Builds an image I with I(W(x)) = T(x) for a known normalized warp W, then checks ECC recovers W
function recover(Wtrue, model, gain = 1, bias = 0) {
  const w = 320, h = 240, T = scene(w, h), D = [w, 0, 0, 0, h, 0, 0, 0, 1];
  const A = mul3(mul3(D, invert3(Wtrue)), invert3(D)); // output pixel → source pixel
  const I = fromRGBA(warpPerspective(toRGBA(T), w, h, A, w, h), w, h, gain, bias);
  const PT = buildPyramid({ w, h, d: T }), PI = buildPyramid({ w, h, d: I });
  const t = pairShift(PT, PI), H0 = [1, 0, t.x, 0, 1, t.y, 0, 0, 1];
  const r = eccAlign(eccPrep(PT), eccPrep(PI), H0, model);
  let err = 0; // max error in pixels over an inner grid
  for (const u of [0.2, 0.5, 0.8]) for (const v of [0.2, 0.5, 0.8]) {
    const [a, b] = applyH(r.H, u, v), [c, d] = applyH(Wtrue, u, v);
    err = Math.max(err, Math.hypot((a - c) * w, (b - d) * h));
  }
  return { r, err };
}
const rotScale = (deg, sc, tx, ty, aspect) => { // a pixel-space rotation+scale, written in normalized coords
  const c = Math.cos(deg * Math.PI / 180) * sc, s = Math.sin(deg * Math.PI / 180) * sc;
  return [c, -s / aspect, tx, s * aspect, c, ty, 0, 0, 1];
};

test('ECC recovers a rotation + scale + shift', () => {
  const { r, err } = recover(rotScale(2.5, 1.03, 0.02, -0.015, 320 / 240), 'similarity');
  assert.ok(r.ok, 'accepted'); assert.ok(err < 0.6, `error ${err.toFixed(3)} px`);
});

test('ECC recovers a perspective warp despite a brightness change', () => {
  const W = [1.01, 0.02, 0.01, -0.015, 0.99, 0.02, 0.04, -0.03, 1];
  const { r, err } = recover(W, 'homography', 0.5, 20);
  assert.ok(r.ok, 'accepted'); assert.ok(err < 0.8, `error ${err.toFixed(3)} px`);
  assert.ok(r.rho > r.rho0, 'correlation improved');
});

test('warpPerspective with the identity copies the image', () => {
  const src = toRGBA(scene(40, 30)), out = warpPerspective(src, 40, 30, [1, 0, 0, 0, 1, 0, 0, 0, 1], 40, 30);
  assert.deepEqual([...out], [...src]);
});

test('crop: intersection of two shifted squares and its inscribed rectangle', () => {
  const sq = [[0, 0], [1, 0], [1, 1], [0, 1]], moved = sq.map(([x, y]) => [x + 0.1, y - 0.05]);
  const r = inscribedRect(clipConvex(sq, moved));
  [[r.x0, 0.1], [r.y0, 0], [r.x1, 1], [r.y1, 0.95]].forEach(([a, b]) => assert.ok(Math.abs(a - b) < 1e-3, `${a} ≉ ${b}`));
});

test('trackPoint finds a feature after a sub-pixel shift and a brightness change', async () => {
  const { trackPoint } = await import('../src/ecc.js');
  const w = 320, h = 240, T = fromRGBA(toRGBA(scene(w, h, 9)), w, h), dx = 5.3, dy = -3.7; // real photos live in 0..255
  const I = fromRGBA(warpPerspective(toRGBA(T), w, h, [1, 0, -dx, 0, 1, -dy, 0, 0, 1], w, h), w, h, 0.45, 25);
  const PA = eccPrep(buildPyramid({ w, h, d: T })), PB = eccPrep(buildPyramid({ w, h, d: I }));
  for (const [u, v] of [[0.3, 0.4], [0.6, 0.55], [0.45, 0.7]]) {
    const r = trackPoint(PA, PB, u, v, u, v); // no prior: start at the same spot
    assert.ok(r && r.score > 0.8, 'found');
    assert.ok(Math.hypot(r.u * w - (u * w + dx), r.v * h - (v * h + dy)) < 0.35, `off by ${Math.hypot(r.u * w - (u * w + dx), r.v * h - (v * h + dy)).toFixed(2)} px`);
  }
});

test('fitPoints: exact similarity from 3 points, perspective with an outlier rejected', async () => {
  const { fitPoints } = await import('../src/ecc.js');
  const S = [[100, 80], [900, 120], [500, 600], [150, 700], [820, 650], [480, 300]];
  const sim = [Math.cos(0.05) * 1.02, -Math.sin(0.05) * 1.02, 12, Math.sin(0.05) * 1.02, Math.cos(0.05) * 1.02, -7, 0, 0, 1];
  const r1 = fitPoints(S.slice(0, 3), S.slice(0, 3).map(([x, y]) => applyH(sim, x, y).slice(0, 2)), 'similarity');
  r1.H.forEach((v, i) => assert.ok(Math.abs(v - sim[i]) < 1e-6));
  const Hp = [1.02, 0.03, 15, -0.02, 0.98, 9, 4e-5, -3e-5, 1];
  const D = S.map(([x, y]) => applyH(Hp, x, y).slice(0, 2));
  D[2] = [D[2][0] + 40, D[2][1] - 25]; // a badly tracked point
  const r2 = fitPoints(S, D, 'homography', 3);
  assert.equal(r2.inliers[2], false, 'outlier flagged');
  assert.equal(r2.inliers.filter(Boolean).length, 5);
  for (const [x, y] of [[300, 300], [700, 500]]) {
    const [a, b] = applyH(r2.H, x, y), [c, d] = applyH(Hp, x, y);
    assert.ok(Math.hypot(a - c, b - d) < 0.05);
  }  const r3 = fitPoints(S, D, 'homography', 3, [false, false, true]); // a point you placed by hand is kept
  assert.equal(r3.inliers[2], true);
});

test('snapCorner moves a click onto the nearby corner of a box', async () => {
  const { snapCorner } = await import('../src/ecc.js');
  const w = 100, h = 80, d = new Float32Array(w * h).fill(40);
  for (let y = 30; y < h; y++) for (let x = 50; x < w; x++) d[y * w + x] = 200; // box with its top-left corner at (50, 30)
  const r = snapCorner({ w, h, d }, 46.5 / w, 34.5 / h, 6);
  assert.ok(Math.hypot(r.u * w - 50, r.v * h - 30) <= 2.5, `snapped to ${(r.u * w).toFixed(1)}, ${(r.v * h).toFixed(1)}`);
  const flat = snapCorner({ w, h, d }, 20 / w, 10 / h, 6);
  assert.ok(flat.strength < 1, 'flat area has no corner');
});
