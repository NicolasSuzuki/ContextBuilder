export function reviewSelection(draft) {
  return draft.reviewSelection === 'manual' && draft.modules['CB-M09'] ? 'manual' : 'generated';
}

export async function structuralBase(draft) {
  const {'CB-M09':copy,...modules} = draft.modules;
  const content = JSON.stringify({modules,details:draft.details,capabilities:draft.capabilities,
    policy:draft.policy,workflow:draft.workflow},(_,value) =>
    value && typeof value === 'object' && !Array.isArray(value) ?
      Object.fromEntries(Object.keys(value).sort().map(key => [key,value[key]])) : value);
  const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(content));
  return 'sha256:'+Array.from(new Uint8Array(digest),byte => byte.toString(16).padStart(2,'0')).join('');
}

export async function createManualCopy(draft,output,format,rulesVersion) {
  return {text:output[format],format,revision:1,base:await structuralBase(draft),rulesVersion};
}

export async function manualCopyIsStale(draft,rulesVersion) {
  const copy = draft.modules['CB-M09'];
  return Boolean(copy && (copy.rulesVersion !== rulesVersion || copy.base !== await structuralBase(draft)));
}

export function outputFor(draft,generated,format) {
  return reviewSelection(draft) === 'manual' ? draft.modules['CB-M09'].text : generated[format];
}
