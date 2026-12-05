export const toolCatalogVersion = '1.0.0';
export const tools = [
  {id:'assistente-chat',label:'Assistente em chat',support:'desconhecido'},
  {id:'editor-codigo',label:'Assistente em editor de código',support:'desconhecido'},
  {id:'execucao-manual',label:'Trabalho manual',support:'ausente'}
];

export function validationCriteria(draft) {
  return draft.workflow?.criteria ?? (draft.modules['CB-M08']?.criteria ?? [])
    .map((text,index) => ({id:'legacy-criterion-'+index,text}));
}

export function setValidationCriteria(draft,criteria) {
  (draft.workflow ??= {}).criteria = criteria;
  (draft.modules['CB-M08'] ??= {includeCriteria:true}).criteria = criteria.map(criterion => criterion.text);
}

export function linkedCriteria(draft,specialistId) {
  return validationCriteria(draft).filter(criterion => criterion.specialistId === specialistId);
}

export function removeSpecialist(draft,specialistId) {
  if (linkedCriteria(draft,specialistId).length) {
    setValidationCriteria(draft,validationCriteria(draft).map(criterion => {
      if (criterion.specialistId !== specialistId) return criterion;
      const {specialistId:removed,...unlinked} = criterion;
      return unlinked;
    }));
  }
  draft.modules['CB-M05'] = (draft.modules['CB-M05'] ?? []).filter(role => role.id !== specialistId);
}
