import { draftModes,routineDecisions,kinds,access,defaults,options,preferences,newV2Draft,draftValid,toV2,byteSize,libraryBackupLimit,workStrategies } from './model.js';
import {mountQuick} from './quick.js';
import {exampleCopyRequirements, loadExampleEditorial, prepareExampleOutput, startAdaptiveExample} from './exampleoutput.js';
import { currentRulesVersion,evaluate } from './engine.js';
import { categories,loadCatalog,searchCatalog,suggestExamples } from './catalog.js';
import { needsStorageUpgrade,openRepository,exportBackup,exportV2Backup } from './storage.js';
import { tools,toolCatalogVersion,validationCriteria,setValidationCriteria,linkedCriteria,removeSpecialist } from './workflow.js';
import { reviewSelection,createManualCopy,manualCopyIsStale,outputFor } from './review.js';
import { steps,entryStep,reviewStep,validStep,restoreStep,stepStates } from './stepper.js';

const $ = id => document.getElementById(id);
function el(tag,text,props = {}) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return Object.assign(node,props);
}
function button(text,click) {
  const node = el('button',text,{type:'button'});
  node.addEventListener('click',click);
  return node;
}
function disclosure(label,open,...content) {
  const details = el('details',undefined,{open,className:'step-help'});
  details.append(el('summary',label),...content);
  return details;
}
let serial = 0;
function field(label,value,change,{type,choices,placeholder,suggestions} = {}) {
  const id = 'input-'+(++serial);
  const control = el(choices ? 'select' : type === 'area' ? 'textarea' : 'input',undefined,{id});
  if (type === 'checkbox') {
    control.type = type;
    control.checked = Boolean(value);
  }
  if (type === 'area') control.rows = 3;
  if (type === 'url') control.type = 'url';
  if (placeholder) control.placeholder = placeholder;
  for (const [key,caption] of choices ?? []) control.append(el('option',caption,{value:key}));
  if (type !== 'checkbox') control.value = value ?? '';
  control.addEventListener(choices || type === 'checkbox' ? 'change' : 'input', () => {
    const next = type === 'checkbox' ? control.checked : control.value;
    if (typeof next === 'string' && byteSize(next) > 102400) {
      control.value = value ?? '';
      status('Campo acima do limite de 100 KiB.');
      return;
    }
    value = next;
    change(next);
  });
  const caption = el('label',label,{htmlFor:id});
  const box = el('div',undefined,{className:'field'});
  if (type === 'checkbox') { caption.prepend(control); box.append(caption); }
  else box.append(caption,control);
  if (suggestions) {
    const list = el('datalist',undefined,{id:id+'-suggestions'});
    list.append(...suggestions.map(value => el('option',undefined,{value})));
    control.setAttribute('list',list.id);
    box.append(list);
  }
  return box;
}
const choices = values => values.map(value => [value,value[0].toUpperCase()+value.slice(1)]);
const checkbox = {type:'checkbox'};
const area = {type:'area'};
const editorSections = steps.slice(0,-1);
let activeStep = entryStep;
let stepRequest = 0;
const skippedSteps = new Set();
let draft = newV2Draft();
let stepContext = {id:draft.id,navigation:0};
let expected;
let dirty = false;
let timer;
let queue = Promise.resolve();
let repository;
let prefs = {...preferences};
let undo;
let dismissed = new Set();
let dialogOpener;
let currentPreview;
let reviewRequest = 0;
let localRecovery = [];
let currentView = 'editor';
let initialView = 'inicio';
const status = text => { $('status').textContent = text; };
const viewNames = {inicio:'Início',rapida:'Criação rápida',editor:'Editor',biblioteca:'Meus contextos',exemplos:'Exemplos'};
const quick = mountQuick($('quick-screen'), () => draft, {
  el, button, download,
  save: ({step, pages, ...experience}) => edit(current => { current.quickExperience = structuredClone(experience); }),
  backup: () => jsonButton.click()
});
const quickMenu = $('quick-menu');
quickMenu.addEventListener('click', () => quickMenu.setAttribute('aria-expanded',
  String(quickMenu.getAttribute('aria-expanded') !== 'true')));
quickMenu.closest('header').addEventListener('keydown', event => {
  if (event.key !== 'Escape' || quickMenu.getAttribute('aria-expanded') !== 'true') return;
  quickMenu.setAttribute('aria-expanded','false');
  quickMenu.focus();
});
const routeView = () => {
  const route = location.hash.slice(2);
  return location.hash.startsWith('#/') && Object.hasOwn(viewNames,route) ? route : undefined;
};
function showView(view,{focus = true,historyEntry = true} = {}) {
  const wasDialog = $('dialog').open;
  currentView = view;
  if (historyEntry && routeView() !== view) history.pushState(null,'','#/'+view);
  if (wasDialog) $('dialog').close();
  $('landing').hidden = view !== 'inicio';
  $('quick-screen').hidden = view !== 'rapida';
  quickMenu.setAttribute('aria-expanded','false');
  if (view === 'rapida') quick.open();
  $('editor-screen').hidden = view !== 'editor';
  $('collection-screen').hidden = view !== 'biblioteca' && view !== 'exemplos';
  $('collection-content').replaceChildren();
  if (view === 'biblioteca' || view === 'exemplos') {
    $('collection-title').textContent = viewNames[view];
  }
  for (const link of document.querySelectorAll('header [data-view]')) {
    if (link.dataset.view === view) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  }
  const heading = view === 'inicio' ? $('landing-title') : view === 'rapida' ? $('quick-title') : view === 'editor' ?
    (activeStep === reviewStep ? $('review-title') : $('heading-'+activeStep)) : $('collection-title');
  if (view === 'editor') showActiveStep();
  else document.querySelector('.skip').href = '#'+heading.id;
  if (focus) requestAnimationFrame(() => { if (currentView === view) heading?.focus(); });
  if (view === 'biblioteca') void draftsDialog();
  if (view === 'exemplos') void openExamples(false);
}
for (const link of document.querySelectorAll('[data-view]')) {
  link.addEventListener('click',event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (link.dataset.view !== currentView) showView(link.dataset.view);
  });
}
window.addEventListener('hashchange',() => {
  const next = routeView() ?? (location.hash ? null : initialView);
  if (next && next !== currentView) showView(next,{historyEntry:false});
});
function applyTheme() {
  document.documentElement.dataset.theme = prefs.theme;
  $('app-theme').value = prefs.theme;
}
$('app-theme').addEventListener('change',async () => {
  prefs = {...prefs,theme:$('app-theme').value};
  applyTheme();
  try { if (repository) await enqueue(() => repository.select(prefs)); }
  catch { status('O tema foi aplicado nesta sessão. Falha ao salvar preferência.'); }
});
async function rememberStep(id,step) {
  try { await repository?.writeStep(id,step); } catch { /* Navigation remains usable. */ }
}
async function restoreContextStep(id) {
  stepContext = {id,navigation:0};
  const request = ++stepRequest;
  let remembered;
  try { remembered = await repository?.readStep(id); } catch { /* Fall back to the first step. */ }
  if (request !== stepRequest || draft.id !== id) return;
  activeStep = restoreStep(remembered);
  skippedSteps.clear();
  syncLayout();
}
window.addEventListener('beforeunload',event => { if (dirty || localRecovery.length) event.preventDefault(); });
function showDialog(title,content) {
  $('dialog-title').textContent = title;
  $('dialog-body').replaceChildren(content);
  if (!$('dialog').open) {
    dialogOpener = document.activeElement;
    $('dialog').showModal();
  }
}
$('close').onclick = () => $('dialog').close();
$('dialog').addEventListener('close',() => dialogOpener?.focus());

