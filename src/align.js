// Auto-alignment: gradient-image pyramid + normalized cross-correlation (NCC) translation search.
// Gradients are used instead of brightness because day and night differ hugely in brightness, while edges barely change.

/** RGBA → grayscale Float32Array */
export function toGray(rgba, w, h) {
  const d = new Float32Array(w * h);
  for (let i = 0, j = 0; i < d.length; i++, j += 4) d[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
  return { w, h, d };
}

function halve(g) {
  const w = g.w >> 1, h = g.h >> 1, d = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = 2 * y * g.w + 2 * x;
    d[y * w + x] = (g.d[i] + g.d[i + 1] + g.d[i + g.w] + g.d[i + g.w + 1]) / 4;
  }
  return { w, h, d };
}

function gradient(g) {
  const { w, h, d } = g, o = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    o[i] = Math.abs(d[i + 1] - d[i - 1]) + Math.abs(d[i + w] - d[i - w]);
  }
  return { w, h, d: o };
}

/** Grayscale → gradient pyramid (level 0 is largest, top level is < 100px wide) */
export function buildPyramid(gray) {
  const L = [gray];
  while (L[L.length - 1].w >= 100) L.push(halve(L[L.length - 1]));
  return L.map(gradient);
}

/** NCC between A(x) and B(x+s) */
function nccAt(A, B, sx, sy) {
  const w = A.w, h = A.h, m = 2;
  const xs = Math.max(m, m - sx), xe = Math.min(w - m, w - m - sx);
  const ys = Math.max(m, m - sy), ye = Math.min(h - m, h - m - sy);
  if (xe - xs < 8 || ye - ys < 8) return -2;
  let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, n = 0;
  const a = A.d, b = B.d;
  for (let y = ys; y < ye; y++) {
    let ia = y * w + xs, ib = (y + sy) * w + xs + sx;
    for (let x = xs; x < xe; x++, ia++, ib++) {
      const p = a[ia], q = b[ib];
      sa += p; sb += q; saa += p * p; sbb += q * q; sab += p * q;
    }
    n += xe - xs;
  }
  const va = saa - (sa * sa) / n, vb = sbb - (sb * sb) / n;
  if (va <= 1e-6 || vb <= 1e-6) return -2;
  return (sab - (sa * sb) / n) / Math.sqrt(va * vb);
}

/**
 * Finds the shift s of B relative to A such that B(x+s) ≈ A(x).
 * Searches ±12% of the frame at the top level, then refines ±2 px per level. Returns a normalized shift (fraction of width/height).
 */
export function pairShift(PA, PB, range = 0.12) {
  const top = PA.length - 1;
  let sx = 0, sy = 0;
  for (let l = top; l >= 0; l--) {
    const A = PA[l], B = PB[l];
    const rr = l === top ? Math.ceil(Math.max(A.w, A.h) * range) + 1 : 2;
    let best = -3, bx = sx, by = sy;
    for (let dy = -rr; dy <= rr; dy++) for (let dx = -rr; dx <= rr; dx++) {
      const v = nccAt(A, B, sx + dx, sy + dy);
      if (v > best) { best = v; bx = sx + dx; by = sy + dy; }
    }
    sx = bx; sy = by;
    if (l > 0) { sx *= 2; sy *= 2; }
  }
  return { x: sx / PA[0].w, y: sy / PA[0].h };
}
