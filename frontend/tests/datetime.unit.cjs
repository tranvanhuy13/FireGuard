/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const ROOT = path.join(__dirname, '..');

function loadDatetime() {
  const src = fs.readFileSync(path.join(ROOT, 'src/lib/datetime.ts'), 'utf8');
  const js = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  // Pass the outer Date and require so the module runs in the same realm as the test.
  vm.runInNewContext(js, { exports: mod.exports, module: mod, require, Date });
  return mod.exports;
}

const { formatDateTime, formatClockTime } = loadDatetime();

test('formats valid dates as dd/MM/yyyy HH:mm:ss and HH:mm:ss', () => {
  const d = new Date(2026, 11, 4, 14, 3, 9);
  assert.equal(formatDateTime(d), '04/12/2026 14:03:09');
  assert.equal(formatClockTime(d), '14:03:09');
});

test('accepts ISO strings (with offset) and timestamps', () => {
  const d = new Date(2026, 11, 4, 14, 3, 9);
  assert.equal(formatDateTime(d.toISOString()), '04/12/2026 14:03:09');
  assert.equal(formatDateTime(d.getTime()), '04/12/2026 14:03:09');
});

test('accepts the backend space-separated string and ISO without offset as local time', () => {
  assert.equal(formatDateTime('2026-12-04 14:03:09'), '04/12/2026 14:03:09');
  assert.equal(formatDateTime('  2026-12-04 14:03:09 '), '04/12/2026 14:03:09');
  assert.equal(formatDateTime('2026-12-04T14:03:09'), '04/12/2026 14:03:09');
  assert.equal(formatClockTime('2026-12-04 14:03:09'), '14:03:09');
});

test('returns "-" for empty or invalid values instead of throwing', () => {
  for (const bad of [null, undefined, '', 'not a date', 'abc 12:00', NaN]) {
    assert.equal(formatDateTime(bad), '-');
    assert.equal(formatClockTime(bad), '-');
  }
});
