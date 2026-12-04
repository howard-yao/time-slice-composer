// 把 index.html + style.css + src/*.js 打成一个单文件 dist/time-slice.html，
// 可以直接双击用浏览器打开（不需要本地服务器）。
// 用法：node scripts/build-single.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

// 依赖顺序：被依赖的模块在前
const ORDER = ['projection.js', 'slicer.js', 'align.js', 'demo.js', 'gif.js', 'main.js'];
const js = ORDER.map((f) => {
  const src = read(`src/${f}`)
    .replace(/^import\s[^;]+;\s*$/gm, '')
    .replace(/^export\s+(?=(async\s+)?(function|const|let|class)\b)/gm, '');
  return `// ---- src/${f} ----\n${src}`;
}).join('\n');

const html = read('index.html')
  .replace('<link rel="stylesheet" href="style.css">', () => `<style>\n${read('style.css')}</style>`)
  .replace('<script type="module" src="src/main.js"></script>', () => `<script type="module">\n${js.replace(/<\/script/gi, '<\\/script')}\n</script>`);

mkdirSync(join(root, 'dist'), { recursive: true });
writeFileSync(join(root, 'dist/time-slice.html'), html);
console.log(`dist/time-slice.html  ${(html.length / 1024).toFixed(1)} KB`);
