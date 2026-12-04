// Demo material: a procedurally drawn sunset street, each frame randomly jittered, to show off alignment and slicing.
import { rng } from './slicer.js';

const mixC = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
function keyColor(ks, t) {
  for (let i = 1; i < ks.length; i++) if (t <= ks[i][0]) {
    const [a, ca] = ks[i - 1], [b, cb] = ks[i];
    return mixC(ca, cb, (t - a) / (b - a));
  }
  return ks[ks.length - 1][1];
}
const css = (c) => `rgb(${c})`;

const SKY_TOP = [[0, [66, 138, 222]], [0.5, [62, 70, 140]], [0.75, [26, 30, 82]], [1, [5, 9, 26]]];
const SKY_BOT = [[0, [205, 230, 248]], [0.5, [250, 160, 108]], [0.75, [122, 70, 112]], [1, [24, 36, 82]]];
const BLDG = [[0, [122, 130, 146]], [0.6, [60, 60, 82]], [1, [16, 18, 26]]];

/**
 * Generates N demo frames of W×H.
 * Returns { frames: [{name, canvas}], paintMask(ctx, scale) };
 * paintMask paints the buildings and ground into the mask (at frame 1's position).
 */
export function makeDemoScene(W = 1200, H = 900, N = 12) {
  const r = rng(11), bl = [];
  let x = -30;
  while (x < W + 30) {
    const w = 70 + r() * 120, h = 260 + r() * 380, ws = [];
    const cols = Math.floor((w - 16) / 22), rows = Math.floor((h - 60) / 34);
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) ws.push([x + 10 + i * 22, H - h + 18 + j * 34, r()]);
    bl.push({ x, w, h, tone: r() * 0.3, ws });
    x += w + r() * 10;
  }
  const stars = [...Array(110)].map(() => [r() * W, r() * H * 0.6, r()]);
  const frames = [];
  let first = { ox: 0, oy: 0 };
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1), canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const g = canvas.getContext('2d');
    const ox = (r() - 0.5) * 28, oy = (r() - 0.5) * 20;
    if (!i) first = { ox, oy };
    g.translate(ox, oy);
    const sky = g.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, css(keyColor(SKY_TOP, t)));
    sky.addColorStop(1, css(keyColor(SKY_BOT, t)));
    g.fillStyle = sky; g.fillRect(-40, -40, W + 80, H + 80);
    if (t > 0.6) for (const [sx, sy, a] of stars) { g.fillStyle = `rgba(255,255,255,${((t - 0.6) * 2.2 * a).toFixed(2)})`; g.fillRect(sx, sy, 2, 2); }
    const top = keyColor(SKY_TOP, t);
    for (const b of bl) {
      g.fillStyle = css(mixC(keyColor(BLDG, t), [0, 0, 0], b.tone));
      g.fillRect(b.x, H - b.h, b.w, b.h + 40);
      for (const [wx, wy, th] of b.ws) {
        g.fillStyle = t > 0.42 + th * 0.55 ? `rgb(255,${(200 + th * 45) | 0},${(110 + th * 40) | 0})` : `rgba(${top},.45)`;
        g.fillRect(wx, wy, 12, 18);
      }
    }
    g.fillStyle = css(mixC([92, 94, 102], [20, 20, 26], t));
    g.fillRect(-40, H - 50, W + 80, 90);
    frames.push({ name: `Demo ${String(i + 1).padStart(2, '0')}`, canvas });
  }
  const paintMask = (ctx, scale) => {
    ctx.save(); ctx.scale(scale, scale); ctx.translate(first.ox, first.oy);
    ctx.fillStyle = 'rgb(69,207,198)';
    for (const b of bl) ctx.fillRect(b.x, H - b.h, b.w, b.h + 40);
    ctx.fillRect(-40, H - 50, W + 80, 90);
    ctx.restore();
  };
  return { frames, paintMask };
}
