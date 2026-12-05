import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluate } from '../src/engine.js';
import { newV2Draft, prepareBackupImport, versions } from '../src/model.js';
import { exportV2Backup } from '../src/storage.js';

function candidate() {
  const draft = newV2Draft();
  draft.modules = {'CB-M01':'Objetivo','CB-M03':'Ação documentada','CB-M06':'supervisionada',
    'CB-M05':[{id:'designer',role:'Design'},{id:'reviewer',role:'QA'}],
    'CB-M07':['Preserve a restrição autoral.'],'CB-M08':{result:'Resultado',criteria:['Evidência'],includeCriteria:true}};
  Object.assign(draft.capabilities,{actionIntent:'alteracao',approvedScope:'Somente o roteiro',
    agentSupport:'confirmado',agentAuthorization:'concedida',collaborationRequested:true});
  draft.policy = {scope:'dentro',direct:'autorizada'};
  return draft;
}
const hierarchy = 'Restrições obrigatórias → aprovações humanas → tarefa e responsabilidades autorizadas → resultado e validação → preferências e referências.';
function check(draft, pattern) {
  const original = structuredClone(draft);
  const result = evaluate(draft,undefined,{...versions,rulesVersion:2});
  assert.deepEqual(evaluate(draft).markdown.split('\n\n')[0],result.markdown.split('\n\n')[0]);
  for (const output of [result.markdown,result.text]) {
    assert.ok(output.includes(hierarchy));
    assert.match(output,pattern);
    assert.match(output,/Preserve a restrição autoral/);
  }
  assert.deepEqual(draft,original);
  return result;
}
test('REC-03 delega no escopo com suporte e autorização e preserva controles humanos',() => {
  const draft = candidate();
  check(draft,/Delegue apenas.+Especialistas seguem as mesmas obrigações, limites e aprovações humanas/);
  for (const support of ['ausente','desconhecido']) {
    draft.capabilities.agentSupport = support;
    check(draft,/Execute em etapas sequenciais, sem agentes independentes/);
  }
  delete draft.policy.direct;
  check(draft,/Pause a ação afetada.+autorização para executar a ação diretamente/);
});
test('REC-03 pausa por escopo, autorização, incerteza e aprovação obrigatória',() => {
  for (const change of [
    d => { d.policy.scope = 'incerto'; }, d => { d.policy.scope = 'fora'; },
    d => { delete d.policy.scope; }, d => { d.capabilities.approvedScope = ''; },
    d => { d.capabilities.agentAuthorization = 'ausente'; },
    d => { d.capabilities.actionIntent = 'desconhecida'; },
    d => { d.policy.approval = 'incerta'; },
    d => { d.policy.approval = 'obrigatoria'; },
    d => { d.modules['CB-M06'] = 'colaborativa'; },
    d => { d.modules['CB-M06'] = 'consultiva'; }
  ]) {
    const draft = candidate();
    change(draft);
    const result = check(draft,/Pause a ação afetada/);
    assert.doesNotMatch(result.text,/Delegue apenas/);
  }
});
test('REC-03 sinaliza conflitos estruturados e preserva a política no backup V2',() => {
  const draft = candidate();
  Object.assign(draft.policy,{obligation:'proibir',preference:'prosseguir',approval:'obrigatoria'});
  const restore = prepareBackupImport(exportV2Backup([draft],{locale:'pt-BR',theme:'sistema',activeDraftId:draft.id},'context'));
  assert.deepEqual(restore.drafts[0],draft);
  const result = check(restore.drafts[0],/A restrição obrigatória impede a execução/);
  assert.deepEqual(result.notices.filter(n => n.id === 'R09').map(n => n.target),
    ['obrigação e preferência','obrigação e autorização','aprovação e orientação']);
  assert.doesNotMatch(result.markdown,/Delegue apenas/);
  assert.match(result.text,/obtenha aprovação humana/);
});

