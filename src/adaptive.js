const stages = ['context', 'result', 'limits'];
const pageSize = 5;
const ordinal = (a, b) => a < b ? -1 : Number(a > b);
const normalize = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const hasEnoughOptions = items => new Set(items.map(item => normalize(item.text)).filter(Boolean)).size >= pageSize;

export function validateLayer(layer, originals) {
  const invalid = () => { throw new Error('Catálogo complementar inválido.'); };
  if (!layer || !Array.isArray(layer.intents) || !layer.suggestions ||
      !Array.isArray(layer.conflicts) || layer.version == null) invalid();
  const originalIds = new Set(originals.map(item => item.id));
  const ids = new Set();
  for (const intent of layer.intents) {
    if (!originalIds.has(intent.id) || ids.has(intent.id) ||
        !Array.isArray(intent.keywords) || !intent.keywords.every(word => typeof word === 'string')) invalid();
    ids.add(intent.id);
    for (const stage of stages) {
      const refs = intent.suggestions?.[stage];
      if (!Array.isArray(refs) || new Set(refs).size !== refs.length ||
          refs.some(id => !Object.hasOwn(layer.suggestions, id) || layer.suggestions[id].stage !== stage ||
            (!layer.suggestions[id].shared && layer.suggestions[id].intent !== intent.id))) invalid();
    }
  }
  if (ids.size !== originalIds.size || originalIds.size !== originals.length) invalid();
  for (const [id, item] of Object.entries(layer.suggestions)) {
    if (id !== item.id || !stages.includes(item.stage) || typeof item.text !== 'string' ||
        typeof item.group !== 'string' || !Array.isArray(item.tags) ||
        !item.tags.every(tag => typeof tag === 'string') || (!item.shared && !ids.has(item.intent))) invalid();
  }
  const suggestions = Object.values(layer.suggestions);
  for (const stage of stages) {
    if (!hasEnoughOptions(suggestions.filter(item => item.shared && item.stage === stage)) ||
        layer.intents.some(intent => !hasEnoughOptions(intent.suggestions[stage].map(id => layer.suggestions[id])))) invalid();
  }
  for (const rule of layer.conflicts) {
    if (!Array.isArray(rule.ids) || new Set(rule.ids).size < 2 || typeof rule.message !== 'string' ||
        rule.ids.some(id => !Object.hasOwn(layer.suggestions, id))) invalid();
  }
  return layer;
}

export function prepareAdaptiveCatalog(originals, layer) {
  try {
    return {originals, layer: validateLayer(layer, originals)};
  } catch {
    return {originals, layer: null};
  }
}

export function matchIntent(layer, input) {
  const text = ' ' + normalize(input) + ' ';
  return (layer?.intents ?? []).map(intent => {
    const terms = new Set(intent.keywords.map(normalize).filter(Boolean));
    const score = [...terms].filter(term => text.includes(' ' + term + ' '))
      .reduce((total, term) => total + 2 * term.split(' ').length, 0);
    return {intent, score};
  }).filter(({score}) => score > 0)
    .sort((a, b) => b.score - a.score || ordinal(a.intent.id, b.intent.id))
    .slice(0, pageSize).map(({intent}) => structuredClone(intent));
}

export function recommend(layer, intentId, stage, selected = []) {
  const stageIndex = stages.indexOf(stage);
  if (!layer || stageIndex < 0) return [];
  const intent = layer.intents.find(item => item.id === intentId);
  const candidates = intent ? intent.suggestions[stage].map(id => layer.suggestions[id]) :
    Object.values(layer.suggestions).filter(item => item.shared && item.stage === stage);
  const signals = new Set(selected.filter(item => stages.slice(0, stageIndex).includes(item.stage))
    .flatMap(item => item.tags));
  const ranked = candidates.map(item => {
    const common = [...new Set(item.tags)].filter(tag => signals.has(tag)).length;
    const score = (intent && item.intent === intent.id ? 40 : 0) + (item.shared ? 10 : 0) +
      (common ? 35 + 5 * common : 0);
    return {item, score};
  }).sort((a, b) => b.score - a.score || ordinal(a.item.id, b.item.id));
  const seen = new Set(), groups = new Set(), first = [], rest = [];
  for (const {item} of ranked) {
    const text = normalize(item.text);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    if (first.length < pageSize && !groups.has(item.group)) {
      groups.add(item.group);
      first.push(item);
    } else rest.push(item);
  }
  return structuredClone([...first, ...rest]);
}

export function page(items, index = 0) {
  if (!Number.isSafeInteger(index) || index < 0) return [];
  return structuredClone(items.slice(index * pageSize, (index + 1) * pageSize));
}

export function explicitConflicts(layer, selected) {
  const ids = new Set(selected.map(item => item.suggestionId));
  const warnings = new Map();
  for (const rule of layer?.conflicts ?? []) {
    if (!rule.ids.every(id => ids.has(id))) continue;
    const key = JSON.stringify([...new Set(rule.ids)].sort(ordinal));
    if (!warnings.has(key)) warnings.set(key, {key, message: rule.message});
  }
  return [...warnings.values()];
}

export function createSnapshot(item, {key, layerVersion, text = item.text, complement = '', complementLabel = item.detail}) {
  return {key, stage: item.stage, suggestionId: item.id, layerVersion, text, complement,
    ...(complementLabel ? {complementLabel} : {}), tags: [...item.tags]};
}
