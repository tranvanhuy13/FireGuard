import { test as base, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';

export { expect };
export const testAccount = { username: 'redirecttest', email: 'redirecttest@example.com', password: 'TestLogin123' };

export const test = base.extend<object, { loginBackend: string }>({
  loginBackend: [async ({}, runFixture) => {
    const backend = path.resolve(__dirname, '../../../backend');
    const candidates = [process.env.PYTHON_BIN, path.join(backend, 'venv/Scripts/python.exe'), path.join(backend, 'venv/bin/python')];
    const python = candidates.find(candidate => candidate && fs.existsSync(candidate)) || 'python';
    const proc = spawn(python, [path.join(__dirname, 'login_backend.py')], { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    let error = '';
    proc.stdout.on('data', chunk => { output += chunk.toString(); });
    proc.stderr.on('data', chunk => { error += chunk.toString(); });
    let spawnError: Error | undefined;
    proc.on('error', value => { spawnError = value; });
    try {
      const deadline = Date.now() + 15000;
      let url = '';
      while (Date.now() < deadline) {
        if (spawnError) throw spawnError;
        if (proc.exitCode !== null) throw new Error(`Isolated login backend exited: ${error}`);
        const match = /PORT:(\d+)/.exec(output);
        if (match) {
          url = `http://127.0.0.1:${match[1]}`;
          try { if ((await fetch(`${url}/health`, { signal: AbortSignal.timeout(1000) })).ok) break; } catch {}
        }
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      if (!url || !(await fetch(`${url}/health`, { signal: AbortSignal.timeout(1000) })).ok) throw new Error('Isolated login backend not ready');
      await runFixture(url);
    } finally {
      proc.kill();
      if (proc.exitCode === null) await new Promise<void>(resolve => { proc.once('exit', () => resolve()); setTimeout(resolve, 3000); });
    }
  }, { scope: 'worker' }],
  page: async ({ page, loginBackend }, runFixture) => {
    await page.addInitScript(() => { localStorage.removeItem('force_mock'); });
    await page.route('http://127.0.0.1:18080/**', async route => {
      const url = new URL(route.request().url());
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ headers });
      if (url.pathname.startsWith('/auth/') || url.pathname.startsWith('/users/')) {
        const response = await route.fetch({ url: loginBackend + url.pathname + url.search });
        return route.fulfill({ response, headers: { ...response.headers(), ...headers } });
      }
      return route.fulfill({ headers, json: { cameras: [], alerts: [], stats: [], events: [], settings: {}, total: 0 } });
    });
    await page.routeWebSocket('**/ws/**', () => {});
    await runFixture(page);
  },
});
