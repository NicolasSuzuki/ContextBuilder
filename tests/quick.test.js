import assert from 'node:assert/strict';
import {test} from 'node:test';
import {evaluate} from '../src/engine.js';
import {newV2Draft} from '../src/model.js';
import {projectQuick, quickIntentOptions, quickTask} from '../src/quick.js';

test('keeps an active intention separate when it falls outside the five ideas', () => {
  const intents = Array.from({length:6}, (_, index) => ({id:String(index), keywords:[index < 5 ? 'inglês' : 'viagem']}));
  const options = quickIntentOptions({intents}, 'Praticar inglês', '5');
  assert.deepEqual(options.ideas.map(item => item.id), ['0','1','2','3','4']);
  assert.equal(options.selected.id, '5');
});

test('one initial request unlocks common composition without changing the detailed gate', () => {
  const draft = newV2Draft();
  const state = {request:'Monte um plano de sete dias com 15 minutos por dia.', selected:[], free:{}};
  assert.equal(quickTask(draft, state), state.request);
  assert.deepEqual(evaluate(projectQuick(draft, state)).missing, []);
  assert.deepEqual(evaluate(draft).missing, ['M01','M03']);
  assert.match(evaluate(projectQuick(draft, {...state, task:'Monte um plano de cinco dias.'})).text, /plano de cinco dias/);
  assert.match(quickTask(draft, {...state, request:'Quero melhorar meu inglês'}), /Ajude-me.*Quero melhorar meu inglês/);
  assert.deepEqual(evaluate(projectQuick(draft, {...state, request:' '})).missing, ['M01','M03']);
  for (const task of ['', '  ']) {
    assert.equal(quickTask(draft, {...state, task}), task);
    assert.deepEqual(evaluate(projectQuick(draft, {...state, task})).missing, ['M03']);
  }
  const edited = {...state, task:''};
  delete edited.task;
  assert.equal(quickTask(draft, edited), state.request);
  assert.deepEqual(evaluate(projectQuick(draft, edited)).missing, []);
});

test('projects optional content while keeping references, constraints, authorization and source data', () => {
  const draft = newV2Draft();
  draft.modules['CB-M03'] = 'Tarefa detalhada';
  draft.modules['CB-M07'] = ['Restrição explícita'];
  draft.workflow = {preferences:['Preferência detalhada']};
  const state = {request:'Pedido sintético', ask:true, free:{result:'Lista',limits:'Prefiro concisão'},
    selected:[{stage:'context',text:'Escolha editada',complement:'15 minutos à noite',complementLabel:'Horário'}]};
  const before = structuredClone(draft);
  const projected = projectQuick(draft, state);
  assert.equal(projected.id, draft.id);
  assert.equal(projected.modules['CB-M03'], 'Tarefa detalhada');
  assert.deepEqual(projected.modules['CB-M07'], ['Restrição explícita']);
  assert.deepEqual(projected.capabilities, draft.capabilities);
  assert.deepEqual(draft, before);
  assert.match(evaluate(projected).text, /Escolha editada\nHorário 15 minutos à noite/);
  assert.match(evaluate(projected).text, /Prefiro concisão/);
  assert.match(evaluate(projected).text, /faça perguntas/);
});
