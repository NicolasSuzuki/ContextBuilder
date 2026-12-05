import { versions, titles, clean, tokens, lines, defaults, capabilitiesValid, fieldsValid, legacyRuleInput, workStrategies, routineDecisions } from './model.js';
import { categories } from './catalog.js';
import { validationCriteria } from './workflow.js';
const policyRulesVersion = 2;
const detailRulesVersion = 3;
const workflowRulesVersion = 4;
const collaborationRulesVersion = 5;
export const currentRulesVersion = 6;
const currentVersions = Object.freeze({...versions,rulesVersion:currentRulesVersion});
const precedence = 'Restrições obrigatórias → aprovações humanas → tarefa e responsabilidades autorizadas → resultado e validação → preferências e referências.';
const named = (name,value) => clean(value) ? name+' — '+clean(value) : '';
const bullet = text => '- '+text;
const markdownLiteral = text => {
  const fence = '`'.repeat(Math.max(0,...[...text.matchAll(/`+/g)].map(match => match[0].length))+1);
  return fence+' '+text+' '+fence;
};

function renderReferences(references,detailList,markdown) {
  const extras = new Map(detailList?.map(detail => [detail.id,detail]));
  return references.map(ref => {
    const detail = extras.get(ref.id) ?? {};
    const link = clean(detail.link).replace(/\s+/g,' ');
    return [bullet(clean(ref.label)),named('Descrição',detail.description),named('Finalidade',detail.purpose),
      named('Localização',ref.location),link ? 'Link — '+(markdown ? markdownLiteral(link) : link) : '',
      named('Aproveitar',detail.use),named('Evitar',detail.avoid),
      ref.required && ref.access !== 'fornecida' ? 'Solicite a referência necessária ou registre a limitação.' : ''].filter(Boolean).join('\n  ');
  });
}

function resolvePolicy(policy,c,scope,mode,requestedMode,roleCount,sequencePerspectives,approvalPoints,add) {
  const delegationRequested = c.collaborationRequested && roleCount > 1;
  const directAllowed = policy.direct === 'autorizada';
  const scoped = Boolean(scope) && policy.scope === 'dentro';
  const expanded = requestedMode === 'ampliada';
  const canSupervise = mode === 'supervisionada' || mode === 'ampliada';
  const approvalPending = policy.approval === 'obrigatoria' || policy.approval === 'incerta';
  const conflict = (target,message) => add('R09',target,message);
  const structured = [];
  if (policy.obligation === 'proibir') structured.push('Obrigação declarada: não execute a ação solicitada.');
  if (policy.obligation === 'exigir') structured.push('Obrigação declarada: execute a ação solicitada somente dentro da autorização e após as aprovações exigidas.');
  if (policy.approval === 'obrigatoria') structured.push('Aprovação declarada: obtenha aprovação humana antes da ação solicitada.');
  if (policy.approval === 'incerta') structured.push('Ponto de aprovação incerto: consulte o responsável antes da ação solicitada.');
  if (policy.preference) structured.push('Preferência declarada: '+(policy.preference === 'prosseguir' ? 'prosseguir' : 'evitar a ação')+'.');
  if ((policy.obligation === 'proibir' && policy.preference === 'prosseguir') ||
      (policy.obligation === 'exigir' && policy.preference === 'evitar')) {
    conflict('obrigação e preferência','A obrigação declarada prevalece sobre a preferência para a mesma ação.');
  }
  if (policy.obligation === 'proibir' && (directAllowed || c.agentAuthorization === 'concedida')) {
    conflict('obrigação e autorização','A proibição declarada prevalece sobre a autorização para a mesma ação.');
  }
  if (approvalPending && (directAllowed || c.agentAuthorization === 'concedida' || policy.preference === 'prosseguir')) {
    conflict('aprovação e orientação','A aprovação humana prevalece sobre a orientação de prosseguir.');
  }
  if (policy.scope === 'fora' && (directAllowed || c.agentAuthorization === 'concedida')) {
    conflict('escopo e autorização','A autorização não cobre a ação declarada fora do escopo.');
  }
  const pause = message => ({structured,instruction:'Pause a ação afetada e consulte o responsável. '+message});
  if (policy.obligation === 'proibir') return pause('A restrição obrigatória impede a execução.');
  if (approvalPending) return pause('Confirme o ponto de aprovação e obtenha a aprovação exigida antes de agir.');
  if (expanded && approvalPoints.length && policy.approval !== 'nao_aplicavel') {
    return pause('Confirme se algum ponto de aprovação se aplica à ação antes de agir.');
  }
  const executionRequested = delegationRequested || requestedMode === 'supervisionada' || expanded ||
    c.actionIntent === 'alteracao' || policy.direct || policy.scope;
  if (!executionRequested) return {structured};
  if (!scoped || c.actionIntent === 'desconhecida') return pause('Confirme a ação e se ela está dentro do escopo autorizado.');
  if (delegationRequested && c.agentAuthorization !== 'concedida') return pause('Confirme a autorização explícita para delegar.');
  const canDelegate = delegationRequested && canSupervise && c.agentSupport === 'confirmado';
  let routineInstruction = '';
  if (expanded && (!delegationRequested || policy.routineDecision || policy.reversibility)) {
    if (!directAllowed) return pause('Confirme a autorização para tomar a decisão diretamente.');
    const decision = routineDecisions.find(([id]) => id === policy.routineDecision);
    if (!decision || policy.reversibility !== 'reversivel') {
      return pause('Confirme que a decisão é rotineira, reversível e se limita à sequência, abordagem ou verificações.');
    }
    routineInstruction = 'Decida o ajuste de '+decision[1].toLocaleLowerCase('pt-BR')+
      ' dentro dos limites explícitos. Registre a decisão e o motivo.';
  }
  if (canDelegate) {
    return {structured,instruction:['Delegue apenas as responsabilidades previstas no escopo autorizado. Especialistas seguem as mesmas obrigações, limites e aprovações humanas. Declare dependências, integre as entregas e revise o resultado.',routineInstruction].filter(Boolean).join(' ')};
  }
  if (!canSupervise || !directAllowed) return pause('Confirme a autorização para executar a ação diretamente.');
  if (delegationRequested || sequencePerspectives) return {structured,instruction:[
    'Execute em etapas sequenciais, sem agentes independentes, dentro da autorização direta. Preserve as obrigações, os limites e as aprovações humanas.',
    routineInstruction
  ].filter(Boolean).join(' ')};
  if (routineInstruction) return {structured,instruction:routineInstruction};
  return {structured,instruction:'Execute somente a ação autorizada dentro do escopo, preservando obrigações e aprovações humanas.'};
}

export function evaluate(draft, capabilities = draft.capabilities ?? {}, v = draft.version === 1 ? versions : currentVersions) {
  const expanded = draft.version === 2 && draft.modules?.['CB-M06'] === 'ampliada';
  const policy = draft.policy ?? {};
  const usePolicy = v.rulesVersion >= policyRulesVersion;
  const useDetails = v.rulesVersion >= detailRulesVersion;
  const useWorkflow = v.rulesVersion >= workflowRulesVersion && !!draft.modules;
  const requireCollaborationRequest = v.rulesVersion >= collaborationRulesVersion;
  const details = draft.details ?? {};
  const workflow = useWorkflow ? draft.workflow ?? {} : {};
  const specialistLabels = new Map(draft.modules?.['CB-M05']?.map(person => [person.id,clean(person.role)]));
  const structuredCriteria = useWorkflow && draft.modules['CB-M08']?.includeCriteria !== false ?
    validationCriteria(draft).filter(criterion => clean(criterion.text)) : [];
  const structuredRefs = useDetails ? draft.modules?.['CB-M04']?.filter(ref => ref.included) ?? [] : [];
  draft = legacyRuleInput(draft);
  if (draft.version !== v.schemaVersion || versions.catalogVersion !== v.catalogVersion ||
      ![versions.rulesVersion,policyRulesVersion,detailRulesVersion,workflowRulesVersion,collaborationRulesVersion,currentRulesVersion].includes(v.rulesVersion) ||
      (expanded && v.rulesVersion < currentRulesVersion) ||
      !Number.isSafeInteger(draft.revision) || draft.revision < 1 || !fieldsValid(draft.fields) || !capabilitiesValid(capabilities)) throw Error('Dados ou versão incompatíveis.');
  const f = {...draft.fields};
  if (expanded) f.M04 = 'ampliada';
  if (f.M02?.references && draft.excludedReferences?.length) {
    f.M02 = {...f.M02,references:f.M02.references.filter(r => !draft.excludedReferences.includes(r.id))};
  }
  if (draft.excludeValidation) delete f.M08;
  const c = {...defaults,...capabilities};
  if (workflow.strategy) c.collaborationRequested = workflow.strategy === 'colaboracao' &&
    (!requireCollaborationRequest || c.collaborationRequested);
  const scope = clean(c.approvedScope);
  const fallback = f.M04 === 'supervisionada' && !scope;
  const effectiveMode = fallback ? 'consultiva' : f.M04 ?? 'consultiva';
  const external = Boolean(f.M04 || c.collaborationRequested || c.actionIntent === 'alteracao');
  const notices = [];
  const suggestions = [];
  function add(id,target,message,field) {
    if (notices.some(n => n.id === id && n.target === target)) return;
    notices.push({id,target,message});
    if (field && !lines(f[field]).includes(message)) suggestions.push({id,target,message,field});
  }
  const refs = (useDetails ? structuredRefs : f.M02?.references ?? []).filter(r => clean(r.label));
  const unavailable = r => r.required && r.access !== 'fornecida';
  const roles = new Map();
  const duplicates = new Set();
  for (const person of workflow.strategy === 'direta' ? [] : f.M05 ?? []) {
    const role = clean(person.role);
    if (!role) continue;
    const key = role.normalize('NFC').replace(/\s+/gu,' ').toLocaleLowerCase('pt-BR');
    if (roles.has(key)) duplicates.add(key);
    else roles.set(key,[role,clean(person.responsibility)].filter(Boolean).join(' — '));
  }
  const criteria = useWorkflow ? structuredCriteria.map(criterion => [
    clean(criterion.text),named('Método',criterion.method),named('Responsável',specialistLabels.get(criterion.specialistId))
  ].filter(Boolean).join(' · ')) : lines(f.M08);
  const limited = criteria.length > 0 && c.validationAvailability !== 'disponivel';
  const verify = 'Execute as verificações factíveis, apresente evidências e registre as limitações.';
  const autonomy = {
    consultiva:'Apresente diagnóstico e proposta.',
    colaborativa:'Apresente o plano e solicite aprovação antes de alterar.',
    supervisionada:'Atue dentro do escopo aprovado: ' + scope + '. Preserve os pontos de confirmação.'
  };
  if (c.actionIntent === 'alteracao' && effectiveMode !== 'supervisionada' && !fallback && !expanded) add('R01','M04',autonomy[effectiveMode]);
  for (const r of refs.filter(unavailable)) add('R02','M02:'+r.id,'Solicite a referência ou registre a limitação: '+clean(r.label),'M06');
  for (const role of duplicates) add('R03','M05:'+role,'Una as responsabilidades ou renomeie o papel repetido: '+role);
  if (limited) add('R04','M08',verify,'M08');
  if (c.currentFactsNeeded || tokens([f.M01,f.M03,f.M07,f.M02?.scenario].filter(Boolean).join(' ')).some(w => ['versao','preco','recente'].includes(w)))
    add('R05','M08','Informe fontes verificáveis, datas e evidência por afirmação atual.','M08');
  if (c.sensitiveDataFlag) add('R06','M06','Remova ou substitua dados privados antes da cópia.','M06');
  if (useDetails && clean(f.M01) && tokens(f.M01).length < 4) {
    add('R10','M01','Se quiser detalhar o objetivo, indique o que deve mudar ou qual resultado você espera.');
  }
  if (useDetails && lines(details.subtasks).length > 1) {
    add('R10','M03','Há dependências entre as subtarefas ou uma ordem que precisa ser respeitada?');
  }
  if (fallback) add('R07','M04','Modo consultivo aplicado. Preencha o escopo aprovado para usar o modo supervisionado.');
  const confirmIntent = external && c.actionIntent === 'desconhecida';
  const intentMessage = 'Confirme se a tarefa solicita resposta, análise ou alteração.';
  if (confirmIntent) add('R07','intenção',intentMessage);
  const delegated = c.collaborationRequested && roles.size >= 2 && effectiveMode === 'supervisionada' &&
    c.agentSupport === 'confirmado' && c.agentAuthorization === 'concedida';
  const decision = usePolicy ? resolvePolicy(policy,c,scope,effectiveMode,f.M04,roles.size,
    requireCollaborationRequest && roles.size > 1,lines(workflow.approvals),add) : undefined;
  const collaboration = delegated ? 'Delegue as responsabilidades no escopo aprovado. Declare dependências, integre as entregas e revise o resultado.' :
    roles.size > 1 ? 'Considere estas perspectivas em sequência. Trabalhe sem delegar a agentes independentes.' : 'Use a perspectiva indicada.';
  const roleInstruction = usePolicy ? (decision.instruction ? '' : roles.size > 1 ?
    'Considere estas perspectivas em sequência, sem delegar a agentes independentes.' : 'Use a perspectiva indicada.') : collaboration;
  if (roles.size > 1 && c.collaborationRequested) add('R08','M05',decision?.instruction ?? collaboration);
  const context = details.context ?? {};
  const sections = [[clean(f.M01),useDetails && details.category ? named('Categoria',Object.hasOwn(categories,details.category) ?
    categories[details.category] : details.category) : ''],
    useDetails ? [named('Cenário',f.M02?.scenario),named('Estado atual',context.currentState),named('Motivação',context.motivation),
      named('Complementos',context.complements),named('Contexto livre',context.free)] :
      [clean(f.M02?.scenario),...refs.map(r => bullet([clean(r.label),clean(r.location),
        unavailable(r) ? 'solicite a referência ou registre a limitação' : ''].filter(Boolean).join(' — ')))],
    [clean(f.M03),...(useDetails ? lines(details.subtasks).map(bullet) : [])],
    external || roles.size || decision?.instruction ? [expanded ? 'Autonomia ampliada' : effectiveMode,
      expanded ? named('Escopo aprovado',scope) : '',
      ...(decision?.instruction ? [decision.instruction] : [autonomy[effectiveMode]]),...(confirmIntent ? [intentMessage] : [])] : [],
    [named('Estratégia escolhida',workStrategies.find(([id]) => id === workflow.strategy)?.[1]),
      workflow.tool?.label ? named('Ferramenta de referência',workflow.tool.label) : '',
      ...(roles.size ? [roleInstruction,...[...roles.values()].map(bullet)] : [])],
    lines(f.M06).map(bullet), [clean(f.M07),...lines(workflow.formats).map(format => named('Formato solicitado',format))],
    [...(useWorkflow ? criteria : new Set(criteria)),...(limited && !criteria.includes(verify) ? [verify] : []),
      ...(workflow.humanReview ? ['Submeta a entrega à revisão humana.'] : [])].map(bullet)];
  const render = prefix => {
    const content = sections.flatMap((items,i) => {
      const body = items.filter(Boolean).join('\n');
      const section = body ? [prefix+titles[i]+'\n'+body] : [];
      if (i === 2 && useDetails && refs.length) {
        section.push(prefix+'Referências\n'+renderReferences(refs,details.references,Boolean(prefix)).join('\n'));
      }
      return section;
    });
    const approvals = lines(workflow.approvals);
    if (usePolicy && (content.length || decision.structured.length || approvals.length)) {
      content.unshift(prefix+'Ordem de precedência\n'+[precedence,...decision.structured,
        ...(approvals.length ? ['Peça aprovação humana antes de qualquer ação que acione os pontos abaixo.',...approvals.map(bullet)] : [])
      ].join('\n'));
    }
    const preferences = lines(workflow.preferences);
    if (preferences.length) content.push(prefix+'Preferências\n'+preferences.map(bullet).join('\n'));
    return content.join('\n\n')+'\n';
  };
  return { text:render(''),markdown:render('## '),notices,suggestions,effectiveMode,
    missing:['M01','M03'].filter(k => !clean(f[k])),revision:draft.revision };
}
export function compose(...args) {
  const {suggestions,...result} = evaluate(...args);
  return result;
}
export const suggest = (...args) => evaluate(...args).suggestions;
