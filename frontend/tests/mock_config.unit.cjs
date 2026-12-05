/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const compile = name => ts.transpileModule(
  fs.readFileSync(path.resolve(__dirname, `../src/lib/api/${name}.ts`), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } },
).outputText;
const compiledClient = compile('client');
const compiledAuth = compile('auth');

function harness(env = {}, force = true) {
  const data = new Map([
    ['force_mock', String(force)],
    ['mockUsers', JSON.stringify([{ id: 'mock', username: 'admin', password: 'MockOnly123', role: 'admin' }])],
  ]);
  const storage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key),
  };
  const calls = [];
  const context = vm.createContext({
    process: { env: { NODE_ENV: 'development', ...env } },
    window: { __fireguard_fetch_wrapped: true, location: { origin: 'http://localhost:3000', pathname: '/login' } },
    localStorage: storage, sessionStorage: storage,
    URL, Headers, AbortController, setTimeout, clearTimeout,
    btoa: value => Buffer.from(value, 'binary').toString('base64'),
    fetch: async (url, options) => {
      calls.push({ url, options });
      return new Response(JSON.stringify({ id: 7, username: 'database-admin', role: 'admin', access_token: 'offline-session' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
    exports: {}, require: () => ({ API_URL: 'http://localhost:8000' }),
  });
  vm.runInContext(compiledClient, context);
  const client = context.exports;
  context.exports = {};
  context.require = name => {
    assert.equal(name, './client');
    return client;
  };
  vm.runInContext(compiledAuth, context);
  return { client, auth: context.exports.api, calls };
}

test('stale mock storage cannot reject valid backend credentials when explicitly disabled', async () => {
  const { auth, calls, client } = harness({ NEXT_PUBLIC_USE_MOCK: 'false', NEXT_PUBLIC_USE_MOCK_AUTH: 'false' });
  const result = await auth.login({ identifier: 'admin', password: 'RealOnly123' });
  assert.equal(result.user.username, 'database-admin');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://localhost:8000/auth/login');
  assert.equal(client.isMockData, false);
});

test('explicit channel flags take precedence over global mock mode', () => {
  const { client } = harness({ NEXT_PUBLIC_USE_MOCK: 'true', NEXT_PUBLIC_USE_MOCK_AUTH: 'false', NEXT_PUBLIC_USE_MOCK_DATA: 'false' });
  assert.equal(client.isMockMode, true);
  assert.equal(client.isMockAuth, false);
  assert.equal(client.isMockData, false);
});

test('explicit mock mode remains available without calling the backend', async () => {
  const { auth, calls } = harness({ NEXT_PUBLIC_USE_MOCK: 'true' }, false);
  const result = await auth.login({ identifier: 'admin', password: 'MockOnly123' });
  assert.equal(result.user.id, 'mock');
  assert.equal(calls.length, 0);
});

test('browser override remains available in development only when configuration is unset', () => {
  assert.equal(harness().client.isMockAuth, true);
  assert.equal(harness({}, false).client.isMockAuth, false);
  assert.equal(harness({ NODE_ENV: 'production' }).client.isMockAuth, false);
});
