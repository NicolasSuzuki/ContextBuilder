const cacheName = 'context-builder-quick-ds-rework-v4';
const files = ['./','index.html','style.css','src/app.js','src/model.js','src/engine.js','src/catalog.js','src/storage.js','src/workflow.js','src/review.js','src/variants.js','src/stepper.js',
  'src/adaptive.js','src/quick.js','src/quickstate.js','src/exampleoutput.js',
  ...['TEC','EDU','GES','CON','PES','CRI','adaptive','editorial'].map(id => 'docs/Context-Builder-v0.1.0/catalogo/'+id+'.json')];
const urls = new Set(files.map(file => new URL(file,self.registration.scope).href));
// An updated worker waits for existing editor tabs to close.
self.addEventListener('install',event => event.waitUntil(caches.open(cacheName).then(cache =>
  cache.addAll(files.map(file => new Request(new URL(file,self.registration.scope),{cache:'reload'}))))));
self.addEventListener('activate',event => event.waitUntil((async () => {
  for (const name of await caches.keys()) {
    if (name.startsWith('context-builder-') && name !== cacheName) await caches.delete(name);
  }
  await self.clients.claim();
})()));
self.addEventListener('fetch',event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  url.hash = '';
  if (!urls.has(url.href)) return;
  event.respondWith(caches.open(cacheName).then(async cache => (await cache.match(url.href)) ?? fetch(event.request)));
});
