// Slicing: decides which photo each output pixel comes from.
// Pipeline: pixel (x,y) --inverse homography--> pattern space (u,v) --pattern fn--> t ∈ [0,1) --> slice index --> photo index
// To add a pattern, add a function returning t to PATTERNS.

export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

/** How continuous patterns handle t outside 0..1 */
const EDGE_T = {
  clamp: (t) => (t < 0 ? 0 : t >= 1 ? 0.999999 : t),
  repeat: (t) => t - Math.floor(t),
  mirror: (t) => { const f = t - 2 * Math.floor(t / 2), r = f > 1 ? 2 - f : f; return r >= 1 ? 0.999999 : r; },
};
/** How the grid handles cells outside the plane */
const EDGE_I = {
  clamp: (k, n) => (k < 0 ? 0 : k >= n ? n - 1 : k),
  repeat: (k, n) => ((k % n) + n) % n,
  mirror: (k, n) => { const p = 2 * n, m = ((k % p) + p) % p; return m >= n ? p - 1 - m : m; },
};

/** Continuous patterns: return an unclamped t (0..1 in pattern space spans one full set of slices) */
const PATTERNS = {
  rect(c) {
    const hl = Math.max(c.cx, 1e-3), hr = Math.max(1 - c.cx, 1e-3), ht = Math.max(c.cy, 1e-3), hb = Math.max(1 - c.cy, 1e-3);
    return (u, v) => { const dx = u - c.cx, dy = v - c.cy; return Math.max(dx < 0 ? -dx / hl : dx / hr, dy < 0 ? -dy / ht : dy / hb); };
  },
  circle(c, ar) {
    let md = 1e-6;
    for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) md = Math.max(md, Math.hypot((u - c.cx) * ar, v - c.cy));
    return (u, v) => Math.hypot((u - c.cx) * ar, v - c.cy) / md;
  },
  linear(c, ar) {
    const th = (c.ang * Math.PI) / 180, co = Math.cos(th), si = Math.sin(th);
    const ps = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => u * ar * co + v * si);
    const lo = Math.min(...ps), span = Math.max(...ps) - lo || 1;
    return (u, v) => (u * ar * co + v * si - lo) / span;
  },
  angular(c, ar) {
    const th = (c.ang * Math.PI) / 180, T = 2 * Math.PI;
    return (u, v) => { const a = (Math.atan2(v - c.cy, (u - c.cx) * ar) - th) / T; return a - Math.floor(a); };
  },
};

/**
 * @param {number} w output width
 * @param {number} h output height
 * @param {object} c config:
 *   act      indices of active photos, in time order
 *   mode     'rect' | 'circle' | 'linear' | 'angular' | 'grid'
 *   n        number of slices for continuous patterns
 *   feather  edge feather 0..1 (fraction of one slice width)
 *   rev      reverse time direction
 *   cx, cy   pattern center (pattern space, 0..1)
 *   ang      angle (stripes / wedges)
 *   rows, cols, order, seed   grid parameters
 *   edge     'clamp' | 'repeat' | 'mirror'  what to do outside the projected plane
 *   Hi       3×3 matrix pixel → pattern space (default = fills the image)
 *   M        mask (Uint8, 0..255), may be null
 *   base     photo index used inside the mask
 * @returns {{A:Uint8Array,B:Uint8Array,WB:Uint8Array,M:Uint8Array|null,base:number}}
 *   each pixel = photo A ×(1-WB/255) + photo B ×(WB/255), then blended with the base photo by M
 */
