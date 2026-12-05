import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';

test('the worker serves known offline assets with or without a route fragment', async () => {
  const source = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  const scope = 'https://app.example/context-builder/';
  const handlers = new Map();
  const cached = new Map([[scope, 'shell'], [scope + 'style.css', 'styles']]);
  runInNewContext(source, {
    URL,
    self: {registration: {scope}, addEventListener: (type, handler) => handlers.set(type, handler)},
    caches: {open: async () => ({match: async url => cached.get(url)})},
    fetch: async () => assert.fail('network is offline')
  });

  function intercept(path, method = 'GET') {
    let response;
    handlers.get('fetch')({request: {url: new URL(path, scope).href, method}, respondWith: value => { response = value; }});
    return response;
  }

  for (const path of ['', '#/editor', '#/inicio', '#/biblioteca', '#/exemplos']) {
    assert.equal(await intercept(path), 'shell');
  }
  assert.equal(await intercept('style.css'), 'styles');
  assert.equal(intercept('?other#/editor'), undefined);
  assert.equal(intercept('other#/editor'), undefined);
  assert.equal(intercept('/#/editor'), undefined);
  assert.equal(intercept('https://external.example/context-builder/#/editor'), undefined);
  assert.equal(intercept('#/editor', 'POST'), undefined);
});
