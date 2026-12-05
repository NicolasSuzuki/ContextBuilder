import assert from 'node:assert/strict';
import test from 'node:test';
import { newV2Draft } from '../src/model.js';
import { evaluate } from '../src/engine.js';
import { entryStep,reviewStep,restoreStep,steps,stepStates } from '../src/stepper.js';

test('Stepper mantém nove IDs em ordem e valida a retomada independente do DOM',() => {
  assert.deepEqual(steps.map(step => step.id),Array.from({length:9},(_,index) => 'CB-M0'+(index+1)));
  assert.equal(steps.find(step => step.id === 'CB-M06').panel,'M04');
  assert.equal(restoreStep(reviewStep),reviewStep);
  for (const invalid of [undefined,null,1,'M04','CB-M10']) assert.equal(restoreStep(invalid),entryStep);
});

test('Stepper deriva pendências do motor e conserva estado preenchido e pulado',() => {
  const draft = newV2Draft();
  draft.details = {category:'TEC',context:{free:'Contexto livre preenchido'}};
  draft.modules['CB-M03'] = 'Conferir os campos.';
  const before = structuredClone(draft);
  const states = stepStates(draft,evaluate(draft).missing,['CB-M02']);
  assert.equal(states[0].pending,true);
  assert.equal(states[1].filled,true);
  assert.equal(states[1].skipped,true);
  assert.equal(states[2].pending,false);
  assert.equal(states.at(-1).filled,false);
  assert.deepEqual(draft,before);
});
