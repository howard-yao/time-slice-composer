// ECC alignment (Evangelidis & Psarakis, 2008): refines a translation guess into a rotation + scale
// or full perspective warp by maximizing the correlation coefficient between gradient images.
// Correlation is invariant to brightness/contrast changes, which matters for day → night sequences.
// All warps are 3×3, row-major, in normalized image coordinates (0..1), mapping template → image.
import { invert3, applyH } from './projection.js';

export const mul3 = (A, B) => [
  A[0] * B[0] + A[1] * B[3] + A[2] * B[6], A[0] * B[1] + A[1] * B[4] + A[2] * B[7], A[0] * B[2] + A[1] * B[5] + A[2] * B[8],
  A[3] * B[0] + A[4] * B[3] + A[5] * B[6], A[3] * B[1] + A[4] * B[4] + A[5] * B[7], A[3] * B[2] + A[4] * B[5] + A[5] * B[8],
  A[6] * B[0] + A[7] * B[3] + A[8] * B[6], A[6] * B[1] + A[7] * B[4] + A[8] * B[7], A[6] * B[2] + A[7] * B[5] + A[8] * B[8],
];
const norm3 = (H) => H.map((v) => v / H[8]);
const NP = { similarity: 4, affine: 6, homography: 8 };

/** Smooths each level of a gradient pyramid (1-2-1 blur) and precomputes its x / y derivatives */
export function eccPrep(pyr) {
  return pyr.map(({ w, h, d }) => {
    const t = new Float32Array(w * h), b = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      t[i] = ((x > 0 ? d[i - 1] : d[i]) + 2 * d[i] + (x < w - 1 ? d[i + 1] : d[i])) * 0.25;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      b[i] = ((y > 0 ? t[i - w] : t[i]) + 2 * t[i] + (y < h - 1 ? t[i + w] : t[i])) * 0.25;
    }
    const gx = new Float32Array(w * h), gy = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      gx[i] = (b[i + 1] - b[i - 1]) * 0.5; gy[i] = (b[i + w] - b[i - w]) * 0.5;
    }
    return { w, h, d: b, gx, gy };
  });
}

function toParams(H, model) {
  H = norm3(H);
  if (model === 'similarity') return [(H[0] + H[4]) / 2, (H[3] - H[1]) / 2, H[2], H[5]];
  if (model === 'affine') return H.slice(0, 6);
  return H.slice(0, 8);
}
function fromParams(p, model) {
  if (model === 'similarity') return [p[0], -p[1], p[2], p[1], p[0], p[3], 0, 0, 1];
  if (model === 'affine') return [...p, 0, 0, 1];
  return [...p, 1];
}
function solve(A, b, n) { // Gaussian elimination with partial pivoting; A is n×n row-major
  const M = [];
  for (let i = 0; i < n; i++) { M.push([...A.slice(i * n, i * n + n), b[i]]); }
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-12) return null;
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = c + 1; r < n; r++) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) { let s = M[r][n]; for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k]; x[r] = s / M[r][r]; }
  return x;
}

/**
 * ECC iterations on one pyramid level. H is in pixel-index coordinates of that level.
 * With maxIt = 0 it only measures the correlation coefficient of H.
 */
