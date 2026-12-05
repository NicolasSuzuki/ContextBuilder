import {execFileSync} from 'node:child_process';
import {createServer} from 'node:http';

const [revision, port] = process.argv.slice(2);
if (!['94fba32','8cc5ece'].includes(revision) || !/^\d{4,5}$/.test(port ?? '') || +port > 65535) {
  throw new Error('Uso: node scripts/f04-predecessor.js <94fba32|8cc5ece> <porta isolada>');
}
const git = (...args) => execFileSync('git', args, {cwd:new URL('../', import.meta.url)});
const types = {html:'text/html', css:'text/css', js:'text/javascript', json:'application/json'};
const assets = new Map(git('ls-tree', '-r', '--name-only', revision).toString().trim().split('\n')
  .filter(file => /^(?:index\.html|style\.css|sw\.js|src\/[a-z]+\.js|docs\/Context-Builder-v0\.1\.0\/catalogo\/[A-Z]{3}\.json)$/.test(file))
  .map(file => [file, git('show', revision + ':' + file)]));

createServer((request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  const file = path === '/' ? 'index.html' : path.slice(1);
  if (request.method !== 'GET' || !assets.has(file)) return response.writeHead(404).end();
  response.writeHead(200, {'Content-Type':types[file.split('.').at(-1)] + '; charset=utf-8', 'Cache-Control':'no-cache'});
  response.end(assets.get(file));
}).listen(+port, '127.0.0.1', () => console.log(revision + ' em http://127.0.0.1:' + port + '/'));
