// 打包：把 src/main.js（含 three.js）打成一个脚本，内联进 src/index.html，输出 dist/index.html。
// 产物是单个 HTML 文件，双击即可运行（file:// 下不需要服务器）。
//   node scripts/build.mjs           生产构建（压缩）
//   node scripts/build.mjs --serve   构建后启动本地静态服务器

import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const serve = process.argv.includes('--serve');

const result = await build({
  entryPoints: [resolve(root, 'src/main.js')],
  bundle: true,
  loader: { '.webp': 'dataurl', '.hdr': 'dataurl', '.wav': 'binary', '.glb': 'binary' },
  format: 'iife',
  minify: !serve,
  target: ['es2020'],
  write: false,
  legalComments: 'none',
  logLevel: 'warning',
});

// 内联脚本里不能出现字面的 </script
const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const template = await readFile(resolve(root, 'src/index.html'), 'utf8');
if (!template.includes('/*__BUNDLE__*/')) throw new Error('src/index.html 缺少 /*__BUNDLE__*/ 占位符');
const html = template.replace('/*__BUNDLE__*/', () => js);

await mkdir(resolve(root, 'dist'), { recursive: true });
await writeFile(resolve(root, 'dist/index.html'), html);
console.log(`已生成 dist/index.html（${(Buffer.byteLength(html) / 1024).toFixed(0)} KB）`);

if (serve) {
  const { startServer } = await import('./serve.mjs');
  startServer(resolve(root, 'dist'));
}