function enqueue(task) {
  const run = queue.then(task);
  queue = run.catch(() => {});
  return run;
}
function flush() {
  clearTimeout(timer);
  return enqueue(async () => {
    if (!dirty) return true;
    if (!repository) return false;
    const snapshot = structuredClone(draft);
    const firstSave = expected === undefined;
    try {
      const {stored,conflict} = await repository.save(snapshot,expected,prefs);
      localRecovery = localRecovery.filter(item => item.id !== snapshot.id);
      expected = stored.revision;
      prefs = {...prefs,activeDraftId:stored.id};
      if (draft.revision === snapshot.revision) dirty = false;
      if (conflict) {
        quick.recover(snapshot.id,stored.id);
        draft.id = stored.id;
        stepContext.id = stored.id;
        if (draft.title === snapshot.title) {
          draft.title = stored.title;
          $('title').value = draft.title;
        }
      }
      if (firstSave || conflict) await rememberStep(stored.id,activeStep);
      status(conflict ? 'Outra aba alterou o rascunho. Suas alterações estão em uma cópia de recuperação.' :
        dirty ? 'Alterações aguardando salvamento…' : 'Rascunho salvo neste navegador.');
      return !dirty;
    } catch {
      status('Falha ao salvar. O rascunho continua aberto. Exporte um backup em Rascunhos.');
      return false;
    }
  });
}
function edit(mutator,{keepUndo = false,rerender = false} = {}) {
  if (!keepUndo) undo = undefined;
  mutator(draft);
  skippedSteps.delete(activeStep);
  draft.revision++;
  draft.updatedAt = new Date().toISOString();
  dirty = true;
  dismissed = new Set();
  status(repository ? 'Salvando rascunho…' : 'Armazenamento indisponível. Exporte um backup nesta sessão.');
  clearTimeout(timer);
  timer = setTimeout(flush,350);
  if (rerender) renderEditor();
  renderReview();
}

function addGroup(label,items,make,add,remove,empty) {
  const group = el('fieldset');
  group.append(el('legend',label));
  if (!items.length) group.append(el('p',empty));
  items.forEach((item,i) => {
    const row = el('fieldset');
    if (item.id) row.dataset.itemId = item.id;
    row.append(el('legend',label+' '+(i+1)),...make(item,i),button('Remover '+label.toLowerCase(),() => {
      remove(i);
    }));
    group.append(row);
  });
  group.append(button('Adicionar '+label.toLowerCase(),add));
  return group;
}
const specialists = {
  'Product Manager':'Necessidades, requisitos e escopo','Arquiteto de software':'Estrutura e decisões técnicas',
  'Desenvolvedor frontend':'Interface e implementação visual','Desenvolvedor backend':'Serviços e integrações',
  'Designer UI/UX':'Interface e experiência','QA':'Testes e validação funcional','Revisor de código':'Correção e qualidade',
  'Especialista em segurança':'Análise defensiva de riscos','Especialista em privacidade':'Proteção de dados',
  'DevOps':'Infraestrutura e implantação','Especialista em performance':'Métricas e gargalos',
  'Documentador técnico':'Documentação e transferência','Usuário crítico simulado':'Avaliação da experiência',
  'Coordenador de agentes':'Delegação e integração'
};
const aliases = {Produto:'Product Manager',Arquitetura:'Arquiteto de software',Frontend:'Desenvolvedor frontend',
  Backend:'Desenvolvedor backend','UI/UX':'Designer UI/UX',Segurança:'Especialista em segurança',
  Privacidade:'Especialista em privacidade',Coordenação:'Coordenador de agentes'};
