import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir, mkdtemp, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createSnapshot} from '../src/adaptive.js';
import {prepareBackupImport} from '../src/model.js';
import {exportV2Backup} from '../src/storage.js';
import {quickBase, quickExperience} from '../src/quickstate.js';

const revisions = ['94fba32', '8cc5ece'];
const git = (...args) => execFileSync('git', args, {cwd:new URL('../', import.meta.url)});
const directory = await mkdtemp(join(tmpdir(), 'cb-f04-synthetic-'));
const backups = join(directory, 'fixtures');
await mkdir(backups);

const adapters = new Map();
for (const revision of revisions) {
  const root = join(directory, revision);
  await mkdir(root);
  await writeFile(join(root, 'package.json'), '{"type":"module"}');
  for (const file of ['model.js', 'storage.js']) {
    await writeFile(join(root, file), git('show', revision + ':src/' + file));
  }
  const model = await import(pathToFileURL(join(root, 'model.js')));
  const storage = await import(pathToFileURL(join(root, 'storage.js')));
  adapters.set(revision, {...model, ...storage});
}

const [first, second] = revisions.map(id => adapters.get(id));
const uuid = number => '00000000-0000-4000-8000-' + String(number).padStart(12, '0');
function fixedDraft(draft, id, title) {
  return {...draft, id:uuid(id), title, createdAt:'2026-01-01T00:00:00.000Z', updatedAt:'2026-01-01T00:00:00.000Z'};
}
const legacy = fixedDraft(first.newDraft(), 1, 'Sintético V1');
legacy.fields.M01 = 'Planejar uma oficina fictícia';
legacy.fields.M03 = 'Liste três etapas.';
const complete = {...first.toV2(legacy), title:'Sintético V2 completo'};
const incomplete = fixedDraft(first.newV2Draft(), 2, 'Sintético V2 incompleto');
incomplete.modules['CB-M01'] = 'Planejar um teste fictício';
const prefs = {...first.preferences, activeDraftId:complete.id};
const fixtures = {
  'v1-context':first.exportBackup([legacy], prefs),
  'v2-context':first.exportV2Backup([incomplete], {...prefs, activeDraftId:incomplete.id}, 'context'),
  'v2-library':first.exportV2Backup([complete, incomplete], prefs, 'library')
};
const item = {id:'fixture-context', stage:'context', text:'Texto editorial', detail:'Horário', tags:['planejar']};
const oracle = {
  [complete.id]:[createSnapshot(item, {key:'a', layerVersion:'fixture', text:'  texto editado\r\n', complement:'15 min  \n'})],
  [incomplete.id]:[createSnapshot(item, {key:'b', layerVersion:'fixture', text:'outro contexto', complement:''})]
};
for (const draft of [complete,incomplete]) {
  draft.quickExperience = {...quickExperience(draft), selected:oracle[draft.id]};
}
const extendedBackups = {
  'f04-context':exportV2Backup([incomplete], {...prefs,activeDraftId:incomplete.id}, 'context'),
  'f04-library':exportV2Backup([complete,incomplete], prefs, 'library')
};
for (const [name, value] of Object.entries(fixtures)) await writeFile(join(backups, name + '.json'), value);
for (const [name, value] of Object.entries(extendedBackups)) await writeFile(join(backups, name + '.json'), value);
await writeFile(join(backups, 'snapshot-oracle.json'), JSON.stringify(oracle, null, 2));

for (const [revision, adapter] of adapters) {
  for (const [name, value] of Object.entries(fixtures)) {
    const parsed = adapter.prepareBackupImport(value);
    const edited = parsed.drafts.map((draft, index) => index ? draft :
      {...draft, revision:draft.revision + 1, title:draft.title + ' · edição sintética'});
    const scope = edited.length === 1 ? 'context' : 'library';
    const reopened = (adapter === first ? second : first).prepareBackupImport(adapter.exportV2Backup(edited, parsed.preferences, scope));
    assert.deepEqual(reopened.drafts, edited, revision + ' ' + name);
  }
  const altered = JSON.parse(fixtures['v2-library']);
  altered.drafts[0].fixtureSnapshots = oracle[complete.id];
  const extended = adapter.prepareBackupImport(JSON.stringify(altered));
  const edited = [{...extended.drafts[0], title:'Edição anterior', revision:2}, extended.drafts[1]];
  const reopened = adapter.prepareBackupImport(adapter.exportV2Backup(edited, extended.preferences, 'library'));
  assert.deepEqual(reopened.drafts[0].fixtureSnapshots, oracle[complete.id]);
  assert.equal(reopened.drafts[1].fixtureSnapshots, undefined);
  altered.drafts[0].modules.fixtureSnapshots = oracle[complete.id];
  assert.throws(() => adapter.prepareBackupImport(JSON.stringify(altered)));
  console.log(revision + ': 3 round-trips cruzados; extensão sintética de topo preservada, extensão em modules rejeitada');
  for (const source of Object.values(extendedBackups)) {
    const data = adapter.prepareBackupImport(source);
    const edited = data.drafts.map((draft, index) => ({...draft, id:uuid(index+10), revision:2,
      modules:{...draft.modules, 'CB-M01':'Objetivo editado no predecessor'}}));
    const reopened = prepareBackupImport(adapter.exportV2Backup(edited, {...data.preferences,activeDraftId:edited[0].id}, data.scope));
    assert.deepEqual(reopened.drafts, edited);
    for (const draft of reopened.drafts) assert.notEqual(draft.quickExperience.base, quickBase(draft));
  }
  console.log(revision + ': extensão F04 preservada no contexto e biblioteca após edição e remapeamento simulados');
}
console.log('Fixtures sintéticas e oráculo: ' + backups);
