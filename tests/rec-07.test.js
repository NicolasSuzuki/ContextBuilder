import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {catalogFiles} from '../src/catalog.js';
import {evaluate} from '../src/engine.js';
import {newV2Draft,prepareBackupImport} from '../src/model.js';
import {exportV2Backup} from '../src/storage.js';
import {withCatalogRevisions} from '../src/variants.js';

const originals = catalogFiles.flatMap(file => JSON.parse(readFileSync(new URL('../'+file,import.meta.url),'utf8')));
const revised = withCatalogRevisions(originals);
const original = originals.find(example => example.id === 'TEC-15');
const variant = revised.find(example => example.id === 'TEC-15');
const approvals = ['Alterar a arquitetura.','Adotar ou alterar dependências do projeto.','Mudar regras de negócio.'];
function authorized() {
  const draft = newV2Draft(variant);
  Object.assign(draft.capabilities,{approvedScope:'Distribuir trabalho e integrar a entrega',
    collaborationRequested:true,agentSupport:'confirmado',agentAuthorization:'concedida'});
  draft.policy = {scope:'dentro',direct:'autorizada'};
  return draft;
}
function expectOutput(draft,pattern) {
  for (const value of [evaluate(draft).markdown,evaluate(draft).text]) {
    assert.match(value,pattern);
    for (const approval of approvals) assert.equal(value.split(approval).length,2);
    assert.match(value,/Peça aprovação humana antes/);
  }
}

test('REC-07 preserva os 90 IDs, distribuição, ficha e rascunho históricos',() => {
  assert.deepEqual(revised.map(x => [x.id,x.title,x.strategy,x.editorialOrigin]),originals.map(x => [x.id,x.title,x.strategy,x.editorialOrigin]));
  assert.equal(new Set(revised.map(x => x.id)).size,90);
  assert.deepEqual(['Direta','Estruturada','Colaborativa'].map(strategy => revised.filter(x => x.strategy === strategy).length),[19,43,28]);
  assert.deepEqual(variant.historical,original);
  assert.equal(original.fields.M04,'colaborativa');
  assert.equal(variant.fields.M04,'supervisionada');
  const oldDraft = newV2Draft(original);
  const historicSnapshot = structuredClone(oldDraft);
  const newerDraft = newV2Draft(variant);
  assert.notEqual(newerDraft.id,oldDraft.id);
  assert.notEqual(newerDraft.exampleRevision,oldDraft.exampleRevision);
  assert.deepEqual(oldDraft,historicSnapshot);
  const {drafts:[restored]} = prepareBackupImport(exportV2Backup([newerDraft],
    {locale:'pt-BR',theme:'sistema',activeDraftId:newerDraft.id},'context'));
  assert.deepEqual(restored,newerDraft);
});

test('REC-07 parte sem autorização e delega somente com pedido, escopo, suporte e autorização',() => {
  const seeded = newV2Draft(variant);
  assert.equal(seeded.capabilities.approvedScope,'');
  assert.equal(seeded.capabilities.collaborationRequested,false);
  assert.equal(seeded.capabilities.agentAuthorization,'ausente');
  assert.equal(seeded.policy,undefined);
  assert.match(seeded.modules['CB-M02'],/Distribuir trabalho, definir dependências e integrar ou revisar entregas/);
  expectOutput(seeded,/Pause a ação afetada/);
  const allowed = authorized();
  expectOutput(allowed,/Delegue apenas as responsabilidades previstas no escopo autorizado/);
  for (const output of [evaluate(allowed).markdown,evaluate(allowed).text]) assert.doesNotMatch(output,/sem agentes independentes/);
});

test('REC-07 usa sequência apenas com autorização direta e pausa em escopo, autorização ou aprovação pendentes',() => {
  for (const support of ['ausente','desconhecido']) {
    const draft = authorized();
    draft.capabilities.agentSupport = support;
    expectOutput(draft,/Execute em etapas sequenciais, sem agentes independentes/);
    draft.policy.direct = 'negada';
    expectOutput(draft,/Pause a ação afetada/);
  }
  const noCollaboration = authorized();
  noCollaboration.capabilities.collaborationRequested = false;
  expectOutput(noCollaboration,/Execute em etapas sequenciais, sem agentes independentes/);
  for (const change of [
    draft => { draft.capabilities.approvedScope = ''; },draft => { draft.policy.scope = 'fora'; },
    draft => { delete draft.policy.scope; },draft => { draft.capabilities.agentAuthorization = 'ausente'; },
    draft => { draft.policy.approval = 'incerta'; },draft => { draft.policy.approval = 'obrigatoria'; }
  ]) {
    const draft = authorized();
    change(draft);
    expectOutput(draft,/Pause a ação afetada/);
    assert.doesNotMatch(evaluate(draft).text,/Delegue apenas|Execute em etapas sequenciais/);
  }
});
