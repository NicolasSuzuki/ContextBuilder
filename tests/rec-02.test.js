import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { evaluate } from '../src/engine.js';
import { draftValid, newDraft, newV2Draft, parseBackup, prepareBackupImport, toV2, versions } from '../src/model.js';
import { exportV2Backup } from '../src/storage.js';

const read = relative => readFileSync(new URL(relative,import.meta.url),'utf8');
const source = read('./fixtures/rec-01/backup-v1.json');

test('V1 para V2 preserva metadados, texto, critérios omitidos e composição', () => {
  const original = parseBackup(source).drafts[0];
  const snapshot = structuredClone(original);
  const converted = toV2(original);
  assert.deepEqual(original,snapshot);
  assert.deepEqual(toV2(original),converted);
  assert.equal(draftValid(converted),true);
  assert.equal(converted.version,2);
  for (const key of ['id','revision','title','createdAt','updatedAt','exampleId','capabilities']) {
    assert.deepEqual(converted[key],original[key]);
  }
  assert.equal(converted.modules['CB-M02'],original.fields.M02.scenario);
  assert.deepEqual(converted.modules['CB-M08'],{
    result:original.fields.M07,criteria:original.fields.M08,includeCriteria:false
  });
  assert.deepEqual(evaluate(converted,undefined,versions),evaluate(original));
  assert.equal(evaluate(converted,undefined,versions).markdown,read('./fixtures/rec-01/contexto.md'));
  assert.equal(evaluate(converted,undefined,versions).text,read('./fixtures/rec-01/contexto.txt'));
});

test('IDs estáveis por ocorrência e exclusão TEC-09 preservam o texto autoral', () => {
  const example = JSON.parse(read('../docs/Context-Builder-v0.1.0/catalogo/TEC.json')).find(value => value.id === 'TEC-09');
  const original = newDraft(example);
  const [ref] = original.fields.M02.references;
  original.fields.M02.references.push({...ref,label:'Segunda ocorrência'});
  original.excludedReferences = [ref.id];
  const converted = toV2(original);
  const references = converted.modules['CB-M04'];
  assert.equal(new Set(references.map(r => r.id)).size,references.length);
  assert.ok(references.filter(r => r.legacyId === ref.id).every(r => !r.included));
  assert.deepEqual(converted.modules['CB-M07'],original.fields.M06);
  assert.deepEqual(evaluate(converted,undefined,versions),evaluate(original));
  references.at(-1).included = true;
  assert.match(evaluate(converted).markdown,/Segunda ocorrência/);
  assert.deepEqual(converted.modules['CB-M07'],original.fields.M06);
  assert.equal(newV2Draft(example).exampleId,example.id);
});

test('envelopes aceitam V1 e V2, normalizam seleção e validam escopo e versão', () => {
  const fromV1 = prepareBackupImport(source);
  assert.ok(fromV1.drafts.every(d => d.version === 2));
  const library = exportV2Backup(fromV1.drafts,fromV1.preferences,'library');
  assert.deepEqual(JSON.parse(JSON.stringify(prepareBackupImport(library).drafts)),JSON.parse(JSON.stringify(fromV1.drafts)));
  const [draft,incomplete] = fromV1.drafts;
  assert.deepEqual(evaluate(incomplete).missing,['M01','M03']);
  const unknown = {...fromV1.preferences,activeDraftId:'ffffffff-ffff-4fff-8fff-ffffffffffff'};
  assert.equal(parseBackup(exportV2Backup([draft],unknown,'library')).preferences.activeDraftId,undefined);
  assert.equal(parseBackup(exportV2Backup([draft],fromV1.preferences,'context')).preferences.activeDraftId,draft.id);
  assert.throws(() => parseBackup(exportV2Backup([draft,incomplete],fromV1.preferences,'context')),/inválidos/);
  assert.throws(() => parseBackup(library.replace('"schemaVersion": 2','"schemaVersion": 3')),/incompatível/);
  const large = {...draft,modules:{'CB-M07':Array(110).fill('é'.repeat(50000))}};
  assert.throws(() => parseBackup(exportV2Backup([large],fromV1.preferences,'library')),/10 MiB/);
  assert.equal(parseBackup(exportV2Backup([large],fromV1.preferences,'context')).drafts[0].modules['CB-M07'].length,110);
});
