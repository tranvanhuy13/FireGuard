import { test, expect } from '@playwright/test';

test.describe('Endpoint kiểm tra sức khỏe Frontend (/api/health - PR #72)', () => {
  test('[TC_SYS_003] GET /api/health trả về 200 OK với trạng thái ready và service frontend', async ({ request }) => {
    const response = await request.get('/api/health');
    expect(response.status()).toBe(200);

    const body = await response.json();
    expect(body).toEqual({
      status: 'ready',
      service: 'frontend',
    });
  });

  test('[TC_SYS_004] GET /api/health trả về header cross-origin công khai và no-store', async ({ request }) => {
    const response = await request.get('/api/health', {
      headers: {
        Origin: 'https://launcher.fireguard.test',
      },
    });
    expect(response.status()).toBe(200);

    const headers = response.headers();
    expect(headers['access-control-allow-origin']).toBe('*');
    expect(headers['cache-control']).toBe('no-store');
  });

  test('[TC_SYS_005] Gọi /api/health bằng POST bị từ chối với 405 Method Not Allowed', async ({ request }) => {
    const response = await request.post('/api/health');
    // Next.js Route Handlers only export GET, so POST yields 405 Method Not Allowed
    expect(response.status()).toBe(405);
  });
});
