import { mkdtempSync as trustTemp, rmSync as trustRemove } from 'node:fs';
import { tmpdir as trustTmpdir } from 'node:os';
import { after as trustAfter } from 'node:test';
const trustOriginalDir = process.env.DATA_DIR,
  trustFixtureDir = trustTemp(trustTmpdir() + '/iclusters-known-host-fixture-');
process.env.DATA_DIR = trustFixtureDir;
trustAfter(() => {
  if (trustOriginalDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = trustOriginalDir;
  trustRemove(trustFixtureDir, { recursive: true, force: true });
});
import { inflateSync } from 'node:zlib';
import ssh2 from 'ssh2';
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createConnectorUpdater } from '../src/connector-updates.js';
import { connectorRelease, connectorSource, connectorUpdateInfo } from '../src/connector-release.js';
import { createHeaderNotifications } from '../src/header-notifications.js';
const fp = 'SHA256:' + crypto.createHash('sha256').update('fixture-key').digest('base64').replace(/=+$/, ''),
  input = {
    confirm: true,
    revision: connectorRelease.revision,
    host: 'node01',
    port: 22,
    username: 'root',
    password: 'never-return-this-password',
    fingerprint: fp,
  };
function fixture({ heartbeat = true, runError = false } = {}) {
  const state = { nodeAgents: [{ id: 'paired', name: 'Node01', tokenHash: 'f'.repeat(64) }] },
    node = {
      id: 'paired',
      name: 'Node01',
      lastSeen: new Date().toISOString(),
      online: true,
      version: 4,
      revision: null,
    },
    commands = [],
    locks = [];
  let ended = 0;
  const client = new EventEmitter();
  client.connect = o => {
    assert.equal(o.hostVerifier(Buffer.from('fixture-key')), true);
    assert.equal(o.hostVerifier(Buffer.from('other-key')), false);
    queueMicrotask(() => client.emit('ready'));
  };
  client.end = () => ended++;
  const updater = createConnectorUpdater({
    persistence: { get: () => state, mutate: fn => fn(state) },
    nodes: () => [node],
    begin: id => locks.push('begin:' + id),
    end: id => locks.push('end:' + id),
    clientFactory: () => client,
    run: async (_c, user, password, command) => {
      commands.push(command);
      assert.equal(password, input.password);
      assert.ok(!command.includes(password));
      if (runError) throw Error('raw-password-never-return');
      if (heartbeat)
        Object.assign(node, {
          version: connectorRelease.version,
          revision: connectorRelease.revision,
          lastSeen: new Date(Date.now() + 1000).toISOString(),
        });
      return { installed: true };
    },
    heartbeatTimeout: 0,
  });
  return { state, node, commands, locks, updater, ended: () => ended };
}
test('connector update is scoped, preserves credentials, and succeeds only after a matching fresh heartbeat', async () => {
  const f = fixture();
  const job = f.updater.request('paired', input);
  assert.equal(job.state, 'connecting');
  await f.updater.wait('paired');
  assert.equal(f.updater.status('paired').state, 'completed');
  assert.equal(f.state.nodeAgents[0].tokenHash, 'f'.repeat(64));
  assert.deepEqual(f.locks, ['begin:paired', 'end:paired']);
  assert.equal(f.commands.length, 1);
  assert.ok(!JSON.stringify(f.state).includes(input.password));
  assert.ok(f.ended() > 0);
  assert.ok(f.state.headerActivities[0].title.includes('completed'));
});
test('missing heartbeat never claims success and late matching heartbeat can complete verification', async () => {
  const f = fixture({ heartbeat: false });
  f.updater.request('paired', input);
  await f.updater.wait('paired');
  assert.equal(f.updater.status('paired').state, 'unverified');
  Object.assign(f.node, {
    version: connectorRelease.version,
    revision: connectorRelease.revision,
    lastSeen: new Date(Date.now() + 1000).toISOString(),
  });
  assert.equal(f.updater.status('paired').state, 'completed');
});
test('old version without revision, empty heartbeat and newer connectors are distinguished', () => {
  assert.equal(connectorUpdateInfo({ version: 5, lastSeen: 'known' }).available, true);
  assert.equal(connectorUpdateInfo({ ...connectorRelease, lastSeen: 'known' }).available, false);
  assert.equal(connectorUpdateInfo({ version: 4, lastSeen: null }).state, 'unknown');
  assert.equal(connectorUpdateInfo({ version: connectorRelease.version + 1, lastSeen: 'known' }).state, 'newer');
});
test('invalid confirmation, release, target, fingerprint and credentials fail before SSH', async () => {
  const f = fixture();
  for (const change of [
    { confirm: false },
    { revision: 'old' },
    { host: 'node;touch /tmp/bad' },
    { port: 0 },
    { fingerprint: 'bad' },
    { password: 'bad\npassword' },
  ])
    assert.throws(() => f.updater.request('paired', { ...input, ...change }));
  assert.throws(
    () => f.updater.request('missing', input),
    e => e.status === 404,
  );
  assert.equal(f.commands.length, 0);
  assert.equal(f.locks.length, 0);
});
test('concurrent updates reject duplicates, failures release locks and do not return credentials or raw errors', async () => {
  const f = fixture({ runError: true });
  f.updater.request('paired', input);
  assert.throws(
    () => f.updater.request('paired', input),
    e => e.status === 409,
  );
  await f.updater.wait('paired');
  assert.equal(f.updater.status('paired').state, 'failed');
  assert.ok(!JSON.stringify(f.updater.status('paired')).includes('raw-password'));
  assert.deepEqual(f.locks, ['begin:paired', 'end:paired']);
});
test('header offers one owner-only notification for each outdated paired host until new code is reported', () => {
  const f = fixture(),
    service = createHeaderNotifications({ get: () => f.state, mutate: fn => fn(f.state) }, () => [f.node]),
    owner = { sub: 'owner', role: 'owner' };
  assert.equal(service.read(owner).attentionCount, 1);
  assert.equal(service.read({ sub: 'viewer', role: 'viewer' }).attentionCount, 0);
  Object.assign(f.node, connectorRelease);
  assert.equal(service.read(owner).attentionCount, 0);
});
test('connector maintenance Python fixture verifies host binding, rollback and pairing preservation', () => {
  const result = spawnSync('python3', ['apps/api/test/connector-maintenance.test.py'], {
    encoding: 'utf8',
    cwd: new URL('../../../', import.meta.url),
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('connector update endpoints authorize owners before accepting credentials or returning status', async () => {
  process.env.JWT_SECRET ||= 'a'.repeat(64);
  process.env.JWT_REFRESH_SECRET ||= 'b'.repeat(64);
  const { createApp } = await import('../src/app.js');
  let requests = 0,
    reads = 0;
  const audits = [],
    app = createApp({
      authenticate: (req, res, next) => {
        req.user = { sub: 'fixture', role: req.headers['x-role'] || 'viewer' };
        next();
      },
      connectorUpdates: {
        status: id => {
          reads++;
          return { state: 'completed', id };
        },
        request: (id, body) => {
          requests++;
          return { state: 'connecting', ...connectorRelease };
        },
      },
      audit: async (_req, ...args) => audits.push(args),
    }),
    server = app.listen(0, '127.0.0.1');
  app.set('trust proxy', 1);
  await new Promise(r => server.once('listening', r));
  const url = `http://127.0.0.1:${server.address().port}/api/node-agents/paired/update`;
  try {
    for (const role of ['viewer', 'operator', 'admin'])
      for (const method of ['GET', 'POST']) {
        const r = await fetch(url, {
          method,
          headers: { 'x-role': role, 'Content-Type': 'application/json' },
          ...(method === 'POST' ? { body: JSON.stringify(input) } : {}),
        });
        assert.equal(r.status, 403);
      }
    assert.equal(requests + reads, 0);
    const insecure = await fetch(url, {
      method: 'POST',
      headers: { 'x-role': 'owner', 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    assert.equal(insecure.status, 400);
    assert.equal(requests, 0);
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'x-role': 'owner', 'Content-Type': 'application/json', 'X-Forwarded-Proto': 'https' },
      body: JSON.stringify(input),
    });
    assert.equal(response.status, 202);
    assert.equal((await response.json()).update.state, 'connecting');
    assert.equal(requests, 1);
    assert.ok(!JSON.stringify(audits).includes(input.password));
    const r = await fetch(url, { headers: { 'x-role': 'owner' } });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(reads, 1);
  } finally {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
  }
});

test('real SSH update transport pins the fingerprint and sends sudo password only on stdin', async () => {
  const keys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }),
    key = keys.privateKey.export({ type: 'pkcs1', format: 'pem' }),
    fingerprint =
      'SHA256:' +
      crypto.createHash('sha256').update(ssh2.utils.parseKey(key).getPublicSSH()).digest('base64').replace(/=+$/, ''),
    f = fixture(),
    commands = [],
    clients = [];
  const server = new ssh2.Server({ hostKeys: [key] }, client => {
    clients.push(client);
    client.on('error', () => {});
    client.on('authentication', ctx =>
      ctx.username === 'ubuntu' && ctx.password === input.password ? ctx.accept() : ctx.reject(),
    );
    client.on('ready', () =>
      client.on('session', accept =>
        accept().on('exec', (accept, _reject, info) => {
          commands.push(info.command);
          const stream = accept();
          let received = '';
          stream.on('data', data => (received += data));
          stream.on('end', () => {
            assert.equal(received, input.password + '\n');
            Object.assign(f.node, connectorRelease, { lastSeen: new Date(Date.now() + 1000).toISOString() });
            stream.write(JSON.stringify({ installed: true }));
            stream.exit(0);
            stream.end();
          });
        }),
      ),
    );
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    const updater = createConnectorUpdater({
      persistence: { get: () => f.state, mutate: fn => fn(f.state) },
      nodes: () => [f.node],
      begin() {},
      end() {},
      heartbeatTimeout: 0,
    });
    updater.request('paired', {
      ...input,
      host: '127.0.0.1',
      port: server.address().port,
      username: 'ubuntu',
      fingerprint,
    });
    await updater.wait('paired');
    assert.equal(updater.status('paired').state, 'completed');
    assert.equal(commands.length, 1);
    assert.ok(commands[0].startsWith("sudo -k -S -p '' /bin/sh -c "));
    assert.ok(!commands[0].includes(input.password));
    assert.ok(!JSON.stringify(f.state).includes(input.password));
  } finally {
    for (const client of clients) client.end();
    await new Promise(r => server.close(r));
  }
});

test('compressed connector payload fits SSH exec packets and preserves the exact verified source', async () => {
  const f = fixture();
  f.updater.request('paired', input);
  await f.updater.wait('paired');
  const command = f.commands[0],
    encoded = command.match(/ '([A-Za-z0-9+/=]+)'$/)[1],
    payload = JSON.parse(inflateSync(Buffer.from(encoded, 'base64')));
  assert.ok(Buffer.byteLength(command) < 30000);
  assert.equal(payload.sourceEncoding, 'utf8');
  assert.equal(payload.source, connectorSource);
  assert.equal(payload.revision, connectorRelease.revision);
  assert.equal(payload.version, connectorRelease.version);
});
