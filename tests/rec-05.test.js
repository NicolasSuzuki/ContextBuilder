import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluate } from '../src/engine.js';
import { newV2Draft,prepareBackupImport } from '../src/model.js';
import { exportV2Backup } from '../src/storage.js';
import { linkedCriteria,removeSpecialist,setValidationCriteria,toolCatalogVersion,tools,validationCriteria } from '../src/workflow.js';

function fixture() {
  const draft = newV2Draft();
  draft.modules = {'CB-M01':'Revisar a documentação','CB-M03':'Conferir a entrega',
    'CB-M05':[{id:'one',role:'Revisor'},{id:'two',role:'Revisor'}],
    'CB-M07':['Preservar os limites originais.'],'CB-M08':{result:'Relatório',criteria:['Texto legado'],includeCriteria:true}};
  draft.workflow = {preferences:['Preferir um resumo curto'],formats:['Markdown','Tabela'],
    approvals:['Antes de alterar a arquitetura'],humanReview:true};
  setValidationCriteria(draft,[{...validationCriteria(draft)[0],method:'Comparação',specialistId:'two'}]);
  return draft;
}
test('REC-05 vínculo independe do nome, sobrevive ao backup e é dissociado por ID',() => {
  const draft = fixture();
  draft.modules['CB-M05'][1].role = 'Revisor final';
  const restored = prepareBackupImport(exportV2Backup([draft],
    {locale:'pt-BR',theme:'sistema',activeDraftId:draft.id},'context')).drafts[0];
  assert.equal(linkedCriteria(restored,'one').length,0);
  assert.equal(linkedCriteria(restored,'two')[0].id,'legacy-criterion-0');
  assert.match(evaluate(restored).text,/Texto legado · Método — Comparação · Responsável — Revisor final/);
  removeSpecialist(restored,'two');
  assert.deepEqual(validationCriteria(restored),[{id:'legacy-criterion-0',text:'Texto legado',method:'Comparação'}]);
  assert.deepEqual(restored.modules['CB-M08'].criteria,['Texto legado']);
  assert.deepEqual(restored.modules['CB-M05'],[{id:'one',role:'Revisor'}]);
});
test('REC-05 separa preferências, obrigações e formatos e mantém aprovação humana',() => {
  const draft = fixture();
  const tool = tools[0];
  draft.workflow.tool = {...tool,source:'Catálogo local',version:toolCatalogVersion};
  draft.workflow.strategy = 'colaboracao';
  draft.capabilities.actionIntent = 'alteracao';
  for (const out of [evaluate(draft).markdown,evaluate(draft).text]) {
    assert.match(out,/Peça aprovação humana antes de qualquer ação/);
    assert.match(out,/Formato solicitado — Markdown\nFormato solicitado — Tabela/);
    assert.match(out,/Submeta a entrega à revisão humana/);
    assert.match(out,/Preferências\n- Preferir um resumo curto/);
    assert.match(out,/Restrições\n- Preservar os limites originais/);
    assert.match(out,/Pause a ação afetada/);
    assert.doesNotMatch(out,/Delegue apenas/);
  }
  assert.equal(draft.capabilities.agentAuthorization,'ausente');
  draft.modules['CB-M08'].includeCriteria = false;
  assert.doesNotMatch(evaluate(draft).text,/Texto legado/);
  assert.match(evaluate(draft).text,/Relatório/);
});

test('REC-05 estratégia direta é descritiva e respeita a pausa por aprovação ou falta de autorização',() => {
  const draft = fixture();
  draft.workflow.strategy = 'direta';
  draft.modules['CB-M06'] = 'supervisionada';
  Object.assign(draft.capabilities,{actionIntent:'alteracao',approvedScope:'Apenas a entrega'});
  draft.policy = {scope:'dentro',direct:'negada',approval:'obrigatoria'};
  for (const format of ['markdown','text']) {
    const paused = evaluate(draft)[format];
    assert.match(paused,/Pause a ação afetada/);
    assert.match(paused,/obtenha a aprovação exigida antes de agir/);
    assert.match(paused,/Estratégia escolhida — Solicitação direta/);
    assert.doesNotMatch(paused,/Atenda diretamente à solicitação/);
  }
  delete draft.policy.approval;
  assert.match(evaluate(draft).text,/Pause a ação afetada/);
  draft.policy.direct = 'autorizada';
  assert.match(evaluate(draft).text,/Execute somente a ação autorizada/);
});
