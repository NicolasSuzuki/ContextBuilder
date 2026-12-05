const stages = ['context', 'result', 'limits'];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const only = (value, keys) => object(value) && Object.keys(value).every(key => keys.includes(key));
const text = value => typeof value === 'string';
const id = value => text(value) && value.length > 0 && value.length <= 100;
const version = value => id(value) || (Number.isSafeInteger(value) && value >= 1);
const optionalText = value => value === undefined || text(value);

function baseValid(value) {
  if (!text(value)) return false;
  try {
    const parts = JSON.parse(value);
    return Array.isArray(parts) && parts.length === 5 &&
      parts.slice(0,4).every(part => part === null || text(part)) &&
      Array.isArray(parts[4]) && parts[4].every(text) && JSON.stringify(parts) === value;
  } catch {
    return false;
  }
}

function snapshotValid(item) {
  return only(item, ['key','stage','suggestionId','layerVersion','text','complement','complementLabel','tags']) &&
    id(item.key) && stages.includes(item.stage) && id(item.suggestionId) && version(item.layerVersion) &&
    text(item.text) && text(item.complement) && optionalText(item.complementLabel) &&
    Array.isArray(item.tags) && item.tags.every(id);
}

export function quickExperienceValid(value) {
  return only(value, ['version','base','request','task','intent','selected','free','ask']) &&
    value.version === 1 && baseValid(value.base) && text(value.request) && optionalText(value.task) &&
    (value.intent === null || id(value.intent)) && typeof value.ask === 'boolean' &&
    Array.isArray(value.selected) && value.selected.every(snapshotValid) &&
    new Set(value.selected.map(item => item.key)).size === value.selected.length &&
    only(value.free, stages) && Object.values(value.free).every(text);
}

export function quickBase(draft) {
  const modules = draft.modules;
  return JSON.stringify([modules['CB-M01'], modules['CB-M02'], modules['CB-M03'],
    modules['CB-M08']?.result, draft.workflow?.preferences ?? []]);
}

export function quickExperience(draft) {
  return draft.quickExperience ? structuredClone(draft.quickExperience) :
    {version:1, base:quickBase(draft), request:draft.modules['CB-M01'] ?? '', intent:null, selected:[], free:{}, ask:false};
}
