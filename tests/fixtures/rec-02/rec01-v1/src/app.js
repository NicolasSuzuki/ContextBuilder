import { titles,modes,kinds,access,defaults,options,preferences,newDraft,draftValid,parseBackup,byteSize,libraryBackupLimit } from './model.js';
import { evaluate } from './engine.js';
import { categories,loadCatalog,searchCatalog } from './catalog.js';
import { openRepository,exportBackup } from './storage.js';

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
let serial = 0;
function field(label,value,change,{type,choices,placeholder} = {}) {
  const id = 'input-'+(++serial);
  const control = el(choices ? 'select' : type === 'area' ? 'textarea' : 'input',undefined,{id});
  if (type === 'checkbox') {
    control.type = type;
    control.checked = Boolean(value);
  }
  if (type === 'area') control.rows = 3;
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
  return box;
}
const choices = values => values.map(value => [value,value[0].toUpperCase()+value.slice(1)]);
const checkbox = {type:'checkbox'};
const area = {type:'area'};
let draft = newDraft();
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
let localRecovery = [];
const status = text => { $('status').textContent = text; };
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
    try {
      const {stored,conflict} = await repository.save(snapshot,expected,prefs);
      localRecovery = localRecovery.filter(item => item.id !== snapshot.id);
      expected = stored.revision;
      prefs = {...prefs,activeDraftId:stored.id};
      if (draft.revision === snapshot.revision) dirty = false;
      if (conflict) {
        draft.id = stored.id;
        if (draft.title === snapshot.title) {
          draft.title = stored.title;
          $('title').value = draft.title;
        }
      }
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
  const f = draft.fields;
  const c = {...defaults,...draft.capabilities};
  const content = $('fields');
  $('title').value = draft.title;
  $('origin').textContent = draft.exampleId ? 'Cópia editável do exemplo '+draft.exampleId+'.' :
    'Monte e revise um contexto para usar na ferramenta de IA de sua escolha.';
  const set = (key,value) => edit(d => { d.fields[key] = value; });
  const capability = key => value => edit(d => { (d.capabilities ??= {})[key] = value; });
  const changeRow = (list,i,key) => value => edit(() => { list[i][key] = value; });
  const refs = f.M02?.references ?? [];
  const roles = f.M05 ?? [];
  function changeList(key,list) {
    edit(d => {
      if (key === 'references') (d.fields.M02 ??= {}).references = list;
      else d.fields[key] = list;
    },{rerender:true});
    const module = $(key === 'references' ? 'M02' : key);
    module?.focus();
  }
  const forms = [
    [field('Finalidade',f.M01,value => set('M01',value),{...area,placeholder:'O que você quer alcançar?'})],
    [field('Cenário',f.M02?.scenario,value => edit(d => { (d.fields.M02 ??= {}).scenario = value; }),area),
      addGroup('Referência',refs,(r,i) => [
        field('Rótulo',r.label,changeRow(refs,i,'label')),field('Localização (opcional)',r.location,changeRow(refs,i,'location')),
        field('Tipo',r.kind,changeRow(refs,i,'kind'),{choices:choices(kinds)}),
        field('Disponibilidade',r.access,changeRow(refs,i,'access'),{choices:choices(access)}),
        field('Referência necessária',r.required,changeRow(refs,i,'required'),checkbox),
        field('Incluir esta referência na revisão',!draft.excludedReferences?.includes(r.id),include => edit(d => {
          const selected = new Set(d.excludedReferences);
          if (include) selected.delete(r.id); else selected.add(r.id);
          d.excludedReferences = [...selected];
        }),checkbox)],
      () => changeList('references',[...refs,{id:crypto.randomUUID(),label:'',kind:'outro',access:'desconhecida',required:false}]),
      i => changeList('references',refs.filter((_,index) => i !== index)),'Nenhuma referência registrada.')],
    [field('Ação solicitada',f.M03,value => set('M03',value),{...area,placeholder:'O que a IA deve fazer?'})],
    [field('Nível',f.M04,value => edit(d => { if (value) d.fields.M04 = value; else delete d.fields.M04; }),
      {choices:[['','Padrão consultivo'],...choices(modes)]}),
      field('Intenção da tarefa',c.actionIntent,capability('actionIntent'),{choices:[['desconhecida','Não especificada'],['resposta','Resposta'],['analise','Análise'],['alteracao','Alteração']]}),
      field('Escopo aprovado',c.approvedScope,capability('approvedScope'),area)],
    [field('Papéis do catálogo','',role => {
        if (role) changeList('M05',[...roles,{role,responsibility:specialists[role],catalogId:role}]);
      },{choices:[['','Selecione para adicionar'],...Object.keys(specialists).map(role => [role,role])]}),
      addGroup('Especialista',roles,(r,i) => {
        const fields = [field('Papel',r.role,changeRow(roles,i,'role')),field('Responsabilidade',r.responsibility,changeRow(roles,i,'responsibility'))];
        if (Object.hasOwn(aliases,r.role)) fields.push(el('p','Perfil associado: '+aliases[r.role]));
        return fields;
      },() => changeList('M05',[...roles,{role:''}]),i => changeList('M05',roles.filter((_,index) => i !== index)),'Nenhum especialista selecionado.'),
      field('Solicitar colaboração entre especialistas',c.collaborationRequested,capability('collaborationRequested'),checkbox),
      field('A ferramenta aceita agentes independentes',c.agentSupport,capability('agentSupport'),{choices:choices(options.agentSupport)}),
      field('Autorização para delegar',c.agentAuthorization,capability('agentAuthorization'),{choices:choices(options.agentAuthorization)})],
    [field('Limites e requisitos (um por linha)',f.M06?.join('\n'),value => set('M06',value.split('\n')),area),
      field('O contexto pode conter dados sensíveis',c.sensitiveDataFlag,capability('sensitiveDataFlag'),checkbox)],
    [field('Entregável, formato e conteúdo',f.M07,value => set('M07',value),area),
      field('A tarefa precisa de fatos atuais',c.currentFactsNeeded,capability('currentFactsNeeded'),checkbox)],
    [field('Critérios e evidências (um por linha)',f.M08?.join('\n'),value => set('M08',value.split('\n')),area),
      field('Incluir critérios na revisão',!draft.excludeValidation,include => edit(d => { d.excludeValidation = !include; }),checkbox),
      field('Disponibilidade para validar',c.validationAvailability,capability('validationAvailability'),
        {choices:[['desconhecida','Desconhecida'],['disponivel','Disponível'],['indisponivel','Indisponível']]})]
  ];
  content.replaceChildren(...forms.map((nodes,i) => {
    const section = el('section',undefined,{className:'module',id:'M0'+(i+1),tabIndex:-1});
    section.append(el('h2',titles[i]+([0,2].includes(i) ? ' *' : '')),...nodes);
    return section;
  }));
  if (focusId) $(focusId)?.focus();
}
function renderReview() {
  const result = evaluate(draft);
  currentPreview = result;
  $('preview').value = result.markdown.trim() ? result.markdown : '';
  $('readiness').textContent = result.missing.length ? 'Preencha objetivo e tarefa para exportar.' : 'Prévia pronta para copiar ou baixar.';
  for (const id of ['copy','markdown','plain']) $(id).disabled = Boolean(result.missing.length);
  const notices = result.notices.filter(n => !dismissed.has(n.id+':'+n.target));
  const list = el('ul');
  for (const notice of notices) list.append(el('li',notice.message));
  $('notices').replaceChildren(...(notices.length ? [el('h3','Avisos'),list] : []));
  if (draft.exampleId === 'TEC-15') $('notices').append(el('p','O exemplo menciona delegação na tarefa. Siga as condições efetivas de Autonomia e Especialistas.'));
  const suggestions = $('suggestions');
  suggestions.replaceChildren();
  function focusReview() { $('review').focus(); }
  if (undo) suggestions.append(button('Desfazer sugestão',() => {
    const snapshot = undo;
    edit(d => { d.fields = snapshot; },{rerender:true});
    focusReview();
  }));
  for (const suggestion of result.suggestions) {
    const key = suggestion.id+':'+suggestion.target;
    if (dismissed.has(key)) continue;
    const card = el('div',undefined,{className:'callout'});
    card.append(el('p',suggestion.message),button('Aplicar sugestão',() => {
      undo = structuredClone(draft.fields);
      edit(d => { (d.fields[suggestion.field] ??= []).push(suggestion.message); },{keepUndo:true,rerender:true});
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
async function activate(next,persist = false,alreadyKept = false) {
  if (!alreadyKept && !(await keepBeforeSwitch())) return;
  draft = next;
  draft.capabilities = {...defaults,...draft.capabilities};
  expected = persist ? undefined : next.revision;
  dirty = persist;
  undo = undefined;
  dismissed = new Set();
  prefs = {...prefs,activeDraftId:draft.id};
  if (persist) await flush();
  else if (repository) {
    try { await repository.select(prefs); status('Rascunho aberto.'); }
    catch { status('Rascunho aberto. Falha ao salvar a seleção local.'); }
  }
  if (!repository) status('Armazenamento indisponível. Exporte um backup nesta sessão.');
  renderEditor();
  renderReview();
  $('dialog').close();
  requestAnimationFrame(() => $('title').focus());
}
let busy = false;
function exclusive(action) {
  return async (...args) => {
    if (busy) return;
    busy = true;
    document.querySelector('main').inert = true;
    try { await action(...args); }
    catch (error) {
      status('A operação falhou. O rascunho aberto foi preservado.');
      if ($('dialog').open) $('dialog-body').prepend(el('p',error.message,{role:'alert'}));
    } finally {
      document.querySelector('main').inert = false;
      busy = false;
    }
  };
}
const createNew = exclusive(() => activate(newDraft(),true));
$('new').onclick = createNew;
$('title').addEventListener('input',event => {
  const value = event.target.value;
  if (byteSize(value) <= 102400) edit(d => { d.title = value; });
  else { event.target.value = draft.title; status('Título acima do limite de 100 KiB.'); }
});
for (const [index,label] of [...titles,'Revisão e exportação'].entries()) {
  $('modules').append(el('a',label,{href:index < 8 ? '#M0'+(index+1) : '#review'}));
}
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
  try { await navigator.clipboard.writeText(preview.markdown); status('Markdown copiado.'); }
  catch {
    $('preview').focus(); $('preview').select();
    status('A cópia automática falhou. A prévia foi selecionada para cópia manual.');
  }
};
$('markdown').onclick = () => { if (!currentPreview.missing.length) download(currentPreview.markdown,'contexto.md','text/markdown'); };
$('plain').onclick = () => { if (!currentPreview.missing.length) download(currentPreview.text,'contexto.txt','text/plain'); };

let catalog;
$('examples').onclick = async () => {
  const pane = el('div');
  pane.append(el('p','Carregando exemplos…',{role:'status'}));
  showDialog('Catálogo de exemplos',pane);
  try { catalog ??= await loadCatalog(); }
  catch { pane.replaceChildren(el('p','Catálogo indisponível. Feche e tente novamente.',{role:'alert'})); return; }
  let query = '', category = '', strategy = '';
  const filters = el('div',undefined,{className:'filters'});
  const amount = el('p',undefined,{role:'status'});
  const results = el('ul',undefined,{className:'results'});
  function filter() {
    const matches = searchCatalog(catalog,query,category,strategy);
    amount.textContent = matches.length+' exemplos';
    results.replaceChildren(...matches.map(example => {
      const open = button(example.title,() => detail(example));
      open.append(el('small',example.id+' · '+example.strategy));
      const item = el('li'); item.append(open); return item;
    }));
    if (!matches.length) results.append(el('li','Nenhum exemplo encontrado. Limpe os filtros para recomeçar.'));
  }
  function detail(example) {
    const detailPane = el('div',undefined,{className:'detail'});
    const back = button('Voltar aos resultados',() => { pane.replaceChildren(filters,reset,amount,results); filters.querySelector('input').focus(); });
    detailPane.append(el('h3',example.title),el('p',example.id+' · '+categories[example.category]+' · '+example.strategy));
    if (example.editorialOrigin === 'reconstrucao_provisoria') detailPane.append(el('p','Reconstrução editorial provisória.'));
    for (const [caption,value] of [['Cenário',example.scenario],['Antes',example.before],['Contexto aprimorado',example.enhanced],
      ['Aprendizado',example.lesson],['Variações',example.variations.join('\n')]]) detailPane.append(el('h3',caption),el('p',value));
    pane.replaceChildren(back,detailPane,button('Carregar cópia',exclusive(() => activate(newDraft(example),true))));
    back.focus();
  }
  filters.append(field('Buscar',query,value => { query = value; filter(); }),
    field('Categoria',category,value => { category = value; filter(); },{choices:[['','Todas'],...Object.entries(categories)]}),
    field('Estratégia',strategy,value => { strategy = value; filter(); },
      {choices:[['','Todas'],...['Direta','Estruturada','Colaborativa'].map(v => [v,v])]}));
  const reset = button('Limpar filtros',() => {
    query = category = strategy = '';
    for (const control of filters.querySelectorAll('input,select')) control.value = '';
    filter();
    filters.querySelector('input').focus();
  });
  pane.replaceChildren(filters,reset,amount,results);
  filter();
  if ($('dialog').open) filters.querySelector('input').focus();
};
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
  const json = exportBackup(snapshot.drafts,{...prefs,activeDraftId:snapshot.activeDraftId});
  if (byteSize(json) > libraryBackupLimit) throw Error('O backup completo ultrapassa 10 MiB. Use a exportação por contexto.');
  download(json,'context-builder-backup.json','application/json');
}
function writeContextBackup(current,suffix = '') {
  if (!current) throw Error('O rascunho não está mais disponível. Reabra a lista.');
  const json = exportBackup([current],{...prefs,activeDraftId:current.id});
  download(json,'context-builder-'+current.id+suffix+'.json','application/json');
  status('Download do contexto solicitado.');
}
async function draftsDialog() {
  const pane = el('div');
  showDialog('Rascunhos locais',pane);
  const stored = await saved();
  const all = [...availableDrafts(stored).values()];
  const file = el('input',undefined,{type:'file',accept:'.json,application/json',id:'backup-input',disabled:!repository});
  file.addEventListener('change',exclusive(async () => {
    if (!file.files.length || !repository) return;
    let imported;
    try {
      const text = await file.files[0].text();
      parseBackup(text);
      if (!(await keepBeforeSwitch())) return;
      imported = await repository.import(text);
    } finally {
      file.value = '';
    }
    prefs = imported.preferences;
    document.documentElement.dataset.theme = prefs.theme;
    const records = await saved();
    const next = records.find(item => item.id === prefs.activeDraftId);
    if (next) await activate(next,false,true);
    else await draftsDialog();
    status(imported.count+' rascunhos importados.');
  }));
  pane.append(el('p','Os rascunhos ficam neste navegador. Use backup para transferir ou recuperar dados.'),
    button('Novo contexto',createNew),button('Exportar backup',exclusive(async () => {
      writeBackup(await saved()); status('Download do backup solicitado.');
    })),el('label','Importar backup',{htmlFor:'backup-input'}),file,
    field('Tema',prefs.theme,async theme => {
      prefs = {...prefs,theme};
      document.documentElement.dataset.theme = theme;
      try { if (repository) await enqueue(() => repository.select(prefs)); }
      catch { status('O tema foi aplicado nesta sessão. Falha ao salvar preferência.'); }
    },{choices:choices(['sistema','claro','escuro'])}));
  const list = el('ul',undefined,{className:'results'});
  for (const item of all.sort((a,b) => b.updatedAt.localeCompare(a.updatedAt))) {
    const li = el('li');
    const open = button(item.title || 'Sem título',exclusive(() => item.id === draft.id ? $('dialog').close() :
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
            draft = newDraft(); expected = undefined; dirty = false; undo = undefined; dismissed.clear();
            renderEditor(); renderReview();
          }
          await draftsDialog(); status('Rascunho excluído.');
        })));
      showDialog('Confirmar exclusão',confirmation); confirmation.querySelector('button').focus();
    })));
    list.append(li);
  }
  pane.append(list);
}
$('drafts').onclick = draftsDialog;

renderEditor();
renderReview();
document.body.inert = true;
try {
  repository = await openRepository();
  const state = await repository.read();
  prefs = state.preferences;
  const previous = state.drafts.find(item => item.id === prefs.activeDraftId);
  if (previous && draftValid(previous)) {
    draft = previous; expected = previous.revision;
    status('Rascunho recuperado.');
  } else status('Editor pronto. Os rascunhos são salvos neste navegador.');
} catch { status('Armazenamento indisponível. Edite e exporte um backup nesta sessão.'); }
finally {
  document.body.inert = false;
  document.documentElement.dataset.theme = prefs.theme;
  renderEditor();
  renderReview();
}
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js',{updateViaCache:'none'}).catch(() => {
    status('Editor disponível. O cache para recarga offline não pôde ser preparado.');
  });
}