function eccLevel(T, I, H, model, maxIt, stride) {
  const { w, h } = T, n = NP[model], G = new Float64Array(n);
  const sG = new Float64Array(n), sGI = new Float64Array(n), sGT = new Float64Array(n), HS = new Float64Array(n * n);
  let p = toParams(H, model), rho = -2;
  for (let it = 0; ; it++) {
    const M = fromParams(p, model);
    sG.fill(0); sGI.fill(0); sGT.fill(0); HS.fill(0);
    let N = 0, sI = 0, sT = 0, sII = 0, sTT = 0, sIT = 0;
    for (let y = 2; y < h - 2; y += stride) for (let x = 2; x < w - 2; x += stride) {
      const den = M[6] * x + M[7] * y + M[8], wx = (M[0] * x + M[1] * y + M[2]) / den, wy = (M[3] * x + M[4] * y + M[5]) / den;
      if (!(wx >= 1 && wy >= 1 && wx < w - 2 && wy < h - 2)) continue;
      const ix = wx | 0, iy = wy | 0, fx = wx - ix, fy = wy - iy, k = iy * w + ix;
      const a = (1 - fx) * (1 - fy), b = fx * (1 - fy), c = (1 - fx) * fy, e = fx * fy;
      const Iv = I.d[k] * a + I.d[k + 1] * b + I.d[k + w] * c + I.d[k + w + 1] * e;
      const Tv = T.d[y * w + x];
      N++; sI += Iv; sT += Tv; sII += Iv * Iv; sTT += Tv * Tv; sIT += Iv * Tv;
      if (!maxIt) continue;
      const gx = I.gx[k] * a + I.gx[k + 1] * b + I.gx[k + w] * c + I.gx[k + w + 1] * e;
      const gy = I.gy[k] * a + I.gy[k + 1] * b + I.gy[k + w] * c + I.gy[k + w + 1] * e;
      if (model === 'similarity') { G[0] = gx * x + gy * y; G[1] = gy * x - gx * y; G[2] = gx; G[3] = gy; }
      else if (model === 'affine') { G[0] = gx * x; G[1] = gx * y; G[2] = gx; G[3] = gy * x; G[4] = gy * y; G[5] = gy; }
      else {
        const id = 1 / den, q = -(gx * wx + gy * wy) * id;
        G[0] = gx * x * id; G[1] = gx * y * id; G[2] = gx * id; G[3] = gy * x * id; G[4] = gy * y * id; G[5] = gy * id; G[6] = q * x; G[7] = q * y;
      }
      for (let q = 0; q < n; q++) {
        const g = G[q];
        sG[q] += g; sGI[q] += g * Iv; sGT[q] += g * Tv;
        for (let r = q; r < n; r++) HS[q * n + r] += g * G[r];
      }
    }
    if (N < 64) return null;
    const mI = sI / N, mT = sT / N, in2 = sII - N * mI * mI, tn2 = sTT - N * mT * mT, cor = sIT - N * mI * mT;
    if (in2 <= 0 || tn2 <= 0) return null;
    rho = cor / Math.sqrt(in2 * tn2);
    if (it >= maxIt) return { H: M, rho };
    for (let q = 0; q < n; q++) for (let r = 0; r < q; r++) HS[q * n + r] = HS[r * n + q];
    const ip = [], tp = [];
    for (let q = 0; q < n; q++) { ip.push(sGI[q] - mI * sG[q]); tp.push(sGT[q] - mT * sG[q]); }
    const iph = solve(HS, ip, n);
    if (!iph) return it ? { H: M, rho } : null;
    let dn = 0, dd = 0;
    for (let q = 0; q < n; q++) { dn += ip[q] * iph[q]; dd += tp[q] * iph[q]; }
    const lamD = cor - dd;
    if (!(lamD > 0)) return it ? { H: M, rho } : null;
    const lam = (in2 - dn) / lamD, ep = ip.map((v, q) => lam * tp[q] - v), dp = solve(HS, ep, n);
    if (!dp) return { H: M, rho };
    for (let q = 0; q < n; q++) p[q] += dp[q];
    // stop when the frame corners move less than a hundredth of a pixel
    const M2 = fromParams(p, model);
    let move = 0;
    for (const [cx, cy] of [[0, 0], [w, 0], [0, h], [w, h]]) {
      const [x1, y1] = applyH(M, cx, cy), [x2, y2] = applyH(M2, cx, cy);
      move = Math.max(move, Math.hypot(x2 - x1, y2 - y1));
    }
    if (!(move < 1e9)) return null;
    if (move < 0.01) return { H: M2, rho };
  }
}

const levelK = (L) => [L.w, 0, -0.5, 0, L.h, -0.5, 0, 0, 1]; // normalized → pixel-index coords
const toLevel = (H, L) => { const K = levelK(L); return mul3(mul3(K, H), invert3(K)); };
const fromLevel = (H, L) => { const K = levelK(L); return norm3(mul3(mul3(invert3(K), H), K)); };

/**
 * Refines H0 (template → image, normalized) with ECC over two eccPrep'd pyramids, coarse to fine.
 * Returns { ok, H, rho0, rho }; ok = false means the refinement was rejected and H = H0.
 */
