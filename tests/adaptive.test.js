import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {createSnapshot, explicitConflicts, matchIntent, page, prepareAdaptiveCatalog, recommend, validateLayer} from '../src/adaptive.js';
import {catalogFiles} from '../src/catalog.js';

const load = async file => JSON.parse(await readFile(new URL('../' + file, import.meta.url)));
const originals = (await Promise.all(catalogFiles.map(load))).flat();
const layer = await load('docs/Context-Builder-v0.1.0/catalogo/adaptive.json');

test('joins all original IDs and paginates all 270 editorial sets', () => {
  assert.equal(originals.length, 90);
  assert.equal(Object.keys(layer.suggestions).length, 747);
  assert.equal(validateLayer(layer, originals), layer);
  for (const intent of layer.intents) {
    for (const stage of ['context', 'result', 'limits']) {
      const list = recommend(layer, intent.id, stage);
      assert.ok(list.length >= 10);
      assert.deepEqual(list, recommend(layer, intent.id, stage));
      assert.equal(new Set(list.map(item => item.id)).size, list.length);
      assert.deepEqual(Array.from({length: Math.ceil(list.length / 5)}, (_, i) => page(list, i)).flat(), list);
      assert.deepEqual(page(list, Math.ceil(list.length / 5)), []);
    }
  }
});

test('classifies whole phrases, handles ties and degrades with originals available', () => {
  const classifier = {intents: [
    {id:'B', keywords:['café preto']}, {id:'A', keywords:['café preto','CAFE preto']}
  ]};
  assert.deepEqual(matchIntent(classifier, 'CAFÉ, preto!').map(item => item.id), ['A', 'B']);
  assert.deepEqual(matchIntent(classifier, 'descafé preto'), []);
  assert.deepEqual(matchIntent(classifier, ''), []);
  assert.ok(recommend(layer, 'unknown', 'context').every(item => item.shared));
  const invalid = {...layer, intents: [...layer.intents, layer.intents[0]]};
  assert.throws(() => validateLayer(invalid, originals));
  assert.deepEqual(prepareAdaptiveCatalog(originals, invalid), {originals, layer:null});
  assert.deepEqual(matchIntent(null, 'café preto'), []);
  assert.deepEqual(recommend(null, 'A', 'context'), []);
});

test('uses earlier snapshot tags, fills diversity slots and deduplicates editorial text', () => {
  const item = (id, group, text, tags = []) => ({id, stage:'result', intent:'A', group, text, tags});
  const items = [item('a','one','Café'), item('b','one','Outro'), item('c','two','Terceiro',['budget']),
    item('d','one','Quarto'), item('e','one','Quinto'), item('f','one','Sexto'), item('g','two','CAFE!')];
  const fixture = {intents:[{id:'A', suggestions:{result:items.map(x => x.id)}}],
    suggestions:Object.fromEntries(items.map(x => [x.id,x]))};
  const tags = ['budget', 'budget'];
  const ids = stage => recommend(fixture, 'A', 'result', [{stage,tags}]).map(x => x.id);
  assert.deepEqual(ids('result'), ['a','c','b','d','e','f']);
  assert.deepEqual(ids('context'), ['c','a','b','d','e','f']);
  assert.deepEqual(tags, ['budget','budget']);
});

test('rejects editorial sets with fewer than five distinct options', () => {
  for (const mutation of ['empty', 'duplicateText', 'shared']) {
    const incomplete = structuredClone(layer);
    const intent = incomplete.intents.find(item => item.id === 'EDU-05');
    if (mutation === 'empty') intent.suggestions.result = [];
    if (mutation === 'duplicateText') {
      for (const id of intent.suggestions.result) incomplete.suggestions[id].text = 'Uma opção repetida';
    }
    if (mutation === 'shared') {
      for (const item of Object.values(incomplete.suggestions)) {
        if (item.shared && item.stage === 'result') item.text = 'Uma opção compartilhada';
      }
    }
    const prepared = prepareAdaptiveCatalog(originals, incomplete);
    assert.equal(prepared.originals, originals, mutation);
    assert.equal(prepared.layer, null, mutation);
    assert.deepEqual(recommend(prepared.layer, 'EDU-05', 'result'), []);
  }
});

test('preserves literal edited snapshots independently of catalog and warnings', () => {
  const rule = layer.conflicts[0];
  const snapshots = rule.ids.map((id, key) => createSnapshot(layer.suggestions[id], {
    key, layerVersion:layer.version, text:' editado  \r\n', complement:' detalhe  \n'
  }));
  assert.deepEqual(explicitConflicts(layer, snapshots.slice(0,1)), []);
  assert.equal(explicitConflicts({...layer, conflicts:[rule, rule]}, snapshots).length, 1);
  const retired = {...layer, suggestions:{}};
  assert.equal(explicitConflicts(retired, snapshots).length, 1);
  assert.equal(snapshots[0].text, ' editado  \r\n');
  assert.equal(snapshots[0].complement, ' detalhe  \n');
  assert.notEqual(snapshots[0].tags, layer.suggestions[rule.ids[0]].tags);
});
