import {evaluate} from './engine.js';
import {newV2Draft} from './model.js';
import {withCatalogRevisions} from './variants.js';
import {quickExperience} from './quickstate.js';

const editorialUrl = new URL('../docs/Context-Builder-v0.1.0/catalogo/editorial.json',import.meta.url);

export async function loadExampleEditorial() {
  const response = await fetch(editorialUrl);
  if (!response.ok) throw new Error('Metadados editoriais indisponíveis.');
  return response.json();
}

export function startAdaptiveExample(example, editorial) {
  const {draft} = prepareExampleDraft(example,editorial,true);
  draft.quickExperience = {...quickExperience(draft), intent:example.id};
  return draft;
}

export function exampleCopyRequirements(editorial, id) {
  if (!Object.hasOwn(editorial, id)) throw new Error('Exemplo sem revisão editorial.');
  const {kind, input, limit} = editorial[id];
  if (kind === 'S') return {kind, input, limit, notice:input};
  return {kind, input, limit, notice:kind === 'D' ? 'Antes da execução, forneça: ' + input + '.' :
    'Para uma entrega concreta, forneça: ' + input + '. Sem esses dados, o resultado fica no plano ilustrativo.'};
}

function prepareExampleDraft(example, editorial, includeOptionalReferences) {
  const requirements = exampleCopyRequirements(editorial, example.id);
  const approved = example.revision ? example : withCatalogRevisions([example])[0];
  const draft = newV2Draft(approved);
  if (!includeOptionalReferences) {
    for (const reference of draft.modules['CB-M04'] ?? []) {
      if (!reference.required) reference.included = false;
    }
  }
  const condition = {
    D:'Se os insumos necessários ainda não foram fornecidos, peça-os e aguarde antes de executar a tarefa concreta.',
    A:'Se faltarem dados para a entrega concreta, limite-se a um plano, esboço ou simulação identificada como ilustrativa.'
  }[requirements.kind];
  if (condition) {
    const task = draft.modules['CB-M03'];
    const lines = [condition, 'Insumos: ' + requirements.input + '.'];
    if (example.id === 'TEC-15') {
      lines.push('Sem suporte confirmado, siga em etapas sequenciais apenas se o trabalho direto estiver autorizado.');
    }
    if (task?.trim()) draft.modules['CB-M03'] = [task,...lines].join('\n');
  }
  return {requirements, draft};
}

export function prepareExampleOutput(example, editorial, {includeOptionalReferences = true} = {}) {
  const {requirements,draft} = prepareExampleDraft(example,editorial,includeOptionalReferences);
  return {requirements, ...evaluate(draft)};
}
