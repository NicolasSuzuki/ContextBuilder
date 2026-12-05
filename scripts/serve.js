import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
const root = new URL('../', import.meta.url);
const types = { html:'text/html', css:'text/css', js:'text/javascript', json:'application/json' };
createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  const file = path === '/' ? '/index.html' : path;
  if (!/^\/(?:index\.html|style\.css|sw\.js|src\/[a-z]+\.js|docs\/Context-Builder-v0\.1\.0\/catalogo\/(?:[A-Z]{3}|adaptive|editorial)\.json)$/.test(file)) {
    res.writeHead(404).end(); return;
  }
  try {
    const body = await readFile(new URL('.' + file, root));
    res.writeHead(200, { 'Content-Type': types[file.split('.').at(-1)] + '; charset=utf-8',
      'Cache-Control': 'no-cache', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" }).end(body);
  } catch { res.writeHead(404).end(); }
}).listen(Number(process.env.PORT || 4173), '127.0.0.1', () => console.log('Context Builder em http://127.0.0.1:' + (process.env.PORT || 4173)));
