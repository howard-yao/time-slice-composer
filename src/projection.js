// 2D projection: maps the unit square of "pattern space" (0..1, 0..1) onto any quadrilateral in the image.
// Slice patterns are defined in pattern space and projected onto the image with a homography,
// so grids, stripes and rectangles can all be rotated, put in perspective and stretched.

export const DEG = Math.PI / 180;

export const DEFAULT_PROJ = {
  roll: 0,    // in-plane rotation (degrees)
  pitch: 0,   // pitch: positive = top edge tilts away
  yaw: 0,     // yaw: positive = right edge tilts away
  persp: 0.5, // perspective strength, 0 = orthographic
  scale: 1,   // size of the pattern plane (1 = exactly fills the image)
  ox: 0.5,    // position of the pattern center in the image (0..1)
  oy: 0.5,
  quad: null, // custom corners (normalized); overrides the parameters above when set
};

/**
 * Homography from the unit square to a quadrilateral (Heckbert's closed form).
 * q: [[x0,y0],[x1,y1],[x2,y2],[x3,y3]] correspond to (0,0) (1,0) (1,1) (0,1).
 * Returns a row-major 3×3 array, (u,v,1) → (x·w, y·w, w).
 */
export function homographyFromQuad(q) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  const den = dx1 * dy2 - dx2 * dy1;
  let g = 0, h = 0;
  if (Math.abs(den) > 1e-12) {
    g = (dx3 * dy2 - dx2 * dy3) / den;
    h = (dx1 * dy3 - dx3 * dy1) / den;
  }
  return [
    x1 - x0 + g * x1, x3 - x0 + h * x3, x0,
    y1 - y0 + g * y1, y3 - y0 + h * y3, y0,
    g, h, 1,
  ];
}

/** Inverse of a 3×3 matrix; null if singular. */
export function invert3(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-14) return null;
  const k = 1 / det;
  return [
    A * k, -(b * i - c * h) * k, (b * f - c * e) * k,
    B * k, (a * i - c * g) * k, -(a * f - c * d) * k,
    C * k, -(a * h - b * g) * k, (a * e - b * d) * k,
  ];
}

/** Transforms a point, returning [x, y, w]; w ≤ 0 means the point is behind the horizon. */
export function applyH(m, x, y) {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w, w];
}

/**
 * Parametric projection: rotates a scale·w × scale·h plane in 3D by roll (about z),
 * pitch (about x) and yaw (about y), then projects it back with a pinhole camera.
 * Returns the four corners in image pixels.
 */
export function quadFromParams(p, w, h) {
  const hw = (p.scale * w) / 2, hh = (p.scale * h) / 2;
  const cx = p.ox * w, cy = p.oy * h;
  const r = p.roll * DEG, pi = p.pitch * DEG, ya = p.yaw * DEG;
  const f = p.persp > 1e-3 ? (Math.max(w, h) * 0.9) / p.persp : Infinity;
  return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([x, y]) => {
    // roll
    let X = x * Math.cos(r) - y * Math.sin(r);
    let Y = x * Math.sin(r) + y * Math.cos(r);
    // pitch: top edge (Y<0) tilts away
    let Z = -Y * Math.sin(pi);
    Y = Y * Math.cos(pi);
    // yaw: right edge (X>0) tilts away
    const X2 = X * Math.cos(ya) - Z * Math.sin(ya);
    Z = Z * Math.cos(ya) + X * Math.sin(ya);
    X = X2;
    if (!Number.isFinite(f)) return [cx + X, cy + Y];
    const zz = Math.max(f + Z, f * 0.05);
    return [cx + (f * X) / zz, cy + (f * Y) / zz];
  });
}

/** Corners of the current projection on a w×h image (pixels). */
export function quadPx(p, w, h) {
  return p.quad ? p.quad.map(([u, v]) => [u * w, v * h]) : quadFromParams(p, w, h);
}

/** Whether the projection is the identity (pattern exactly fills the image). */
export function isIdentityProj(p) {
  return !p.quad && p.roll === 0 && p.pitch === 0 && p.yaw === 0 &&
    p.scale === 1 && p.ox === 0.5 && p.oy === 0.5;
}
