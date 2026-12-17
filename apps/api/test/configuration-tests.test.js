import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'configuration-tests-'));
process.env.JWT_SECRET = 'a'.repeat(64);
process.env.JWT_REFRESH_SECRET = 'b'.repeat(64);
const { createApp } = await import('../src/app.js'),
  { createConfigurationStore } = await import('../src/runtime-configuration.js'),
  { createNotifier, notificationTestError } = await import('../src/notifications.js');
test.after(() => fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }));
const samples = {
  discord: { DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/123/draft-secret' },
  telegram: { TELEGRAM_BOT_TOKEN: '123:draft-secret', TELEGRAM_CHAT_ID: '-123456' },
  email: {
    SMTP_HOST: 'smtp.example.test',
    SMTP_PORT: '587',
    SMTP_USER: 'test-user',
    SMTP_PASSWORD: 'draft-password',
    NOTIFICATION_EMAIL_FROM: 'from@example.test',
    NOTIFICATION_EMAIL_TO: 'to@example.test',
  },
};
test('all notification configuration tests use drafts without saving, require owner confirmation and preserve disabled or saved state', async () => {
  const configuration = createConfigurationStore(path.join(process.env.DATA_DIR, 'drafts')),
    calls = [],
    state = {},
    records = [],
    notificationService = createNotifier({
      env: {},
      persistence: { get: () => state, mutate: fn => fn(state) },
      send: async (channel, text, { env }) => calls.push({ channel, env }),
    }),
    server = createApp({
      configuration,
      notificationService,
      authenticate: (req, res, next) => {
        req.user = { sub: 'test', role: req.headers['x-role'] || 'owner' };
        next();
      },
      audit: async (...args) => records.push(args),
      monitor: { invalidate() {}, sample: async () => ({ services: [] }) },
    }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api/configuration/`,
    headers = { 'Content-Type': 'application/json' },
    send = (id, body, role = 'owner') =>
      fetch(base + id + '/test', {
        method: 'POST',
        headers: { ...headers, 'x-role': role },
        body: JSON.stringify(body),
      });
  try {
    for (const [id, draft] of Object.entries(samples)) {
      configuration.disable(id);
      const before = JSON.stringify(configuration.publicConfig(id));
      for (const role of ['viewer', 'auditor', 'operator', 'admin'])
        assert.equal((await send(id, { confirm: true, configuration: draft }, role)).status, 403);
      assert.equal((await send(id, { configuration: draft })).status, 400);
      const response = await send(id, { confirm: true, configuration: draft });
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.equal(result.result.delivered, true);
      assert.match(result.result.message, /Save Configuration/);
      assert.equal(JSON.stringify(configuration.publicConfig(id)), before);
      assert.equal(calls.at(-1).channel, id);
      for (const [key, value] of Object.entries(draft)) assert.equal(calls.at(-1).env[key], value);
    }
    configuration.save('discord', samples.discord);
    const response = await send('discord', { confirm: true, configuration: { DISCORD_WEBHOOK_URL: '' } });
    assert.equal(response.status, 200);
    assert.equal(calls.at(-1).env.DISCORD_WEBHOOK_URL, samples.discord.DISCORD_WEBHOOK_URL);
    const count = calls.length;
    assert.equal(
      (await send('discord', { confirm: true, configuration: { DISCORD_WEBHOOK_URL: 'https://invalid.test/secret' } }))
        .status,
      400,
    );
    assert.equal(calls.length, count);
    assert.ok(!JSON.stringify(state).includes('draft-secret'));
    assert.ok(!JSON.stringify(records.map(r => r.slice(1))).includes('draft-secret'));
  } finally {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
  }
});
test('test diagnostics are actionable and never reflect upstream secrets', async () => {
  for (const [channel, error, pattern] of [
    ['discord', { providerStatus: 404, message: 'private-webhook' }, /not found/],
    ['telegram', { providerStatus: 400, message: 'bot-secret' }, /chat ID/],
    ['telegram', { providerStatus: 401 }, /rejected access/],
    ['discord', { providerStatus: 429 }, /rate limit/],
    ['email', { code: 'EAUTH', message: 'smtp-secret' }, /authentication/],
    ['email', { code: 'EENVELOPE' }, /sender or recipient/],
    ['email', { code: 'CERT_HAS_EXPIRED' }, /TLS/],
    ['discord', { cause: { code: 'ENOTFOUND' } }, /network/],
  ]) {
    const message = notificationTestError(channel, error);
    assert.match(message, pattern);
    assert.ok(!/private-webhook|bot-secret|smtp-secret/.test(message));
  }
  const state = {},
    notifier = createNotifier({
      env: samples.discord,
      persistence: { get: () => state, mutate: fn => fn(state) },
      send: async () => {
        throw Object.assign(Error('private-webhook'), { providerStatus: 404 });
      },
    });
  await assert.rejects(notifier.test('discord'), e => e.status === 502 && /not found/.test(e.message));
  assert.ok(!JSON.stringify(state).includes('private-webhook'));
});
