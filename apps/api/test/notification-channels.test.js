import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createConfigurationStore, validateConfiguration } from '../src/runtime-configuration.js';
import { notificationIds, filterKey } from '../src/notification-channels.js';
import { sendNotification, createNotifier, defaultNotificationPreferences } from '../src/notifications.js';
import { notificationMessage, emailCard } from '../src/notification-message.js';
const env = {
  DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/123/private-hook',
  TELEGRAM_BOT_TOKEN: '123:private-token',
  TELEGRAM_CHAT_ID: '-456',
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_USER: '',
  SMTP_PASSWORD: '',
  NOTIFICATION_EMAIL_FROM: 'from@example.test',
  NOTIFICATION_EMAIL_TO: 'to@example.test',
  SLACK_WEBHOOK_URL: 'https://hooks.slack.com/services/T123/B123/private-token',
  TEAMS_WEBHOOK_URL:
    'https://prod-01.westeurope.logic.azure.com/workflows/fixture/triggers/manual/paths/invoke?sig=private-secret',
  PUSHOVER_APP_TOKEN: 'A'.repeat(30),
  PUSHOVER_USER_KEY: 'B'.repeat(30),
  GOTIFY_URL: 'https://gotify.example.test',
  GOTIFY_APP_TOKEN: 'private-gotify',
  WEBHOOK_URL: 'https://receiver.example.test/notification?key=private-secret',
  WEBHOOK_BEARER_TOKEN: 'private-bearer',
  IFTTT_EVENT: 'iclusters_alert',
  IFTTT_WEBHOOK_KEY: 'private-key',
};
test('all nine channel schemas encrypt credentials and persist exact event preferences', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'notification-channels-'));
  try {
    const store = createConfigurationStore(directory, () => 'a'.repeat(64));
    for (const id of notificationIds) {
      const config = validateConfiguration(id, {}, env);
      config[filterKey(id)] = 'resolved';
      const result = store.save(id, config, {});
      assert.ok(result.fields.some(f => f.key === filterKey(id) && f.value === 'resolved'));
      assert.ok(!JSON.stringify(result).includes('private-'));
      assert.ok(!fs.readFileSync(path.join(directory, id + '.json'), 'utf8').includes('private-'));
      assert.equal(
        createConfigurationStore(directory, () => 'a'.repeat(64)).resolve(id, {})[filterKey(id)],
        'resolved',
      );
    }
    for (const [id, change] of [
      ['slack', { SLACK_WEBHOOK_URL: 'https://hooks.slack.com.evil.test/services/a/b/c' }],
      ['teams', { TEAMS_WEBHOOK_URL: 'https://evil.test/teams' }],
      ['gotify', { GOTIFY_URL: 'http://internal' }],
      ['webhook', { WEBHOOK_URL: 'https://user:password@internal' }],
      ['ifttt', { IFTTT_EVENT: '../other' }],
      ['pushover', { PUSHOVER_APP_TOKEN: 'short' }],
      ['discord', { DISCORD_NOTIFICATION_FILTER: 'bad' }],
    ])
      assert.throws(() => validateConfiguration(id, change, env), { status: 400 });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
test('new adapters use provider-specific payloads and reject unsuccessful acknowledgments', async () => {
  const n = notificationMessage({
      title: 'CPU high',
      source: 'Docker / Media',
      details: '95%',
      severity: 'critical',
      triggered: '2026-10-16T20:00:00Z',
    }),
    requests = [];
  const fetcher = async (url, init) => {
    requests.push({ url: new URL(url), init, body: JSON.parse(init.body) });
    return { ok: true, text: async () => 'ok', json: async () => ({ status: 1 }) };
  };
  for (const id of notificationIds.slice(3)) await sendNotification(id, 'fixture', { env, notification: n, fetcher });
  const [slack, teams, push, gotify, webhook, ifttt] = requests;
  assert.equal(slack.body.attachments[0].blocks[0].type, 'header');
  assert.equal(teams.body.attachments[0].content.type, 'AdaptiveCard');
  assert.equal(push.body.token, env.PUSHOVER_APP_TOKEN);
  assert.equal(push.body.priority, 1);
  assert.equal(gotify.init.headers['X-Gotify-Key'], env.GOTIFY_APP_TOKEN);
  assert.equal(gotify.url.pathname, '/message');
  assert.equal(webhook.init.headers.Authorization, 'Bearer private-bearer');
  assert.equal(webhook.body.event, 'active');
  assert.equal(ifttt.url.hostname, 'maker.ifttt.com');
  assert.match(ifttt.body.value1, /CPU high/);
  for (const request of requests) assert.equal(request.init.redirect, 'error');
  await assert.rejects(
    sendNotification('pushover', 'test', {
      env,
      fetcher: async () => ({ ok: true, json: async () => ({ status: 0 }) }),
    }),
  );
  await assert.rejects(
    sendNotification('slack', 'test', {
      env,
      fetcher: async () => ({ ok: true, text: async () => 'invalid_payload' }),
    }),
  );
});
test('Discord and email represent one clearly identified condition per coloured card without mentions or HTML injection', async () => {
  const n = notificationMessage(
    {
      title: 'Connection failed',
      source: '<script>@everyone</script>',
      details: 'Host offline',
      severity: 'critical',
      resolvedAt: '2026-10-16T20:00:00Z',
    },
    'resolved',
  );
  let body;
  await sendNotification('discord', 'fixture', {
    env,
    notification: n,
    fetcher: async (u, o) => {
      body = JSON.parse(o.body);
      return { ok: true };
    },
  });
  assert.equal(body.embeds.length, 1);
  assert.equal(body.embeds[0].color, 0x22c55e);
  assert.match(body.embeds[0].title, /Resolved/);
  assert.match(body.embeds[0].description, /Previous condition/);
  assert.deepEqual(body.allowed_mentions, { parse: [] });
  assert.equal(body.embeds[0].timestamp, '2026-10-16T20:00:00.000Z');
  assert.ok(!body.content);
  assert.ok(!emailCard(n).includes('<script>'));
  assert.match(emailCard(n), /&lt;script&gt;/);
});
test('per-channel severity and recovery selectors filter queue creation and retries without combining alerts', async () => {
  const state = {
      notificationPreferences: {
        ...defaultNotificationPreferences(),
        channels: { ...defaultNotificationPreferences().channels, slack: true },
      },
    },
    calls = [],
    runtime = { ...env };
  for (const id of notificationIds)
    if (!['discord', 'slack'].includes(id))
      for (const key of Object.keys(runtime))
        if (key.startsWith(id === 'email' ? 'SMTP_' : id.toUpperCase() + '_')) delete runtime[key];
  runtime.DISCORD_NOTIFICATION_FILTER = 'critical';
  runtime.SLACK_NOTIFICATION_FILTER = 'resolved';
  const n = createNotifier({
      env: () => runtime,
      persistence: { get: () => state, mutate: fn => fn(state) },
      send: async (c, text, options) => calls.push({ c, text, n: options.notification }),
    }),
    now = new Date().toISOString(),
    alerts = ['critical', 'warning', 'info', 'unknown'].map(severity => ({
      id: severity,
      title: severity + ' condition',
      severity,
      status: 'active',
      source: 'Docker host',
      details: 'one condition',
      triggered: now,
    }));
  await n.deliver(alerts);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].c, 'discord');
  assert.equal(calls[0].n.severity, 'critical');
  alerts[0].status = 'resolved';
  alerts[0].resolvedAt = now;
  await n.deliver(alerts);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].c, 'slack');
  assert.equal(calls[1].n.event, 'resolved');
  await n.deliver(alerts);
  assert.equal(calls.length, 2);
  runtime.DISCORD_NOTIFICATION_FILTER = 'all';
  await n.deliver(alerts);
  assert.equal(calls.filter(c => c.c === 'discord').length, 5);
  assert.ok(calls.every(c => c.n.title && !c.text.includes('warning condition\ninfo condition')));
});