function renderEditor(focusId) {
  const f = draft.modules;
  const result = f['CB-M08'];
  const workflow = draft.workflow ?? {};
  const details = draft.details ?? {};
  const context = details.context ?? {};
  const referenceDetails = new Map(details.references?.map(detail => [detail.id,detail]));
  const c = {...defaults,...draft.capabilities};
  const content = $('fields');
  $('title').value = draft.title;
  $('origin').textContent = draft.exampleId ? 'Cópia editável do exemplo '+draft.exampleId+
    (draft.exampleRevision ? ' · revisão provisória supervisionada.' : '.') :
    '';
  $('origin').hidden = !draft.exampleId;
  const set = (key,value) => edit(d => { d.modules[key] = value; });
  const setDetail = (key,value) => edit(d => {
    (d.details ??= {})[key] = value;
  });
  const setContext = (key,value) => edit(d => {
    ((d.details ??= {}).context ??= {})[key] = value;
  });
  const setReferenceDetail = (id,key) => value => edit(d => {
    const extras = (d.details ??= {}).references ??= [];
    let detail = extras.find(item => item.id === id);
    if (!detail) {
      detail = {id};
      extras.push(detail);
    }
    detail[key] = value;
  });
  const setResult = (key,value) => edit(d => {
    (d.modules['CB-M08'] ??= {includeCriteria:true})[key] = value;
  });
  const setWorkflow = (key,value,rerender = false) => edit(d => {
    (d.workflow ??= {})[key] = value;
  },{rerender});
  const workflowList = (label,key) => field(label,workflow[key]?.join('\n'),value => setWorkflow(key,value.split('\n')),area);
  const capability = key => value => edit(d => { (d.capabilities ??= {})[key] = value; });
  const policyField = (label,key,values) => field(label,draft.policy?.[key],value => edit(d => {
    const policy = d.policy ??= {};
    if (value) policy[key] = value;
    else delete policy[key];
    if (!Object.keys(policy).length) delete d.policy;
  }),{choices:[['','Não informado'],...values]});
  const changeRow = (list,i,key) => value => edit(() => { list[i][key] = value; });
  const refs = f['CB-M04'] ?? [];
  const roles = f['CB-M05'] ?? [];
  const criteria = validationCriteria(draft);
  const roleChoices = [['','Sem responsável'],...roles.map((person,index) =>
    [person.id,(person.role || 'Sem nome')+' · especialista '+(index+1)])];
  const replaceCriteria = (next,rerender = false) => {
    edit(d => setValidationCriteria(d,next),{rerender});
    if (rerender) requestAnimationFrame(() => $('M08')?.focus());
  };
  const changeCriterion = (id,key) => value => replaceCriteria(validationCriteria(draft).map(criterion =>
    criterion.id === id ? {...criterion,[key]:value || (key === 'text' ? '' : undefined)} : criterion));
  const addCriterion = (text = '') => replaceCriteria([...validationCriteria(draft),{id:crypto.randomUUID(),text}],true);
  function requestSpecialistRemoval(person) {
    const affected = linkedCriteria(draft,person.id);
    const remove = () => {
      edit(d => removeSpecialist(d,person.id),{rerender:true});
      requestAnimationFrame(() => $('M05')?.focus());
    };
    if (!affected.length) { remove(); return; }
    const pane = el('div');
    const list = el('ul');
    list.append(...affected.map(criterion => el('li',criterion.text || 'Critério sem texto')));
    const cancel = button('Cancelar',() => $('dialog').close());
    pane.append(el('p','Ao remover '+(person.role || 'este especialista')+', estes critérios ficarão sem responsável. O texto será preservado.'),
      list,cancel,button('Remover e dissociar',() => { $('dialog').close(); remove(); }));
    showDialog('Dissociar critérios',pane);
    cancel.focus();
  }
  function changeList(key,list,section) {
    edit(d => {
      d.modules[key] = list;
      if (key === 'CB-M04' && d.details?.references) {
        const remainingIds = new Set(list.map(ref => ref.id));
        d.details.references = d.details.references.filter(detail => remainingIds.has(detail.id));
      }
    },{rerender:true});
    requestAnimationFrame(() => $(section)?.focus());
  }
  const forms = {
    'CB-M01': () => [field('Objetivo · Obrigatório',f['CB-M01'],value => set('CB-M01',value),{...area,placeholder:'Ex.: preparar um plano de testes'}),
      field('Categoria (opcional)',details.category,value => setDetail('category',value || undefined),
        {choices:[['','Sem categoria'],...Object.entries(categories)]}),
      button('Ver exemplos relacionados',() => openExamples(true))],
    'CB-M02': () => [disclosure('Campos estruturados',true,field('Cenário',f['CB-M02'],value => set('CB-M02',value),area),
      field('Estado atual',context.currentState,value => setContext('currentState',value),area),
      field('Motivação',context.motivation,value => setContext('motivation',value),area),
      field('Complementos',context.complements,value => setContext('complements',value),area)),
      disclosure('Texto livre',Boolean(context.free),field('Contexto livre',context.free,value => setContext('free',value),area)),
      el('p','Inclua somente informações sensíveis que sejam necessárias para a tarefa.')],
    'CB-M03': () => [field('Tarefa · Obrigatório',f['CB-M03'],value => set('CB-M03',value),{...area,placeholder:'Ex.: liste os riscos e proponha como verificá-los'}),
      field('Subtarefas (uma por linha)',details.subtasks?.join('\n'),value => setDetail('subtasks',value.split('\n')),area),
      button('Ver exemplos de tarefas',() => openExamples(true,draft.modules['CB-M03']))],
    'CB-M04': () => [addGroup('Referência',refs,(r,i) => {
      const detail = referenceDetails.get(r.id) ?? {};
      return [
        field('Nome',r.label,changeRow(refs,i,'label')),
        field('Descrição',detail.description,setReferenceDetail(r.id,'description'),area),
        field('Finalidade da referência',detail.purpose,setReferenceDetail(r.id,'purpose'),
          {suggestions:['Consultar como fonte','Usar como exemplo','Comparar com a entrega']}),
        field('Localização (opcional)',r.location,changeRow(refs,i,'location')),
        field('Link (opcional)',detail.link,setReferenceDetail(r.id,'link'),{type:'url'}),
        field('O que aproveitar',detail.use,setReferenceDetail(r.id,'use'),area),
        field('O que evitar',detail.avoid,setReferenceDetail(r.id,'avoid'),area),
        field('Tipo',r.kind,changeRow(refs,i,'kind'),{choices:choices(kinds)}),
        field('Disponibilidade',r.access,changeRow(refs,i,'access'),{choices:choices(access)}),
        field('Referência necessária',r.required,changeRow(refs,i,'required'),checkbox),
        field('Incluir esta referência na revisão',r.included,changeRow(refs,i,'included'),checkbox)
      ];
    },
    () => changeList('CB-M04',[...refs,{id:crypto.randomUUID(),label:'',kind:'outro',access:'desconhecida',required:false,included:true}],'CB-M04'),
    i => changeList('CB-M04',refs.filter((_,index) => i !== index),'CB-M04'),'Nenhuma referência registrada.')],
    'CB-M06': () => [field('Nível',f['CB-M06'],value => {
      edit(d => { if (value) d.modules['CB-M06'] = value; else delete d.modules['CB-M06']; },{rerender:true});
      $('M04').querySelector('select').focus();
    },{choices:[['','Padrão consultivo'],...choices(draftModes)]}),
      ...(f['CB-M06'] === 'ampliada' ? [
        policyField('Ajuste rotineiro', 'routineDecision',[...routineDecisions,['outra','Outro tipo de decisão']]),
        policyField('Reversibilidade do ajuste', 'reversibility',
          [['reversivel','Reversível'],['irreversivel','Irreversível'],['incerta','Incerta']])
      ] : []),
      field('Intenção da tarefa',c.actionIntent,capability('actionIntent'),{choices:[['desconhecida','Não especificada'],['resposta','Resposta'],['analise','Análise'],['alteracao','Alteração']]}),
      field('Escopo aprovado',c.approvedScope,capability('approvedScope'),area),
      policyField('A ação solicitada está no escopo aprovado?', 'scope',
        [['dentro','Dentro do escopo'],['fora','Fora do escopo'],['incerto','Escopo incerto']]),
      policyField('Autorização para trabalho direto', 'direct', [['autorizada','Concedida'],['negada','Negada']]),
      policyField('Aprovação humana para a ação solicitada', 'approval',
        [['obrigatoria','Aprovação prévia obrigatória'],['incerta','Ponto de aprovação incerto'],
          ['nao_aplicavel','Nenhum ponto se aplica à ação']]),
      disclosure('Opções avançadas',false,workflowList('Pontos de aprovação prévia (um por linha)','approvals'))],
    'CB-M05': () => [field('Estratégia de trabalho',workflow.strategy,value => setWorkflow('strategy',value || undefined),
        {choices:[['','Sem estratégia explícita'],...workStrategies]}),
      field('Ferramenta de referência',workflow.tool?.id,id => {
        const tool = tools.find(item => item.id === id);
        setWorkflow('tool',tool ? {...tool,version:toolCatalogVersion,source:'Catálogo local'} : undefined,true);
        requestAnimationFrame(() => $('M05')?.focus());
      },{choices:[['','Sem ferramenta'],...tools.map(tool => [tool.id,tool.label]),
        ...(workflow.tool && !tools.some(tool => tool.id === workflow.tool.id) ? [[workflow.tool.id,workflow.tool.label]] : [])]}),
      ...(workflow.tool ? [el('p',workflow.tool.source+' '+workflow.tool.version+' · Suporte catalogado: '+workflow.tool.support)] : []),
      field('Papéis do catálogo','',role => {
        if (role) changeList('CB-M05',[...roles,{id:crypto.randomUUID(),role,responsibility:specialists[role],catalogId:role}],'M05');
      },{choices:[['','Selecione para adicionar'],...Object.keys(specialists).map(role => [role,role])]}),
      addGroup('Especialista',roles,(r,i) => {
        const fields = [field('Papel',r.role,changeRow(roles,i,'role')),field('Responsabilidade',r.responsibility,changeRow(roles,i,'responsibility'))];
        if (Object.hasOwn(aliases,r.role)) fields.push(el('p','Perfil associado: '+aliases[r.role]));
        return fields;
      },() => changeList('CB-M05',[...roles,{id:crypto.randomUUID(),role:''}],'M05'),
      i => requestSpecialistRemoval(roles[i]),'Nenhum especialista selecionado.'),
      field('Solicitar colaboração entre especialistas',c.collaborationRequested,capability('collaborationRequested'),checkbox),
      field('A ferramenta aceita agentes independentes',c.agentSupport,capability('agentSupport'),{choices:choices(options.agentSupport)}),
      field('Autorização para delegar',c.agentAuthorization,capability('agentAuthorization'),{choices:choices(options.agentAuthorization)})],
    'CB-M07': () => [field('Limites e requisitos (um por linha)',f['CB-M07']?.join('\n'),value => set('CB-M07',value.split('\n')),area),
      workflowList('Preferências (uma por linha)','preferences'),
      policyField('Obrigação para a ação solicitada', 'obligation', [['exigir','Exigir a ação'],['proibir','Proibir a ação']]),
      policyField('Preferência para a ação solicitada', 'preference', [['prosseguir','Prosseguir'],['evitar','Evitar a ação']]),
      field('O contexto pode conter dados sensíveis',c.sensitiveDataFlag,capability('sensitiveDataFlag'),checkbox)],
    'CB-M08': () => [field('Entregável, formato e conteúdo',result?.result,value => setResult('result',value),area),
      workflowList('Formatos solicitados (um por linha)','formats'),
      field('A tarefa precisa de fatos atuais',c.currentFactsNeeded,capability('currentFactsNeeded'),checkbox),
      addGroup('Critério',criteria,criterion => [
      field('Texto do critério',criterion.text,changeCriterion(criterion.id,'text'),area),
      field('Método de validação',criterion.method,changeCriterion(criterion.id,'method'),
        {suggestions:['Revisão humana','Comparação','Verificação local']}),
      field('Responsável pelo critério',criterion.specialistId,changeCriterion(criterion.id,'specialistId'),{choices:roleChoices})
    ],() => addCriterion(),index => replaceCriteria(validationCriteria(draft).filter(item => item.id !== criteria[index].id),true),
    'Nenhum critério registrado.'),
      button('Sugerir evidências',() => addCriterion('Apresente evidências para as verificações realizadas.')),
      button('Sugerir limitações',() => addCriterion('Registre limitações e verificações que ficaram pendentes.')),
      field('Solicitar revisão humana',workflow.humanReview,value => setWorkflow('humanReview',value),checkbox),
      field('Incluir critérios na revisão',result?.includeCriteria ?? true,include => setResult('includeCriteria',include),checkbox),
      field('Disponibilidade para validar',c.validationAvailability,capability('validationAvailability'),
        {choices:[['desconhecida','Desconhecida'],['disponivel','Disponível'],['indisponivel','Indisponível']]})]
  };
  content.replaceChildren(...editorSections.map(({id,panel,label,question,example}) => {
    const section = el('section',undefined,{className:'module',id:panel,tabIndex:-1});
    section.dataset.stepPanel = id;
    const heading = el('h2',label,{id:'heading-'+id,tabIndex:-1});
    heading.setAttribute('aria-label','Etapa '+(steps.findIndex(step => step.id === id)+1)+' de 9, '+label);
    const help = el('details',undefined,{className:'step-help'});
    help.append(el('summary','Ajuda e exemplo'),el('p',example));
    section.setAttribute('aria-labelledby',heading.id);
    section.append(heading,el('p',question),...forms[id](),help);
    return section;
  }));
  showActiveStep();
  if (focusId) $(focusId)?.focus();
}
const main = document.querySelector('main');
main.classList.add('stepper');
$('review').dataset.stepPanel = reviewStep;
$('review-title').tabIndex = -1;
$('review-title').setAttribute('aria-label','Etapa 9 de 9, Revisão e exportação');
$('review-title').after(el('p',steps.at(-1).question));
const stepPicker = el('details',undefined,{className:'step-picker',open:true});
const pickerLabel = el('summary');
const essentialCount = el('p',undefined,{id:'essential-count',role:'status'});
const essentialDetails = el('ul',undefined,{className:'essential-details'});
const stageList = el('ol',undefined,{className:'stage-list'});
const stageButtons = new Map(steps.map((step,index) => {
  const action = button('',() => {
    if (step.id !== activeStep) goToStep(step.id);
    else if (compactLayout.matches) {
      stepPicker.open = false;
      pickerLabel.focus();
    }
  });
  action.dataset.step = step.id;
  const item = el('li');
  item.append(action);
  stageList.append(item);
  return [step.id,{action,index}];
}));
stepPicker.append(pickerLabel,stageList);
$('modules').setAttribute('aria-label','Etapas do contexto');
$('modules').replaceChildren(el('h2','Etapas'),essentialCount,essentialDetails,stepPicker);
const previousStep = button('Anterior',() => goToStep(steps[stepIndex()-1]?.id));
const nextStep = button('Próximo',() => goToStep(steps[stepIndex()+1]?.id));
const skipStep = button('Pular',() => {
  skippedSteps.add(activeStep);
  goToStep(steps[stepIndex()+1]?.id);
});
const backFromReview = button('Anterior',() => goToStep(steps.at(-2).id));
const stepActions = el('nav',undefined,{className:'step-actions'});
stepActions.setAttribute('aria-label','Navegação entre etapas');
const jumpReview = button('Ir à revisão',() => goToStep(reviewStep));
stepActions.append(previousStep,skipStep,nextStep,jumpReview);
$('editor').append(stepActions);
$('review').append(backFromReview);
const pendingLinks = el('div',undefined,{className:'step-actions'});
$('readiness').after(pendingLinks);
const live = el('aside',undefined,{className:'panel step-live',id:'live-panel'});
live.setAttribute('aria-label','Prévia ao vivo');
const liveDetails = el('details',undefined,{open:true});
const liveContent = el('pre',undefined,{id:'live-preview'});
liveDetails.append(el('summary','Prévia ao vivo'),liveContent);
live.append(liveDetails,button('Ir à revisão',() => goToStep(reviewStep)));
$('review').before(live);
const compactLayout = matchMedia('(max-width: 900px)');
function syncLayout() {
  stepPicker.open = liveDetails.open = !compactLayout.matches;
}
compactLayout.addEventListener('change',syncLayout);
syncLayout();
stepPicker.addEventListener('toggle',() => pickerLabel.setAttribute('aria-expanded',String(stepPicker.open)));
stepPicker.addEventListener('keydown',event => {
  if (event.key === 'Escape' && compactLayout.matches && stepPicker.open) {
    stepPicker.open = false;
    pickerLabel.focus();
  }
});
function stepIndex() {
  return steps.findIndex(step => step.id === activeStep);
}
function showActiveStep() {
  for (const panel of document.querySelectorAll('[data-step-panel]')) {
    panel.hidden = panel.inert = panel.dataset.stepPanel !== activeStep;
  }
  $('editor').hidden = $('editor').inert = activeStep === reviewStep;
  live.hidden = live.inert = activeStep === reviewStep;
  document.querySelector('.skip').href = activeStep === reviewStep ? '#review-title' : '#heading-'+activeStep;
  main.dataset.activeStep = activeStep;
  const index = stepIndex();
  previousStep.hidden = index === 0;
  skipStep.hidden = index === 0 || steps[index].required || activeStep === reviewStep;
  nextStep.hidden = activeStep === reviewStep;
}
function goToStep(id) {
  if (!validStep(id)) return;
  ++stepRequest;
  activeStep = id;
  skippedSteps.delete(id);
  // A CAS recovery keeps this activation and changes only its destination UUID.
  const context = stepContext;
  const navigation = ++context.navigation;
  if (compactLayout.matches) stepPicker.open = false;
  renderEditor();
  renderStepStatus(currentPreview.missing);
  const heading = id === reviewStep ? $('review-title') : $('heading-'+id);
  heading.focus();
  void enqueue(() => {
    if (context.navigation === navigation) return rememberStep(context.id,id);
  });
}
function renderStepStatus(missing) {
  const count = 2-missing.length;
  const essentials = 'Essenciais: '+count+' de 2';
  if (essentialCount.textContent !== essentials) essentialCount.textContent = essentials;
  for (const [index,step] of [steps[0],steps[2]].entries()) {
    const item = essentialDetails.children[index] ?? essentialDetails.appendChild(el('li'));
    const pending = missing.includes(step.panel);
    item.textContent = step.label+(pending ? ' pendente' : index === 1 ? ' concluída' : ' concluído');
    item.classList.toggle('is-pending',pending);
  }
  pickerLabel.textContent = 'Etapa '+(stepIndex()+1)+' de 9 · '+steps[stepIndex()].label;
  for (const state of stepStates(draft,missing,[...skippedSteps])) {
    const {action,index} = stageButtons.get(state.id);
    action.replaceChildren(el('span',(index+1)+' · '+state.label),el('small',[
      state.id === activeStep ? 'Atual' : '',
      state.id === reviewStep ? (missing.length ? 'Com pendências' : 'Pronta') : (state.filled ? 'Preenchida' : 'Sem preenchimento'),
      state.id === reviewStep ? '' : state.required ? 'Essencial' : 'Opcional',
      state.skipped ? 'Pulada' : '', state.pending ? 'Pendência essencial' : ''
    ].filter(Boolean).join(' · ')));
    if (state.id === activeStep) action.setAttribute('aria-current','step');
    else action.removeAttribute('aria-current');
  }
  pendingLinks.replaceChildren(...missing.map(id => {
    const step = id === 'M01' ? steps[0] : steps[2];
    const item = el('div');
    item.append(el('p',id === 'M01' ? 'Diga o que você quer alcançar.' : 'Diga o que a IA deve fazer.'),
      button('Preencher '+step.label,() => goToStep(step.id)));
    return item;
  }));
}
const previewField = $('preview');
const previewLabel = $('review').querySelector('label[for=preview]');
const explanation = el('details',undefined,{open:true});
explanation.append(el('summary','Como revisar o contexto'),
  el('p','Confira objetivo, tarefa e avisos. Use os atalhos para corrigir os campos de origem ou crie uma cópia livre para editar o texto final.'));
