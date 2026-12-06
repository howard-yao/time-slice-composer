// Bundles index.html + style.css + src/*.js into a single file, dist/time-slice.html,
// which opens with a double-click (no local server needed).
// Usage: node scripts/build-single.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

// Dependency order: modules that others depend on come first
const ORDER = ['projection.js', 'slicer.js', 'align.js', 'ecc.js', 'demo-frames.js', 'gif.js', 'i18n.js', 'main.js'];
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
