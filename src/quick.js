import {createSnapshot, explicitConflicts, matchIntent, page, prepareAdaptiveCatalog, recommend} from './adaptive.js';
import {loadCatalog} from './catalog.js';
import {currentRulesVersion, evaluate} from './engine.js';
import {manualCopyIsStale, outputFor, reviewSelection} from './review.js';
import {quickBase, quickExperience} from './quickstate.js';

const catalogUrl = new URL('../docs/Context-Builder-v0.1.0/catalogo/adaptive.json', import.meta.url);
const steps = [
  ['Pedido', 'Diga o que você quer fazer.', 'Inclua o assunto e os detalhes que já conhece.'],
  ['Situação', 'Dê contexto para orientar a resposta.', 'Conte para quem é o pedido ou o que já aconteceu.'],
  ['Resultado', 'Indique o que espera receber.', 'Descreva o formato, o nível de detalhe ou como avaliar a resposta.'],
  ['Cuidados', 'Indique preferências para orientar a resposta.', 'Informe o tom desejado ou o que prefere evitar.'],
  ['Revisão', 'Confira o pedido antes de copiar.', 'Ajuste a tarefa se quiser mudar o que a IA deve fazer.']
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
  const field = (parent, id, label, value, change, rows = 3) => {
    const input = el('textarea', undefined, {id, rows});
    input.value = value;
    input.addEventListener('input', () => { change(input.value); save(current); });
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
      const indicator = el('span', ' · Selecionada', {className:'quick-choice-indicator'});
      indicator.setAttribute('aria-hidden', 'true');
      control.append(indicator);
    }
    return control;
  };
  function render() {
    const state = current;
    const [title, purpose, hint] = steps[state.step];
    heading.textContent = title;
    nav.replaceChildren(...steps.map(([name], index) => {
      const control = action(name, () => move(index));
      if (index === state.step) control.setAttribute('aria-current', 'step');
      return control;
    }));
    panel.replaceChildren();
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
    const help = [['Pra que serve?', purpose], ['O que colocar?', hint]].map(([label, content]) => {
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
      const input = field(panel, 'quick-request', 'O que você quer pedir à IA? (obrigatório)', state.request, value => {
        state.request = value;
        next.disabled = review.disabled = !value.trim();
        showMatches();
      });
      input.setAttribute('aria-required', 'true');
      controls.append(review, next);
      const ideas = el('section', undefined, {className:'quick-ideas',ariaLabel:'Ideias opcionais'});
      ideas.append(el('h2','Ideias opcionais'),
        el('p','Escolha uma ideia para orientar as sugestões. Se o pedido estiver vazio, você recebe um exemplo editável.'), selection, matches);
      panel.append(controls,ideas);
      showMatches();
    } else if (state.step < 4) {
      const stage = stages[state.step - 1];
      const all = recommend(layer, state.intent, stage, state.selected);
      const choices = el('div', undefined, {className:'quick-choices'});
      const selected = el('div', undefined, {className:'quick-selections'});
      const updateAdvance = () => {
        const filled = Boolean(state.free[stage]?.trim()) || state.selected.some(item => item.stage === stage);
        next.textContent = state.step === 3 ? (filled ? 'Revisar prompt' : 'Pular para revisão') : (filled ? 'Avançar' : 'Pular');
      };
      const showSelected = () => {
        selected.replaceChildren();
        for (const item of state.selected.filter(item => item.stage === stage)) {
          const group = el('fieldset');
          group.append(el('legend', 'Escolha selecionada'));
          if (layer && !Object.hasOwn(layer.suggestions,item.suggestionId)) {
            group.append(el('p','Esta sugestão saiu do catálogo. Seu texto e complemento continuam editáveis.'));
          }
          field(group, 'quick-choice-' + item.key, 'Texto da escolha', item.text, value => { item.text = value; });
          field(group, 'quick-complement-' + item.key, item.complementLabel || 'Complemento', item.complement,
            value => { item.complement = value; }, 2);
          group.append(action('Remover escolha', () => {
            state.selected = state.selected.filter(choice => choice.key !== item.key);
            save(state);
            updateAdvance();
            showChoices();
            showSelected();
            (choices.querySelector('button') ?? heading).focus();
          }));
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
                root.querySelector('#quick-choice-' + saved.key)?.focus();
                return;
              }
              const snapshot = createSnapshot(item, {key:crypto.randomUUID(), layerVersion:layer.version});
              state.selected.push(snapshot);
              save(state);
              updateAdvance();
              showSelected();
              showChoices();
              root.querySelector('#quick-choice-' + snapshot.key)?.focus();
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
      const feedback = el('p', undefined, {role:'status'});
      const taskStatus = el('p', undefined, {id:'quick-task-status', role:'status'});
      const notices = el('ul');
      const projectionError = el('p', undefined, {role:'status'});
      const copyVersion = el('p');
      const staleWarning = el('p', undefined, {role:'status'});
      let result;
      const copy = action('Copiar prompt', async () => {
        const reviewed = result;
        try {
          await navigator.clipboard.writeText(reviewed.text);
          feedback.textContent = 'Prompt copiado.';
        } catch {
          if (reviewed.selection === 'manual') {
            feedback.textContent = 'A cópia automática falhou. Baixe TXT ou Markdown para preservar o texto literal.';
            txt.focus();
            return;
          }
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
            if (stale && reviewed === result) staleWarning.textContent = 'A base do prompt mudou. A cópia livre foi preservada.';
          }).catch(() => {
            if (reviewed === result) staleWarning.textContent = 'Não foi possível conferir a base da cópia livre.';
          });
        }
        copy.disabled = txt.disabled = md.disabled = !result || Boolean(result.missing.length);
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
      for (const warning of explicitConflicts(layer, state.selected)) panel.append(el('p', warning.message));
      const pasteHint = el('p','Cole o prompt no ChatGPT, Gemini, Claude, Codex ou na ferramenta que você usa. Confira o pedido antes de enviar.');
      const exports = el('div',undefined,{className:'actions quick-actions'});
      exports.append(copy, action('Adicionar detalhes', () => move(1)), txt, md, action('Exportar contexto em JSON', backup));
      panel.append(copyVersion, staleWarning, projectionError, exports, pasteHint, feedback,
        el('label', 'Prévia do prompt', {htmlFor:output.id}), output, notices);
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