const editSections = el('details');
const sectionLinks = el('ul');
for (const {id,label:title} of editorSections) {
  const item = el('li');
  item.append(button('Editar '+title,() => goToStep(id)));
  sectionLinks.append(item);
}
editSections.append(el('summary','Editar seções do contexto'),sectionLinks);
const sourceFormat = el('select',undefined,{id:'manual-source-format'});
sourceFormat.append(el('option','Markdown',{value:'markdown'}),el('option','TXT',{value:'text'}));
const createCopyControls = el('div',undefined,{className:'field'});
createCopyControls.append(el('label','Formato de origem da cópia livre',{htmlFor:sourceFormat.id}),sourceFormat,
  button('Criar cópia livre',exclusive(async () => {
    if (draft.modules['CB-M09']) return;
    const copy = await createManualCopy(draft,currentPreview,sourceFormat.value,currentRulesVersion);
    edit(d => { d.modules['CB-M09'] = copy; d.reviewSelection = 'manual'; });
    requestAnimationFrame(() => previewField.focus());
  })));
const choice = el('select',undefined,{id:'review-selection'});
choice.append(el('option','Gerada',{value:'generated'}),el('option','Cópia livre',{value:'manual'}));
choice.addEventListener('change',() => edit(d => { d.reviewSelection = choice.value; }));
const choiceField = el('div',undefined,{className:'field'});
choiceField.append(el('label','Versão para exportar',{htmlFor:choice.id}),choice);
const copyState = el('p',undefined,{id:'manual-copy-status',role:'status',hidden:true});
const manualInfo = el('p',undefined,{id:'manual-copy-info',hidden:true});
const manualClipboardFallback = el('p','Baixe MD ou TXT para preservar o texto literal. A seleção do editor pode normalizar as quebras de linha.',
  {id:'manual-clipboard-fallback',hidden:true});
