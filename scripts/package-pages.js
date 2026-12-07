import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {runInNewContext} from 'node:vm';

const target = process.argv[2];
if (!target) throw Error('Informe um diretório de saída novo.');
const catalog = 'docs/Context-Builder-v0.1.0/catalogo/';
const assets = ['index.html', 'style.css', 'sw.js',
  ...['adaptive','app','catalog','engine','exampleoutput','model','quick','quickstate',
    'review','stepper','storage','variants','workflow'].map(name => 'src/' + name + '.js'),
  ...['TEC','EDU','GES','CON','PES','CRI','adaptive','editorial'].map(id => catalog + id + '.json')];
const fromProject = file => new URL('../' + file, import.meta.url);
const handlers = new Map();
let precache;
runInNewContext(await readFile(fromProject('sw.js'),'utf8'), {
  URL, Request,
  self:{registration:{scope:'https://example.invalid/ContextBuilder/'},addEventListener:(event, handler) => handlers.set(event, handler)},
  caches:{open:async () => ({addAll:files => { precache = Array.from(files); }})}
});
await new Promise((resolve, reject) => handlers.get('install')({waitUntil:promise => promise.then(resolve,reject)}));
const scope = 'https://example.invalid/ContextBuilder/';
assert.ok(precache.every(request => request.cache === 'reload'));
assert.deepEqual(precache.map(request => request.url).sort(),
  ['./',...assets.filter(file => file !== 'sw.js')].map(file => new URL(file,scope).href).sort());

const contents = await Promise.all(assets.map(async file => {
  const source = fromProject(file);
  const bytes = await readFile(source);
  if (file.endsWith('.json')) JSON.parse(bytes);
  if (file.endsWith('.js')) execFileSync(process.execPath,['--input-type=module','--check'],{input:bytes});
  return [file,bytes];
}));
await mkdir(target);
for (const [file,bytes] of contents) {
  const destination = join(target,file);
  await mkdir(dirname(destination),{recursive:true});
  await writeFile(destination,bytes);
}
console.log(`${assets.length} ativos públicos empacotados e conferidos com o pré-cache.`);
