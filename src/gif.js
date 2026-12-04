// A minimal, dependency-free GIF89a encoder.
// Each frame gets its own ≤256-colour palette (5-bit-per-channel histogram + median cut), optional
// Floyd–Steinberg dithering, LZW compression, infinite loop. Good for a few hundred frames up to ~1000 px.

const chOf = (k, c) => (k >> (10 - 5 * c)) & 31;

/** Median cut: RGBA pixels → palette { pal: Uint8Array(768), n: number of colours } */
export function medianCut(rgba, maxColors = 256) {
  const hist = new Uint32Array(32768);
  for (let i = 0; i < rgba.length; i += 4) hist[((rgba[i] >> 3) << 10) | ((rgba[i + 1] >> 3) << 5) | (rgba[i + 2] >> 3)]++;
  let nk = 0;
  for (let k = 0; k < 32768; k++) if (hist[k]) nk++;
  const keys = new Int32Array(nk);
  for (let k = 0, j = 0; k < 32768; k++) if (hist[k]) keys[j++] = k;

  const makeBox = (lo, hi) => {
    let cnt = 0, range = -1, c = 0;
    for (let i = lo; i < hi; i++) cnt += hist[keys[i]];
    for (let ch = 0; ch < 3; ch++) {
      let mn = 31, mx = 0;
      for (let i = lo; i < hi; i++) { const v = chOf(keys[i], ch); if (v < mn) mn = v; if (v > mx) mx = v; }
      if (mx - mn > range) { range = mx - mn; c = ch; }
    }
    return { lo, hi, cnt, range, c };
  };
  const boxes = nk ? [makeBox(0, nk)] : [];
  while (boxes.length < maxColors) {
    let bi = -1, best = 0;
    boxes.forEach((b, i) => { const s = b.range * b.cnt; if (b.hi - b.lo > 1 && b.range > 0 && s > best) { best = s; bi = i; } });
    if (bi < 0) break;
    const b = boxes[bi], c = b.c;
    keys.subarray(b.lo, b.hi).sort((x, y) => chOf(x, c) - chOf(y, c));
    let acc = 0, mid = b.lo + 1;
    for (let i = b.lo; i < b.hi - 1; i++) { acc += hist[keys[i]]; if (acc * 2 >= b.cnt) { mid = i + 1; break; } mid = i + 2; }
    mid = Math.min(Math.max(mid, b.lo + 1), b.hi - 1);
    boxes.splice(bi, 1, makeBox(b.lo, mid), makeBox(mid, b.hi));
  }
  const pal = new Uint8Array(768);
  boxes.forEach((b, i) => {
    let r = 0, g = 0, bl = 0;
    for (let j = b.lo; j < b.hi; j++) {
      const k = keys[j], w = hist[k];
      r += ((chOf(k, 0) << 3) | 4) * w; g += ((chOf(k, 1) << 3) | 4) * w; bl += ((chOf(k, 2) << 3) | 4) * w;
    }
    pal[i * 3] = Math.round(r / b.cnt); pal[i * 3 + 1] = Math.round(g / b.cnt); pal[i * 3 + 2] = Math.round(bl / b.cnt);
  });
  return { pal, n: Math.max(1, boxes.length) };
}