const jsonButton = button('Exportar contexto em JSON',exclusive(async () => {
  writeContextBackup(availableDrafts(await saved()).get(draft.id));
}));
const reviewActions = $('review').querySelector('.actions');
const reviewTools = el('div',undefined,{className:'review-tools'});
const reviewOutput = el('div',undefined,{className:'review-output'});
const reviewBody = el('div',undefined,{className:'review-body'});
reviewActions.before(reviewBody);
reviewOutput.append(previewLabel,previewField);
reviewTools.append(explanation,editSections,createCopyControls,$('notices'),$('suggestions'));
reviewBody.append(reviewOutput,reviewTools);
reviewBody.before(choiceField,copyState,manualInfo,manualClipboardFallback,reviewActions);
reviewActions.append(jsonButton);
previewField.addEventListener('input',() => {
  if (reviewSelection(draft) !== 'manual') return;
  edit(d => {
    d.modules['CB-M09'].text = previewField.value;
    d.modules['CB-M09'].revision++;
  });
});

function renderReview() {
  const result = evaluate(draft);
  currentPreview = result;
  liveContent.textContent = result.markdown.trim() ? result.markdown : 'Preencha os campos para visualizar o contexto.';
  renderStepStatus(result.missing);
  const manual = reviewSelection(draft) === 'manual';
  const copy = draft.modules['CB-M09'];
  const selection = manual ? 'manual' : 'generated';
  const output = outputFor(draft,result,'markdown');
  const value = manual || output.trim() ? output : '';
  if (previewField.value !== value) previewField.value = value;
  previewField.readOnly = !manual;
  previewLabel.textContent = manual ? 'Texto da cópia livre' : 'Prévia em Markdown';
  choice.value = selection;
  choiceField.hidden = !copy;
  createCopyControls.hidden = Boolean(copy);
  manualInfo.hidden = !manual;
  if (!manual) manualClipboardFallback.hidden = true;
  if (manual) {
    manualInfo.textContent = 'Origem: '+(copy.format === 'markdown' ? 'Markdown' : 'TXT')+
      '. Os dois downloads preservam o texto digitado. O TXT também mantém a sintaxe.';
  }
  const request = ++reviewRequest;
  if (!copy) copyState.hidden = true;
  else manualCopyIsStale(draft,currentRulesVersion).then(stale => {
    if (request !== reviewRequest) return;
    copyState.textContent = stale ? 'A base estruturada mudou desde a criação da cópia livre. Confira o texto antes de usar.' : '';
    copyState.hidden = !stale;
  }).catch(() => {
    if (request !== reviewRequest) return;
    copyState.textContent = 'Não foi possível verificar a base da cópia livre.';
    copyState.hidden = false;
  });
  const pending = result.missing.map(id => id === 'M01' ? 'Objetivo' : 'Tarefa').join(' e ');
  $('readiness').textContent = pending ? (result.missing.length === 2 ?
    'Complete os campos abaixo para copiar ou baixar seu prompt.' :
    'Preencha '+pending+' para copiar ou baixar seu prompt.') : 'Seu prompt está pronto para copiar ou baixar.';
  $('copy').textContent = manual ? 'Copiar texto da cópia livre' : 'Copiar Markdown';
  for (const id of ['copy','markdown','plain']) $(id).disabled = Boolean(result.missing.length);
  const notices = result.notices.filter(n => !dismissed.has(n.id+':'+n.target));
  const list = el('ul');
  for (const notice of notices) list.append(el('li',notice.message));
  $('notices').replaceChildren(...(notices.length ? [el('h3','Avisos'),list] : []));
  if (draft.exampleId === 'TEC-15') {
    $('notices').append(el('p',draft.exampleRevision ?
      'A revisão demonstra autonomia supervisionada. Confirme o escopo e as autorizações aplicáveis.' :
      'O exemplo histórico menciona delegação na tarefa. Siga as condições efetivas de Autonomia e Especialistas.'));
  }
  const suggestions = $('suggestions');
  suggestions.replaceChildren();
  function focusReview() { $('review').focus(); }
  if (undo) suggestions.append(button('Desfazer sugestão',() => {
    const snapshot = undo;
    edit(d => { d.modules = snapshot.modules; d.workflow = snapshot.workflow; },{rerender:true});
    focusReview();
  }));
  for (const suggestion of result.suggestions) {
    const key = suggestion.id+':'+suggestion.target;
    if (dismissed.has(key)) continue;
    const card = el('div',undefined,{className:'callout'});
    card.append(el('p',suggestion.message),button('Aplicar sugestão',() => {
      undo = structuredClone({modules:draft.modules,workflow:draft.workflow});
      edit(d => {
        if (suggestion.field === 'M06') (d.modules['CB-M07'] ??= []).push(suggestion.message);
        else setValidationCriteria(d,[...validationCriteria(d),{id:crypto.randomUUID(),text:suggestion.message}]);
      },{keepUndo:true,rerender:true});
      focusReview();
    }),button('Dispensar sugestão',() => { dismissed.add(key); renderReview(); focusReview(); }));
    suggestions.append(card);
  }
}
async function keepBeforeSwitch() {
  if (await flush()) return true;
  if (confirm('O rascunho ainda não foi salvo. Manter uma cópia de recuperação nesta sessão e continuar?')) {
    localRecovery.push({...structuredClone(draft),id:crypto.randomUUID(),title:(draft.title || 'Sem título').slice(0,10000)+' (recuperação)'});
    return true;
  }
  return false;
}
async function activate(next,persist = false,alreadyKept = false,destination = 'editor') {
  const converted = toV2(next);
  if (!alreadyKept && !(await keepBeforeSwitch())) return;
  draft = converted;
  await restoreContextStep(draft.id);
  expected = persist ? undefined : next.revision;
  dirty = persist;
  undo = undefined;
  dismissed = new Set();
  prefs = {...prefs,activeDraftId:draft.id};
  if (persist) await flush();
  else if (repository && !alreadyKept) {
    try { await repository.select(prefs); status('Rascunho aberto.'); }
    catch { status('Rascunho aberto. Falha ao salvar a seleção local.'); }
  }
  if (!repository) status('Armazenamento indisponível. Exporte um backup nesta sessão.');
  renderEditor();
  renderReview();
  if (currentView !== destination) showView(destination,{focus:destination === 'rapida'});
  $('dialog').close();
  if (destination === 'editor') requestAnimationFrame(() => (activeStep === reviewStep ? $('review-title') : $('heading-'+activeStep))?.focus());
}
let busy = false;
function exclusive(action) {
  return async (...args) => {
    if (busy) return;
    busy = true;
    document.querySelector('main').inert = true;
    document.querySelector('#collection-content .surface-error')?.remove();
    try { await action(...args); }
    catch (error) {
      status('A operação falhou. O rascunho aberto foi preservado.');
      if ($('dialog').open) $('dialog-body').prepend(el('p',error.message,{role:'alert'}));
      else if (!$('collection-screen').hidden) $('collection-content').prepend(el('p',error.message,{role:'alert',className:'surface-error'}));
    } finally {
      document.querySelector('main').inert = false;
      busy = false;
    }
  };
}
const createNew = exclusive(() => activate(newV2Draft(),true));
$('new').onclick = createNew;
$('start-context').onclick = exclusive(() => activate(newV2Draft(),true,false,'rapida'));
$('title').addEventListener('input',event => {
  const value = event.target.value;
  if (byteSize(value) <= 102400) edit(d => { d.title = value; });
  else { event.target.value = draft.title; status('Título acima do limite de 100 KiB.'); }
});
function download(text,name,type) {
  const url = URL.createObjectURL(new Blob([text],{type:type+';charset=utf-8'}));
  const link = el('a',undefined,{href:url,download:name});
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url),1000);
}
$('copy').onclick = async () => {
  const preview = currentPreview;
  if (preview.missing.length) return;
  const manual = reviewSelection(draft) === 'manual';
  try {
    await navigator.clipboard.writeText(outputFor(draft,preview,'markdown'));
    manualClipboardFallback.hidden = true;
    status(manual ? 'Texto da cópia livre copiado.' : 'Markdown copiado.');
  }
  catch {
    if (manual) {
      manualClipboardFallback.hidden = false;
      status('A cópia automática falhou. Baixe MD ou TXT para preservar o texto literal.');
      $('markdown').focus();
    } else {
      previewField.focus(); previewField.select();
      status('A cópia automática falhou. A prévia foi selecionada para cópia manual.');
    }
  }
};
$('markdown').onclick = () => {
  if (!currentPreview.missing.length) download(outputFor(draft,currentPreview,'markdown'),'contexto.md','text/markdown');
};
$('plain').onclick = () => {
  if (!currentPreview.missing.length) download(outputFor(draft,currentPreview,'text'),'contexto.txt','text/plain');
};

