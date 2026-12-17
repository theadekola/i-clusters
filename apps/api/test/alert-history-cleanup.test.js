import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'history-cleanup-'));
process.env.JWT_SECRET = 'a'.repeat(64);
process.env.JWT_REFRESH_SECRET = 'b'.repeat(64);
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHistoryCleanup } from '../src/alert-history-cleanup.js';
const range = { from: '2026-10-01T00:00:00.000Z', to: '2026-10-02T23:59:59.999Z' };
const records = () => [
  { id: 'start', status: 'resolved', triggered: range.from },
  { id: 'end', status: 'resolved', triggered: range.to },
  { id: 'active', status: 'active', triggered: range.from },
  { id: 'ack', status: 'acknowledged', triggered: range.from },
  { id: 'outside', status: 'resolved', triggered: '2026-10-03T00:00:00.000Z' },
  { id: 'invalid', status: 'resolved', triggered: 'bad' },
];
function fixture() {
  let state = { alerts: records() },
    time = Date.parse('2026-10-04T00:00:00Z');
  const persistence = {
    get: () => state,
    mutate: fn => {
      const next = structuredClone(state);
      fn(next);
      state = next;
    },
  };
  return { persistence, advance: () => (time += 60000), cleanup: () => createHistoryCleanup(persistence, () => time) };
}
test('history clear is inclusive, resolved-only, idempotent and validates dates before mutation', () => {
  const f = fixture(),
    c = f.cleanup();
  assert.equal(c.preview(range).count, 2);
  assert.equal(f.persistence.get().alerts.length, 6);
  for (const bad of [{}, { ...range, from: range.to, to: range.from }, { ...range, to: '2026-02-30T00:00:00.000Z' }])
    assert.throws(() => c.clear(bad), { status: 400 });
  assert.equal(c.clear(range).removed, 2);
  assert.deepEqual(
    f.persistence.get().alerts.map(a => a.id),
    ['active', 'ack', 'outside', 'invalid'],
  );
  assert.equal(c.clear(range).removed, 0);
});
test('scheduled cleanup survives recreation, runs once when due, preserves new active records and supports cancellation', () => {
  const f = fixture(),
    c = f.cleanup(),
    job = c.schedule({ ...range, runAt: '2026-10-04T00:01:00Z' }, { sub: 'admin' });
  assert.deepEqual(c.runDue(), []);
  f.advance();
  const restarted = f.cleanup();
  assert.equal(restarted.runDue()[0].removed, 2);
  assert.deepEqual(restarted.runDue(), []);
  assert.equal(restarted.list()[0].status, 'completed');
  assert.equal(restarted.list()[0].createdBy, 'admin');
  const next = restarted.schedule({ ...range, runAt: '2026-10-04T00:02:00Z' }, { sub: 'admin' });
  restarted.cancel(next.id);
  f.advance();
  assert.deepEqual(restarted.runDue(), []);
  assert.throws(() => restarted.cancel(job.id), { status: 404 });
  assert.throws(() => restarted.schedule({ ...range, runAt: '2026-10-01T00:00:00Z' }, { sub: 'admin' }), {
    status: 400,
  });
});
test('cleanup permission and destructive confirmation are enforced by API', async () => {
  const { createApp } = await import('../src/app.js'),
    { requireRole } = await import('../src/security.js');
  const app = createApp({
      authenticate: (req, res, next) => {
        req.user = { sub: 'fixture', role: req.headers['x-role'] || 'viewer' };
        next();
      },
      authorize: requireRole,
      audit: async () => {},
      monitor: { sample: async () => ({}), invalidate: () => {} },
      db: { query: async () => ({ rows: [] }) },
    }),
    server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api/alerts/history`;
  try {
    for (const role of ['viewer', 'operator', 'auditor'])
      for (const path of ['/preview', '/clear', '/cleanups'])
        assert.equal(
          (
            await fetch(base + path, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-role': role },
              body: JSON.stringify(range),
            })
          ).status,
          403,
        );
    const response = await fetch(base + '/clear', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-role': 'admin' },
      body: JSON.stringify(range),
    });
    assert.equal(response.status, 409);
    assert.ok((await response.json()).confirmationPhrase);
    assert.equal(
      (
        await fetch(base + '/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-role': 'admin' },
          body: JSON.stringify(range),
        })
      ).status,
      200,
    );
  } finally {
    await new Promise(r => server.close(r));
  }
});

test('failed durable writes leave records and due schedules available for a safe retry', () => {
  const f = fixture(),
    c = f.cleanup();
  c.schedule({ ...range, runAt: '2026-10-04T00:01:00Z' }, { sub: 'admin' });
  f.advance();
  const write = f.persistence.mutate;
  f.persistence.mutate = fn => {
    const next = structuredClone(f.persistence.get());
    fn(next);
    throw Error('disk full');
  };
  assert.throws(() => c.runDue(), /disk full/);
  assert.equal(c.list()[0].status, 'scheduled');
  assert.equal(f.persistence.get().alerts.length, 6);
  f.persistence.mutate = write;
  assert.equal(c.runDue()[0].removed, 2);
  assert.deepEqual(c.runDue(), []);
});
