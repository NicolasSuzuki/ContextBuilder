import {createSnapshot, explicitConflicts, matchIntent, page, prepareAdaptiveCatalog, recommend} from './adaptive.js';
import {loadCatalog} from './catalog.js';
import {currentRulesVersion, evaluate} from './engine.js';
import {manualCopyIsStale, outputFor, reviewSelection} from './review.js';
import {quickBase, quickExperience} from './quickstate.js';

const catalogUrl = new URL('../docs/Context-Builder-v0.1.0/catalogo/adaptive.json', import.meta.url);
const steps = [
  ['Sua ideia', 'Diga o que você quer fazer.', 'Inclua o assunto e os detalhes que já conhece.'],
  ['Sua situação', 'Dê contexto para orientar a resposta.', 'Conte para quem é o pedido ou o que já aconteceu.'],
  ['Resultado', 'Indique o que espera receber.', 'Descreva o formato, o nível de detalhe ou como avaliar a resposta.'],
  ['Cuidados', 'Indique preferências para orientar a resposta.', 'Informe o tom desejado ou o que prefere evitar.'],
  ['Seu prompt', 'Confira o pedido antes de copiar.', 'Ajuste a tarefa se quiser mudar o que a IA deve fazer.']
];
const questions = ['O que você quer fazer com IA?', 'O que a IA precisa saber?', 'O que você quer receber da IA?',
  'O que a IA deve considerar ou evitar?', 'Revise seu prompt'];
const guidance = [
  'Escreva seu pedido ou escolha uma ideia para começar. Um prompt é o pedido que você vai colar na sua IA.',
  'Escolha o que se aplica ou acrescente um detalhe. Esta etapa é opcional.',
  'Escolha o tipo de resposta que seria útil.',
  'Indique preferências e limites, se precisar.'
];
const stages = ['context', 'result', 'limits'];
const join = (...values) => values.filter(value => value?.trim()).join('\n');
const append = (base, addition) => addition ? join(base, addition) : base;
const entryText = item => item.complement
  ? join(item.text, item.complementLabel ? item.complementLabel + ' ' + item.complement : item.complement)
  : item.text;

export function quickIntentOptions(layer, request, intentId) {
  const matches = matchIntent(layer, request);
  const ideas = matches.length ? matches : (layer?.intents ?? []).slice(0, 5);
  return {ideas, selected:layer?.intents.find(item => item.id === intentId)};
}

export function quickTask(draft, state) {
  const request = state.request.trim();
  return state.task ?? (draft.modules['CB-M03']?.trim() ||
    (/^(monte|crie|liste|escreva|explique|planeje|compare|revise|resuma|analise|prepare|descreva)\b/iu.test(request)
      ? request : 'Ajude-me com este pedido: ' + request));
}

export function projectQuick(draft, state) {
  const projected = structuredClone(draft);
  const modules = projected.modules;
  const textFor = stage => join(...state.selected.filter(item => item.stage === stage).map(entryText), state.free[stage]);
  modules['CB-M01'] = state.request.trim();
  modules['CB-M03'] = state.request.trim() ? quickTask(draft, state) : '';
  modules['CB-M02'] = append(modules['CB-M02'], textFor('context'));
  const result = textFor('result');
  if (result) {
    const previous = modules['CB-M08'] ?? {};
    modules['CB-M08'] = {...previous, result:append(previous.result, result)};
  }
  const limits = join(textFor('limits'), state.ask ? 'Se faltarem informações essenciais, faça perguntas antes de prosseguir.' : '');
  if (limits) {
    projected.workflow ??= {};
    projected.workflow.preferences = [...(projected.workflow.preferences ?? []), ...limits.split('\n')];
  }
  return projected;
}

export function quickReview(draft, state) {
  const projected = projectQuick(draft, state);
  const generated = evaluate(projected);
  return {
    ...generated,
    text:outputFor(projected, generated, 'text'),
    markdown:outputFor(projected, generated, 'markdown'),
    selection:reviewSelection(projected),
    stale:manualCopyIsStale(projected, currentRulesVersion)
  };
}