let catalog, editorial;
const provenance = {
  contexto_recuperado_campos_complementados:'Contexto histórico recuperado, com campos complementados.',
  reconstrucao_provisoria:'Reconstrução editorial provisória.',
  redacao_do_handoff:'Redação do handoff editorial.'
};
async function openExamples(related = false, keywords = draft.modules['CB-M01'] ?? '') {
  const pane = el('div');
  pane.append(el('p','Carregando exemplos…',{role:'status'}));
  const inline = !related && currentView === 'exemplos';
  if (inline) $('collection-content').replaceChildren(pane);
  else showDialog('Catálogo de exemplos',pane);
  try { catalog ??= await loadCatalog(); }
  catch {
    pane.replaceChildren(el('p','Catálogo indisponível.',{role:'alert'}),
      ...(inline ? [button('Tentar novamente',() => openExamples(false))] : []));
    return;
  }
  if (!pane.isConnected) return;
  let query = '', category = related ? draft.details?.category ?? '' : '', strategy = '';
  let showingSuggestions = related;
  const filters = el('div',undefined,{className:'filters'});
  const amount = el('p',undefined,{role:'status'});
  const results = el('ul',undefined,{className:'results'});
  function filter() {
    const matches = showingSuggestions ? suggestExamples(catalog,keywords,category) : searchCatalog(catalog,query,category,strategy);
    amount.textContent = matches.length+' exemplos';
    results.replaceChildren(...matches.map(example => {
      const open = button(example.title,() => detail(example));
      open.append(el('small',categories[example.category]+' · '+example.strategy+' · '+example.id));
      if (inline) open.append(el('small',example.scenario));
      const item = el('li'); item.append(open); return item;
    }));
    if (!matches.length) results.append(el('li',showingSuggestions ?
      'Nenhum exemplo relacionado. Pesquise ou limpe os filtros para ver o catálogo.' :
      'Nenhum exemplo encontrado. Limpe os filtros para recomeçar.'));
  }
  function detail(example,revisedExample) {
    const detailPane = el('div',undefined,{className:'detail'});
    const back = button('Voltar aos resultados',() => { pane.replaceChildren(filters,reset,amount,results); filters.querySelector('input').focus(); });
    detailPane.append(el('h3',example.title),el('p',example.id+' · '+categories[example.category]+' · '+example.strategy));
    if (provenance[example.editorialOrigin]) detailPane.append(el('p',provenance[example.editorialOrigin]));
    if (example.revision) detailPane.append(el('p','Revisão provisória supervisionada.'));
    if (revisedExample) detailPane.append(el('p','Ficha histórica v0.1.0.'));
    detailPane.append(el('p','Exemplo ilustrativo. Confira o cenário e substitua os dados por informações que você pode usar.'));
    const explanation = el('details');
    explanation.append(el('summary','Entender como foi construído'));
    for (const [caption,value] of [['Cenário',example.scenario],['Antes',example.before],['Contexto aprimorado',example.enhanced],
      ['Aprendizado',example.lesson],['Variações',example.variations.join('\n')]]) explanation.append(el('h3',caption),el('p',value));
    const requirement = el('p','Verificando pré-requisitos…',{className:'catalog-requirement'});
    const feedback = el('p',undefined,{role:'status'});
    const fallback = el('textarea',undefined,{hidden:true,readOnly:true,rows:8,ariaLabel:'Texto do prompt para cópia manual'});
    let copyExample, preparedOutput;
    const copy = button('Copiar prompt',async () => {
      const output = preparedOutput;
      if (!output) return;
      if (output.missing.length) {
        feedback.textContent = 'Complete Objetivo e Tarefa no editor para copiar este exemplo.';
        return;
      }
      try {
        await navigator.clipboard.writeText(output.text);
        fallback.hidden = true;
        feedback.textContent = 'Prompt copiado.';
      } catch {
        fallback.hidden = false;
        fallback.value = output.text;
        fallback.focus();
        fallback.select();
        feedback.textContent = 'A cópia automática falhou. Use o atalho de copiar para copiar o texto selecionado.';
      }
    });
    copy.classList.add('primary');
    copy.disabled = true;
    const actions = el('div',undefined,{className:'actions catalog-actions'});
    const startAdaptive = button('Iniciar jornada adaptativa',exclusive(() =>
      activate(startAdaptiveExample(revisedExample ?? example,copyExample),true,false,'rapida')));
    startAdaptive.disabled = true;
    actions.append(copy,button('Personalizar',exclusive(() => activate(newV2Draft(example),true))),startAdaptive);
    if (revisedExample) detailPane.append(el('p','Personalizar abre esta ficha histórica. Copiar prompt e Iniciar jornada adaptativa usam a revisão provisória supervisionada.',
      {className:'catalog-variant-note'}));
    const sample = el('details',undefined,{hidden:true});
    const sampleText = el('pre');
    sample.append(el('summary','Ver o texto que será copiado'),sampleText);
    detailPane.append(requirement,actions,feedback,fallback,sample,explanation);
    const previous = example.historical ? button('Ver ficha histórica',() => detail(example.historical,example)) :
      revisedExample ? button('Ver revisão provisória',() => detail(revisedExample)) : undefined;
    pane.replaceChildren(back,detailPane,...(previous ? [previous] : []));
    back.focus();
    editorial ??= loadExampleEditorial().catch(error => { editorial = undefined; throw error; });
    void editorial.then(data => {
      const guidance = exampleCopyRequirements(data,example.id);
      preparedOutput = prepareExampleOutput(revisedExample ?? example,data);
      requirement.textContent = guidance.notice + ' Limite editorial: ' + guidance.limit + (/[.!?]$/.test(guidance.limit) ? '' : '.');
      copyExample = data;
      sampleText.textContent = preparedOutput.text;
      sample.hidden = false;
      copy.disabled = startAdaptive.disabled = false;
    }).catch(() => {
      requirement.textContent = 'Pré-requisitos indisponíveis. Você ainda pode personalizar o exemplo.';
    });
  }
  filters.append(field('Buscar',query,value => { showingSuggestions = false; query = value; filter(); }),
    field('Categoria',category,value => { showingSuggestions = false; category = value; filter(); },{choices:[['','Todas'],...Object.entries(categories)]}),
    field('Estratégia',strategy,value => { showingSuggestions = false; strategy = value; filter(); },
      {choices:[['','Todas'],...['Direta','Estruturada','Colaborativa'].map(v => [v,v])]}));
  const reset = button('Limpar filtros',() => {
    showingSuggestions = false;
    query = category = strategy = '';
    for (const control of filters.querySelectorAll('input,select')) control.value = '';
    filter();
    filters.querySelector('input').focus();
  });
  pane.replaceChildren(filters,reset,amount,results);
  filter();
  if (!inline && $('dialog').open) filters.querySelector('input').focus();
}
async function saved() {
  let stored = [];
  if (repository) {
    try { stored = (await repository.read()).drafts; }
    catch { status('Falha ao ler rascunhos. A sessão aberta permanece disponível.'); }
  }
  return stored;
}
function availableDrafts(stored) {
  const byId = new Map([...localRecovery,...stored].map(item => [item.id,item]));
  if (dirty || !byId.has(draft.id)) byId.set(draft.id,draft);
  return byId;
}
function backupDrafts(stored) {
  const byId = availableDrafts(stored);
  const existing = stored.find(item => item.id === draft.id);
  if (dirty && existing && existing.revision !== expected) {
    const id = crypto.randomUUID();
    byId.set(existing.id,existing);
    byId.set(id,{...draft,id,title:(draft.title || 'Sem título').slice(0,10000)+' (recuperação)'});
    return {drafts:[...byId.values()],activeDraftId:id};
  }
  return {drafts:[...byId.values()],activeDraftId:draft.id};
}
function writeBackup(stored) {
  const snapshot = backupDrafts(stored);
  const json = exportV2Backup(snapshot.drafts,{...prefs,activeDraftId:snapshot.activeDraftId},'library');
  if (byteSize(json) > libraryBackupLimit) throw Error('O backup completo ultrapassa 10 MiB. Use a exportação por contexto.');
  download(json,'context-builder-backup.json','application/json');
}
function writeContextBackup(current,suffix = '') {
  if (!current) throw Error('O rascunho não está mais disponível. Reabra a lista.');
  const selection = {...prefs,activeDraftId:current.id};
  let json;
  try { json = exportV2Backup([current],selection,'context'); }
  catch (error) {
    if (current.version !== 1) throw error;
    json = exportBackup([current],selection);
  }
  download(json,'context-builder-'+current.id+suffix+'.json','application/json');
  status('Download do contexto solicitado.');
}
async function draftsDialog() {
  const pane = el('div');
  const inline = currentView === 'biblioteca';
  if (inline) {
    if ($('dialog').open) $('dialog').close();
    $('collection-content').replaceChildren(pane);
  } else showDialog('Rascunhos locais',pane);
  const stored = await saved();
  if (!pane.isConnected) return;
  const all = [...availableDrafts(stored).values()].filter(item =>
    !inline || item.id !== draft.id || dirty || expected !== undefined);
  const file = el('input',undefined,{type:'file',accept:'.json,application/json',id:'backup-input',disabled:!repository});
  file.addEventListener('change',exclusive(async () => {
    if (!file.files.length || !repository) return;
    let imported;
    try {
      const commit = repository.prepareImport(await file.files[0].text());
      clearTimeout(timer);
      try {
        imported = await enqueue(commit);
      } finally {
        if (dirty) timer = setTimeout(flush,350);
      }
    } finally {
      file.value = '';
    }
    prefs = imported.preferences;
    applyTheme();
    const records = await saved();
    const next = records.find(item => item.id === prefs.activeDraftId);
    if (next) {
      if (dirty) {
        clearTimeout(timer);
        localRecovery.push({...structuredClone(draft),id:crypto.randomUUID()});
      }
      await activate(next,false,true);
    }
    else await draftsDialog();
    status(imported.count+' rascunhos importados.');
  }));
  pane.append(el('p','Os rascunhos ficam neste navegador. Use backup para transferir ou recuperar dados.'),
    button('Novo contexto',createNew),button('Exportar backup',exclusive(async () => {
      writeBackup(await saved()); status('Download do backup solicitado.');
    })),el('label','Importar backup',{htmlFor:'backup-input'}),file);
  const list = el('ul',undefined,{className:'results'});
  const empty = inline ? el('p', all.length ? 'Nenhum contexto corresponde à busca.' : 'Você ainda não tem contextos salvos.',
    {role:'status',hidden:all.length > 0}) : undefined;
  if (inline) pane.append(field('Buscar contextos','',query => {
    const term = query.trim().toLocaleLowerCase('pt-BR');
    for (const item of list.children) {
      if (item.dataset.title !== undefined) item.hidden = !item.dataset.title.includes(term);
    }
    empty.hidden = [...list.children].some(item => !item.hidden);
  }));
  for (const item of all.sort((a,b) => b.updatedAt.localeCompare(a.updatedAt))) {
    const li = el('li');
    li.dataset.draftId = item.id;
    li.dataset.title = (item.title || 'Sem título').toLocaleLowerCase('pt-BR');
    const open = button(item.title || 'Sem título',exclusive(() => item.id === draft.id ?
      (inline ? showView('editor') : $('dialog').close()) :
      activate(item,localRecovery.some(local => local.id === item.id))));
    open.append(el('small',new Date(item.updatedAt).toLocaleString('pt-BR')));
    const persisted = stored.find(savedDraft => savedDraft.id === item.id);
    li.append(open);
    if (dirty && item.id === draft.id && persisted) {
      const pending = structuredClone(item);
      li.append(button('Exportar versão pendente',exclusive(() => writeContextBackup(pending,'-pendente'))),
        button('Exportar versão persistida',exclusive(() => writeContextBackup(persisted,'-persistida'))));
    } else {
      li.append(button('Exportar contexto',exclusive(async () => writeContextBackup(availableDrafts(await saved()).get(item.id)))));
    }
    if (repository && persisted) li.append(button('Excluir…',exclusive(async () => {
      if (!(await flush())) throw Error('Salve o rascunho ativo antes de excluir.');
      writeBackup(await saved());
      const confirmation = el('div');
      confirmation.append(el('p','Confira o download do backup. Excluir permanentemente o rascunho “'+(item.title || 'Sem título')+'”?'),
        button('Cancelar',draftsDialog),button('Confirmar exclusão',exclusive(async () => {
          const current = item.id === draft.id ? draft : item;
          if (!(await repository.remove(current))) throw Error('O rascunho foi alterado em outra aba. Reabra a lista.');
          if (item.id === draft.id) {
            draft = newV2Draft(); expected = undefined; dirty = false; undo = undefined; dismissed.clear();
            await restoreContextStep(draft.id);
            renderEditor(); renderReview();
          }
          await draftsDialog(); status('Rascunho excluído.');
        })));
      showDialog('Confirmar exclusão',confirmation); confirmation.querySelector('button').focus();
    })));
    list.append(li);
  }
  pane.append(list);
  if (empty) pane.append(empty);
}

