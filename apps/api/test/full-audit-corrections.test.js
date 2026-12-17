import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.JWT_SECRET = 'a'.repeat(64);
process.env.JWT_REFRESH_SECRET = 'b'.repeat(64);
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'full-audit-fix-'));
const { pool } = await import('../src/db.js');
const { auth, requireRole } = await import('../src/security.js');
const { default: jwt } = await import('jsonwebtoken');
const { createApp } = await import('../src/app.js');
const { createPairing, pairNode } = await import('../src/node-agents.js');
const identity = (req, res, next) => {
  req.user = { sub: 'fixture', role: 'owner' };
  next();
};
async function serverFor(db) {
  const app = createApp({
    authenticate: identity,
    authorize: requireRole,
    audit: async () => {},
    monitor: { sample: async () => ({}), invalidate: () => {} },
    db,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  return { url: `http://127.0.0.1:${server.address().port}/api`, close: () => new Promise(r => server.close(r)) };
}
test('account lookup outages return 503 without mislabelling valid access tokens', async () => {
  const original = pool.query;
  pool.query = async () => {
    throw Error('offline');
  };
  let status;
  try {
    const res = {
      status(code) {
        status = code;
        return this;
      },
      json(body) {
        return body;
      },
    };
    await auth(
      { headers: { authorization: 'Bearer ' + jwt.sign({ sub: 'fixture' }, process.env.JWT_SECRET) } },
      res,
      () => assert.fail(),
    );
    assert.equal(status, 503);
    await auth({ headers: { authorization: 'Bearer invalid' } }, res, () => assert.fail());
    assert.equal(status, 401);
  } finally {
    pool.query = original;
  }
});
test('refresh database outages return 503 and do not tell clients to discard credentials', async () => {
  const original = pool.query;
  pool.query = async () => {
    throw Error('offline');
  };
  const server = await serverFor({ query: async () => ({ rows: [] }) });
  try {
    const response = await fetch(server.url + '/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        refreshToken: jwt.sign({ sub: 'fixture', typ: 'refresh' }, process.env.JWT_REFRESH_SECRET),
      }),
    });
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /temporarily unavailable/);
  } finally {
    pool.query = original;
    await server.close();
  }
});
test('user creation rejects invalid email and passwords over 72 bytes before hashing or insertion', async () => {
  let inserts = 0;
  const server = await serverFor({
    query: async (sql, args) => {
      inserts++;
      return { rows: [{ id: 'created', email: args[0] }] };
    },
  });
  const post = body =>
    fetch(server.url + '/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Fixture',
        role: 'viewer',
        email: 'fixture@test.local',
        password: 'valid-password-fixture',
        ...body,
      }),
    });
  try {
    for (const body of [
      { email: 'bad' },
      { email: 'bad@host' },
      { password: 'x'.repeat(73) },
      { password: '\u00e9'.repeat(37) },
    ])
      assert.equal((await post(body)).status, 400);
    assert.equal(inserts, 0);
    assert.equal((await post({ password: 'x'.repeat(72) })).status, 200);
    assert.equal(inserts, 1);
  } finally {
    await server.close();
  }
});
test('authenticated agents have independent poll budgets and cannot bypass limits with invalid credentials', async () => {
  const server = await serverFor({ query: async () => ({ rows: [] }) });
  const one = pairNode(createPairing().code, 'fixture-one'),
    two = pairNode(createPairing().code, 'fixture-two');
  const poll = token =>
    fetch(server.url + '/node-agent/poll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ hosts: [], version: 3 }),
    });
  try {
    for (let offset = 0; offset < 600; offset += 50)
      await Promise.all(Array.from({ length: 50 }, () => fetch(server.url + '/health')));
    assert.equal((await poll(one.token)).status, 200);
    assert.equal((await poll('invalid')).status, 429);
    for (let offset = 0; offset < 119; offset += 20)
      await Promise.all(Array.from({ length: Math.min(20, 119 - offset) }, () => poll(one.token)));
    assert.equal((await poll(one.token)).status, 429);
    assert.equal((await poll(two.token)).status, 200);
  } finally {
    await server.close();
    fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
  }
});
