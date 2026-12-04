// 极简静态文件服务器（仅用于本地预览 dist/）。
//   node scripts/serve.mjs [目录] [端口]

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
};

export function startServer(dir, port = Number(process.env.PORT) || 5173) {
  const base = resolve(dir);
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      let p = normalize(decodeURIComponent(url.pathname));
      if (p.endsWith('/') || p.endsWith('\\')) p += 'index.html';
      const file = resolve(join(base, p));
      if (file !== base && !file.startsWith(base + '/')) {
        res.writeHead(403).end('forbidden');
        return;
      }
      const data = await readFile(file);
      res.writeHead(200, {
        'content-type': TYPES[extname(file)] || 'application/octet-stream',
        'cache-control': 'no-store',
      });
      res.end(data);
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`本地预览： http://127.0.0.1:${port}/`);
  });
  return server;
}

if (process.argv[1] && import.meta.url === `file://${resolve(process.argv[1])}`) {
  startServer(process.argv[2] || 'dist', Number(process.argv[3]) || undefined);
}
