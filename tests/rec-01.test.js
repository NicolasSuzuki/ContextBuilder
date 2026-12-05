import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import * as model from '../src/model.js';
import { evaluate } from '../src/engine.js';
import { exportBackup } from '../src/storage.js';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const source = read('./fixtures/rec-02/rec01-v1/src/app.js').replace(/^import .*$/gm, '').split('renderEditor();\nrenderReview();\ndocument.body.inert')[0];
const fixture = () => model.parseBackup(read('./fixtures/rec-01/backup-v1.json'));

function editor() {
  const { drafts: [original], preferences } = fixture();
  const downloads = [];
  const elements = new Map();
  const element = () => ({
    children: [], events: {}, dataset: {}, open: false,
    append(...children) { this.children.push(...children); },
    prepend(child) { this.children.unshift(child); },
    replaceChildren(...children) { this.children = children; },
    addEventListener(event, callback) { this.events[event] = callback; },
    setAttribute() {}, showModal() { this.open = true; }, focus() {}, remove() {}
  });
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, element());
      return elements.get(id);
    },
    createElement: element, querySelector: element, documentElement: element()
  };
  const state = { draft: original, prefs: preferences, dirty: false, expected: original.revision, localRecovery: [] };
  const vm = {
    ...model, state, document, window: element(), crypto, structuredClone, downloads, exportBackup,
    setTimeout() {}, clearTimeout() {}, requestAnimationFrame() {}, confirm: () => true
  };
  runInNewContext(source + `
    ({draft, prefs, dirty, expected, localRecovery, repository} = state);
    renderReview = () => {};
    download = (text, name) => downloads.push({text, name});
  `, vm);
  const run = code => runInNewContext(code, vm);
  const find = (node, predicate) => predicate(node) ? node : node.children.map(child => find(child, predicate)).find(Boolean);
  return { vm, run, original, downloads, document, find };
}

test('referência V1 valida e conserva as saídas Markdown e TXT', () => {
  const { drafts } = fixture();
  const { markdown, text } = evaluate(drafts[0]);
  assert.equal(markdown, read('./fixtures/rec-01/contexto.md'));
  assert.equal(text, read('./fixtures/rec-01/contexto.txt'));
  assert.deepEqual(evaluate(drafts[1]).missing, ['M01', 'M03']);
});

test('arquivo inválido é rejeitado antes de salvar o editor ou importar', async () => {
  const { run, vm, original, document, find } = editor();
  let saves = 0;
  let imports = 0;
  vm.repo = {
    read: async () => ({ drafts: [original] }),
    async save(draft) { saves++; return { stored: draft }; },
    async import(text) { imports++; model.parseBackup(text); }
  };
  await run('repository = repo; dirty = true; draftsDialog()');
  const input = find(document.getElementById('dialog-body'), node => node.id === 'backup-input');
  for (const text of ['{', '{"format":"context-builder-backup","schemaVersion":2}', 'x'.repeat(10485761)]) {
    input.files = [{ size: model.byteSize(text), text: async () => text }];
    await input.events.change();
  }
  assert.equal(saves, 0);
  assert.equal(imports, 0);
  assert.equal(run('dirty'), true);
  assert.equal(run('prefs.activeDraftId'), original.id);
});

test('backup usa a revisão persistida quando a aba está limpa', () => {
  const { run, vm, original, downloads } = editor();
  vm.stored = [{ ...original, revision: original.revision + 1, title: 'Revisão mais recente' }];
  run('writeBackup(stored)');
  assert.equal(model.parseBackup(downloads[0].text).drafts[0].title, 'Revisão mais recente');
});

test('recuperação consolidada sai da memória e deixa de sobrepor o registro', async () => {
  const { run, vm, original, downloads } = editor();
  vm.repo = { save: async draft => ({ stored: structuredClone(draft), conflict: false }) };
  await run(`
    repository = repo;
    localRecovery = [structuredClone(draft)];
    dirty = true;
    draft = {...draft, title: 'Recuperação consolidada'};
    flush()
  `);
  assert.equal(run('localRecovery.length'), 0);
  run('writeBackup([{...draft, title: "Revisão posterior"}])');
  assert.equal(model.parseBackup(downloads[0].text).drafts[0].title, 'Revisão posterior');
});

