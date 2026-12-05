/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const moduleObject = { exports: {} };
const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/safeRedirect.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
vm.runInNewContext(code, { module: moduleObject, exports: moduleObject.exports, URL });
const { getSafeRedirect } = moduleObject.exports;

test('rejects external URLs, browser-normalized authority paths and control characters', () => {
  for (const value of [null, '', 'https://evil.example/path', '//evil.example', '/\\evil.example',
    '/\t/evil.example', '/\n/evil.example', '/\r/evil.example', '/a/..//evil.example',
    'javascript:alert(1)', '/login', '/LOGIN?next=/dashboard', '/%6cogin', '/a/../login', '/%broken']) {
    assert.equal(getSafeRedirect(value), '/dashboard', JSON.stringify(value));
  }
});

test('preserves valid internal paths, queries, hashes and URL-like search values', () => {
  for (const value of ['/dashboard/history', '/dashboard/history?search=https://camera.local:8080/feed#entry',
    '/dashboard?time=12:30', '/dashboard?next=//camera.local', '/login-help']) {
    assert.equal(getSafeRedirect(value), value);
  }
  assert.equal(getSafeRedirect(' /dashboard/history '), '/dashboard/history');
});
