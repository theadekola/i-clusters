import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createAutomaticConnectorUpdates } from '../src/connector-auto-updates.js';
const release = { version: 9, revision: 'b'.repeat(64) },
  actor = { sub: 'owner' },
  request = { version: 9, revision: 'a'.repeat(64), updateReady: true, updateNonce: '1'.repeat(32) },
  empty = { jobs: [] };
function fixture() {
  let time = 100000;
  const state = {
      nodeAgents: [
        { id: 'a', tokenHash: 'a'.repeat(64) },
        { id: 'b', tokenHash: 'b'.repeat(64) },
      ],
    },
    locks = [];
  const args = {
    persistence: { get: () => state, mutate: fn => fn(state) },
    release,
    source: 'VERSION=9\n',
    begin: id => locks.push('begin:' + id),
    end: id => locks.push('end:' + id),
    now: () => time,
    maintenance: () => false,
  };
  return { state, locks, args, updater: createAutomaticConnectorUpdates(args), advance: ms => (time += ms) };
}
test('automatic updates require per-node approval, idle capable clients and one-node rollout with authenticated manifests', () => {
  const f = fixture(),
    u = f.updater,
    a = f.state.nodeAgents[0],
    b = f.state.nodeAgents[1];
  assert.deepEqual(u.poll(a, request, empty), {});
  assert.throws(() => u.configure('a', { enabled: true }, actor), /approval/);
  u.configure('a', { enabled: true, confirm: true }, actor);
  u.configure('b', { enabled: true, confirm: true }, actor);
  for (const input of [
    { ...request, version: 8 },
    { ...request, updateReady: false },
    { ...request, version: 10 },
    { ...request, updateNonce: 'bad' },
  ])
    assert.deepEqual(u.poll(a, input, empty), {});
  assert.deepEqual(u.poll(a, request, { jobs: [{}] }), {});
  const payload = u.poll(a, request, empty).connectorUpdate;
  assert.ok(payload);
  assert.equal(payload.id, 'a');
  const signature = crypto
    .createHmac('sha256', Buffer.from(a.tokenHash, 'hex'))
    .update(JSON.stringify([payload.id, payload.version, payload.revision, payload.expiresAt, payload.nonce]))
    .digest('hex');
  assert.equal(signature, payload.signature);
  assert.deepEqual(u.poll(b, request, empty), {});
  const heartbeat = { ...request, ...release };
  assert.equal(u.poll(a, heartbeat, empty).connectorUpdateVerified, payload.nonce);
  assert.equal(
    u.poll(a, heartbeat, empty).connectorUpdateVerified,
    payload.nonce,
    'lost verification responses are retried',
  );
  assert.equal(u.status('a').state, 'verifying');
  assert.deepEqual(f.locks, ['begin:a']);
  u.poll(a, { ...heartbeat, connectorUpdateReceipt: payload.nonce }, empty);
  assert.deepEqual(u.poll(b, request, empty), {});
  f.advance(30001);
  assert.ok(u.poll(b, request, empty).connectorUpdate);
  assert.deepEqual(f.locks, ['begin:a', 'end:a', 'begin:b']);
});
test('failure, maintenance and interrupted tracking pause rollout; explicit owner retry is required', () => {
  const f = fixture(),
    u = f.updater,
    [a, b] = f.state.nodeAgents;
  for (const id of ['a', 'b']) u.configure(id, { enabled: true, confirm: true }, actor);
  u.poll(a, request, empty);
  f.advance(90001);
  u.status('a');
  assert.equal(u.status('a').state, 'unverified');
  assert.deepEqual(u.poll(b, request, empty), {});
  u.configure('a', { enabled: true, confirm: true, retry: true }, actor);
  assert.ok(u.poll(a, request, empty).connectorUpdate);
  u.poll(a, { ...request, connectorUpdateError: true }, empty);
  assert.equal(u.status('a').state, 'failed');
  assert.deepEqual(u.poll(b, request, empty), {});
  const held = createAutomaticConnectorUpdates({ ...f.args, maintenance: () => true });
  assert.deepEqual(held.poll(b, request, empty), {});
  assert.throws(() => u.status('missing'), { status: 404 });
});
test('controller restart does not blindly repeat an offered update and accepts late verified heartbeats', () => {
  const f = fixture(),
    a = f.state.nodeAgents[0];
  f.updater.configure('a', { enabled: true, confirm: true }, actor);
  f.updater.poll(a, request, empty);
  const restarted = createAutomaticConnectorUpdates(f.args);
  assert.deepEqual(restarted.poll(a, request, empty), {});
  assert.equal(restarted.status('a').state, 'unverified');
  assert.ok(restarted.poll(a, { ...request, ...release }, empty).connectorUpdateVerified);
});
test('connector self-update fixtures verify manifest checks and independent rollback behavior', () => {
  const r = spawnSync('python3', ['apps/api/test/connector-auto-update.test.py'], {
    encoding: 'utf8',
    cwd: new URL('../../../', import.meta.url),
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('revoking an updating node releases the lease and does not leave a permanent rollout block', () => {
  const f = fixture(),
    u = f.updater,
    [a, b] = f.state.nodeAgents;
  for (const id of ['a', 'b']) u.configure(id, { enabled: true, confirm: true }, actor);
  u.poll(a, request, empty);
  f.state.nodeAgents = [b];
  assert.ok(u.poll(b, request, empty).connectorUpdate);
  assert.equal(f.state.automaticConnectorUpdates.a.state, 'cancelled');
});
