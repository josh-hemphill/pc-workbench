import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Component, Specs } from '../shared/types.ts';
import { catalogSuggestions, normalizeCatalogValue, normalizeCatalogValues, catalogNumericValuesRule, catalogComponentArrayRule } from '../shared/catalog-options.ts';
import { catalogChoiceKeys, catalogChoiceLists, parseCatalogChoiceLines, parseCatalogChoices } from '../shared/catalog-choices.ts';
import { patchMissing } from '../shared/catalog-quality.ts';
const component = (id: string, specs: Component['specs'], manufacturer = ''): Component => ({ id, specs, manufacturer, name: id, category: 'Motherboard', source: '', verified: false });

test('socket and form-factor suggestions share scalar and supported-list vocabulary, preserving catalogue spelling', () => {
  const db = { components: [component('board', { socket: ' am5 ', formFactor: 'micro-atx' }), component('case', { supportedForms: ['ATX', 'Micro-ATX', 'Custom Form'] }), component('cooler', { supportsSockets: ['AM5', 'Custom Socket'] })] };
  assert.deepEqual(catalogSuggestions(db, 'socket'), catalogSuggestions(db, 'supportsSockets'));
  assert.deepEqual(catalogSuggestions(db, 'formFactor'), catalogSuggestions(db, 'supportedForms'));
  assert.equal(catalogSuggestions(db, 'socket').filter(v => String(v).toLowerCase() === 'am5').length, 1);
  assert.equal(normalizeCatalogValue(' AM5 ', catalogSuggestions(db, 'socket')), 'am5');
  assert.ok(catalogSuggestions(db, 'socket').includes('Custom Socket'));
  assert.equal(normalizeCatalogValue(' MICRO-ATX ', catalogSuggestions(db, 'supportedForms')), 'micro-atx');
});

test('text chips trim, deduplicate case-insensitively and retain novel entries and punctuation', () => {
  assert.deepEqual(normalizeCatalogValues([' windows 11 ', 'WINDOWS 11', '', null, 'Vendor OS, Enterprise', 'vendor os, enterprise'], ['Windows 11']), ['Windows 11', 'Vendor OS, Enterprise']);
  assert.equal(normalizeCatalogValue(' Novel socket ', ['AM5']), 'Novel socket');
  assert.equal(normalizeCatalogValue('  '), undefined);
  assert.deepEqual(normalizeCatalogValues(null), []);
  assert.throws(() => normalizeCatalogValues([{ title: 'AM5' }]), /text value/);
});

test('numeric chip normalization preserves typed numbers and rejects invalid dimensions without dropping them', () => {
  assert.deepEqual(normalizeCatalogValues(['80', ' 080 ', 80, '96', '110.0', '', null], [], { numeric: true }), [80, 96, 110]);
  for (const invalid of ['abc', '80mm', -1, 1.5, Infinity, 10001, {}, '0x50']) assert.throws(() => normalizeCatalogValues([80, invalid], [], { numeric: true }));
  assert.equal(catalogNumericValuesRule([30, '96']), true);
  assert.match(String(catalogNumericValuesRule(['invalid'])), /whole millimetre/);
});

test('parent save validation rejects invalid main and nested numeric drafts, and accepts unset capabilities', () => {
  assert.equal(catalogComponentArrayRule({}), true);
  assert.equal(catalogComponentArrayRule({ m2Lengths: [80], driveTargets: [{ id: 'sled', mount: 'rear-sled', m2Lengths: [110] }] }), true);
  assert.match(String(catalogComponentArrayRule({ m2Lengths: ['bad'] } as unknown as Specs)), /Motherboard M\.2 lengths/);
  assert.match(String(catalogComponentArrayRule({ driveTargets: [{ id: 'rear sled', mount: 'rear-sled', m2Lengths: [80, 'bad'] }] } as unknown as Specs)), /Drive target rear sled/);
});

test('nested targets and slot capabilities contribute reusable suggestions alongside common defaults', () => {
  const db = { components: [component('board', { bifurcationMode: 'Vendor profile A', m2Lengths: [80], m2Length: 96, memoryType: 'ECC DDR5', slots: [{ id: 'SLOT', bus: 'PCIe', physical: 16, lanes: 16, generation: 4, position: 1, bifurcationModes: ['x2/x2/x4'] }], driveTargets: [{ id: 'BAY', mount: 'rear-sled', m2Lengths: [110], driveSizes: ['U.2'], interfaces: ['Custom bus'] }] }, 'Lab Vendor')] };
  assert.deepEqual(catalogSuggestions(db, 'm2Lengths'), [96, 80, 110, 30, 42, 60]);
  assert.ok(catalogSuggestions(db, 'driveSizes').includes('U.2'));
  assert.ok(catalogSuggestions(db, 'interfaces').includes('Custom bus'));
  assert.ok(catalogSuggestions(db, 'bifurcationModes').includes('x2/x2/x4'));
  assert.ok(catalogSuggestions(db, 'bifurcationMode').includes('Vendor profile A'));
  assert.ok(catalogSuggestions(db, 'memoryType').includes('ECC DDR5'));
  assert.deepEqual(catalogSuggestions(db, 'manufacturer'), ['Lab Vendor']);
});

