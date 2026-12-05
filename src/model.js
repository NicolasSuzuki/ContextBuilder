import {quickExperienceValid} from './quickstate.js';

export const versions = Object.freeze({ schemaVersion:1, rulesVersion:1, catalogVersion:'0.1.0' });
export const titles = ['Objetivo','Contextualização','Tarefa','Autonomia','Especialistas','Restrições','Resultado esperado','Validação'];
export const modes = ['consultiva','colaborativa','supervisionada'];
export const draftModes = [...modes,'ampliada'];
export const routineDecisions = [['sequencia','Sequência'],['abordagem','Abordagem'],['verificacoes','Verificações']];
export const access = ['fornecida','indisponivel','desconhecida'];
export const kinds = ['visual','documento','repositorio','outro'];
export const options = {
  actionIntent:['desconhecida','resposta','analise','alteracao'],
  agentSupport:['desconhecido','confirmado','ausente'],
  agentAuthorization:['ausente','concedida'],
  validationAvailability:['desconhecida','disponivel','indisponivel']
};
export const defaults = { actionIntent:'desconhecida', agentSupport:'desconhecido', agentAuthorization:'ausente',
  validationAvailability:'desconhecida', collaborationRequested:false, approvedScope:'', currentFactsNeeded:false, sensitiveDataFlag:false };
export const preferences = { locale:'pt-BR', theme:'sistema' };
export const clean = (s = '') => s.replace(/\r\n?/g,'\n').trim();
export const tokens = s => s.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('pt-BR').match(/[\p{L}\p{N}]+/gu) ?? [];
export const lines = items => (items ?? []).map(clean).filter(Boolean);
export const byteSize = s => new TextEncoder().encode(s).length;
export const libraryBackupLimit = 10 * 1024 * 1024;
export const draftVersion = 2;
export const backupVersion = 2;
export const policyOptions = {
  scope:['dentro','fora','incerto'], direct:['autorizada','negada'],
  approval:['obrigatoria','incerta','nao_aplicavel'], obligation:['exigir','proibir'], preference:['prosseguir','evitar'],
  routineDecision:[...routineDecisions.map(([id]) => id),'outra'],
  reversibility:['reversivel','irreversivel','incerta']
};
export function newDraft(example) {
  const now = new Date().toISOString();
  return {id:crypto.randomUUID(),version:1,revision:1,title:example?.title ?? '', fields:structuredClone(example?.fields ?? {}),
    capabilities:{...defaults},createdAt:now,updatedAt:now,...(example && {exampleId:example.id})};
}
const string = s => typeof s === 'string' && byteSize(s) <= 102400;
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const optional = (v, test) => v === undefined || test(v);
const list = (v, test) => Array.isArray(v) && v.every(test);
const allowed = (v, keys) => object(v) && Object.keys(v).every(k => keys.includes(k));
const utc = s => typeof s === 'string' && s.endsWith('Z') && Number.isFinite(Date.parse(s));
const uuid = s => typeof s === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(s);
export function fieldsValid(f) {
  return allowed(f, titles.map((_,i) => 'M0'+(i+1))) && ['M01','M03','M07'].every(k => optional(f[k],string)) &&
    optional(f.M04,v => modes.includes(v)) && ['M06','M08'].every(k => optional(f[k],v => list(v,string))) &&
    optional(f.M05,v => list(v,r => allowed(r,['role','catalogId','responsibility']) && string(r.role) && optional(r.catalogId,string) && optional(r.responsibility,string))) &&
    optional(f.M02,v => allowed(v,['scenario','references']) && optional(v.scenario,string) && optional(v.references,rs => list(rs,r =>
      allowed(r,['id','label','location','required','kind','access']) && string(r.id) && string(r.label) && optional(r.location,string) &&
      typeof r.required === 'boolean' && kinds.includes(r.kind) && access.includes(r.access))));
}
export function capabilitiesValid(c) {
  return allowed(c,Object.keys(defaults)) && Object.entries(c).every(([k,v]) =>
    options[k]?.includes(v) ?? (typeof defaults[k] === 'boolean' ? typeof v === 'boolean' : string(v)));
}
function legacyDraftValid(d) {
  return object(d) && d.version === 1 && Number.isSafeInteger(d.revision) && d.revision >= 1 &&
    uuid(d.id) && utc(d.createdAt) && utc(d.updatedAt) && string(d.title) && fieldsValid(d.fields) &&
    optional(d.capabilities,capabilitiesValid) && optional(d.exampleId,string) &&
    optional(d.excludedReferences,ids => list(ids,string)) &&
    optional(d.excludeValidation,value => typeof value === 'boolean');
}
export function parseBackup(text) {
  let b;
  try { b = JSON.parse(text); } catch { throw Error('JSON inválido.'); }
  if (b?.format !== 'context-builder-backup' || ![1,backupVersion].includes(b.schemaVersion) ||
      (b.schemaVersion === backupVersion && !['context','library'].includes(b.scope))) throw Error('Formato ou versão de backup incompatível.');
  const recordVersion = b.schemaVersion === 1 ? 1 : draftVersion;
  const individual = b.schemaVersion === 1 ? b.drafts?.length === 1 : b.scope === 'context';
  if (!individual && byteSize(text) > libraryBackupLimit) {
    throw Error('O backup da biblioteca excede 10 MiB.');
  }
  const p = b.preferences;
  if (!utc(b.exportedAt) || !list(b.drafts,d => draftValid(d) && d.version === recordVersion) ||
    (b.schemaVersion === backupVersion && individual && b.drafts.length !== 1) || !allowed(p,['locale','theme','activeDraftId']) ||
    p.locale !== 'pt-BR' || !['sistema','claro','escuro'].includes(p.theme) || !optional(p.activeDraftId,uuid) ||
    new Set(b.drafts.map(d => d.id.toLowerCase())).size !== b.drafts.length) throw Error('O backup contém dados inválidos.');
  if (b.schemaVersion === backupVersion) {
    const selection = b.drafts.find(d => d.id.toLowerCase() === p.activeDraftId?.toLowerCase());
    b.preferences.activeDraftId = selection?.id;
  }
  return b;
}