renderEditor();
renderReview();
async function connectStorage() {
  repository = await openRepository();
  const state = await repository.read();
  prefs = state.preferences;
  if (dirty) {
    await flush();
    return;
  }
  const previous = state.drafts.find(item => item.id === prefs.activeDraftId);
  if (previous && draftValid(previous)) {
    draft = toV2(previous); expected = previous.revision;
    await restoreContextStep(draft.id);
    status('Rascunho recuperado.');
  } else status(previous ? 'Rascunho incompatível. O original está em Rascunhos para exportação.' :
    'Editor pronto. Os rascunhos são salvos neste navegador.');
  applyTheme();
  renderEditor();
  renderReview();
}
function offerStorageUpgrade() {
  status('A biblioteca usa armazenamento V1. Salve ou exporte pendências nas abas antigas antes de atualizar.');
  const upgrade = button('Preparar atualização',() => {
    const instructions = el('div');
    instructions.append(el('p','Volte a cada aba antiga desta origem. Antes de fechá-la, confirme que o rascunho foi salvo. Se a gravação falhar, baixe e confira um backup recuperável. Se não conseguir preservar a edição, mantenha a aba aberta e adie a atualização.'));
    instructions.append(button('Preservei as edições. Atualizar armazenamento',exclusive(async () => {
      status('Atualizando armazenamento local…');
      await connectStorage();
      upgrade.remove();
      $('dialog').close();
    })));
    showDialog('Atualizar biblioteca local',instructions);
  });
  $('status').after(upgrade);
}
document.body.inert = true;
try {
  if (await needsStorageUpgrade()) offerStorageUpgrade();
  else await connectStorage();
} catch { status('Armazenamento indisponível. Edite e exporte um backup nesta sessão.'); }
finally {
  document.body.inert = false;
}
applyTheme();
initialView = expected !== undefined ? 'editor' : 'inicio';
showView(routeView() ?? initialView,{focus:false,historyEntry:false});
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js',{updateViaCache:'none'}).catch(() => {
    status('Editor disponível. O cache para recarga offline não pôde ser preparado.');
  });
}

