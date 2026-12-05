import assert from 'node:assert/strict';
import test from 'node:test';
import { currentRulesVersion,evaluate } from '../src/engine.js';
import { newV2Draft,prepareBackupImport,toV2 } from '../src/model.js';
import { createManualCopy,manualCopyIsStale,outputFor,reviewSelection,structuralBase } from '../src/review.js';
import { exportV2Backup } from '../src/storage.js';

const prefs = {locale:'pt-BR',theme:'sistema'};
function draftForReview() {
  const draft = newV2Draft();
  draft.modules = {'CB-M01':'Revisar o contexto','CB-M03':'Apresentar resultado'};
  return draft;
}
test('REC-06 usa texto manual literal em Markdown e TXT e preserva versão e origem nos dois JSON',async () => {
  const edited = '# Ação\r\n\r\n- Teste  \r\nÚltima linha  ';
  for (const format of ['markdown','text']) {
    const draft = draftForReview();
    const preview = evaluate(draft);
    const copy = await createManualCopy(draft,preview,format,currentRulesVersion);
    assert.equal(copy.text,preview[format]);
    draft.modules['CB-M09'] = {...copy,text:edited,revision:2};
    draft.reviewSelection = 'manual';
    for (const scope of ['context','library']) {
      const {drafts:[restored]} = prepareBackupImport(exportV2Backup([draft],{...prefs,activeDraftId:draft.id},scope));
      assert.deepEqual(restored.modules['CB-M09'],draft.modules['CB-M09']);
      assert.equal(reviewSelection(restored),'manual');
      assert.equal(outputFor(restored,preview,'markdown'),edited);
      assert.equal(outputFor(restored,preview,'text'),edited);
    }
    draft.reviewSelection = 'generated';
    assert.equal(outputFor(draft,preview,'markdown'),preview.markdown);
    assert.equal(outputFor(draft,preview,'text'),preview.text);
  }
});
test('REC-06 base ignora título, seleção e edição própria, e registra mudanças estruturais ou de regras',async () => {
  const draft = draftForReview();
  draft.modules['CB-M09'] = await createManualCopy(draft,evaluate(draft),'markdown',currentRulesVersion);
  const base = await structuralBase(draft);
  draft.title = 'Novo título';
  draft.reviewSelection = 'manual';
  draft.modules['CB-M09'].text = 'Minha cópia';
  draft.modules['CB-M09'].revision++;
  assert.equal(await structuralBase(draft),base);
  assert.equal(await manualCopyIsStale(draft,currentRulesVersion),false);
  const equivalent = structuredClone(draft);
  equivalent.modules = Object.fromEntries(Object.entries(equivalent.modules).reverse());
  assert.equal(await structuralBase(equivalent),base);
  assert.equal(await manualCopyIsStale(draft,currentRulesVersion+1),true);
  draft.modules['CB-M01'] = 'Objetivo refeito';
  assert.equal(await manualCopyIsStale(draft,currentRulesVersion),true);
  assert.equal(draft.modules['CB-M09'].text,'Minha cópia');
});
test('REC-06 cai em Gerada sem cópia ou com seleção inválida e recupera JSON incompleto',async () => {
  const draft = draftForReview();
  draft.reviewSelection = 'manual';
  assert.equal(reviewSelection(toV2(draft)),'generated');
  draft.reviewSelection = 'inválida';
  draft.modules['CB-M09'] = await createManualCopy(draft,evaluate(draft),'text',currentRulesVersion);
  assert.equal(reviewSelection(toV2(draft)),'generated');
  draft.reviewSelection = 'manual';
  delete draft.modules['CB-M03'];
  const restored = prepareBackupImport(exportV2Backup([draft],{...prefs,activeDraftId:draft.id},'context')).drafts[0];
  assert.equal(reviewSelection(restored),'manual');
  assert.deepEqual(evaluate(restored).missing,['M03']);
  assert.equal(restored.modules['CB-M09'].format,'text');
});

