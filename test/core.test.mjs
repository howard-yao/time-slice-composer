import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homographyFromQuad, invert3, applyH, quadFromParams, DEFAULT_PROJ } from '../src/projection.js';
import { buildLabels } from '../src/slicer.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('单位正方形的四个角映射到四边形的四个角', () => {
  const q = [[10, 20], [300, 40], [280, 250], [30, 200]];
  const H = homographyFromQuad(q);
  [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([u, v], i) => {
    const [x, y] = applyH(H, u, v);
    near(x, q[i][0]); near(y, q[i][1]);
  });
});

test('逆矩阵把四边形映射回单位正方形', () => {
  const q = [[0, 0], [200, 30], [220, 180], [-10, 160]];
  const Hi = invert3(homographyFromQuad(q));
  const [u, v] = applyH(Hi, 220, 180);
  near(u, 1); near(v, 1);
});

test('默认投影 = 刚好铺满画面', () => {
  const q = quadFromParams(DEFAULT_PROJ, 400, 300);
  assert.deepEqual(q.map((p) => p.map((x) => Math.round(x))), [[0, 0], [400, 0], [400, 300], [0, 300]]);
});

test('俯仰为正时上边变短（往远处倒）', () => {
  const q = quadFromParams({ ...DEFAULT_PROJ, pitch: 50, persp: 1 }, 400, 300);
  const top = q[1][0] - q[0][0], bottom = q[2][0] - q[3][0];
  assert.ok(top < bottom);
});

test('无投影时竖条按列均分到每张照片', () => {
  const L = buildLabels(8, 2, { act: [0, 1, 2, 3], mode: 'linear', n: 4, ang: 0, cx: 0.5, cy: 0.5, edge: 'clamp' });
  assert.deepEqual([...L.A.slice(0, 8)], [0, 0, 1, 1, 2, 2, 3, 3]);
});

test('方格在投影平面外按镜像延续', () => {
  // 图案平面只占画面左半边：右半边应镜像回来
  const w = 8, h = 1, H = homographyFromQuad([[0, 0], [4, 0], [4, 1], [0, 1]]);
  const L = buildLabels(w, h, { act: [0, 1, 2, 3], mode: 'grid', rows: 1, cols: 4, order: 'row', edge: 'mirror', Hi: invert3(H) });
  assert.deepEqual([...L.A], [0, 1, 2, 3, 3, 2, 1, 0]);
});
