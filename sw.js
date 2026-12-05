const cacheName = 'context-builder-stepper-r2-v2';
const files = ['./','index.html','style.css','src/app.js','src/model.js','src/engine.js','src/catalog.js','src/storage.js','src/workflow.js','src/review.js','src/variants.js','src/stepper.js',
  ...['TEC','EDU','GES','CON','PES','CRI'].map(id => 'docs/Context-Builder-v0.1.0/catalogo/'+id+'.json')];
const urls = new Set(files.map(file => new URL(file,self.registration.scope).href));
// An updated worker waits for existing editor tabs to close.
self.addEventListener('install',event => event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files))));
self.addEventListener('activate',event => event.waitUntil((async () => {
  for (const name of await caches.keys()) {
    if (name.startsWith('context-builder-') && name !== cacheName) await caches.delete(name);
  }
  await self.clients.claim();
})()));
self.addEventListener('fetch',event => {
  if (event.request.method !== 'GET' || !urls.has(event.request.url)) return;
  event.respondWith(caches.open(cacheName).then(async cache => (await cache.match(event.request)) ?? fetch(event.request)));
});
