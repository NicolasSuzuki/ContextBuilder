import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {catalogFiles} from '../src/catalog.js';
import {exampleCopyRequirements, prepareExampleOutput, startAdaptiveExample} from '../src/exampleoutput.js';
import {draftValid} from '../src/model.js';
import {quickBase} from '../src/quickstate.js';

const read = file => JSON.parse(readFileSync(new URL('../' + file, import.meta.url)));
const examples = catalogFiles.flatMap(read);
const editorial = read('docs/Context-Builder-v0.1.0/catalogo/editorial.json');
const find = id => examples.find(example => example.id === id);

test('all 90 historical examples retain their content, strategy and provenance', () => {
  const before = structuredClone(examples);
  assert.deepEqual(Object.keys(editorial).sort(), examples.map(example => example.id).sort());
  assert.deepEqual(['S','D','A'].map(kind => Object.values(editorial).filter(item => item.kind === kind).length), [40,31,19]);
  assert.deepEqual(['Direta','Estruturada','Colaborativa'].map(strategy => examples.filter(example => example.strategy === strategy).length), [19,43,28]);
  for (const example of examples) {
    const result = prepareExampleOutput(example, editorial);
    assert.deepEqual(result.missing, [], example.id);
    assert.match(result.markdown, /## Ordem de precedência/, example.id);
  }
  assert.deepEqual(examples,before);
});

test('surfaces the six missing prerequisite notices and bounds ambiguous cases', () => {
  for (const id of ['TEC-01','TEC-05','TEC-11','GES-06','GES-14','PES-09']) {
    assert.equal(editorial[id].zipWarning,false);
    const requirement = exampleCopyRequirements(editorial,id);
    assert.match(requirement.notice,/Antes da execução/);
    assert.ok(prepareExampleOutput(find(id),editorial).text.includes(requirement.input));
  }
  for (const [id, entry] of Object.entries(editorial).filter(([,item]) => item.kind === 'A')) {
    const result = prepareExampleOutput(find(id),editorial);
    assert.match(result.requirements.notice,/Sem esses dados/);
    assert.match(result.text,/simulação identificada como ilustrativa/);
    assert.ok(result.text.includes(entry.input));
  }
});

test('uses the TEC-09 historical constraints and TEC-15 supervised revision', () => {
  const tec09 = prepareExampleOutput(find('TEC-09'),editorial);
  const withoutReference = prepareExampleOutput(find('TEC-09'),editorial,{includeOptionalReferences:false});
  const tec15 = prepareExampleOutput(find('TEC-15'),editorial);
  const restriction = find('TEC-09').fields.M06[0];
  for (const result of [tec09, withoutReference]) {
    assert.equal(result.requirements.notice,'Antes da execução, forneça: Telas ou descrição autorizada.');
    for (const format of ['text','markdown']) {
      assert.match(result[format],/^Insumos: Telas ou descrição autorizada\.$/m);
      assert.doesNotMatch(result[format],/^Insumos:.*referência opcional/im);
    }
  }
  for (const format of ['text','markdown']) {
    assert.match(tec09[format],/Spotify/i);
    assert.ok(tec09[format].includes(restriction));
    assert.ok(withoutReference[format].includes(restriction));
    assert.doesNotMatch(withoutReference[format],/Spotify — referência de organização/i);
    assert.doesNotMatch(tec09[format],/na interface de a interface/);
    assert.match(tec15[format],/Pause a ação afetada/);
    assert.match(tec15[format],/sequenciais apenas se o trabalho direto estiver autorizado/);
    for (const approval of ['Alterar a arquitetura.', 'Adotar ou alterar dependências do projeto.', 'Mudar regras de negócio.']) {
      assert.equal(tec15[format].split(approval).length,2);
    }
  }
});

test('starts a new adaptive Draft from the approved example and carries its prerequisites', () => {
  const historical = find('TEC-15');
  const first = startAdaptiveExample(historical,editorial);
  const second = startAdaptiveExample(historical,editorial);
  assert.notEqual(first.id,second.id);
  assert.ok(draftValid(first));
  assert.equal(first.exampleId,'TEC-15');
  assert.equal(first.modules['CB-M06'],'supervisionada');
  assert.equal(first.quickExperience.intent,'TEC-15');
  assert.equal(first.quickExperience.base,quickBase(first));
  assert.equal(first.quickExperience.request,first.modules['CB-M01']);
  assert.match(first.modules['CB-M03'],/Insumos: Escopo, tarefas, dependências e suporte/);
  assert.equal(first.capabilities.agentAuthorization,'ausente');
  assert.equal(first.capabilities.approvedScope,'');
  assert.equal(historical.fields.M04,'colaborativa');
});