export function eccAlign(Tp, Ip, H0, model = 'similarity') {
  let H = H0.slice();
  for (let l = Tp.length - 1; l >= 0; l--) {
    const T = Tp[l], big = T.w > 300, r = eccLevel(T, Ip[l], toLevel(H, T), model, big ? 25 : 40, big ? 2 : 1);
    if (!r) return { ok: false, H: H0 };
    H = fromLevel(r.H, T);
  }
  const L = Tp[0], s = L.w > 300 ? 2 : 1;
  const r0 = eccLevel(L, Ip[0], toLevel(H0, L), model, 0, s), r1 = eccLevel(L, Ip[0], toLevel(H, L), model, 0, s);
  const rho0 = r0 ? r0.rho : -2, rho = r1 ? r1.rho : -2;
  // reject results that got worse, flipped, changed scale a lot or ran far from the translation guess
  const det = H[0] * H[4] - H[1] * H[3];
  let drift = 0;
  for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    const [a, b] = applyH(H, u, v), [c, d] = applyH(H0, u, v);
    drift = Math.max(drift, Math.hypot(a - c, b - d));
  }
  const ok = H.every(Number.isFinite) && rho >= rho0 - 1e-3 && det > 0.7 && det < 1.4 && drift < 0.2;
  return { ok, H: ok ? H : H0, rho0, rho };
}

/**
 * Warps an RGBA image: output pixel centers (x+.5, y+.5) are mapped by A into source pixel
 * coordinates (same convention) and sampled bilinearly. Pixels that land outside stay transparent.
 */
export function warpPerspective(src, sw, sh, A, ow, oh) {
  const out = new Uint8ClampedArray(ow * oh * 4);
  for (let y = 0; y < oh; y++) {
    const py = y + 0.5;
    for (let x = 0; x < ow; x++) {
      const px = x + 0.5, den = A[6] * px + A[7] * py + A[8];
      const sx = (A[0] * px + A[1] * py + A[2]) / den - 0.5, sy = (A[3] * px + A[4] * py + A[5]) / den - 0.5;
      if (!(sx >= 0 && sy >= 0 && sx <= sw - 1 && sy <= sh - 1)) continue;
      const ix = Math.min(sx | 0, sw - 2), iy = Math.min(sy | 0, sh - 2), fx = sx - ix, fy = sy - iy;
      const k = (iy * sw + ix) * 4, k2 = k + sw * 4, o = (y * ow + x) * 4;
      const a = (1 - fx) * (1 - fy), b = fx * (1 - fy), c = (1 - fx) * fy, e = fx * fy;
      for (let ch = 0; ch < 4; ch++) out[o + ch] = src[k + ch] * a + src[k + 4 + ch] * b + src[k2 + ch] * c + src[k2 + 4 + ch] * e;
    }
  }
  return out;
}

// ---------- geometry for the crop: the region every frame covers ----------
const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
const orient = (P) => {
  let s = 0;
  for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; s += p[0] * q[1] - q[0] * p[1]; }
  return s < 0 ? P.slice().reverse() : P;
};

