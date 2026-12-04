import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cyclePos, cycleLength } from '../src/slicer.js';
import { lzwEncode, medianCut, indexFrame, GifWriter } from '../src/gif.js';

test('ping-pong loop turns back at the last photo with no jump', () => {
  const seq = [...Array(7).keys()].map((s) => cyclePos(0, s, 4, false));
  assert.deepEqual(seq, [0, 1, 2, 3, 2, 1, 0]);
  assert.equal(cycleLength(4, false), 6);
  assert.equal(cyclePos(1, -2, 4, false), 1);
});

test('wrap-around loop and a single photo', () => {
  assert.equal(cyclePos(3, 1, 4, true), 0);
  assert.equal(cyclePos(0, -1, 4, true), 3);
  assert.equal(cycleLength(4, true), 4);
  assert.equal(cyclePos(0, 5, 1, false), 0);
  assert.equal(cycleLength(1, true), 1);
});

// GIF LZW decoder used by the tests
function lzwDecode(bytes, minCode) {
  let pos = 0, bit = 0;
  const read = (n) => { let v = 0; for (let i = 0; i < n; i++) { v |= ((bytes[pos] >> bit) & 1) << i; if (++bit === 8) { bit = 0; pos++; } } return v; };
  const CLEAR = 1 << minCode, EOI = CLEAR + 1, out = [];
  let size, dict, prev;
  const reset = () => { dict = [...Array(CLEAR + 2).keys()].map((i) => [i]); size = minCode + 1; prev = null; };
  reset();
  for (;;) {
    const c = read(size);
    if (c === CLEAR) { reset(); continue; }
    if (c === EOI) break;
    const e = c < dict.length ? dict[c] : [...prev, prev[0]];
    for (const v of e) out.push(v);
    if (prev) dict.push([...prev, e[0]]);
    if (dict.length === 1 << size && size < 12) size++;
    prev = e;
  }
  return out;
}

test('LZW round-trips losslessly (including CLEAR when the dictionary fills up)', () => {
  let s = 7;
  const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s >>> 24; };
  const px = new Uint8Array(60000);
  for (let i = 0; i < px.length; i++) px[i] = i % 5000 < 2500 ? r() : (i >> 6) & 3;
  assert.deepEqual(lzwDecode(lzwEncode(px, 8), 8), [...px]);
  assert.deepEqual(lzwDecode(lzwEncode(new Uint8Array([9]), 8), 8), [9]);
});

test('an image with < 256 colours gets a distinct index per colour', () => {
  const cols = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [250, 250, 250]], w = 8, h = 2, rgba = new Uint8Array(w * h * 4);
  for (let p = 0; p < w * h; p++) rgba.set([...cols[p % 4], 255], p * 4);
  const { pal, n } = medianCut(rgba);
  assert.equal(n, 4);
  const idx = indexFrame(rgba, w, h, pal, n, false);
  for (let p = 0; p < w * h; p++) {
    const c = idx[p];
    cols[p % 4].forEach((v, k) => assert.ok(Math.abs(pal[c * 3 + k] - v) <= 4));
    assert.equal(idx[p], idx[p % 4]);
  }
  const g = new GifWriter(w, h);
  g.addFrame(rgba, 10); g.addFrame(rgba, 10, false);
  const parts = g.end(), all = Buffer.concat(parts.map((u) => Buffer.from(u)));
  assert.equal(all.subarray(0, 6).toString(), 'GIF89a');
  assert.equal(all[all.length - 1], 0x3b);
});