export function mountQuick(root, draft, {el, button, download, save, backup}) {
  let current;
  const positions = new Map();
  let layer = null;
  let catalogRequest;
  let catalogUnavailable = false;
  const heading = root.querySelector('h1');
  const panel = root.querySelector('#quick-content');
  const nav = root.querySelector('#quick-steps');
  const field = (parent, id, label, value, change, rows = 3, autosave = true) => {
    const input = el('textarea', undefined, {id, rows});
    input.value = value;
    input.addEventListener('input', () => { change(input.value); if (autosave) save(current); });
    parent.append(el('label', label, {htmlFor:id}), input);
    return input;
  };
  const move = step => {
    current.step = step;
    positions.set(draft().id, step);
    current.pages = 1;
    render();
    heading.focus();
  };
  const action = (label, run, primary = false) => {
    const control = button(label, run);
    if (primary) control.classList.add('primary');
    return control;
  };
  const choiceButton = (label, selected, run) => {
    const control = action(label, run);
    control.classList.add('quick-choice');
    control.setAttribute('aria-pressed', String(selected));
    if (selected) {
      const indicator = el('span', '✓', {className:'quick-choice-indicator'});
      indicator.setAttribute('aria-hidden', 'true');
      control.append(indicator);
    }
    return control;
  };
  function render() {
    const state = current;
    const [, purpose, hint] = steps[state.step];
    heading.textContent = state.step === 1 && state.intent?.startsWith('TEC-')
      ? 'O que a IA precisa saber sobre seu projeto?' : questions[state.step];
    nav.replaceChildren(...steps.map(([name], index) => {
      const stage = stages[index - 1];
      const filled = index === 0 ? Boolean(state.request.trim()) : stage &&
        (Boolean(state.free[stage]?.trim()) || state.selected.some(item => item.stage === stage));
      const control = action(name, () => move(index));
      const status = el('small', index === state.step ? 'Agora' : filled ? 'Preenchida' :
        stage ? 'Opcional' : index === 0 ? 'Pendente' : '');
      if (status.textContent) control.append(status);
      if (index === state.step) control.setAttribute('aria-current', 'step');
      return control;
    }));
    panel.replaceChildren();
    if (guidance[state.step]) panel.append(el('p',guidance[state.step]));
    if (draft().exampleId) panel.append(el('p','Contexto iniciado a partir de um exemplo ilustrativo. Revise os dados antes de usar o prompt.'));
    const diverged = state.base !== quickBase(draft());
    if (diverged) {
      panel.append(el('p', 'A edição detalhada mudou. As escolhas foram preservadas. Confira os dados atuais antes de reaplicar as escolhas à prévia.', {role:'status'}),
        el('a', 'Conferir no editor detalhado', {href:'#/editor'}),
        action('Reaplicar escolhas à prévia', () => {
          state.base = quickBase(draft());
          save(state);
          render();
          heading.focus();
        }));
    }
    const contextualHint = state.step === 1 && state.intent === 'TEC-01'
      ? 'Conte quando o erro aparece e como reproduzi-lo. Se incluir logs, retire senhas e tokens.' : hint;
    const help = [['Pra que serve?', purpose], ['O que colocar?', contextualHint]].map(([label, content]) => {
      const detail = el('details');
      detail.append(el('summary', label), el('p', content));
      return detail;
    });
    if (catalogUnavailable && state.step < 4) panel.append(el('p', 'Sugestões indisponíveis. Você pode continuar escrevendo.', {role:'status'}));
    const controls = el('div', undefined, {className:'actions quick-actions'});
    const review = action('Revisar prompt', () => move(4), true);
    review.disabled = !state.request.trim();
    const next = action('Adicionar detalhes', () => move(state.step + 1));
    next.disabled = !state.request.trim();
    if (state.step === 0) {
      const matches = el('div', undefined, {className:'quick-choices'});
      const selection = el('div', undefined, {className:'quick-selection'});
      const showMatches = () => {
        const {ideas, selected} = quickIntentOptions(layer, state.request, state.intent);
        selection.replaceChildren();
        if (selected) selection.append(el('p', 'Intenção escolhida: ' + selected.title),
          action('Remover intenção', () => {
            state.intent = null;
            save(state);
            showMatches();
            input.focus();
          }));
        matches.replaceChildren(...ideas.map(item => {
          const control = choiceButton(item.title, state.intent === item.id, () => {
            state.intent = state.intent === item.id ? null : item.id;
            if (!state.request.trim() && state.intent) {
              state.request = item.sampleSubject;
              input.value = state.request;
              next.disabled = review.disabled = !state.request.trim();
            }
            save(state);
            showMatches();
            [...matches.querySelectorAll('button')].find(button => button.dataset.intent === item.id)?.focus();
          });
          control.dataset.intent = item.id;
          return control;
        }));
      };
      const input = field(panel, 'quick-request', 'Seu pedido (obrigatório)', state.request, value => {
        state.request = value;
        next.disabled = review.disabled = !value.trim();
        showMatches();
      });
      input.placeholder = 'Ex.: Quero corrigir um erro no login da minha aplicação.';
      input.setAttribute('aria-required', 'true');
      controls.append(review, next);
      const ideas = el('section', undefined, {className:'quick-ideas',ariaLabel:'Ideias opcionais'});
      ideas.append(el('h2','Ideias opcionais'),
        el('p','Escolha uma ideia para orientar as sugestões. Se o pedido estiver vazio, você recebe um exemplo editável.'), selection, matches,
        el('a','Ver mais possibilidades no catálogo',{href:'#/exemplos'}));
      panel.append(controls,ideas);
      showMatches();
    } else if (state.step < 4) {
      const stage = stages[state.step - 1];
      const all = recommend(layer, state.intent, stage, state.selected);
      const choices = el('div', undefined, {className:'quick-choices'});
      const selected = el('section', undefined, {className:'quick-selections',ariaLabel:'Suas escolhas'});
      const updateAdvance = () => {
        const filled = Boolean(state.free[stage]?.trim()) || state.selected.some(item => item.stage === stage);
        next.textContent = state.step === 3 ? (filled ? 'Revisar prompt' : 'Pular para revisão') : (filled ? 'Avançar' : 'Pular');
      };
      const showSelected = () => {
        const items = state.selected.filter(item => item.stage === stage);
        selected.replaceChildren(...(items.length ? [el('h2','Suas escolhas')] : []));
        for (const [index,item] of items.entries()) {
          const group = el('div', undefined, {className:'quick-selected-row',role:'group',ariaLabel:'Escolha ' + (index+1)});
          const display = el('p',item.text || 'Escolha sem texto',{className:'quick-selected-text'});
          if (layer && !Object.hasOwn(layer.suggestions,item.suggestionId)) {
            group.append(el('p','Esta sugestão saiu do catálogo. Seu texto e complemento continuam editáveis.'));
          }
          const tools = el('div',undefined,{className:'actions quick-row-actions'});
          const editChoice = action('Editar', () => {
            let proposed = item.text;
            const editor = el('div',undefined,{className:'quick-inline-editor'});
            const input = field(editor, 'quick-choice-' + item.key, 'Texto da escolha', proposed, value => { proposed = value; },2,false);
            const finish = () => {
              editor.remove();
              display.hidden = tools.hidden = false;
              editChoice.focus();
            };
            editor.append(action('Salvar alteração', () => {
              item.text = proposed;
              display.textContent = proposed || 'Escolha sem texto';
              save(state);
              finish();
            }), action('Cancelar', finish));
            display.hidden = tools.hidden = true;
            group.insertBefore(editor,complement);
            input.focus();
          });
          editChoice.dataset.choiceKey = item.key;
          tools.append(editChoice,action('Remover', () => {
            state.selected = state.selected.filter(choice => choice.key !== item.key);
            save(state);
            updateAdvance();
            showChoices();
            showSelected();
            (choices.querySelector('button') ?? heading).focus();
          }));
          const complement = el('details',undefined,{className:'quick-complement'});
          const summary = el('summary',item.complement ? 'Complemento preenchido' : 'Adicionar complemento');
          complement.append(summary);
          const label = (item.complementLabel ||
            (item.suggestionId === 'TEC-01-context-2' ? 'Qual mensagem aparece nos logs?' : 'Complemento')) + ' (opcional)';
          field(complement, 'quick-complement-' + item.key, label, item.complement,
            value => { item.complement = value; summary.textContent = value ? 'Complemento preenchido' : 'Adicionar complemento'; }, 2);
          group.prepend(display,tools);
          group.append(complement);
          selected.append(group);
        }
      };
      const showChoices = () => {
        choices.replaceChildren();
        for (let index = 0; index < state.pages; index++) {
          for (const item of page(all, index)) {
            const chosen = state.selected.some(choice => choice.suggestionId === item.id);
            const control = choiceButton(item.text, chosen, () => {
              if (chosen) {
                const saved = state.selected.find(choice => choice.suggestionId === item.id);
                [...selected.querySelectorAll('button[data-choice-key]')].find(button => button.dataset.choiceKey === saved.key)?.focus();
                return;
              }
              const snapshot = createSnapshot(item, {key:crypto.randomUUID(), layerVersion:layer.version});
              state.selected.push(snapshot);
              save(state);
              updateAdvance();
              showSelected();
              showChoices();
              [...selected.querySelectorAll('button[data-choice-key]')].find(button => button.dataset.choiceKey === snapshot.key)?.focus();
            });
            choices.append(control);
          }
        }
        if (state.pages * 5 < all.length) choices.append(action('Ver mais sugestões', () => {
          const firstNew = choices.children.length - 1;
          state.pages++;
          showChoices();
          choices.children[firstNew]?.focus();
        }));
      };
      panel.append(choices, selected);
      showChoices();
      showSelected();
      field(panel, 'quick-free', 'Escreva com suas palavras (opcional)', state.free[stage] ?? '', value => {
        state.free[stage] = value;
        updateAdvance();
      });
      updateAdvance();
      next.disabled = false;
      if (state.step === 3) next.classList.add('primary');
      else controls.append(review);
      controls.append(next,action('Voltar', () => move(state.step - 1)));
    } else {
      const output = el('textarea', undefined, {id:'quick-preview', rows:12, readOnly:true});
      const preview = el('details',undefined,{className:'quick-preview'});
      preview.append(el('summary','Ver prévia do prompt'),el('label','Texto do prompt',{htmlFor:output.id}),output);
      const feedback = el('p', undefined, {role:'status',className:'quick-feedback'});
      const taskStatus = el('p', undefined, {id:'quick-task-status', role:'status'});
      const notices = el('ul');
      const projectionError = el('p', undefined, {role:'status'});
      const copyVersion = el('p');
      const staleWarning = el('p', undefined, {role:'status'});
      let result;
      const copy = action('Copiar prompt', async () => {
        const reviewed = result;
        delete feedback.dataset.copied;
        try {
          await navigator.clipboard.writeText(reviewed.text);
          feedback.dataset.copied = 'true';
          feedback.textContent = 'Prompt copiado.';
        } catch {
          if (reviewed.selection === 'manual') {
            feedback.textContent = 'A cópia automática falhou. Baixe TXT ou Markdown para preservar o texto literal.';
            txt.focus();
            return;
          }
          preview.open = true;
          output.focus();
          output.select();
          feedback.textContent = 'Use o atalho de copiar para copiar o texto selecionado.';
        }
      }, true);
      const txt = action('Baixar TXT', () => download(result.text, 'prompt.txt', 'text/plain'));
      const md = action('Baixar Markdown', () => download(result.markdown, 'prompt.md', 'text/markdown'));
      const refresh = () => {
        const ready = Boolean(state.request.trim());
        result = null;
        copyVersion.textContent = '';
        staleWarning.textContent = '';
        projectionError.textContent = '';
        if (ready && !diverged) {
          try { result = quickReview(draft(), state); }
          catch { projectionError.textContent = 'O pedido excede os limites da prévia. Reduza o texto ou exporte o contexto em JSON.'; }
        }
        output.value = result?.text ?? '';
        if (result?.selection === 'manual') {
          copyVersion.textContent = 'Cópia livre selecionada. TXT e Markdown preservam o texto digitado.';
        }
        if (result) {
          const reviewed = result;
          void reviewed.stale.then(stale => {
            if (stale && reviewed === result) staleWarning.textContent = 'Os dados mudaram. Sua cópia editável foi preservada.';
          }).catch(() => {
            if (reviewed === result) staleWarning.textContent = 'Não foi possível conferir a base da cópia livre.';
          });
        }
        copy.disabled = txt.disabled = md.disabled = !result || Boolean(result.missing.length);
        heading.textContent = copy.disabled ? 'O que falta para copiar seu prompt?' : 'Seu prompt está pronto!';
        taskStatus.textContent = result?.missing.includes('M03') ? 'Preencha a tarefa ou gere uma sugestão para copiar o prompt.' : '';
        root.querySelector('#quick-task')?.setAttribute('aria-invalid', String(Boolean(taskStatus.textContent)));
        notices.replaceChildren(...(result?.notices ?? []).map(notice => el('li', notice.message)));
      };
      if (state.request.trim()) {
        panel.append(el('p', 'Pedido inicial: ' + state.request.trim()));
        const task = field(panel, 'quick-task', 'Tarefa derivada', quickTask(draft(), state), value => {
          state.task = value;
          refresh();
        });
        task.setAttribute('aria-describedby', taskStatus.id);
        panel.append(action('Gerar sugestão novamente', () => {
          delete state.task;
          save(state);
          task.value = quickTask(draft(), state);
          refresh();
          task.focus();
        }), taskStatus);
        const ask = el('input', undefined, {type:'checkbox', checked:Boolean(state.ask)});
        ask.addEventListener('change', () => { state.ask = ask.checked; save(state); refresh(); });
        const askLabel = el('label');
        askLabel.append(ask, ' Permitir perguntas quando faltarem informações essenciais');
        panel.append(askLabel);
      } else panel.append(el('p', 'Preencha o pedido inicial para copiar o prompt.'),
        action('Preencher pedido', () => { move(0); root.querySelector('#quick-request')?.focus(); }));
      const conflicts = explicitConflicts(layer, state.selected);
      if (conflicts.length) {
        const warning = el('div',undefined,{className:'quick-conflicts'});
        const reasons = el('ul');
        reasons.append(...conflicts.map(conflict => el('li',conflict.message)));
        warning.append(el('h2','Estas escolhas podem entrar em conflito'), reasons);
        panel.append(warning);
      }
      const pasteHint = el('p','Abra sua ferramenta de IA, cole o prompt em uma conversa e envie quando estiver pronto.');
      const exports = el('div',undefined,{className:'actions quick-actions'});
      exports.append(copy, action('Adicionar detalhes', () => move(1)), txt, md, action('Exportar contexto em JSON', backup));
      panel.append(copyVersion, staleWarning, projectionError, exports, pasteHint, feedback,
        preview, notices);
      refresh();
    }
    panel.append(...help);
    if (controls.childElementCount && !controls.isConnected) panel.append(controls);
  }

  return {
    recover(previous, next) {
      if (!positions.has(previous)) return;
      positions.set(next, positions.get(previous));
      positions.delete(previous);
    },
    open() {
      const context = draft();
      current = {...quickExperience(context), step:positions.get(context.id) ?? 0, pages:1};
      render();
      catalogRequest ??= Promise.all([loadCatalog(), fetch(catalogUrl).then(response => {
        if (!response.ok) throw new Error('Catálogo complementar indisponível.');
        return response.json();
      })]).then(([originals, data]) => { layer = prepareAdaptiveCatalog(originals, data).layer; })
        .catch(() => {}).then(() => {
          catalogUnavailable = !layer;
          if (!root.hidden && !root.contains(document.activeElement)) render();
          else if (!root.hidden && document.activeElement === heading) render();
        });
    }
  };
}