export function buildLabels(w, h, c) {
  const act = c.act, m = act.length, n = w * h;
  const A = new Uint8Array(n), B = new Uint8Array(n), WB = new Uint8Array(n);
  const pick = (k, G) => { if (c.rev) k = G - 1 - k; return act[G > 1 ? Math.round((k * (m - 1)) / (G - 1)) : 0]; };
  const H = c.Hi || [1 / w, 0, 0, 0, 1 / h, 0, 0, 0, 1];
  const edgeT = EDGE_T[c.edge] || EDGE_T.clamp, edgeI = EDGE_I[c.edge] || EDGE_I.clamp;

  if (c.mode === 'grid') {
    const R = Math.max(1, c.rows | 0), C = Math.max(1, c.cols | 0);
    let G = R * C;
    const perm = [...Array(G).keys()];
    if (c.order === 'random') {
      const r = rng((c.seed || 1) * 7919);
      for (let i = G - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [perm[i], perm[j]] = [perm[j], perm[i]]; }
    }
    if (c.order === 'diag') G = R + C - 1;
    if (c.order === 'ring') G = Math.ceil(Math.min(R, C) / 2);
    const cell = (r, k) => {
      switch (c.order) {
        case 'row': return r * C + k;
        case 'snake': return r * C + (r % 2 ? C - 1 - k : k);
        case 'col': return k * R + r;
        case 'diag': return r + k;
        case 'ring': return Math.min(r, k, R - 1 - r, C - 1 - k);
        default: return perm[r * C + k];
      }
    };
    const lut = new Uint8Array(G);
    for (let k = 0; k < G; k++) lut[k] = pick(k, G);
    const far = lut[G - 1];
    for (let y = 0; y < h; y++) {
      const py = y + 0.5, bu = H[1] * py + H[2], bv = H[4] * py + H[5], bw = H[7] * py + H[8];
      for (let x = 0, p = y * w; x < w; x++, p++) {
        const px = x + 0.5, W = H[6] * px + bw;
        if (W <= 0) { A[p] = B[p] = far; continue; }
        const u = (H[0] * px + bu) / W, v = (H[3] * px + bv) / W;
        A[p] = B[p] = lut[cell(edgeI(Math.floor(v * R), R), edgeI(Math.floor(u * C), C))];
      }
    }
  } else {
    const N = Math.max(1, c.n | 0), f = c.feather || 0, hf = f / 2;
    const tf = (PATTERNS[c.mode] || PATTERNS.rect)(c, w / h);
    const lut = new Uint8Array(N);
    for (let k = 0; k < N; k++) lut[k] = pick(k, N);
    for (let y = 0; y < h; y++) {
      const py = y + 0.5, bu = H[1] * py + H[2], bv = H[4] * py + H[5], bw = H[7] * py + H[8];
      for (let x = 0, p = y * w; x < w; x++, p++) {
        const px = x + 0.5, W = H[6] * px + bw;
        if (W <= 0) { A[p] = B[p] = lut[N - 1]; continue; }
        const s = edgeT(tf((H[0] * px + bu) / W, (H[3] * px + bv) / W)) * N;
        const k = s | 0, fr = s - k;
        if (hf > 0 && fr > 1 - hf && k < N - 1) { A[p] = lut[k]; B[p] = lut[k + 1]; WB[p] = Math.round(((fr - 1 + hf) / f) * 255); }
        else if (hf > 0 && fr < hf && k > 0) { A[p] = lut[k - 1]; B[p] = lut[k]; WB[p] = Math.round(((fr + hf) / f) * 255); }
        else A[p] = B[p] = lut[k];
      }
    }
  }
  return { A, B, WB, M: c.M || null, base: c.base };
}

/**
 * Animation: shifts every photo's position on the timeline by s steps. j is the photo's position in the active list (0..m-1).
 * loop=true: wrap around (after the last photo comes the first); false: ping-pong, turning back at the ends with no jump.
 */
export function cyclePos(j, s, m, loop) {
  if (m <= 1) return 0;
  const P = loop ? m : 2 * m - 2, q = (((j + s) % P) + P) % P;
  return q < m ? q : P - q;
}
/** Number of steps in one full animation loop */
export const cycleLength = (m, loop) => (m <= 1 ? 1 : loop ? m : 2 * m - 2);