const boolean = value => typeof value === 'boolean';
const numberedModules = [...titles,'Revisão'].map((_,index) => 'CB-M0'+(index+1));
const positiveInteger = n => Number.isSafeInteger(n) && n >= 1;
const itemId = id => typeof id === 'string' && id.length > 0 && id.length <= 100;
const uniqueItems = (items,valid) => list(items,valid) && new Set(items.map(item => item.id)).size === items.length;
const referenceTextKeys = ['description','purpose','link','use','avoid'];
const referenceDetailsValid = r => allowed(r,['id',...referenceTextKeys]) && itemId(r.id) &&
  referenceTextKeys.every(key => optional(r[key],string));
const referenceValid = r => allowed(r,['id','legacyId','label','location','required','kind','access','included']) &&
  itemId(r.id) && optional(r.legacyId,string) && string(r.label) && optional(r.location,string) &&
  boolean(r.required) && kinds.includes(r.kind) && access.includes(r.access) && boolean(r.included);
const specialistValid = r => allowed(r,['id','role','catalogId','responsibility']) &&
  itemId(r.id) && string(r.role) && optional(r.catalogId,string) && optional(r.responsibility,string);
export const workStrategies = [['direta','Solicitação direta'],['perspectiva','Perspectiva especializada'],['colaboracao','Colaboração']];
const criterionValid = criterion => allowed(criterion,['id','text','method','specialistId']) &&
  itemId(criterion.id) && string(criterion.text) && optional(criterion.method,string) && optional(criterion.specialistId,itemId);
