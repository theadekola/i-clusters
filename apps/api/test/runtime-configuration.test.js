import { createClusterStore } from '../src/cluster-config.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const runtimeDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'iclusters-runtime-config-'));
process.env.DATA_DIR = runtimeDirectory;
process.env.JWT_SECRET = 'a'.repeat(64);
process.env.JWT_REFRESH_SECRET = 'b'.repeat(64);
const { createConfigurationStore, validateConfiguration, configurationStore } =
  await import('../src/runtime-configuration.js');
const { createNotifier } = await import('../src/notifications.js');
test.after(() => fs.rmSync(runtimeDirectory, { recursive: true, force: true }));
const secret = () => 'a'.repeat(64),
  discord = { DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/123/private-token' };
test('runtime configuration encrypts secrets, masks reads, survives restart, preserves blank secrets and disconnects legacy settings', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iclusters-config-'));
  try {
    const store = createConfigurationStore(dir, secret),
      result = store.save('discord', discord);
    assert.equal(result.source, 'saved');
    assert.equal(result.fields[0].value, '');
    assert.equal(result.fields[0].hasValue, true);
    const raw = fs.readFileSync(path.join(dir, 'discord.json'), 'utf8');
    assert.ok(!raw.includes('private-token'));
    assert.equal(fs.statSync(path.join(dir, 'discord.json')).mode & 0o777, 0o600);
    const restarted = createConfigurationStore(dir, secret);
    restarted.save('discord', { DISCORD_WEBHOOK_URL: '' });
    assert.equal(restarted.resolve('discord').DISCORD_WEBHOOK_URL, discord.DISCORD_WEBHOOK_URL);
    restarted.disable('discord');
    assert.equal(restarted.environment(discord).DISCORD_WEBHOOK_URL, '');
    assert.equal(restarted.publicConfig('discord').disabled, true);
    assert.throws(() => createConfigurationStore(dir, () => 'b'.repeat(64)).resolve('discord'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test('configuration validates service boundaries and input without reflecting secrets', () => {
  for (const [id, input] of [
    ['../../secret', {}],
    ['discord', { DISCORD_WEBHOOK_URL: 'http://127.0.0.1/private' }],
    ['telegram', { TELEGRAM_BOT_TOKEN: 'bad\nsecret', TELEGRAM_CHAT_ID: '1' }],
    ['truenas', { TRUENAS_URL: 'https://user:secret@nas/', TRUENAS_API_KEY: 'key', TRUENAS_API_MODE: 'current' }],
    [
      'email',
      {
        SMTP_HOST: 'smtp',
        SMTP_PORT: '70000',
        SMTP_USER: '',
        SMTP_PASSWORD: '',
        NOTIFICATION_EMAIL_FROM: 'from@example.com',
        NOTIFICATION_EMAIL_TO: 'to@example.com',
      },
    ],
    ['discord', { ...discord, OTHER: 'secret' }],
  ]) {
    assert.throws(
      () => validateConfiguration(id, input),
      e => e.status === 400 && !e.message.includes('private-token'),
    );
  }
  assert.throws(
    () =>
      validateConfiguration('truenas', {
        TRUENAS_URL: 'https://nas',
        TRUENAS_API_KEY: 'key',
        TRUENAS_API_MODE: 'current',
        TRUENAS_CA_PEM: '-----BEGIN PRIVATE KEY-----secret',
      }),
    /private key/,
  );
});
test('SMTP credentials may be retained or explicitly cleared and TLS configuration remains valid', () => {
  const saved = validateConfiguration('email', {
    SMTP_HOST: 'smtp.example.com',
    SMTP_PORT: '587',
    SMTP_USER: 'user',
    SMTP_PASSWORD: 'private',
    NOTIFICATION_EMAIL_FROM: 'from@example.com',
    NOTIFICATION_EMAIL_TO: 'to@example.com',
  });
  assert.equal(validateConfiguration('email', { SMTP_PORT: '465' }, saved).SMTP_PASSWORD, 'private');
  assert.equal(validateConfiguration('email', { SMTP_USER: '', SMTP_PASSWORD: null }, saved).SMTP_PASSWORD, '');
  assert.throws(() => validateConfiguration('email', { SMTP_USER: '', SMTP_PASSWORD: '' }, saved), /both/);
});
test('notifier observes runtime changes without a restart or leaking credentials in status', async () => {
  let env = {},
    calls = [];
  const state = {};
  const n = createNotifier({
    env: () => env,
    persistence: { get: () => state, mutate: fn => fn(state) },
    send: async (c, text, options) => calls.push(options.env),
  });
  assert.deepEqual(n.status().channels, []);
  env = discord;
  assert.deepEqual(n.status().channels, ['discord']);
  await n.test('discord');
  assert.equal(calls[0].DISCORD_WEBHOOK_URL, discord.DISCORD_WEBHOOK_URL);
  assert.ok(!JSON.stringify(n.status()).includes('private-token'));
  env = {};
  assert.deepEqual(n.status().channels, []);
  await assert.rejects(n.test('discord'), /not configured/);
});
test('configuration API is owner-only, persists sanitized data and audits without secret values', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iclusters-config-route-'));
  process.env.JWT_SECRET = 'a'.repeat(64);
  process.env.JWT_REFRESH_SECRET = 'b'.repeat(64);
  const { createApp } = await import('../src/app.js');
  const records = [],
    configuration = createConfigurationStore(dir, secret),
    server = createApp({
      configuration,
      authenticate: (req, res, next) => {
        if (!req.headers.authorization) return res.sendStatus(401);
        req.user = { sub: 'test', role: req.headers['x-test-role'] || 'viewer' };
        next();
      },
      audit: async (...args) => records.push(args),
      monitor: { invalidate: () => {}, sample: async () => ({ services: [] }) },
    }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api/configuration/discord`,
    headers = { Authorization: 'Bearer test', 'Content-Type': 'application/json', 'X-Test-Role': 'owner' };
  try {
    assert.equal((await fetch(base)).status, 401);
    for (const role of ['viewer', 'operator', 'auditor', 'admin'])
      for (const method of ['GET', 'PUT', 'DELETE'])
        assert.equal(
          (
            await fetch(base, {
              method,
              headers: { ...headers, 'X-Test-Role': role },
              ...(method === 'PUT' ? { body: JSON.stringify(discord) } : {}),
            })
          ).status,
          403,
        );
    const saved = await fetch(base, { method: 'PUT', headers, body: JSON.stringify(discord) });
    assert.equal(saved.status, 200);
    assert.ok(!JSON.stringify(await saved.json()).includes('private-token'));
    const read = await fetch(base, { headers });
    assert.equal(read.headers.get('cache-control'), 'no-store');
    assert.ok(!JSON.stringify(await read.json()).includes('private-token'));
    assert.ok(!JSON.stringify(records.map(r => r.slice(1))).includes('private-token'));
    assert.equal((await fetch(base + '/test', { method: 'POST', headers, body: '{}' })).status, 400);
    assert.equal((await fetch(base, { method: 'DELETE', headers })).status, 200);
    assert.equal(configuration.publicConfig('discord').disabled, true);
  } finally {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('AI credentials apply immediately, remain encrypted and can be disconnected', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iclusters-ai-config-'));
  try {
    const store = createConfigurationStore(dir, secret);
    store.save('ai', { OPENAI_API_KEY: 'private-ai-key', OPENAI_MODEL: 'gpt-5-mini' });
    assert.equal(store.resolve('ai').OPENAI_API_KEY, 'private-ai-key');
    assert.ok(!JSON.stringify(store.publicConfig('ai')).includes('private-ai-key'));
    assert.ok(!fs.readFileSync(path.join(dir, 'ai.json'), 'utf8').includes('private-ai-key'));
    store.save('ai', { OPENAI_MODEL: 'new-model' });
    assert.equal(store.resolve('ai').OPENAI_API_KEY, 'private-ai-key');
    store.disable('ai');
    assert.deepEqual(store.resolve('ai'), {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test('TrueNAS accepts the historical jsonrpc alias and exposes the actual selectable current protocol', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iclusters-truenas-mode-'));
  try {
    const store = createConfigurationStore(dir, secret),
      env = { TRUENAS_URL: 'https://nas.example.com', TRUENAS_API_KEY: 'private-key', TRUENAS_API_MODE: 'jsonrpc' };
    assert.equal(store.resolve('truenas', env).TRUENAS_API_MODE, 'current');
    const fields = store.publicConfig('truenas', env).fields;
    assert.equal(fields.find(f => f.key === 'TRUENAS_API_MODE').value, 'current');
    assert.equal(validateConfiguration('truenas', {}, env).TRUENAS_API_MODE, 'current');
    assert.equal(
      validateConfiguration('truenas', { TRUENAS_URL: env.TRUENAS_URL, TRUENAS_API_KEY: 'key' }).TRUENAS_API_MODE,
      'current',
    );
    store.save('truenas', { TRUENAS_API_MODE: 'jsonrpc' }, env);
    assert.equal(store.resolve('truenas').TRUENAS_API_MODE, 'current');
    store.save('truenas', { TRUENAS_API_MODE: 'legacy' });
    assert.equal(store.resolve('truenas').TRUENAS_API_MODE, 'legacy');
    assert.throws(
      () => validateConfiguration('truenas', { ...env, TRUENAS_API_MODE: 'unsupported' }),
      /valid API protocol/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('TrueNAS defaults to no CA upload and preserves legacy CA verification choices', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iclusters-nas-cert-'));
  try {
    const store = createConfigurationStore(dir, secret),
      base = { TRUENAS_URL: 'https://nas.test', TRUENAS_API_KEY: 'secret' };
    assert.equal(validateConfiguration('truenas', base).TRUENAS_VERIFY_TLS, 'true');
    store.save('truenas', base, {});
    assert.equal(store.resolve('truenas', {}).TRUENAS_VERIFY_TLS, 'true');
    store.save('truenas', { TRUENAS_VERIFY_TLS: 'false' }, {});
    assert.equal(store.resolve('truenas', {}).TRUENAS_VERIFY_TLS, 'false');
    store.save('truenas', { TRUENAS_VERIFY_TLS: 'true' }, {});
    assert.equal(store.environment({}).TRUENAS_VERIFY_TLS, 'true');
    const { TRUENAS_VERIFY_TLS: ignored, ...legacy } = store.resolve('truenas', {});
    const encrypted = createClusterStore(path.join(dir, 'truenas.json'), secret, v => v);
    encrypted.save({ values: { ...legacy, TRUENAS_CA_PEM: 'legacy-ca' } });
    assert.equal(store.resolve('truenas', {}).TRUENAS_VERIFY_TLS, 'true');
    assert.equal(store.environment({}).TRUENAS_VERIFY_TLS, 'true');
    assert.throws(
      () => validateConfiguration('truenas', { ...base, TRUENAS_VERIFY_TLS: 'nope' }),
      /Verify server certificate/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
