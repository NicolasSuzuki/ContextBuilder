import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { catalogFiles,searchCatalog } from '../src/catalog.js';
import { newDraft,parseBackup } from '../src/model.js';
import { compose,suggest } from '../src/engine.js';
import { exportBackup } from '../src/storage.js';
const catalog = catalogFiles.flatMap(file => JSON.parse(readFileSync(new URL('../'+file,import.meta.url),'utf8')));
const get = id => catalog.find(item => item.id === id);
test('90 exemplos preservam seleção, módulos e segmentos de exportação',() => {
  const approved = JSON.parse(readFileSync(new URL('./fixtures/catalog-selection.json',import.meta.url),'utf8'));
  assert.equal(catalog.length,90);
  assert.equal(new Set(catalog.map(e => e.id)).size,90);
  for (const item of catalog) {
    assert.deepEqual([item.title,item.strategy],approved[item.id]);
    assert.ok(item.id.startsWith(item.category+'-'));
    const draft = newDraft(item);
    assert.notEqual(draft.id,newDraft(item).id);
    assert.equal(draft.exampleId,item.id);
    assert.deepEqual(draft.fields,item.acceptance.onLoad.equalsFields,item.id);
    for (const key of item.acceptance.onLoad.emptyModules) assert.equal(draft.fields[key],undefined,item.id);
    const output = compose(draft);
    assert.deepEqual(output.missing,[],item.id);
    for (const snippet of item.acceptance.onExport.includes) {
      assert.ok(output.markdown.includes(snippet),item.id+': '+snippet);
      assert.ok(output.text.includes(snippet),item.id+': '+snippet);
    }
    draft.fields.M03 = 'Mudança local';
    assert.notEqual(item.fields.M03,draft.fields.M03);
  }
  assert.ok(searchCatalog(catalog,'fotossintese','EDU','Direta').some(e => e.id === 'EDU-01'));
});
test('EDU-01, normalização e revisão incompleta',() => {
  const draft = newDraft(get('EDU-01'));
  const first = compose(draft);
  draft.updatedAt = '2030-01-01T00:00:00.000Z';
  draft.fields.M03 = '\r\n '+draft.fields.M03+' \r\n';
  assert.deepEqual(compose(draft),first);
  assert.ok(first.markdown.includes('## Resultado esperado'));
  assert.ok(first.text.endsWith('\n'));
  draft.fields.M03 = '';
  assert.deepEqual(compose(draft).missing,['M03']);
});
test('Matriz TEC-09, deduplicação, escopo e remoção de campos',() => {
  const draft = newDraft(get('TEC-09'));
  draft.fields.M05.push({role:' UI/UX ',responsibility:'DUPLICADO'});
  const base = {...draft.capabilities,actionIntent:'alteracao',collaborationRequested:true,agentSupport:'confirmado',
    agentAuthorization:'concedida',approvedScope:'Planejamento'};
  for (const [mode,patch,delegation,effective] of [
    ['consultiva',{},false,'consultiva'], ['colaborativa',{},false,'colaborativa'],
    ['supervisionada',{},true,'supervisionada'], ['supervisionada',{agentSupport:'ausente'},false,'supervisionada'],
    ['supervisionada',{agentSupport:'desconhecido'},false,'supervisionada'],
    ['supervisionada',{agentAuthorization:'ausente'},false,'supervisionada'],
    ['supervisionada',{approvedScope:'',actionIntent:'analise'},false,'consultiva'],
    ['supervisionada',{collaborationRequested:false},false,'supervisionada']
  ]) {
    draft.fields.M04 = mode;
    const out = compose(draft,{...base,...patch});
    assert.equal(out.effectiveMode,effective);
    assert.equal(out.text.includes('Delegue as responsabilidades'),delegation);
    assert.equal(out.notices.filter(n => n.id === 'R03').length,1);
    assert.ok(!out.text.includes('DUPLICADO'));
    if (mode === 'colaborativa') assert.match(out.text,/solicite aprovação antes de alterar/);
    if (effective !== mode) assert.equal(out.notices.filter(n => n.id === 'R07').length,1);
  }
  draft.excludedReferences = ['visual-organizacao'];
  draft.excludeValidation = true;
  const out = compose(draft,base);
  assert.ok(!out.text.includes('Spotify — referência'));
  assert.match(out.text,/aprovação do plano/);
  assert.ok(!out.notices.some(n => n.id === 'R04'));
  assert.equal(draft.fields.M02.references.length,1);
  assert.ok(draft.fields.M08.length);
});
test('Regras de referência, validação, fatos e privacidade sem mutação implícita',() => {
  const draft = newDraft();
  draft.fields = {M01:'Pesquisar preço',M03:'Comparar condições',M02:{references:[
    {id:'one',label:'Documento',required:true,access:'desconhecida',kind:'documento'}]},M08:['Verificar cálculo']};
  draft.capabilities.sensitiveDataFlag = true;
  const before = structuredClone(draft);
  assert.deepEqual(suggest(draft).map(n => n.id),['R02','R04','R05','R06']);
  assert.deepEqual(draft,before);
  assert.equal(draft.capabilities.currentFactsNeeded,false);
  assert.deepEqual(compose(draft).missing,[]);
  draft.fields.M02.references[0].access = 'fornecida';
  draft.capabilities.validationAvailability = 'disponivel';
  assert.deepEqual(suggest(draft).map(n => n.id),['R05','R06']);
});
test('backup aceita rascunho incompleto e rejeita versão, duplicata e tipos indevidos',() => {
  const draft = newDraft();
  const roundTrip = exportBackup([draft],{locale:'pt-BR',theme:'sistema',activeDraftId:draft.id});
  assert.deepEqual(parseBackup(roundTrip).drafts,[draft]);
  const backup = JSON.parse(roundTrip);
  assert.throws(() => parseBackup(JSON.stringify({...backup,schemaVersion:2})),/incompatível/);
  assert.throws(() => parseBackup(JSON.stringify({...backup,drafts:[draft,draft]})),/inválidos/);
  draft.fields.M03 = [];
  assert.throws(() => parseBackup(JSON.stringify({...backup,drafts:[draft]})),/inválidos/);
});
