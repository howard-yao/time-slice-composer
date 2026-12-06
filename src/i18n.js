// English / Simplified Chinese UI. English text is the key: static markup is translated by matching
// its text nodes and title / aria-label / alt attributes; scripts call t('English {var}', { var }).

const ZH = {
  // Page
  'Drop photos or a video here': '把照片或视频拖到这里',
  'Demo: Taipei time-lapse by': '演示：台北延时摄影，作者',
  'on Pexels. Drop in your own photos to replace it.': '发布于 Pexels。拖入你自己的照片即可替换。',
  'If the download didn’t start, right-click the image to save it.': '如果没有开始下载，右键点击图片另存为。',
  'Exported image': '导出的图片',
  'Close': '关闭',
  'Zoom in': '放大', 'Zoom out': '缩小',
  'Fit to window (double-click the empty area, or press 0)': '适应窗口（双击空白处，或按 0）',
  // Photos
  'Photos': '照片', 'Add photos': '添加照片', 'Add video': '添加视频', 'Demo': '演示', 'Clear': '清空',
  'Sort': '排序', 'Name': '名称', 'Date': '日期', 'Reverse': '倒序',
  'Align': '对齐', 'Off': '关闭', 'Shift': '平移', 'Rotate + scale': '旋转 + 缩放', 'Perspective': '透视',
  'Points (rotate + scale)': '控制点（旋转 + 缩放）', 'Points (perspective)': '控制点（透视）',
  'Reference points': '参考点',
  'Click the reference frame to add a point · drag to fix · Alt-click to delete': '在参考帧上点击添加控制点 · 拖动修正 · Alt+点击删除',
  'Previous frame': '上一帧', 'Next frame': '下一帧',
  'Re-track and Clear points only apply when Align is set to Points.': '“重新追踪”和“清除控制点”仅在对齐方式为“控制点”时生效。',
  'Re-track': '重新追踪', 'Clear points': '清除控制点', 'Set as reference': '设为参考帧',
  'Use this frame as the reference: output framing, mask and points follow it': '把这一帧设为参考：输出构图、蒙版和控制点都以它为准',
  'Include in composite': '参与合成', 'Move up': '上移', 'Move down': '下移', 'ref': '参考',
  // Pattern
  'Pattern': '图案', 'Rect': '矩形', 'Circle': '圆形', 'Stripe': '条纹', 'Wedge': '扇形', 'Grid': '网格',
  'Slices': '切片数', 'Feather': '羽化', 'Center X': '中心 X', 'Center Y': '中心 Y', 'Angle': '角度',
  'Rows': '行', 'Columns': '列', 'Order': '顺序', 'Snake': '蛇形', 'Diagonal': '对角线', 'Rings': '环形', 'Random': '随机',
  'Shuffle': '打乱', 'Outside': '边界外', 'Mirror': '镜像', 'Repeat': '重复', 'Clamp': '截断',
  'Reverse time': '时间倒序', 'Presets': '预设', 'Strips': '竖条', 'Soft': '柔和', 'Clock': '时钟',
  // Projection
  'Projection': '投影', 'Roll': '翻滚', 'Pitch': '俯仰', 'Yaw': '偏航', 'Scale': '缩放',
  'Offset X': '偏移 X', 'Offset Y': '偏移 Y', 'Reset': '重置', 'Tilt': '倾斜', 'Ceiling': '天花板', 'Floor': '地面', 'Wall': '墙面',
  'custom': '自定义',
  // Tools
  'Tools': '工具', 'Center': '中心', 'Corners': '四角', 'Mask': '蒙版', 'Erase': '擦除',
  'Click the preview to move the pattern center': '点击预览图移动图案中心',
  'Drag a corner, or drag inside the frame to move it': '拖动角点，或在框内拖动来移动',
  'Painted areas are not sliced and come from one photo': '涂过的区域不切片，只显示一张照片',
  'Brush': '画笔', 'Mask from': '蒙版来源', 'Show mask': '显示蒙版', 'Undo': '撤销', 'Clear mask': '清除蒙版',
  'Last active photo': '最后一张启用的照片',
  // Playback
  'Playback': '播放', 'Play': '播放', 'Pause': '暂停', 'Speed': '速度', 'Direction': '方向',
  'Outward': '向外', 'Inward': '向内', 'Loop': '循环', 'Ping-pong': '往返', 'Wrap around': '首尾相接', 'Smooth': '平滑',
  '{p} steps · {s}s': '{p} 步 · {s} 秒', '{n} frames': '{n} 帧',
  // Export
  'Export': '导出', 'Image size': '图片尺寸', 'Format': '格式', 'Full size': '原始尺寸', 'Export image': '导出图片',
  'GIF size': 'GIF 尺寸', 'GIF preview size': 'GIF 预览尺寸', 'Dither': '抖动', 'Export GIF': '导出 GIF',
  // Video dialog
  'Frames from video': '从视频抽帧', 'Start': '开始', 'End': '结束', 'Frames': '帧数', 'Use current': '用当前位置',
  'Replace current photos': '替换当前照片', 'Cancel': '取消', 'Stop': '停止', 'Extract': '抽帧',
  'one every {s} s': '每 {s} 秒一帧', 'End must be after start': '结束时间必须晚于开始时间',
  'Loading video…': '正在加载视频…',
  'Could not read the video duration. Try MP4 or WebM.': '读取不到视频时长，试试 MP4 或 WebM。',
  'Can’t decode this video. Convert to H.264 MP4 and try again.': '无法解码这个视频，请转成 H.264 MP4 后重试。',
  'Extracting {i}/{n} ({t})…': '正在抽帧 {i}/{n}（{t}）…',
  'Extraction failed: {e}': '抽帧失败：{e}',
  'Stopped ({n} frames extracted, none added)': '已停止（抽出 {n} 帧，未添加）',
  'Extracted {n} frames from the video': '已从视频中抽出 {n} 帧',
  // Status
  'At most {n} photos; the rest were skipped': '最多 {n} 张照片，其余已跳过',
  'Loading {i}/{n}…': '正在加载 {i}/{n}…',
  '{n} file(s) could not be decoded (HEIC? convert to JPEG)': '{n} 个文件无法解码（HEIC？请先转成 JPEG）',
  'Aligning…': '正在对齐…', 'Aligning {i}/{n}…': '正在对齐 {i}/{n}…',
  'Aligned · {n} pair(s) kept shift only': '已对齐 · {n} 对只用了平移',
  'Alignment looks off. Try a simpler Align mode.': '对齐结果好像不对，试试更简单的对齐方式。',
  'Playback needs at least two active photos': '播放至少需要两张启用的照片',
  'No points yet: add some with Reference points': '还没有控制点：点“参考点”来添加',
  'Frame {i}/{n}': '第 {i}/{n} 帧', '{n} pt': '{n} 个点', '{n} pts': '{n} 个点',
  'Click to add a point · drag to move · Alt-click to delete': '点击添加控制点 · 拖动移动 · Alt+点击删除',
  'Drag a point that’s off to fix it · ←/→ change frame': '拖动偏掉的点来修正 · ←/→ 切换帧',
  'Not much detail here. Pick a corner, e.g. a roof or window edge': '这里细节太少，换个角点试试，比如屋顶或窗户边缘',
  'Add new points on the reference frame (frame {n})': '请在参考帧（第 {n} 帧）上添加新点',
  'Computing slices {w}×{h}…': '正在计算切片 {w}×{h}…',
  'Compositing {i}/{n}…': '正在合成 {i}/{n}…',
  'Export failed: {e}': '导出失败：{e}',
  'A GIF needs at least two active photos': 'GIF 至少需要两张启用的照片',
  'Rendering GIF {i}/{n}…': '正在渲染 GIF {i}/{n}…',
  'Exported GIF · {w}×{h} · {n} frames · {mb} MB': '已导出 GIF · {w}×{h} · {n} 帧 · {mb} MB',
  'GIF export failed: {e}': 'GIF 导出失败：{e}',
  'Exported {name}': '已导出 {name}', 'Save cancelled': '已取消保存',
  'Loading demo…': '正在加载演示…', 'Could not load the demo frames': '无法加载演示图片',
};

