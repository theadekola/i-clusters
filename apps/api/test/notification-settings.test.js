import { scheduleDefaults } from '../src/notification-schedule.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
test('notification preferences are owner-only, validated, persisted and separate from general settings', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'iclusters-notification-settings-'));
  process.env.DATA_DIR = directory;
  process.env.JWT_SECRET = 'a'.repeat(64);
  process.env.JWT_REFRESH_SECRET = 'b'.repeat(64);
  const { createApp } = await import('../src/app.js');
  const server = createApp({
    authenticate: (req, res, next) => {
      if (!req.headers.authorization) return res.status(401).json({ error: 'Authentication required' });
      req.user = { sub: 'test', role: req.headers['x-test-role'] || 'viewer' };
      next();
    },
    audit: async () => {},
    monitor: { invalidate: () => {}, sample: async () => ({ services: [] }) },
  }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api`,
    headers = { 'Content-Type': 'application/json', Authorization: 'Bearer test', 'X-Test-Role': 'owner' },
    preferences = {
      enabled: false,
      channels: { discord: false, telegram: true, email: true },
      minimumSeverity: 'critical',
      notifyResolved: false,
    };
  try {
    assert.equal((await fetch(base + '/notifications')).status, 401);
    for (const role of ['viewer', 'auditor', 'operator', 'admin']) {
      const h = { ...headers, 'X-Test-Role': role };
      assert.equal((await fetch(base + '/notifications', { headers: h })).status, 403);
      assert.equal(
        (
          await fetch(base + '/notifications/preferences', {
            method: 'PUT',
            headers: h,
            body: JSON.stringify(preferences),
          })
        ).status,
        403,
      );
    }
    assert.equal(
      (
        await fetch(base + '/notifications/preferences', {
          method: 'PUT',
          headers,
          body: JSON.stringify({ ...preferences, minimumSeverity: 'wrong' }),
        })
      ).status,
      400,
    );
    assert.equal(
      (await fetch(base + '/notifications/preferences', { method: 'PUT', headers, body: JSON.stringify(preferences) }))
        .status,
      200,
    );
    const status = await (await fetch(base + '/notifications', { headers })).json();
    assert.deepEqual(status.preferences, {
      ...scheduleDefaults,
      ...preferences,
      notifyDockerUpdates: true,
      channels: {
        ...preferences.channels,
        slack: false,
        teams: false,
        pushover: false,
        gotify: false,
        webhook: false,
        ifttt: false,
      },
    });
    const saved = JSON.parse(fs.readFileSync(path.join(directory, 'live-state.json'), 'utf8'));
    assert.deepEqual(saved.notificationPreferences, preferences);
    assert.equal(saved.settings.refresh, 30);
    const timed = {
      ...preferences,
      deliveryMode: 'digest',
      quietHoursEnabled: true,
      quietStart: '23:15',
      quietEnd: '06:30',
      digestMinutes: 30,
      repeatMinutes: 240,
    };
    for (const body of [timed, preferences])
      assert.equal(
        (await fetch(base + '/notifications/preferences', { method: 'PUT', headers, body: JSON.stringify(body) }))
          .status,
        200,
      );
    const reloaded = JSON.parse(fs.readFileSync(path.join(directory, 'live-state.json'), 'utf8'));
    assert.deepEqual(reloaded.notificationPreferences, timed);
    assert.ok(!JSON.stringify(status).includes('JWT_SECRET'));
  } finally {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