test('edição do título durante CAS sobrevive ao conflito e à próxima gravação', async () => {
  const { vm, run, original, document } = editor();
  let resolveSave;
  vm.repo = { save: () => new Promise(resolve => { resolveSave = resolve; }) };
  const pending = run('repository = repo; dirty = true; flush()');
  await Promise.resolve();
  const title = document.getElementById('title');
  title.value = 'Título digitado durante CAS';
  title.events.input({ target: title });
  const copyId = fixture().drafts[1].id;
  resolveSave({ stored: { ...original, id: copyId, title: 'Título anterior (recuperação)' }, conflict: true });
  await pending;
  assert.equal(run('draft.title'), 'Título digitado durante CAS');
  assert.equal(run('draft.id'), copyId);
  assert.equal(title.value, 'Título digitado durante CAS');
  vm.repo.save = async (draft, revision) => {
    assert.equal(revision, original.revision);
    assert.equal(draft.title, 'Título digitado durante CAS');
    return { stored: draft, conflict: false };
  };
  assert.equal(await run('flush()'), true);
});

test('biblioteca maior que 10 MiB permite baixar cada contexto como backup V1', async () => {
  const { run, vm, original, document, find, downloads } = editor();
  const drafts = Array.from({ length: 12 }, (_, index) => ({
    ...original, id: index === 0 ? original.id : crypto.randomUUID(),
    title: 'Contexto ' + (index + 1),
    fields: { M06: Array(10).fill('é'.repeat(50000)) }
  }));
  vm.repo = { read: async () => ({ drafts }) };
  assert.throws(() => model.parseBackup(exportBackup(drafts, fixture().preferences)), /10 MiB/);
  await run('repository = repo; draftsDialog()');
  const body = document.getElementById('dialog-body');
  const backup = find(body, node => node.textContent === 'Exportar backup');
  await backup.events.click();
  const individual = find(body, node => node.textContent === 'Exportar contexto');
  assert.ok(individual, 'oferece download por contexto');
  for (const row of find(body, node => node.className === 'results').children) {
    await find(row, node => node.textContent === 'Exportar contexto').events.click();
  }
  assert.equal(downloads.length, drafts.length);
  for (const { text } of downloads) {
    const restored = model.parseBackup(text);
    const [draft] = restored.drafts;
    assert.equal(restored.drafts.length, 1);
    assert.equal(restored.preferences.activeDraftId, draft.id);
    assert.deepEqual(draft, drafts.find(item => item.id === draft.id));
  }
});

test('exporta e restaura as versões pendente e persistida que compartilham o UUID', async () => {
  const { run, vm, original, document, find, downloads } = editor();
  const persisted = { ...original, revision: original.revision + 1, title: 'Versão persistida' };
  const pending = { ...original, revision: original.revision + 2, title: 'Versão pendente' };
  vm.repo = { read: async () => ({ drafts: [persisted] }) };
  vm.pending = pending;
  await run('repository = repo; draft = pending; dirty = true; draftsDialog()');
  const panel = document.getElementById('dialog-body');
  for (const label of ['Exportar versão pendente', 'Exportar versão persistida']) {
    const action = find(panel, node => node.textContent === label);
    assert.ok(action, label);
    await action.events.click();
  }
  const backups = downloads.map(({text}) => model.parseBackup(text));
  assert.deepEqual(backups.map(backup => backup.drafts[0]), [pending, persisted]);
  assert.ok(backups.every(backup => backup.preferences.activeDraftId === original.id));
  assert.notEqual(downloads[0].name, downloads[1].name);
});

test('contexto grande já persistido pode ser exportado e validado para restauração V1', async () => {
  const { run, vm, original, document, find, downloads } = editor();
  const large = { ...original, fields: { M06: Array(110).fill('é'.repeat(50000)) } };
  vm.repo = { read: async () => ({ drafts: [large] }) };
  await run('repository = repo; draftsDialog()');
  const panel = document.getElementById('dialog-body');
  await find(panel, node => node.textContent === 'Exportar contexto').events.click();
  assert.equal(downloads.length, 1);
  const { text } = downloads[0];
  assert.ok(model.byteSize(text) > 10485760);
  const restored = model.parseBackup(text);
  assert.equal(restored.preferences.activeDraftId, large.id);
  assert.deepEqual(restored.drafts, [large]);
  assert.throws(() => model.parseBackup(exportBackup([large, fixture().drafts[1]], restored.preferences)), /10 MiB/);
});