/** Intersection of two convex polygons (Sutherland–Hodgman) */
export function clipConvex(subject, clip) {
  let out = orient(subject);
  const C = orient(clip);
  for (let i = 0; i < C.length && out.length; i++) {
    const a = C[i], b = C[(i + 1) % C.length], inp = out;
    out = [];
    for (let j = 0; j < inp.length; j++) {
      const p = inp[j], q = inp[(j + 1) % inp.length], cp = cross(a, b, p), cq = cross(a, b, q);
      if (cp >= 0) out.push(p);
      if ((cp >= 0) !== (cq >= 0)) { const t = cp / (cp - cq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
    }
  }
  return out;
}

/** A large axis-aligned rectangle inside a convex polygon: best centered square, then each side grown */
export function inscribedRect(poly) {
  if (!poly || poly.length < 3) return null;
  const P = orient(poly);
  const inside = (x, y) => P.every((a, i) => cross(a, P[(i + 1) % P.length], [x, y]) >= -1e-12);
  const fits = (r) => inside(r[0], r[1]) && inside(r[2], r[1]) && inside(r[2], r[3]) && inside(r[0], r[3]);
  const maxS = (cx, cy) => {
    if (!inside(cx, cy)) return 0;
    let lo = 0, hi = 1;
    for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (fits([cx - m, cy - m, cx + m, cy + m])) lo = m; else hi = m; }
    return lo;
  };
  let cx = P.reduce((s, p) => s + p[0], 0) / P.length, cy = P.reduce((s, p) => s + p[1], 0) / P.length, s = maxS(cx, cy);
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  for (let step = 0.05; step > 1e-4;) {
    let moved = false;
    for (const [dx, dy] of dirs) {
      const s2 = maxS(cx + dx * step, cy + dy * step);
      if (s2 > s + 1e-9) { cx += dx * step; cy += dy * step; s = s2; moved = true; break; }
    }
    if (!moved) step /= 2;
  }
  const r = [cx - s, cy - s, cx + s, cy + s];
  for (let k = 0; k < 4; k++) {
    let lo = 0, hi = 1;
    for (let i = 0; i < 30; i++) {
      const m = (lo + hi) / 2, t = r.slice();
      t[k] += k < 2 ? -m : m;
      if (fits(t)) lo = m; else hi = m;
    }
    r[k] += k < 2 ? -lo : lo;
  }
  return { x0: r[0], y0: r[1], x1: r[2], y1: r[3] };
}

// ---------- control points: tracking and fitting ----------

/** NCC template match of A around (ax, ay) inside B near (bx, by); pixel-index coords of one pyramid level */
function matchAt(A, B, ax, ay, bx, by, rad, win) {
  const tx = Math.round(ax), ty = Math.round(ay);
  if (tx - rad < 0 || ty - rad < 0 || tx + rad >= A.w || ty + rad >= A.h) return null;
  const n = (2 * rad + 1) ** 2, T = new Float32Array(n);
  let m = 0, tt = 0;
  for (let j = -rad, k = 0; j <= rad; j++) for (let i = -rad; i <= rad; i++, k++) { T[k] = A.d[(ty + j) * A.w + tx + i]; m += T[k]; }
  m /= n;
  for (let k = 0; k < n; k++) { T[k] -= m; tt += T[k] * T[k]; }
  if (tt < 1e-6) return null;
  const cx = Math.round(bx), cy = Math.round(by), S = 2 * win + 1, sc = new Float32Array(S * S).fill(-2);
  let best = -2, bi = 0, bj = 0;
  for (let dj = -win; dj <= win; dj++) for (let di = -win; di <= win; di++) {
    const x = cx + di, y = cy + dj;
    if (x - rad < 0 || y - rad < 0 || x + rad >= B.w || y + rad >= B.h) continue;
    let sb = 0, sbb = 0, stb = 0;
    for (let j = -rad, k = 0; j <= rad; j++) {
      const row = (y + j) * B.w + x;
      for (let i = -rad; i <= rad; i++, k++) { const v = B.d[row + i]; sb += v; sbb += v * v; stb += T[k] * v; }
    }
    const vb = sbb - (sb * sb) / n;
    if (vb < 1e-6) continue;
    const s = stb / Math.sqrt(tt * vb);
    sc[(dj + win) * S + di + win] = s;
    if (s > best) { best = s; bi = di; bj = dj; }
  }
  if (best < -1) return null;
  const at = (di, dj) => (Math.abs(di) <= win && Math.abs(dj) <= win ? sc[(dj + win) * S + di + win] : -2);
  const sub = (l, c, r) => (l > -2 && r > -2 && l - 2 * c + r < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (l - r)) / (l - 2 * c + r))) : 0);
  const ox = sub(at(bi - 1, bj), best, at(bi + 1, bj)), oy = sub(at(bi, bj - 1), best, at(bi, bj + 1));
  return { x: cx + bi + ox + (ax - tx), y: cy + bj + oy + (ay - ty), score: best };
}

/**
 * Finds the point (ua, va) of pyramid PA in pyramid PB, starting from the guess (ug, vg).
 * Coarse search on level 1, then refinement on level 0. Normalized coords in and out; null if lost.
 */
export function trackPoint(PA, PB, ua, va, ug, vg) {
  const steps = PA.length > 1 ? [[1, 7, 16], [0, 9, 3]] : [[0, 9, 16]];
  let u = ug, v = vg, score = -1;
  for (const [l, rad, win] of steps) {
    const A = PA[l], B = PB[l], r = matchAt(A, B, ua * A.w - 0.5, va * A.h - 0.5, u * B.w - 0.5, v * B.h - 0.5, rad, win);
    if (!r) return null;
    u = (r.x + 0.5) / B.w; v = (r.y + 0.5) / B.h; score = r.score;
  }
  return { u, v, score };
}

