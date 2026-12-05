import { defaults } from './model.js';

export const steps = [
  {id:'CB-M01',panel:'M01',label:'Objetivo',required:true,question:'O que você quer alcançar?',example:'Ex.: definir um plano de testes para a próxima entrega.'},
  {id:'CB-M02',panel:'M02',label:'Contextualização',question:'O que ajuda a entender a situação?',example:'Ex.: a equipe precisa revisar um protótipo já em uso.'},
  {id:'CB-M03',panel:'M03',label:'Tarefa',required:true,question:'O que a IA deve fazer?',example:'Ex.: listar riscos e propor verificações para cada risco.'},
  {id:'CB-M04',panel:'CB-M04',label:'Referências',question:'Que materiais devem orientar a tarefa?',example:'Ex.: indicar o guia local e o que aproveitar dele.'},
  {id:'CB-M05',panel:'M05',label:'Especialização e agentes',question:'Quais perspectivas devem contribuir?',example:'Ex.: pedir a perspectiva de QA para definir cenários de regressão.'},
  {id:'CB-M06',panel:'M04',label:'Delegação e autonomia',question:'Quais decisões podem ser tomadas e quando é preciso consultar você?',example:'Ex.: autorizar verificações locais e exigir aprovação para alterar dependências.'},
  {id:'CB-M07',panel:'M06',label:'Restrições',question:'Quais limites e preferências devem ser respeitados?',example:'Ex.: manter os dados locais e preferir uma resposta curta.'},
  {id:'CB-M08',panel:'M08',label:'Resultado esperado e validação',question:'O que deve ser entregue e como você saberá que está pronto?',example:'Ex.: pedir um relatório com evidências de cada verificação.'},
  {id:'CB-M09',panel:'review',label:'Revisão e exportação',question:'O contexto está pronto para ser usado?',example:'Ex.: conferir a versão selecionada antes de copiar ou baixar.'}
];

export const entryStep = steps[0].id;
export const reviewStep = steps.at(-1).id;
export const validStep = id => steps.some(step => step.id === id);
export const restoreStep = id => validStep(id) ? id : entryStep;

const hasText = value => typeof value === 'string' && Boolean(value.trim());
const anyText = values => (values ?? []).some(hasText);

export function stepStates(draft,missing,skipped = []) {
  const m = draft.modules;
  const {context,category,subtasks} = draft.details ?? {};
  const {strategy,tool,approvals,preferences,formats,criteria,humanReview} = draft.workflow ?? {};
  const {scope,direct,approval,routineDecision,reversibility,obligation,preference} = draft.policy ?? {};
  const c = {...defaults,...draft.capabilities};
  const validation = m['CB-M08'];
  const filled = [
    !missing.includes('M01') || hasText(category),
    hasText(m['CB-M02']) || anyText(Object.values(context ?? {})),
    !missing.includes('M03') || anyText(subtasks),
    m['CB-M04']?.some(ref => hasText(ref.label)),
    strategy || tool || m['CB-M05']?.some(person => hasText(person.role)) ||
      c.collaborationRequested || c.agentSupport !== defaults.agentSupport || c.agentAuthorization !== defaults.agentAuthorization,
    m['CB-M06'] || hasText(c.approvedScope) || c.actionIntent !== defaults.actionIntent ||
      scope || direct || approval || routineDecision || reversibility || anyText(approvals),
    anyText(m['CB-M07']) || anyText(preferences) || obligation || preference || c.sensitiveDataFlag,
    hasText(validation?.result) || anyText(validation?.criteria) || anyText(formats) || humanReview ||
      criteria?.some(criterion => hasText(criterion.method) || criterion.specialistId) ||
      c.currentFactsNeeded || c.validationAvailability !== defaults.validationAvailability,
    missing.length === 0
  ];
  return steps.map((step,index) => ({
    ...step,filled:Boolean(filled[index]),skipped:skipped.includes(step.id),pending:step.required && missing.includes(step.panel)
  }));
}
