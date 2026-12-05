const tec15Revision = 'provisoria-supervisionada-1';
const tec15Scope = 'Distribuir trabalho, definir dependências e integrar ou revisar entregas dentro do escopo acordado.';
const tec15Approvals = [
  'Alterar a arquitetura.',
  'Adotar ou alterar dependências do projeto.',
  'Mudar regras de negócio.'
];

function reviseTec15(original) {
  const scenario = 'Uma modernização inspirada no JamHub combina design, frontend e QA. Escopo demonstrado — '+tec15Scope;
  const task = 'Organize responsáveis, dependências e a integração da modernização. Limite o trabalho ao escopo autorizado pelo usuário.';
  const authorizations = 'Delegue somente com escopo confirmado, suporte confirmado e autorização explícita. Sem suporte confirmado, siga em etapas apenas se o trabalho direto estiver autorizado. Em caso de dúvida sobre escopo, autorização ou aprovação, pause a ação e consulte o responsável.';
  const fields = {
    ...structuredClone(original.fields),M02:{scenario},M03:task,M04:'supervisionada',
    M06:['Evite edições concorrentes nos mesmos arquivos. Preserve os limites e as aprovações para todos os especialistas.']
  };
  return {
    ...structuredClone(original),scenario,
    enhanced:[scenario,task,authorizations,'Peça aprovação humana antes de: '+tec15Approvals.join(' '),
      'Entregue: '+fields.M07+'.'].join(' '),
    fields,
    lesson:'O exemplo demonstra condições de autonomia supervisionada. Escopo e autorização efetivos vêm da confirmação do usuário.',
    acceptance:{
      onLoad:{equalsFields:structuredClone(fields),emptyModules:[]},
      onExport:{includes:[task,fields.M07,...tec15Approvals]},
      review:'Confirme o escopo e a autorização. Exercite delegação, trabalho sequencial autorizado e pausa antes de agir.'
    },
    variations:[
      'Compare três cópias: com delegação autorizada e suporte confirmado, com trabalho direto autorizado e suporte ausente, e com autorização ou aprovação em dúvida.'
    ],
    revision:tec15Revision,
    draftIntent:'alteracao',
    draftWorkflow:{strategy:'colaboracao',approvals:[...tec15Approvals]},
    historical:structuredClone(original)
  };
}

export function withCatalogRevisions(examples) {
  return examples.map(example => example.id === 'TEC-15' ? reviseTec15(example) : example);
}
