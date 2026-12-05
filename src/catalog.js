import { tokens } from './model.js';
import { withCatalogRevisions } from './variants.js';
export const categories = { TEC:'Tecnologia e programação', EDU:'Aprendizado e educação', GES:'Gestão e produtividade',
  CON:'Criação de conteúdo', PES:'Análise e pesquisa', CRI:'Criatividade e ideação' };
export const catalogFiles = Object.keys(categories).map(id => 'docs/Context-Builder-v0.1.0/catalogo/'+id+'.json');
export async function loadCatalog() {
  return withCatalogRevisions((await Promise.all(catalogFiles.map(async file => {
    const response = await fetch(new URL('../'+file,import.meta.url));
    if (!response.ok) throw Error('Catálogo indisponível.');
    return response.json();
  }))).flat());
}
export function searchCatalog(all, query, category, strategy) {
  const terms = tokens(query);
  return all.filter(item => {
    if ((category && item.category !== category) || (strategy && item.strategy !== strategy)) return false;
    const words = tokens([item.id,item.title,item.scenario,...item.tags].join(' '));
    return terms.every(term => words.some(word => word.includes(term)));
  });
}
export function suggestExamples(all, objective, category) {
  const terms = [...new Set(tokens(objective).filter(word => word.length > 3))];
  return searchCatalog(all,'',category,'').map(example => {
    const keywords = new Set(tokens([example.title,example.scenario,...example.tags].join(' ')));
    return {example,score:terms.filter(term => keywords.has(term)).length};
  }).filter(item => item.score || category)
    .sort((a,b) => b.score-a.score).slice(0,5).map(item => item.example);
}
