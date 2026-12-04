import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homographyFromQuad, invert3, applyH, quadFromParams, DEFAULT_PROJ } from '../src/projection.js';
import { buildLabels } from '../src/slicer.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('unit square corners map to the quad corners', () => {
  const q = [[10, 20], [300, 40], [280, 250], [30, 200]];
  const H = homographyFromQuad(q);
  [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([u, v], i) => {
    const [x, y] = applyH(H, u, v);
    near(x, q[i][0]); near(y, q[i][1]);
  });
});

test('the inverse maps the quad back to the unit square', () => {
  const q = [[0, 0], [200, 30], [220, 180], [-10, 160]];
  const Hi = invert3(homographyFromQuad(q));
  const [u, v] = applyH(Hi, 220, 180);
  near(u, 1); near(v, 1);
});

test('default projection exactly fills the image', () => {
  const q = quadFromParams(DEFAULT_PROJ, 400, 300);
  assert.deepEqual(q.map((p) => p.map((x) => Math.round(x))), [[0, 0], [400, 0], [400, 300], [0, 300]]);
});

test('positive pitch shortens the top edge (tilts away)', () => {
  const q = quadFromParams({ ...DEFAULT_PROJ, pitch: 50, persp: 1 }, 400, 300);
  const top = q[1][0] - q[0][0], bottom = q[2][0] - q[3][0];
  assert.ok(top < bottom);
});

test('without projection, vertical strips split the columns evenly across photos', () => {
  const L = buildLabels(8, 2, { act: [0, 1, 2, 3], mode: 'linear', n: 4, ang: 0, cx: 0.5, cy: 0.5, edge: 'clamp' });
  assert.deepEqual([...L.A.slice(0, 8)], [0, 0, 1, 1, 2, 2, 3, 3]);
});

test('the grid mirrors outside the projected plane', () => {
  // the pattern plane covers only the left half, so the right half should mirror back
  const w = 8, h = 1, H = homographyFromQuad([[0, 0], [4, 0], [4, 1], [0, 1]]);
  const L = buildLabels(w, h, { act: [0, 1, 2, 3], mode: 'grid', rows: 1, cols: 4, order: 'row', edge: 'mirror', Hi: invert3(H) });
  assert.deepEqual([...L.A], [0, 1, 2, 3, 3, 2, 1, 0]);
});

test('circle and rotated grid edges are anti-aliased; flat areas are not blended', () => {
  const w = 64, h = 64, act = [0, 1, 2, 3];
  const L = buildLabels(w, h, { act, mode: 'circle', n: 4, cx: 0.5, cy: 0.5, edge: 'clamp' });
  const blended = [...L.WB].filter((v) => v > 0 && v < 255).length;
  assert.ok(blended > 40, `blended edge pixels: ${blended}`);
  assert.equal(L.WB[32 * w + 32], 0, 'center pixel is pure');
  for (let p = 0; p < w * h; p++) if (L.WB[p]) assert.notEqual(L.A[p], L.B[p]);
  const r = Math.PI / 7, Hi = invert3(homographyFromQuad([[0, 0], [w, 0], [w, h], [0, h]].map(([x, y]) => [w / 2 + (x - w / 2) * Math.cos(r) - (y - h / 2) * Math.sin(r), h / 2 + (x - w / 2) * Math.sin(r) + (y - h / 2) * Math.cos(r)])));
  const G = buildLabels(w, h, { act, mode: 'grid', rows: 4, cols: 4, order: 'row', edge: 'mirror', Hi });
  assert.ok([...G.WB].filter((v) => v > 0).length > 40, 'rotated grid edges blended');
});