/** Maps RGBA to palette indices; dither=true applies Floyd–Steinberg error diffusion */
export function indexFrame(rgba, w, h, pal, nc, dither) {
  const out = new Uint8Array(w * h), cache = new Int16Array(32768).fill(-1);
  const near = (r, g, b) => {
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let c = cache[key];
    if (c < 0) {
      const R = (r & 0xf8) | 4, G = (g & 0xf8) | 4, B = (b & 0xf8) | 4;
      let bd = Infinity;
      for (let i = 0; i < nc; i++) {
        const dr = pal[i * 3] - R, dg = pal[i * 3 + 1] - G, db = pal[i * 3 + 2] - B, d = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
        if (d < bd) { bd = d; c = i; }
      }
      cache[key] = c;
    }
    return c;
  };
  if (!dither) {
    for (let p = 0, q = 0; p < out.length; p++, q += 4) out[p] = near(rgba[q], rgba[q + 1], rgba[q + 2]);
    return out;
  }
  const cl = (v) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
  let e0 = new Float32Array((w + 2) * 3), e1 = new Float32Array((w + 2) * 3);
  for (let y = 0; y < h; y++) {
    e1.fill(0);
    for (let x = 0; x < w; x++) {
      const p = y * w + x, q = p * 4, ei = (x + 1) * 3;
      const r = cl(rgba[q] + e0[ei]), g = cl(rgba[q + 1] + e0[ei + 1]), b = cl(rgba[q + 2] + e0[ei + 2]);
      const c = near(r, g, b);
      out[p] = c;
      const er = r - pal[c * 3], eg = g - pal[c * 3 + 1], eb = b - pal[c * 3 + 2];
      e0[ei + 3] += er * 0.4375; e0[ei + 4] += eg * 0.4375; e0[ei + 5] += eb * 0.4375;
      e1[ei - 3] += er * 0.1875; e1[ei - 2] += eg * 0.1875; e1[ei - 1] += eb * 0.1875;
      e1[ei] += er * 0.3125; e1[ei + 1] += eg * 0.3125; e1[ei + 2] += eb * 0.3125;
      e1[ei + 3] += er * 0.0625; e1[ei + 4] += eg * 0.0625; e1[ei + 5] += eb * 0.0625;
    }
    [e0, e1] = [e1, e0];
  }
  return out;
}

// LZW dictionary: index = prefix code × 256 + next pixel, value = new code (0 = none)
const TRIE = new Int16Array(4096 * 256);

/** GIF variable-length LZW compression; returns the code stream bytes (not yet split into sub-blocks) */
export function lzwEncode(px, minCode = 8) {
  const CLEAR = 1 << minCode, EOI = CLEAR + 1;
  let buf = new Uint8Array(Math.max(1024, px.length >> 1)), len = 0;
  const byte = (b) => { if (len === buf.length) { const nb = new Uint8Array(len * 2); nb.set(buf); buf = nb; } buf[len++] = b; };
  let acc = 0, nbits = 0, size = minCode + 1, next = EOI + 1;
  const emit = (code) => { acc |= code << nbits; nbits += size; while (nbits >= 8) { byte(acc & 255); acc >>>= 8; nbits -= 8; } };
  TRIE.fill(0);
  emit(CLEAR);
  let prefix = px[0];
  for (let i = 1; i < px.length; i++) {
    const k = px[i], key = prefix * 256 + k, c = TRIE[key];
    if (c) { prefix = c; continue; }
    emit(prefix);
    if (next === 4096) { emit(CLEAR); TRIE.fill(0); size = minCode + 1; next = EOI + 1; }
    else { if (next >= 1 << size) size++; TRIE[key] = next++; }
    prefix = k;
  }
  emit(prefix);
  emit(EOI);
  if (nbits > 0) byte(acc & 255);
  return buf.subarray(0, len);
}

/** Usage: const g = new GifWriter(w, h); g.addFrame(rgba, delay in 1/100 s); new Blob(g.end(), {type:'image/gif'}) */
export class GifWriter {
  constructor(w, h, loop = 0) {
    this.w = w; this.h = h;
    const ascii = (s) => [...s].map((c) => c.charCodeAt(0));
    this.parts = [new Uint8Array([
      ...ascii('GIF89a'), w & 255, w >> 8, h & 255, h >> 8, 0, 0, 0,
      0x21, 0xff, 11, ...ascii('NETSCAPE2.0'), 3, 1, loop & 255, loop >> 8, 0,
    ])];
  }
  addFrame(rgba, delayCs = 10, dither = true) {
    const { w, h } = this, { pal, n } = medianCut(rgba), idx = indexFrame(rgba, w, h, pal, n, dither);
    const head = new Uint8Array([
      0x21, 0xf9, 4, 0, delayCs & 255, (delayCs >> 8) & 255, 0, 0,
      0x2c, 0, 0, 0, 0, w & 255, w >> 8, h & 255, h >> 8, 0x87, // 0x87: 256-colour local palette
    ]);
    const data = lzwEncode(idx, 8), nb = Math.ceil(data.length / 255), body = new Uint8Array(data.length + nb + 2);
    body[0] = 8;
    let o = 1;
    for (let i = 0; i < data.length; i += 255) {
      const l = Math.min(255, data.length - i);
      body[o++] = l; body.set(data.subarray(i, i + l), o); o += l;
    }
    body[o] = 0;
    this.parts.push(head, pal, body);
  }
  end() { this.parts.push(new Uint8Array([0x3b])); return this.parts; }
}
