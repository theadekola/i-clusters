import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { buildInfo } from '../src/build-info.js';
import { apiPolicy } from '../src/api-policy.js';
test('settings report actual API runtime metadata and enforced policy without granting policy writes', async () => {
  process.env.JWT_SECRET ||= 'a'.repeat(64);
  process.env.JWT_REFRESH_SECRET ||= 'b'.repeat(64);
  const { createApp } = await import('../src/app.js');
  const app = createApp({
      authenticate: (req, res, next) => {
        req.user = { sub: 'viewer', role: 'viewer' };
        next();
      },
      monitor: { sample: async () => ({ services: [] }) },
    }),
    server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  const url = `http://127.0.0.1:${server.address().port}/api/settings`;
  try {
    const res = await fetch(url),
      data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.system.architecture, os.arch());
    assert.equal(data.system.operatingSystem, os.type());
    assert.equal(data.system.release, os.release());
    assert.ok(Math.abs(Date.now() - Date.parse(data.system.serverTime)) < 10000);
    for (const key of ['version', 'buildNumber', 'buildDate', 'revision', 'license'])
      assert.equal(data.system[key], buildInfo[key]);
    assert.deepEqual(data.policy, apiPolicy);
    assert.ok(Object.isFrozen(apiPolicy));
    const denied = await fetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        siteName: 'Forbidden',
        description: '',
        refresh: 30,
        policy: { requestsPerMinute: 99999 },
      }),
    });
    assert.equal(denied.status, 403);
  } finally {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
  }
});

test('security policy reports enforced limits without secrets and rejects anonymous or unauthorized audit access', async () => {
  process.env.JWT_SECRET ||= 'a'.repeat(64);
  process.env.JWT_REFRESH_SECRET ||= 'b'.repeat(64);
  const { createApp } = await import('../src/app.js');
  const app = createApp({
      authenticate: (req, res, next) => {
        if (!req.headers.authorization) return res.status(401).json({ error: 'Authentication required' });
        req.user = { sub: 'viewer', role: 'viewer' };
        next();
      },
      monitor: { sample: async () => ({ services: [] }) },
    }),
    server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  const url = `http://127.0.0.1:${server.address().port}/api`;
  try {
    assert.equal((await fetch(url + '/security')).status, 401);
    const response = await fetch(url + '/security', { headers: { Authorization: 'Bearer test' } }),
      data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.loginRequests, apiPolicy.loginRequests);
    assert.equal(data.loginWindowMs, apiPolicy.loginWindowMs);
    assert.equal(data.accessTokenLifetime, process.env.JWT_EXPIRES_IN || '15m');
    assert.equal(data.refreshTokenLifetime, process.env.JWT_REFRESH_EXPIRES_IN || '7d');
    assert.deepEqual(data.password, { minimumCharacters: 12, maximumBytes: 72, complexityRequired: false });
    assert.equal(data.twoFactor, true);
    assert.equal(data.sessionManagement, true);
    assert.equal(data.authenticationRequired, true);
    assert.ok(!JSON.stringify(data).includes(process.env.JWT_SECRET));
    assert.equal((await fetch(url + '/audit', { headers: { Authorization: 'Bearer test' } })).status, 403);
    assert.equal(
      (
        await fetch(url + '/security', {
          method: 'PUT',
          headers: { Authorization: 'Bearer test', 'Content-Type': 'application/json' },
          body: '{"authenticationRequired":false}',
        })
      ).status,
      404,
    );
  } finally {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
  }
});