const LANG_KEY = 'time-slice-lang';
let lang = 'en';
// ?lang=zh / ?lang=en in the URL wins (and is remembered), then the saved choice, then the browser language
const urlLang = new URLSearchParams(location.search).get('lang');
lang = /^zh/i.test(navigator.language) ? 'zh' : 'en';
try { lang = localStorage.getItem(LANG_KEY) || lang; } catch (e) { /* ignore */ }
if (urlLang === 'zh' || urlLang === 'en') { lang = urlLang; try { localStorage.setItem(LANG_KEY, lang); } catch (e) { /* ignore */ } }

export const getLang = () => lang;

export function t(en, vars) {
  const s = (lang === 'zh' && ZH[en]) || en;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)) : s;
}

// Original English of each translated text node / attribute, so switching back restores it
const origText = new WeakMap(), origAttr = new WeakMap();
const ATTRS = ['title', 'aria-label', 'alt'];

function trAttr(v) {
  const m = /^(.*) value$/.exec(v); // "Slices value" etc. on the number boxes
  return m && ZH[m[1]] ? (lang === 'zh' ? `${ZH[m[1]]}数值` : v) : t(v);
}

/** Translates the static markup under root (default: the whole page) into the current language. */
export function applyLang(root = document.body) {
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const en = origText.get(n) ?? n.nodeValue, key = en.trim();
    if (!key || !(key in ZH)) continue;
    origText.set(n, en);
    n.nodeValue = en.replace(key, t(key));
  }
  for (const el of root.querySelectorAll('[title],[aria-label],[alt]')) {
    let o = origAttr.get(el);
    if (!o) { o = {}; for (const a of ATTRS) if (el.hasAttribute(a)) o[a] = el.getAttribute(a); origAttr.set(el, o); }
    for (const a in o) el.setAttribute(a, trAttr(o[a]));
  }
}

export function setLang(l) {
  lang = l;
  try { localStorage.setItem(LANG_KEY, l); } catch (e) { /* ignore */ }
  applyLang();
}