function expandedCandidate() {
  const draft = candidate();
  draft.modules['CB-M06'] = 'ampliada';
  draft.capabilities.collaborationRequested = false;
  Object.assign(draft.policy,{routineDecision:'sequencia',reversibility:'reversivel'});
  return draft;
}

test('REC-03 opção B decide e registra ajuste rotineiro sem categoria pré-autorizada',() => {
  for (const [routineDecision,label] of [['sequencia','sequência'],['abordagem','abordagem'],['verificacoes','verificações']]) {
    const draft = expandedCandidate();
    draft.policy.routineDecision = routineDecision;
    const original = structuredClone(draft);
    const result = evaluate(draft);
    assert.equal(result.effectiveMode,'ampliada');
    for (const output of [result.markdown,result.text]) {
      assert.ok(output.includes('Decida o ajuste de '+label+' dentro dos limites explícitos. Registre a decisão e o motivo.'));
      assert.doesNotMatch(output,/Pause a ação afetada/);
    }
    assert.deepEqual(draft,original);
    const supervised = structuredClone(draft);
    supervised.modules['CB-M06'] = 'supervisionada';
    for (const output of [evaluate(supervised).markdown,evaluate(supervised).text]) assert.doesNotMatch(output,/Decida o ajuste/);
  }
});

test('REC-03 opção B pausa quando a ação ou os limites não estão confirmados',() => {
  const scenarios = [
    d => { delete d.policy.scope; }, d => { d.policy.scope = 'fora'; },
    d => { d.policy.scope = 'incerto'; }, d => { d.capabilities.approvedScope = ''; },
    d => { delete d.policy.direct; }, d => { d.policy.direct = 'negada'; },
    d => { d.capabilities.actionIntent = 'desconhecida'; },
    d => { d.policy.reversibility = 'irreversivel'; }, d => { d.policy.reversibility = 'incerta'; },
    d => { delete d.policy.reversibility; }, d => { delete d.policy.routineDecision; },
    d => { d.policy.routineDecision = 'outra'; }, d => { d.policy.approval = 'obrigatoria'; },
    d => { d.policy.approval = 'incerta'; }, d => { d.policy.obligation = 'proibir'; },
    d => { d.workflow = {approvals:['Alterar arquitetura']}; }
  ];
  for (const change of scenarios) {
    const draft = expandedCandidate();
    change(draft);
    for (const output of [evaluate(draft).markdown,evaluate(draft).text]) {
      assert.match(output,/Pause a ação afetada e consulte o responsável/);
      assert.doesNotMatch(output,/Decida o ajuste/);
    }
  }
  const confirmed = expandedCandidate();
  confirmed.workflow = {approvals:['Alterar arquitetura']};
  confirmed.policy.approval = 'nao_aplicavel';
  assert.match(evaluate(confirmed).text,/Decida o ajuste/);
});

test('REC-03 mantém delegação e fallback na ampliada, preserva backup e legados',() => {
  const draft = expandedCandidate();
  draft.capabilities.collaborationRequested = true;
  const outputs = () => { const result = evaluate(draft); return [result.markdown,result.text]; };
  for (const output of outputs()) assert.match(output,/Delegue apenas/);
  draft.capabilities.agentSupport = 'ausente';
  for (const output of outputs()) assert.match(output,/Execute em etapas sequenciais/);
  delete draft.policy.direct;
  for (const output of outputs()) assert.match(output,/Pause a ação afetada/);
  draft.capabilities.agentAuthorization = 'ausente';
  for (const output of outputs()) assert.doesNotMatch(output,/Delegue apenas/);
  const imported = prepareBackupImport(exportV2Backup([draft],{locale:'pt-BR',theme:'sistema',activeDraftId:draft.id},'context'));
  assert.deepEqual(imported.drafts[0],draft);
  for (const mode of [undefined,'consultiva','colaborativa','supervisionada']) {
    const legacy = candidate();
    if (mode) legacy.modules['CB-M06'] = mode;
    else delete legacy.modules['CB-M06'];
    assert.deepEqual(evaluate(legacy),evaluate(legacy,undefined,{...versions,rulesVersion:5}));
  }
});