function workflowValid(workflow) {
  return allowed(workflow,['strategy','tool','approvals','preferences','formats','criteria','humanReview']) &&
    optional(workflow.strategy,strategy => workStrategies.some(([key]) => key === strategy)) &&
    optional(workflow.tool,tool => allowed(tool,['id','label','version','source','support']) &&
      [tool.id,tool.label,tool.version,tool.source].every(string) && options.agentSupport.includes(tool.support)) &&
    ['approvals','preferences','formats'].every(key => optional(workflow[key],items => list(items,string))) &&
    optional(workflow.criteria,criteria => uniqueItems(criteria,criterionValid)) &&
    optional(workflow.humanReview,boolean);
}
function modulesValid(m) {
  return allowed(m,numberedModules) && ['CB-M01','CB-M02','CB-M03'].every(k => optional(m[k],string)) &&
    optional(m['CB-M04'],items => uniqueItems(items,referenceValid)) &&
    optional(m['CB-M05'],items => uniqueItems(items,specialistValid)) &&
    optional(m['CB-M06'],mode => draftModes.includes(mode)) &&
    optional(m['CB-M07'],items => list(items,string)) &&
    optional(m['CB-M08'],result => allowed(result,['result','criteria','includeCriteria']) &&
      optional(result.result,string) && optional(result.criteria,items => list(items,string)) && boolean(result.includeCriteria)) &&
    optional(m['CB-M09'],copy => allowed(copy,['text','format','revision','base','rulesVersion']) &&
      typeof copy.text === 'string' && ['markdown','text'].includes(copy.format) && positiveInteger(copy.revision) &&
      string(copy.base) && positiveInteger(copy.rulesVersion));
}
export function draftValid(d) {
  if (d?.version !== draftVersion) return legacyDraftValid(d);
  return positiveInteger(d.revision) && uuid(d.id) && utc(d.createdAt) && utc(d.updatedAt) && string(d.title) &&
    optional(d.quickExperience,quickExperienceValid) &&
    optional(d.capabilities,capabilitiesValid) && optional(d.exampleId,string) && optional(d.exampleRevision,string) && modulesValid(d.modules) &&
    optional(d.workflow,workflowValid) &&
    optional(d.policy,policy => allowed(policy,Object.keys(policyOptions)) &&
      Object.entries(policy).every(([key,value]) => policyOptions[key].includes(value))) &&
    optional(d.details,details => allowed(details,['category','context','subtasks','references']) && optional(details.category,string) &&
      optional(details.context,context => allowed(context,['currentState','motivation','complements','free']) &&
        Object.values(context).every(value => optional(value,string))) &&
      optional(details.subtasks,subtasks => list(subtasks,string)) &&
      optional(details.references,references => uniqueItems(references,referenceDetailsValid)));
}
export function toV2(draft) {
  if (!draftValid(draft)) throw Error('O rascunho contém dados incompatíveis.');
  if (draft.version === draftVersion) {
    const result = structuredClone(draft);
    if (result.reviewSelection !== 'generated' && (result.reviewSelection !== 'manual' || !result.modules['CB-M09'])) {
      delete result.reviewSelection;
    }
    return result;
  }
  const {fields:f,excludedReferences,excludeValidation,reviewSelection,...metadata} = structuredClone(draft);
  const excluded = new Set(excludedReferences);
  const modules = {
    'CB-M01':f.M01,'CB-M02':f.M02?.scenario,'CB-M03':f.M03,
    'CB-M04':f.M02?.references?.map(({id,...ref},index) => ({
      ...ref,id:'v1-reference-'+index,legacyId:id,included:!excluded.has(id)
    })),
    'CB-M05':f.M05?.map((role,index) => ({...role,id:'v1-specialist-'+index})),
    'CB-M06':f.M04,'CB-M07':f.M06,
    'CB-M08':f.M07 !== undefined || f.M08 !== undefined || excludeValidation !== undefined ?
      {result:f.M07,criteria:f.M08,includeCriteria:!excludeValidation} : undefined
  };
  const converted = {...metadata,version:draftVersion,
    modules:Object.fromEntries(Object.entries(modules).filter(([,value]) => value !== undefined))};
  if (!draftValid(converted)) throw Error('Não foi possível converter o rascunho.');
  return converted;
}
export function newV2Draft(example) {
  const draft = toV2(newDraft(example));
  if (example?.category) draft.details = {category:example.category};
  if (example?.revision) {
    draft.exampleRevision = example.revision;
    draft.workflow = structuredClone(example.draftWorkflow);
    if (options.actionIntent.includes(example.draftIntent)) draft.capabilities.actionIntent = example.draftIntent;
    if (!draftValid(draft)) throw Error('A revisão do exemplo contém dados incompatíveis.');
  }
  return draft;
}

// REC-02 projects the new structure through the existing rules.
export function legacyRuleInput(draft) {
  if (draft.version !== draftVersion) return draft;
  const m = draft.modules;
  // Filter by occurrence before the legacy rules see duplicate IDs.
  const references = m['CB-M04']?.filter(ref => ref.included).map(({id,legacyId,label,location,required,kind,access}) =>
    ({id:legacyId ?? id,label,location,required,kind,access}));
  const result = m['CB-M08'];
  return {...draft,version:1,fields:{
    M01:m['CB-M01'],M02:{scenario:m['CB-M02'],references},M03:m['CB-M03'],
    M04:m['CB-M06'] === 'ampliada' ? 'supervisionada' : m['CB-M06'],
    M05:m['CB-M05']?.map(({id,...role}) => role),M06:m['CB-M07'],M07:result?.result,M08:result?.criteria
  },
  excludeValidation:result?.includeCriteria === false,excludedReferences:undefined};
}
export function prepareBackupImport(text) {
  const backup = parseBackup(text);
  return {...backup,drafts:backup.drafts.map(toV2)};
}
