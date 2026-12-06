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
    return (u, v) => { const dx = (u - c.cx) * ar, dy = v - c.cy; return Math.sqrt(dx * dx + dy * dy) / md; };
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
 *   ar       aspect ratio of the whole output (default w / h; set it when labelling a sub-region)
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
    // pattern coords (in cells) for one row of pixel centers plus one extra column; reused as the
    // "row below" of the previous row, so every point is computed once
    const rowUV = (y, U, V) => {
      const py = y + 0.5, bu = H[1] * py + H[2], bv = H[4] * py + H[5], bw = H[7] * py + H[8];
      for (let x = 0; x <= w; x++) {
        const px = x + 0.5, W = H[6] * px + bw;
        if (W > 0) { U[x] = ((H[0] * px + bu) / W) * C; V[x] = ((H[3] * px + bv) / W) * R; } else U[x] = V[x] = NaN;
      }
    };
    let U0 = new Float64Array(w + 1), V0 = new Float64Array(w + 1), U1 = new Float64Array(w + 1), V1 = new Float64Array(w + 1);
    rowUV(0, U0, V0);
    for (let y = 0; y < h; y++) {
      rowUV(y + 1, U1, V1);
      for (let x = 0, p = y * w; x < w; x++, p++) {
        const uu = U0[x], vv = V0[x];
        if (uu !== uu) { A[p] = B[p] = far; continue; } // NaN: behind the horizon
        const ci = Math.floor(uu), ri = Math.floor(vv), own = lut[cell(edgeI(ri, R), edgeI(ci, C))];
        A[p] = B[p] = own;
        // anti-aliasing: within half a pixel of a cell edge, blend with the cell across it
        const ax = U0[x + 1] - uu, ay = U1[x] - uu, bx = V0[x + 1] - vv, by = V1[x] - vv, du = Math.sqrt(ax * ax + ay * ay), dv = Math.sqrt(bx * bx + by * by);
        if (!(du > 0 && dv > 0)) continue;
        const fx = uu - ci, fy = vv - ri, ex = Math.min(fx, 1 - fx) / du, ey = Math.min(fy, 1 - fy) / dv, e = Math.min(ex, ey);
        if (!(e < 0.5)) continue;
        const nb = ex <= ey ? lut[cell(edgeI(ri, R), edgeI(ci + (fx < 0.5 ? -1 : 1), C))] : lut[cell(edgeI(ri + (fy < 0.5 ? -1 : 1), R), edgeI(ci, C))];
        if (nb !== own) { B[p] = nb; WB[p] = Math.round((0.5 - e) * 255); }
      }
      [U0, U1] = [U1, U0]; [V0, V1] = [V1, V0];
    }
  } else {
    const N = Math.max(1, c.n | 0), f = c.feather || 0;
    const tf = (PATTERNS[c.mode] || PATTERNS.rect)(c, c.ar || w / h);
    const lut = new Uint8Array(N);
    for (let k = 0; k < N; k++) lut[k] = pick(k, N);
    const wrap = (d) => (d > 0.5 ? d - 1 : d < -0.5 ? d + 1 : d); // wedges wrap from 1 back to 0
    const rowT = (y, T) => { // pattern t for one row of pixel centers plus one extra column
      const py = y + 0.5, bu = H[1] * py + H[2], bv = H[4] * py + H[5], bw = H[7] * py + H[8];
      for (let x = 0; x <= w; x++) {
        const px = x + 0.5, W = H[6] * px + bw;
        T[x] = W > 0 ? tf((H[0] * px + bu) / W, (H[3] * px + bv) / W) : NaN;
      }
    };
    let T0 = new Float64Array(w + 1), T1 = new Float64Array(w + 1);
    rowT(0, T0);
    for (let y = 0; y < h; y++) {
      rowT(y + 1, T1);
      for (let x = 0, p = y * w; x < w; x++, p++) {
        const t = T0[x];
        if (t !== t) { A[p] = B[p] = lut[N - 1]; continue; } // NaN: behind the horizon
        // anti-aliasing: how much of the pattern one pixel spans (in slices); blend at least that wide
        const tx = T0[x + 1], ty = T1[x];
        let ds = 0;
        if (tx === tx && ty === ty) { const gx = wrap(tx - t), gy = wrap(ty - t); ds = Math.min(1, N * Math.sqrt(gx * gx + gy * gy)); }
        const fw = Math.max(f, ds), hw = fw / 2, s = edgeT(t) * N, k = s | 0, fr = s - k;
        A[p] = B[p] = lut[k];
        if (hw > 0 && fr > 1 - hw && k < N - 1) {
          const wb = Math.round(((fr - 1 + hw) / fw) * 255);
          if (wb > 0) { B[p] = lut[k + 1]; WB[p] = wb; }
        } else if (hw > 0 && fr < hw && k > 0) {
          const wb = Math.round(((fr + hw) / fw) * 255);
          if (wb < 255) { A[p] = lut[k - 1]; WB[p] = wb; }
        }
      }
      [T0, T1] = [T1, T0];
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