test('workspace choices feed each extensible field and alias with recorded spelling first', () => {
  const db = {
    components: [component('board', { socket: 'am5', formFactor: 'ATX', m2Length: 80 })],
    catalogChoices: {
      socket: ['AM5', 'Future-1'], formFactor: ['Extended board'], memoryType: ['Future DDR'],
      supportedOS: ['Workbench OS'], m2Lengths: [96], bifurcationModes: ['x2/x2/x4'],
    },
  };
  assert.deepEqual(catalogSuggestions(db, 'socket'), ['am5', 'Future-1']);
  assert.deepEqual(catalogSuggestions(db, 'supportsSockets'), ['am5', 'Future-1']);
  assert.deepEqual(catalogSuggestions(db, 'formFactor'), ['ATX', 'Extended board']);
  assert.deepEqual(catalogSuggestions(db, 'supportedForms'), ['ATX', 'Extended board']);
  assert.deepEqual(catalogSuggestions(db, 'memoryType'), ['Future DDR']);
  assert.deepEqual(catalogSuggestions(db, 'supportedOS'), ['Workbench OS']);
  assert.deepEqual(catalogSuggestions(db, 'm2Lengths'), [80, 96]);
  assert.deepEqual(catalogSuggestions(db, 'bifurcationModes'), ['x2/x2/x4']);
  assert.deepEqual(catalogSuggestions(db, 'bifurcationMode'), ['x2/x2/x4']);
  assert.deepEqual(catalogSuggestions(db, 'driveInterface'), catalogSuggestions({ components: db.components }, 'driveInterface'));
  assert.deepEqual(catalogSuggestions({ ...db, catalogChoices: { socket: [] } }, 'socket'), ['am5']);
  assert.equal(normalizeCatalogValue(' AM4 ', catalogSuggestions(db, 'socket')), 'AM4');
  assert.ok(catalogSuggestions({ components: db.components }, 'socket').includes('AM4'));
});

test('workspace inputs apply one canonical schema to all six lists', () => {
  for (const key of catalogChoiceKeys) {
    const { defaults } = catalogChoiceLists[key];
    assert.deepEqual(parseCatalogChoiceLines(key, defaults.join('\r\n')), defaults, key);
    assert.deepEqual(parseCatalogChoiceLines(key, '\n \n'), [], key);
  }
  assert.deepEqual(parseCatalogChoiceLines('socket', '  Future socket \r\n\r\nVendor, Model'), ['Future socket', 'Vendor, Model']);
  assert.deepEqual(parseCatalogChoiceLines('m2Lengths', '96\n0105.0\n'), [96, 105]);
  assert.throws(() => parseCatalogChoiceLines('socket', 'am5\n AM5 '), /Duplicate value/);
  assert.throws(() => parseCatalogChoiceLines('m2Lengths', '80\n080.0'), /Duplicate value/);
  for (const input of ['90 mm', '-1', '5.5', '10001']) assert.throws(() => parseCatalogChoiceLines('m2Lengths', input), /whole millimetres/);
  for (const input of [{ socket: [''] }, { socket: ['a\nb'] }, { socket: ['x'.repeat(201)] }, { socket: Array(201).fill('x') }, { socket: [1] }, { m2Lengths: ['80'] }, { category: ['Something'] }]) {
    assert.throws(() => parseCatalogChoices(input));
  }
  assert.deepEqual(Object.keys(parseCatalogChoices({ supportedOS: [], socket: [] })), ['socket', 'supportedOS']);
});

test('workspace suggestions leave programmatic catalog fill spelling unchanged', () => {
  const cpu = { ...component('cpu', {}), category: 'CPU' as const };
  const db = { components: [cpu], catalogChoices: { socket: ['aM4'] } };
  assert.equal(normalizeCatalogValue('am4', catalogSuggestions(db, 'socket')), 'aM4');
  assert.equal(patchMissing(cpu, { socket: 'am4' }, db).specs.socket, 'AM4');
});
