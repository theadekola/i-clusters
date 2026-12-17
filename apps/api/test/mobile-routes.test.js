import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.JWT_SECRET = 'a'.repeat(64);
process.env.JWT_REFRESH_SECRET = 'b'.repeat(64);
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'iclusters-mobile-routes-'));
process.env.DATA_DIR = data;
const { createApp } = await import('../src/app.js');
const calls = [];
const service = {
  configure: async (user, input) => {
    calls.push({ user, input });
    return { enabled: true };
  },
  list: user => [{ id: 'fixture', role: user.role }],
  revoke: (user, id) => {
    calls.push({ id, user });
    return { enabled: false };
  },
};
const app = createApp({
  profiles: null,
  mobilePushService: service,
  authenticate: (req, res, next) => {
    if (!req.headers.authorization) return res.sendStatus(401);
    req.user = { sub: 'fixture', sid: 'session', role: 'viewer' };
    next();
  },
  audit: async () => {},
  activity: { capture() {} },
  db: { query: async () => ({ rows: [] }) },
});
app.set('trust proxy', 1);
const server = app.listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const call = (route, { method = 'GET', secure = true, auth = true, body } = {}) =>
  fetch('http://127.0.0.1:' + server.address().port + '/api' + route, {
    method,
    headers: {
      ...(secure ? { 'X-Forwarded-Proto': 'https' } : {}),
      ...(auth ? { Authorization: 'Bearer fixture' } : {}),
      'Content-Type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
try {
  await test('public discovery is HTTPS-only and exposes only the product protocol and version', async () => {
    assert.equal((await call('/mobile/discovery', { secure: false, auth: false })).status, 403);
    const r = await call('/mobile/discovery', { auth: false });
    assert.equal(r.status, 200);
    const v = await r.json();
    assert.equal(v.product, 'i-clusters');
    assert.equal(v.mobileProtocol, 1);
    assert.deepEqual(Object.keys(v).sort(), ['mobileProtocol', 'product', 'version']);
  });
  await test('push routes require TLS and authentication and reach the injected service', async () => {
    assert.equal((await call('/mobile/push', { method: 'POST', auth: false, body: {} })).status, 401);
    assert.equal((await call('/mobile/push', { method: 'POST', secure: false, body: {} })).status, 403);
    assert.equal(calls.length, 0);
    const r = await call('/mobile/push', { method: 'POST', body: { action: 'enable' } });
    assert.equal(r.status, 200);
    assert.equal(calls[0].user.sid, 'session');
    assert.equal((await call('/mobile/push/devices')).status, 200);
    assert.equal((await call('/mobile/push/devices/fixture', { method: 'DELETE' })).status, 200);
  });
} finally {
  await new Promise(r => server.close(r));
  fs.rmSync(data, { recursive: true, force: true });
}