test('multiple delivery types survive encrypted storage and reject invalid or empty selections', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'notification-multi-'));
  try {
    for (const id of notificationIds) {
      const store = createConfigurationStore(directory, () => 'a'.repeat(64)),
        key = filterKey(id);
      store.save(id, { ...validateConfiguration(id, {}, env), [key]: 'resolved,critical,warning' }, {});
      assert.equal(
        createConfigurationStore(directory, () => 'a'.repeat(64)).resolve(id, {})[key],
        'critical,warning,resolved',
      );
      for (const value of ['', 'all,critical', 'critical,critical', 'warning,bad'])
        assert.throws(() => validateConfiguration(id, { [key]: value }, env), { status: 400 });
      assert.equal(validateConfiguration(id, { [key]: 'warning' }, env)[key], 'warning');
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
test('combined filters deliver both selected severities and recoveries, including retry filtering', async () => {
  const runtime = { ...env, DISCORD_NOTIFICATION_FILTER: 'critical,warning,resolved' },
    state = { notificationPreferences: defaultNotificationPreferences() },
    calls = [];
  let fail = true;
  const n = createNotifier({
      env: () => runtime,
      persistence: { get: () => state, mutate: fn => fn(state) },
      send: async (c, t, o) => {
        if (c === 'discord') {
          if (fail) throw Error('offline');
          calls.push(o.notification);
        }
      },
    }),
    now = new Date().toISOString(),
    alerts = ['critical', 'warning', 'info', 'unknown'].map(severity => ({
      id: severity,
      title: severity,
      severity,
      status: 'active',
      triggered: now,
    }));
  await n.deliver(alerts);
  fail = false;
  runtime.DISCORD_NOTIFICATION_FILTER = 'critical,resolved';
  for (const item of state.notificationQueue || []) item.nextAttempt = 0;
  await n.deliver(alerts);
  assert.equal(calls.length, 1);
  assert.ok(calls.every(c => c.severity === 'critical'));
  alerts[0].status = 'resolved';
  alerts[0].resolvedAt = now;
  await n.deliver(alerts);
  assert.ok(calls.some(c => c.event === 'resolved'));
  assert.ok(!calls.some(c => c.severity === 'info' || c.severity === 'unknown'));
});
test('every channel uses distinct colour or marker formatting for every event category', async () => {
  for (const [severity, event, color, marker, teamsColor] of [
    ['critical', 'active', '#ef4444', '🔴', 'Attention'],
    ['warning', 'active', '#f59e0b', '🟠', 'Warning'],
    ['info', 'active', '#3b82f6', '🔵', 'Accent'],
    ['unknown', 'active', '#94a3b8', '⚪', 'Default'],
    ['critical', 'resolved', '#22c55e', '🟢', 'Good'],
  ]) {
    const n = notificationMessage(
      {
        title: 'Condition',
        source: 'Host <unsafe>',
        details: 'Details',
        severity,
        triggered: '2026-10-16T20:00:00Z',
        resolvedAt: '2026-10-16T20:01:00Z',
      },
      event,
    );
    for (const id of notificationIds) {
      let body, mail;
      await sendNotification(id, 'old text', {
        env,
        notification: n,
        fetcher: async (u, o) => {
          body = JSON.parse(o.body);
          return { ok: true, text: async () => 'ok', json: async () => ({ ok: true, status: 1 }) };
        },
        transport: () => ({
          sendMail: async m => {
            mail = m;
            return { rejected: [] };
          },
        }),
      });
      if (id === 'discord') assert.equal(body.embeds[0].color, parseInt(color.slice(1), 16));
      if (id === 'slack') {
        assert.equal(body.attachments.length, 1);
        assert.equal(body.attachments[0].color, color);
        assert.ok(body.attachments[0].blocks[0].text.text.startsWith(marker));
      }
      if (id === 'teams') assert.equal(body.attachments[0].content.body[0].color, teamsColor);
      if (id === 'email') {
        assert.ok(mail.html.includes(color));
        assert.ok(mail.text.startsWith(marker));
        assert.ok(!mail.html.includes('<unsafe>'));
      }
      if (id === 'telegram') assert.ok(body.text.startsWith(marker));
      if (id === 'pushover' || id === 'gotify') assert.ok(body.title.startsWith(marker));
      if (id === 'webhook') {
        assert.equal(body.card.color, color);
        assert.equal(body.card.marker, marker);
        assert.ok(body.message.startsWith(marker));
      }
      if (id === 'ifttt') assert.ok(body.value1.startsWith(marker));
    }
  }
});

test('new connection recoveries reach all nine enabled channels despite severity and recovery filters', async () => {
  let now = Date.parse('2026-10-17T01:00:00Z');
  const calls = [],
    runtime = { ...env },
    state = {
      notificationPreferences: {
        ...defaultNotificationPreferences(),
        minimumSeverity: 'critical',
        notifyResolved: false,
        channels: Object.fromEntries(notificationIds.map(id => [id, true])),
      },
    };
  for (const id of notificationIds) runtime[filterKey(id)] = 'critical';
  const notifier = createNotifier({
    env: runtime,
    now: () => now,
    persistence: { get: () => state, mutate: fn => fn(state) },
    send: async (c, t, o) => calls.push({ channel: c, message: o.notification, text: t }),
  });
  const alert = {
    id: 'connection',
    key: 'connection:docker:a:node-agent',
    title: 'Connection failed',
    source: 'Docker node01 / Node agent',
    details: 'Connector offline',
    severity: 'warning',
    status: 'active',
    triggered: new Date(now).toISOString(),
  };
  await notifier.deliver([alert]);
  assert.equal(calls.length, 0);
  now += 1000;
  alert.status = 'resolved';
  alert.resolvedAt = new Date(now).toISOString();
  await notifier.deliver([alert]);
  await notifier.deliver([alert]);
  assert.deepEqual(calls.map(c => c.channel).sort(), [...notificationIds].sort());
  for (const c of calls) {
    assert.equal(c.message.event, 'resolved');
    assert.equal(c.message.color, 0x22c55e);
    assert.match(c.message.title, /Connection restored: Docker node01/);
    assert.match(c.text, /Connector offline/);
    assert.equal(c.message.time, alert.resolvedAt);
  }
  assert.equal(notifier.status().history.filter(r => r.event === 'resolved' && r.sentAt).length, 9);
});
test('connection recovery retries survive restart and respect disabled channels and master pause', async () => {
  let now = Date.parse('2026-10-17T01:00:00Z'),
    fail = true;
  const calls = [],
    state = {
      notificationPreferences: {
        ...defaultNotificationPreferences(),
        notifyResolved: false,
        channels: { discord: true, telegram: false, email: false },
      },
    },
    runtime = { ...env, DISCORD_NOTIFICATION_FILTER: 'critical' },
    options = {
      env: runtime,
      now: () => now,
      persistence: { get: () => state, mutate: fn => fn(state) },
      send: async c => {
        calls.push(c);
        if (fail) throw Error('private token');
      },
    };
  let notifier = createNotifier(options);
  const alert = {
    id: 'connection',
    key: 'connection:proxmox',
    title: 'Connection failed',
    source: 'Proxmox',
    severity: 'warning',
    status: 'resolved',
    triggered: new Date(now - 1000).toISOString(),
    resolvedAt: new Date(now).toISOString(),
  };
  await notifier.deliver([alert]);
  assert.deepEqual(calls, ['discord']);
  assert.equal(notifier.status().pending, 1);
  assert.ok(!JSON.stringify(notifier.status()).includes('private token'));
  now += 30000;
  notifier = createNotifier(options);
  fail = false;
  state.notificationPreferences.enabled = false;
  await notifier.deliver([alert]);
  assert.equal(calls.length, 1);
  state.notificationPreferences.enabled = true;
  state.notificationPreferences.channels.discord = false;
  await notifier.deliver([alert]);
  assert.equal(calls.length, 1);
  state.notificationPreferences.channels.discord = true;
  await notifier.deliver([{ id: alert.id, status: 'resolved', resolvedAt: alert.resolvedAt }]);
  assert.deepEqual(calls, ['discord', 'discord']);
  assert.equal(notifier.status().pending, 0);
  await notifier.deliver([alert]);
  assert.equal(calls.length, 2);
});
test('upgrading does not bypass filters for historical recoveries or change metric recovery choices', async () => {
  const now = Date.parse('2026-10-17T01:00:00Z'),
    calls = [],
    state = { notificationPreferences: { ...defaultNotificationPreferences(), notifyResolved: false } },
    options = {
      env: { DISCORD_WEBHOOK_URL: env.DISCORD_WEBHOOK_URL, DISCORD_NOTIFICATION_FILTER: 'critical' },
      now: () => now,
      persistence: { get: () => state, mutate: fn => fn(state) },
      send: async c => calls.push(c),
    };
  const notifier = createNotifier(options),
    base = { status: 'resolved', severity: 'warning', resolvedAt: new Date(now - 60000).toISOString() };
  await notifier.deliver([
    { ...base, id: 'old', key: 'connection:proxmox' },
    { ...base, id: 'metric', key: 'rule:cpu', resolvedAt: new Date(now).toISOString() },
  ]);
  assert.deepEqual(calls, []);
  state.notificationPreferences.notifyResolved = true;
  await notifier.deliver([{ ...base, id: 'metric', key: 'rule:cpu', resolvedAt: new Date(now).toISOString() }]);
  assert.deepEqual(calls, []);
});
