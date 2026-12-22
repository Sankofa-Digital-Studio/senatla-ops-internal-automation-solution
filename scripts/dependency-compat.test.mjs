import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import ExcelJS from 'exceljs';

const require = createRequire(import.meta.url);

test('Karma discovers files and timestamps using its installed glob', () => {
  const karmaRequire = createRequire(require.resolve('karma'));
  const { Glob } = karmaRequire('glob');
  const files = new Glob('tools/glob-compat/*.cjs', { cwd: process.cwd(), sync: true, nodir: true });
  assert.deepEqual(files.found, ['tools/glob-compat/index.cjs']);
  assert.ok(files.statCache[files.found[0]].mtime instanceof Date);
});

test('archive helpers support both sync and callback matching', async () => {
  const archiveRequire = createRequire(require.resolve('archiver-utils'));
  const glob = archiveRequire('glob');
  const pattern = 'tools/glob-compat/*.cjs';
  assert.deepEqual(glob.sync(pattern), ['tools/glob-compat/index.cjs']);
  assert.deepEqual(await promisify(glob)(pattern), glob.sync(pattern));
});

test('ExcelJS preserves text identifiers in an XLSX round trip', async () => {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Synthetic');
  sheet.addRow(['00123', 'Example', 42]);
  const copy = new ExcelJS.Workbook();
  await copy.xlsx.load(await book.xlsx.writeBuffer());
  assert.deepEqual(copy.getWorksheet('Synthetic').getRow(1).values.slice(1), ['00123', 'Example', 42]);
});

test('Karma cleanup can distinguish paths from wildcard patterns', () => {
  const karmaRequire = createRequire(require.resolve('karma'));
  const rimrafRequire = createRequire(karmaRequire.resolve('rimraf'));
  const glob = rimrafRequire('glob');
  assert.equal(glob.hasMagic('files/*.js'), true);
  assert.equal(glob.hasMagic('files/plain.js'), false);
});

test('Capacitor and native-run round-trip XML property lists through their resolved parser', () => {
  const data = { name: 'Synthetic & test', enabled: true, values: ['001', 2] };
  for (const consumer of ['@capacitor/cli', 'native-run']) {
    const local = createRequire(require.resolve(consumer + '/package.json'));
    const plist = local('plist');
    assert.deepEqual(plist.parse(plist.build(data)), data);
  }
  const simple = require('simple-plist');
  assert.deepEqual(simple.parse(simple.stringify(data)), data);
});
