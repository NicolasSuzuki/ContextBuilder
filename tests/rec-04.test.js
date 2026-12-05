import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { suggestExamples } from '../src/catalog.js';
import { evaluate } from '../src/engine.js';
import { newDraft, newV2Draft, prepareBackupImport, toV2 } from '../src/model.js';
import { exportV2Backup } from '../src/storage.js';

const read = path => JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'));
const catalog = key => read('../docs/Context-Builder-v0.1.0/catalogo/'+key+'.json');
const restore = draft => prepareBackupImport(exportV2Backup([draft],
  {locale:'pt-BR',theme:'sistema',activeDraftId:draft.id},'context')).drafts[0];
const section = (text,title) => text.split('\n\n').find(part => part.split('\n')[0].replace(/^## /,'') === title) ?? '';

test('REC-04 preserva cenário V1 e campos paralelos, categoria e subtarefas no backup',() => {
  const old = read('./fixtures/rec-01/backup-v1.json').drafts[0];
  const draft = toV2(old);
  draft.details = {category:'TEC',context:{
    currentState:'Protótipo local',motivation:'Revisar em equipe',complements:'Somente durante a oficina',
    free:'Nota livre.\nSegunda linha.'
  },subtasks:['Ler o roteiro','Checar a ordem']};
  const imported = restore(draft);
  assert.deepEqual(imported,JSON.parse(JSON.stringify(draft)));
  for (const output of [evaluate(imported).markdown,evaluate(imported).text]) {
    const context = section(output,'Contextualização');
    assert.match(context,/Cenário — Equipe pequena\.\nTrabalho local\./);
    assert.match(context,/Estado atual — Protótipo local/);
    assert.match(context,/Motivação — Revisar em equipe/);
    assert.match(context,/Complementos — Somente durante a oficina/);
    assert.match(context,/Contexto livre — Nota livre\.\nSegunda linha\./);
    assert.match(section(output,'Tarefa'),/Ler o roteiro\n- Checar a ordem/);
  }
  imported.modules['CB-M01'] = 'Revisar';
  assert.deepEqual(evaluate(imported).missing,[]);
  assert.ok(evaluate(imported).notices.some(n => n.target === 'M01'));
  imported.modules['CB-M03'] = '';
  assert.deepEqual(evaluate(imported).missing,['M03']);
});

test('REC-04 TEC-09 alterna somente a referência Spotify e restaura o mesmo item',() => {
  const example = catalog('TEC').find(item => item.id === 'TEC-09');
  const legacy = newDraft(example);
  const draft = toV2(legacy);
  const references = draft.modules['CB-M04'];
  const spotify = references.find(r => /spotify/i.test(r.label));
  assert.ok(spotify);
  const original = structuredClone(spotify);
  const obligations = structuredClone(draft.modules['CB-M07']);
  const previewWithReference = evaluate(draft);
  const sentinel = 'https://example.invalid/rec04-content';
  references.push({id:'controle',label:'Referência de controle',required:false,access:'fornecida',
    kind:'documento',included:true});
  draft.details = {references:[{id:'controle',link:sentinel,description:'Material complementar',
    purpose:'Comparar',use:'Estrutura',avoid:'Marcas'}]};
  spotify.included = false;
  const imported = restore(draft);
  for (const key of ['markdown','text']) {
    const before = previewWithReference[key];
    const after = evaluate(imported)[key];
    const referencesSection = section(after,'Referências');
    assert.match(section(before,'Referências'),/Spotify/i);
    assert.doesNotMatch(referencesSection,/Spotify/i);
    assert.match(referencesSection,/Referência de controle/);
    assert.match(referencesSection,/Descrição — Material complementar/);
    assert.match(referencesSection,/Finalidade — Comparar/);
    assert.match(referencesSection,/Aproveitar — Estrutura/);
    assert.match(referencesSection,/Evitar — Marcas/);
    assert.ok(referencesSection.includes(key === 'markdown' ? '` '+sentinel+' `' : 'Link — '+sentinel));
    assert.equal(section(after,'Restrições'),section(before,'Restrições'));
  }
  const restored = imported.modules['CB-M04'].find(r => r.id === original.id);
  restored.included = true;
  assert.deepEqual(restored,original);
  assert.deepEqual(imported.modules['CB-M07'],obligations);
  assert.match(section(evaluate(imported).markdown,'Referências'),/Spotify/i);
});

test('REC-04 sugere cópias pelo conteúdo local e pela categoria selecionada',() => {
  const input = [...catalog('TEC'),...catalog('EDU')];
  const found = suggestExamples(input,'fotossíntese','EDU');
  assert.match(found[0].scenario,/fotossíntese/i);
  assert.ok(found.every(item => item.category === 'EDU'));
  const example = structuredClone(found[0]);
  const draft = newV2Draft(found[0]);
  draft.modules['CB-M01'] = 'Outro objetivo';
  assert.deepEqual(found[0],example);
  assert.equal(draft.details.category,'EDU');
  assert.deepEqual(suggestExamples(input,'palavraquenaoexiste',''),[]);
});
