import { test, expect } from '@playwright/test';
import { BACKEND_URL, basicAuth, REAL_USER, hasRealUserCredentials } from './helpers';

const VALID_CHANNEL_STATUSES = new Set([
  'sent',
  'failed',
  'unconfigured',
  'disabled',
  'cancelled',
  'cooldown',
]);

function assertValidTestNotificationPayload(data: unknown) {
  expect(typeof data).toBe('object');
  expect(data).not.toBeNull();
  expect(Array.isArray(data)).toBe(false);
  const record = data as Record<string, unknown>;

  expect(record).toHaveProperty('channels');
  expect(typeof record.channels).toBe('object');
  expect(record.channels).not.toBeNull();
  expect(Array.isArray(record.channels)).toBe(false);

  const entries = Object.entries(record.channels as Record<string, unknown>);
  for (const [channelName, result] of entries) {
    expect(channelName.trim().length).toBeGreaterThan(0);
    expect(typeof result).toBe('object');
    expect(result).not.toBeNull();
    expect(Array.isArray(result)).toBe(false);
    const status = (result as Record<string, unknown>).status;
    expect(typeof status).toBe('string');
    expect(VALID_CHANNEL_STATUSES.has(status as string)).toBe(true);
  }

  const sentCount = entries.filter(([, result]) => (result as { status: string }).status === 'sent').length;
  if (entries.length > 0 && sentCount === entries.length) {
    expect(record.status).toBe('ok');
  } else if (sentCount > 0) {
    expect(record.status).toBe('partial');
  } else {
    expect(record.status).toBe('error');
  }
}

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

test.describe('Cảnh báo qua Telegram & Zalo — Real Backend Notification Endpoint', () => {
  test.skip(!hasRealUserCredentials, 'Set E2E_USERNAME and E2E_PASSWORD (with local BACKEND_URL) to run real-backend notification test');

  const realBackendHeaders = basicAuth(REAL_USER.username, REAL_USER.password);

  test('[TC_NOTIF_005] NOTIF_04: Endpoint POST /test-notification trả về cấu trúc kết quả theo từng kênh (200 OK)', async ({ request }) => {
    const res = await request.post(`${BACKEND_URL}/test-notification`, { headers: realBackendHeaders });
    expect(res.status()).toBe(200);
    const data = await res.json();
    assertValidTestNotificationPayload(data);
  });
});