function similarityLS(S, T) {
  const n = S.length, sx = S.reduce((a, p) => a + p[0], 0) / n, sy = S.reduce((a, p) => a + p[1], 0) / n;
  const tx = T.reduce((a, p) => a + p[0], 0) / n, ty = T.reduce((a, p) => a + p[1], 0) / n;
  let ss = 0, pa = 0, pb = 0;
  for (let i = 0; i < n; i++) {
    const x = S[i][0] - sx, y = S[i][1] - sy, X = T[i][0] - tx, Y = T[i][1] - ty;
    ss += x * x + y * y; pa += x * X + y * Y; pb += x * Y - y * X;
  }
  const a = ss > 1e-12 ? pa / ss : 1, b = ss > 1e-12 ? pb / ss : 0;
  return [a, -b, tx - (a * sx - b * sy), b, a, ty - (b * sx + a * sy), 0, 0, 1];
}
function hartley(P) {
  const n = P.length, cx = P.reduce((a, p) => a + p[0], 0) / n, cy = P.reduce((a, p) => a + p[1], 0) / n;
  const d = P.reduce((a, p) => a + Math.hypot(p[0] - cx, p[1] - cy), 0) / n, s = Math.SQRT2 / (d || 1);
  return [s, 0, -s * cx, 0, s, -s * cy, 0, 0, 1];
}
function homographyLS(S, T) { // normalized DLT, least squares with h33 = 1
  const NS = hartley(S), NT = hartley(T), A = new Array(64).fill(0), b = new Array(8).fill(0);
  for (let i = 0; i < S.length; i++) {
    const [x, y] = applyH(NS, S[i][0], S[i][1]), [X, Y] = applyH(NT, T[i][0], T[i][1]);
    for (const [r, t] of [[[x, y, 1, 0, 0, 0, -x * X, -y * X], X], [[0, 0, 0, x, y, 1, -x * Y, -y * Y], Y]]) {
      for (let p = 0; p < 8; p++) { b[p] += r[p] * t; for (let q = 0; q < 8; q++) A[p * 8 + q] += r[p] * r[q]; }
    }
  }
  const h = solve(A, b, 8);
  if (!h) return similarityLS(S, T);
  return norm3(mul3(mul3(invert3(NT), [...h, 1]), NS));
}

/**
 * Fits the warp src → dst from matched points (pixel coords). 'similarity' (rotation + scale + shift)
 * or 'homography' (needs 4+ points, otherwise similarity). With enough points the worst point is
 * dropped and the fit redone while its error exceeds thr. Points flagged in `keep` are never dropped.
 * Returns { H, inliers }.
 */
export function fitPoints(src, dst, model = 'similarity', thr = Infinity, keep = []) {
  const n = src.length, use = src.map(() => true);
  if (!n) return { H: [1, 0, 0, 0, 1, 0, 0, 0, 1], inliers: use };
  const persp = model === 'homography' && n >= 4, minN = persp ? 4 : 2;
  const fit = (idx) => {
    const S = idx.map((i) => src[i]), T = idx.map((i) => dst[i]);
    if (S.length === 1) return [1, 0, T[0][0] - S[0][0], 0, 1, T[0][1] - S[0][1], 0, 0, 1];
    return persp && S.length >= 4 ? homographyLS(S, T) : similarityLS(S, T);
  };
  for (;;) {
    const idx = [...Array(n).keys()].filter((i) => use[i]), H = fit(idx);
    let worst = -1, err = 0;
    for (const i of idx) {
      if (keep[i]) continue;
      const [x, y] = applyH(H, src[i][0], src[i][1]), e = Math.hypot(x - dst[i][0], y - dst[i][1]);
      if (e > err) { err = e; worst = i; }
    }
    if (worst < 0 || err <= thr || idx.length - 1 <= minN) return { H, inliers: use };
    use[worst] = false;
  }
}

/**
 * Moves (u, v) to the most corner-like pixel within `rad` pixels (Shi–Tomasi: smallest eigenvalue of
 * the local structure tensor) on a grayscale image { w, h, d }. Returns { u, v, strength }.
 */
export function snapCorner(g, u, v, rad = 6) {
  const { w, h, d } = g, cx = Math.round(u * w - 0.5), cy = Math.round(v * h - 0.5);
  let best = -1, bx = cx, by = cy;
  for (let y = cy - rad; y <= cy + rad; y++) for (let x = cx - rad; x <= cx + rad; x++) {
    if (x < 3 || y < 3 || x >= w - 3 || y >= h - 3 || (x - cx) ** 2 + (y - cy) ** 2 > rad * rad) continue;
    let a = 0, b = 0, c = 0;
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
      const k = (y + j) * w + x + i, ix = (d[k + 1] - d[k - 1]) * 0.5, iy = (d[k + w] - d[k - w]) * 0.5;
      a += ix * ix; b += ix * iy; c += iy * iy;
    }
    const lmin = (a + c) / 2 - Math.sqrt(((a - c) / 2) ** 2 + b * b);
    if (lmin > best) { best = lmin; bx = x; by = y; }
  }
  return { u: (bx + 0.5) / w, v: (by + 0.5) / h, strength: best / 25 };
}
