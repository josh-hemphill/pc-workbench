import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createApp } from '../server/app.ts';
import { Store } from '../server/store.ts';
import { catalogSuggestions } from '../shared/catalog-options.ts';
import { checkConfiguration } from '../shared/compatibility.ts';
import { inspectionCategories } from '../shared/inspection.ts';

function temporaryDirectory() { return fs.mkdtempSync(path.join(os.tmpdir(), 'bench-catalog-choices-')); }
function sqlite(store: Store) { return (store as unknown as { sqlite: DatabaseSync }).sqlite; }

async function listenWorkspace() {
  const dir = temporaryDirectory();
  const server = createApp(dir).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    async close() {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('choice writes preserve records and references and roll back metadata with the revision', () => {
  const dir = temporaryDirectory();
  const store = new Store(dir);
  const parallel = new Store(dir);
  try {
    const initial = store.backup();
    const db = sqlite(store);
    for (const table of ['records', 'record_references']) {
      for (const action of ['INSERT', 'DELETE', 'UPDATE']) {
        db.exec(`CREATE TEMP TRIGGER forbid_${table}_${action} BEFORE ${action} ON ${table} BEGIN SELECT RAISE(ABORT, 'unexpected hardware write'); END;`);
      }
    }
    store.saveCatalogChoice('socket', ['Test Socket']);
    assert.throws(() => parallel.saveCatalogChoice('memoryType', ['Lost update']), /changed in another connection/);
    store.saveCatalogChoice('m2Lengths', []);
    const beforeFailure = store.backup(), revision = store.revision;
    const { catalogChoices, ...records } = beforeFailure;
    assert.deepEqual(records, initial);
    assert.deepEqual(catalogChoices, { socket: ['Test Socket'], m2Lengths: [] });
    db.exec("CREATE TEMP TRIGGER fail_revision BEFORE INSERT ON workspace_meta WHEN new.key='revision' BEGIN SELECT RAISE(ABORT, 'injected revision failure'); END;");
    assert.throws(() => store.saveCatalogChoice('socket', ['Uncommitted']), /injected revision failure/);
    assert.deepEqual(store.backup(), beforeFailure);
    assert.equal(store.revision, revision);
    assert.equal(store.recoveryRequired, false);
    const reopened = new Store(dir);
    try {
      assert.deepEqual(reopened.backup(), beforeFailure);
      assert.equal(reopened.revision, revision);
    } finally { reopened.close(); }
  } finally {
    parallel.close();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('choices travel in workspace backups and survive ordinary inspection and record changes', () => {
  const sourceDir = temporaryDirectory(), destinationDir = temporaryDirectory();
  const source = new Store(sourceDir), destination = new Store(destinationDir);
  try {
    const legacy = source.backup();
    const report = checkConfiguration(source.db.configurations[0]!, source.db);
    source.saveCatalogChoice('socket', []);
    source.saveCatalogChoice('memoryType', ['Future DDR']);
    assert.deepEqual(checkConfiguration(source.db.configurations[0]!, source.db), report);
    assert.deepEqual(source.db.components, legacy.components);
    assert.ok(!catalogSuggestions(source.db, 'socket').includes('sTR5'));

    const inspection = {
      id: 'choice-inspection', sessionId: 'choices-session', pcId: source.db.pcs[0]!.id,
      observedAt: '2026-10-20T12:00:00.000Z', method: 'opened-case', actor: 'Inspector', evidence: 'Slot observed.',
      reportedLocation: '', finished: false,
      coverage: inspectionCategories.map(category => ({ category, status: 'unchecked', notes: '' })),
      discoveries: [{ componentId: 'ram', quantity: 1, serial: 'TEST-1', assetTag: '', notes: '' }],
    };
    source.saveInspection(inspection, source.previewInspection(inspection).token);
    source.replace('pcs', source.db.pcs.map(pc => ({ ...pc, location: 'Lab' })));
    const backup = source.backup();
    assert.deepEqual(backup.catalogChoices, { socket: [], memoryType: ['Future DDR'] });
    destination.saveCatalogChoice('formFactor', ['Old custom form']);
    destination.restore(JSON.parse(JSON.stringify(backup)));
    assert.deepEqual(destination.backup(), backup);
    assert.equal(destination.revision, source.revision);
    assert.ok(!catalogSuggestions(destination.db, 'socket').includes('sTR5'));
    assert.throws(() => destination.restore({ ...backup, catalogChoices: { m2Lengths: ['96'] } }), /M\.2 lengths/);
    assert.deepEqual(destination.backup(), backup);

    destination.saveCatalogChoice('socket', null);
    assert.deepEqual(destination.db.catalogChoices, { memoryType: ['Future DDR'] });
    assert.ok(catalogSuggestions(destination.db, 'socket').includes('sTR5'));
    destination.restore(legacy);
    assert.equal(Object.hasOwn(destination.backup(), 'catalogChoices'), false);
    assert.deepEqual(destination.backup(), legacy);
  } finally {
    source.close(); destination.close();
    fs.rmSync(sourceDir, { recursive: true, force: true });
    fs.rmSync(destinationDir, { recursive: true, force: true });
  }
});

test('choice API validates input and rejects missing or stale edits without overwriting other lists', async () => {
  const { origin, close } = await listenWorkspace();
  const endpoint = `${origin}/api/catalog/choices`;
  const put = (list: string, payload: unknown, revision?: string) => fetch(`${endpoint}/${list}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json', ...(revision ? { 'If-Match': revision } : {}) },
    body: JSON.stringify(payload),
  });
  try {
    const initial = await (await fetch(endpoint)).json();
    assert.deepEqual(initial.choices, {});
    assert.equal((await put('socket', { values: [] })).status, 428);
    for (const [list, payload] of [['cableProtocol', { values: [] }], ['socket', {}], ['socket', { values: ['AM5', 'am5'] }], ['m2Lengths', { values: ['96'] }]]) {
      assert.equal((await put(String(list), payload, initial.revision)).status, 400);
    }
    const saved = await put('socket', { values: [' First socket '] }, initial.revision);
    assert.equal(saved.status, 200);
    const first = await saved.json();
    assert.deepEqual(first.catalogChoices, { socket: ['First socket'] });
    assert.deepEqual(first, await (await fetch(`${origin}/api/state`)).json());
    assert.notEqual(first.revision, initial.revision);
    assert.equal((await put('socket', { values: ['Stale socket'] }, initial.revision)).status, 409);
    assert.deepEqual(await (await fetch(endpoint)).json(), { choices: first.catalogChoices, revision: first.revision });
    const second = await (await put('m2Lengths', { values: [96] }, first.revision)).json();
    assert.deepEqual(second.catalogChoices, { socket: ['First socket'], m2Lengths: [96] });
    const reset = await (await put('socket', { values: null }, second.revision)).json();
    assert.deepEqual(reset.catalogChoices, { m2Lengths: [96] });
  } finally { await close(); }
});

test('HTTP backup and restore carry explicit choices into another workspace and clear them for a legacy backup', async () => {
  const source = await listenWorkspace();
  const target = await listenWorkspace();
  const jsonHeaders = { 'Content-Type': 'application/json' };
  const read = async (origin: string, route: string) => (await fetch(`${origin}/api/${route}`)).json();
  async function save(origin: string, list: string, values: unknown[]) {
    const { revision } = await read(origin, 'catalog/choices');
    const result = await fetch(`${origin}/api/catalog/choices/${list}`, {
      method: 'PUT', headers: { ...jsonHeaders, 'If-Match': revision }, body: JSON.stringify({ values }),
    });
    assert.equal(result.status, 200);
  }
  async function restore(backup: unknown, expectedLists: number) {
    const response = await fetch(`${target.origin}/api/restore/preview`, {
      method: 'POST', headers: jsonHeaders, body: JSON.stringify({ backup }),
    });
    assert.equal(response.status, 200);
    const { revision, backupRevision, catalogChoiceLists } = await response.json();
    assert.equal(catalogChoiceLists, expectedLists);
    const restored = await fetch(`${target.origin}/api/restore`, {
      method: 'POST', headers: { ...jsonHeaders, 'If-Match': revision }, body: JSON.stringify({ backup, backupRevision }),
    });
    assert.equal(restored.status, 200);
    assert.deepEqual(await read(target.origin, 'backup'), backup);
  }
  try {
    const legacy = await read(source.origin, 'backup');
    await save(source.origin, 'socket', []);
    await save(source.origin, 'm2Lengths', [96]);
    await save(target.origin, 'socket', ['Target Socket']);
    const backup = await read(source.origin, 'backup');
    assert.deepEqual(backup.catalogChoices, { socket: [], m2Lengths: [96] });
    await restore(backup, 2);
    assert.equal((await read(target.origin, 'state')).revision, (await read(source.origin, 'state')).revision);
    const invalid = await fetch(`${target.origin}/api/restore/preview`, {
      method: 'POST', headers: jsonHeaders, body: JSON.stringify({ backup: { ...backup, catalogChoices: { socket: [42] } } }),
    });
    assert.equal(invalid.status, 400);
    assert.deepEqual(await read(target.origin, 'backup'), backup);
    await restore(legacy, 0);
    assert.deepEqual((await read(target.origin, 'catalog/choices')).choices, {});
  } finally { await target.close(); await source.close(); }
});
