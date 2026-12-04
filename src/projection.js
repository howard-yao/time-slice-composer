// 2D 投影：把「图案空间」的单位正方形 (0..1, 0..1) 映射到画面上的任意四边形。
// 切片图案都在图案空间里定义，再通过单应矩阵（homography）投到画面上，
// 所以方格、条带、同心矩形都能被旋转、透视、拉伸。

export const DEG = Math.PI / 180;

export const DEFAULT_PROJ = {
  roll: 0,    // 画面内旋转（度）
  pitch: 0,   // 俯仰：正值 = 上边往远处倒
  yaw: 0,     // 偏航：正值 = 右边往远处倒
  persp: 0.5, // 透视强度 0 = 正交（无近大远小）
  scale: 1,   // 图案平面大小（1 = 刚好铺满画面）
  ox: 0.5,    // 图案中心在画面上的位置（0..1）
  oy: 0.5,
  quad: null, // 自定义四角（归一化坐标），非 null 时覆盖上面的参数
};

/**
 * 单位正方形 → 四边形 的单应矩阵（Heckbert 闭式解）。
 * q: [[x0,y0],[x1,y1],[x2,y2],[x3,y3]] 依次对应 (0,0) (1,0) (1,1) (0,1)。
 * 返回行优先 3×3 数组，(u,v,1) → (x·w, y·w, w)。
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

/** 3×3 矩阵求逆；奇异时返回 null。 */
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

/** 用矩阵变换一个点，返回 [x, y, w]；w ≤ 0 表示点在地平线之后。 */
export function applyH(m, x, y) {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w, w];
}

/**
 * 参数化投影：把一个 scale·w × scale·h 的矩形平面在 3D 里依次做
 * roll（绕 z）、pitch（绕 x）、yaw（绕 y）旋转，再用针孔相机投回画面。
 * 返回画面像素坐标下的四个角。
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
    // pitch：上边（Y<0）往远处倒
    let Z = -Y * Math.sin(pi);
    Y = Y * Math.cos(pi);
    // yaw：右边（X>0）往远处倒
    const X2 = X * Math.cos(ya) - Z * Math.sin(ya);
    Z = Z * Math.cos(ya) + X * Math.sin(ya);
    X = X2;
    if (!Number.isFinite(f)) return [cx + X, cy + Y];
    const zz = Math.max(f + Z, f * 0.05);
    return [cx + (f * X) / zz, cy + (f * Y) / zz];
  });
}

/** 当前投影在 w×h 画面上的四个角（像素）。 */
export function quadPx(p, w, h) {
  return p.quad ? p.quad.map(([u, v]) => [u * w, v * h]) : quadFromParams(p, w, h);
}

/** 投影是否为「无变换」（图案正好铺满画面）。 */
export function isIdentityProj(p) {
  return !p.quad && p.roll === 0 && p.pitch === 0 && p.yaw === 0 &&
    p.scale === 1 && p.ox === 0.5 && p.oy === 0.5;
}
