/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const ROOT = path.join(__dirname, '..');

function loadTsObject(relPath, exportName) {
  const fullPath = path.join(ROOT, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const js = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(js, { exports: mod.exports, module: mod });
  return mod.exports[exportName];
}

function collectKeyPaths(obj, prefix = '') {
  const keys = [];
  for (const [k, v] of Object.entries(obj)) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...collectKeyPaths(v, p));
    } else {
      keys.push(p);
    }
  }
  return keys.sort();
}

test('locales en.ts and vi.ts have full key parity and include all recently added labels', () => {
  const en = loadTsObject('src/locales/en.ts', 'en');
  const vi = loadTsObject('src/locales/vi.ts', 'vi');

  assert.deepEqual(collectKeyPaths(en), collectKeyPaths(vi));

  // Removed legacy shared-recipients notice
  assert.equal(en.notifications.sharedRecipientsNotice, undefined);
  assert.equal(vi.notifications.sharedRecipientsNotice, undefined);

  // Added notification placeholders & systemConfigHint
  for (const loc of [en, vi]) {
    assert.ok(loc.notifications.namePlaceholderAccount.length > 0);
    assert.ok(loc.notifications.namePlaceholderGroup.length > 0);
    assert.notEqual(loc.notifications.namePlaceholderAccount, loc.notifications.namePlaceholderGroup);
    assert.ok(loc.notifications.systemConfigHint.length > 20);

    // Users status & role labels
    assert.ok(loc.pages.users.statusActive.length > 0);
    assert.ok(loc.pages.users.statusPending.length > 0);
    assert.ok(loc.pages.users.statusBlocked.length > 0);
    assert.ok(loc.dashboard.roleUser.length > 0);
    assert.ok(loc.dashboard.roleAdmin.length > 0);

    // Audit log action labels added in PR #91
    const actions = loc.auditLog.actions;
    for (const key of [
      'user.password_change',
      'app.notifications.service.recipient.save',
      'app.notifications.service.recipient.delete',
      'app.notifications.service.recipient.test',
    ]) {
      assert.ok(typeof actions[key] === 'string' && actions[key].length > 0, `Missing action label: ${key}`);
    }
  }
});

test('UsersPage getStatusLabel maps known statuses and falls back safely for edge/unknown inputs', () => {
  const usersSrc = fs.readFileSync(path.join(ROOT, 'src/app/dashboard/users/page.tsx'), 'utf8');
  const match = usersSrc.match(/const getStatusLabel = \(status: string\) => \{[\s\S]*?\n  \};/);
  assert.ok(match, 'getStatusLabel helper must exist in UsersPage');

  const en = loadTsObject('src/locales/en.ts', 'en');
  const vi = loadTsObject('src/locales/vi.ts', 'vi');

  const buildFn = (t) => {
    const js = ts.transpileModule(match[0] + '\nmodule.exports = getStatusLabel;', {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText;
    const mod = { exports: {} };
    vm.runInNewContext(js, { t, module: mod, exports: mod.exports });
    return mod.exports;
  };

  const enLabel = buildFn(en);
  const viLabel = buildFn(vi);

  assert.equal(enLabel('active'), 'Active');
  assert.equal(enLabel('pending'), 'Pending');
  assert.equal(enLabel('blocked'), 'Blocked');
  assert.equal(viLabel('active'), 'Đang hoạt động');
  assert.equal(viLabel('pending'), 'Chờ kích hoạt');
  assert.equal(viLabel('blocked'), 'Bị khóa');

  // Boundary / unknown / empty / special status strings fall back to input safely
  for (const edge of ['', '   ', 'suspended', 'ACTIVE', '<script>alert(1)</script>']) {
    assert.equal(enLabel(edge), edge);
    assert.equal(viLabel(edge), edge);
  }

  // Missing translations object still falls back safely
  const emptyLabel = buildFn({});
  assert.equal(emptyLabel('active'), 'active');
});
