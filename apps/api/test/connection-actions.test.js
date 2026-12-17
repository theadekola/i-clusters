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
import ssh2 from 'ssh2';
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createConnectionActions, executeConnectionAction } from '../src/connection-actions.js';
const fingerprint = 'SHA256:' + crypto.createHash('sha256').update('key').digest('base64').replace(/=+$/, ''),
  input = {
    action: 'docker-check',
    target: 'qemu/100',
    confirm: true,
    host: 'node01',
    port: 22,
    username: 'root',
    password: 'not-for-output',
    fingerprint,
  };
function fixture(options = {}) {
  const state = { nodeAgents: [{ id: 'paired', tokenHash: 'f'.repeat(64) }] },
    node = {
      id: 'paired',
      kind: 'proxmox',
      hosts: [{ id: 'qemu/100' }, { id: 'lxc/101' }],
      online: true,
      lastSeen: new Date(Date.now() + 1000).toISOString(),
    },
    calls = [],
    locks = [],
    client = new EventEmitter();
  client.connect = o => {
    assert.equal(o.hostVerifier(Buffer.from('key')), true);
    assert.equal(o.hostVerifier(Buffer.from('wrong')), false);
    queueMicrotask(() => client.emit('ready'));
  };
  client.end = () => calls.push('end');
  const service = createConnectionActions({
    persistence: { get: () => state },
    nodes: () => [node],
    begin: id => locks.push('begin:' + id),
    end: id => locks.push('end:' + id),
    clientFactory: () => client,
    heartbeatTimeout: 0,
    run: async (c, u, p, cmd) => {
      assert.equal(p, input.password);
      assert.ok(!cmd.includes(p));
      calls.push(cmd);
      return { action: input.action, target: input.target, service: { ActiveState: 'active' }, active: true };
    },
    ...options,
  });
  return { state, node, calls, locks, service, client };
}
test('connection diagnostics bind SSH to pairing and requested guest and never persist credentials', async () => {
  const f = fixture();
  const result = await f.service.perform('paired', input);
  assert.equal(result.target, 'qemu/100');
  assert.deepEqual(f.locks, ['begin:paired', 'end:paired']);
  assert.ok(!JSON.stringify(f.state).includes(input.password));
  assert.ok(f.calls[0].startsWith('python3 -c '));
});
test('invalid actions, foreign guest IDs and credentials are rejected before SSH', async () => {
  const f = fixture();
  for (const change of [
    { action: 'reboot' },
    { target: 'qemu/999' },
    { action: 'connector-start' },
    { confirm: false },
    { target: 'node;ls' },
    { host: 'node;ls' },
    { password: 'x\ny' },
    { fingerprint: 'bad' },
    { port: 0 },
  ])
    await assert.rejects(f.service.perform('paired', { ...input, ...change }));
  assert.equal(f.calls.length, 0);
  assert.deepEqual(f.locks, []);
});
test('changed pairings stop the action and every transport failure releases maintenance locks', async () => {
  let ran = false;
  const f = fixture({
    run: async () => {
      ran = true;
      throw Error('password=raw-secret');
    },
  });
  await assert.rejects(f.service.perform('paired', input), e => !e.message.includes('raw-secret'));
  assert.equal(ran, true);
  assert.deepEqual(f.locks, ['begin:paired', 'end:paired']);
  const g = fixture();
  g.client.connect = () => {
    g.state.nodeAgents = [];
    queueMicrotask(() => g.client.emit('ready'));
  };
  await assert.rejects(g.service.perform('paired', input), e => e.status === 409);
  assert.equal(g.calls.filter(c => c.startsWith('python3')).length, 0);
});
test('service starts require readiness and connector start additionally requires a fresh heartbeat', async () => {
  const result = { action: 'connector-start', target: 'node', active: true, service: { ActiveState: 'active' } },
    f = fixture({ run: async () => ({ ...result }) });
  const request = { ...input, action: 'connector-start', target: 'node' };
  assert.equal((await f.service.perform('paired', request)).connected, true);
  f.node.lastSeen = new Date(0).toISOString();
  await assert.rejects(f.service.perform('paired', request), /fresh connection/);
  const g = fixture({
    run: async () => ({ action: 'docker-start', target: 'qemu/100', active: true, docker: { ready: false } }),
  });
  await assert.rejects(g.service.perform('paired', { ...input, action: 'docker-start' }), /readiness/);
});
test('response identity mismatches cannot report success and client construction failures unlock the host', async () => {
  const f = fixture({ run: async () => ({ action: 'docker-check', target: 'qemu/999', active: true }) });
  await assert.rejects(f.service.perform('paired', input), e => e.status === 502);
  const g = fixture({
    clientFactory: () => {
      throw Error('private detail');
    },
  });
  await assert.rejects(g.service.perform('paired', input), /Connection action failed/);
  assert.deepEqual(g.locks, ['begin:paired', 'end:paired']);
});
test('fixed Python operations verify pairing, exact guest targeting, read-only checks and idempotent starts', () => {
  const r = spawnSync('python3', ['apps/api/test/connection-service.test.py'], {
    encoding: 'utf8',
    cwd: new URL('../../../', import.meta.url),
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
test('connection action endpoint is owner-only and audits only action identity, never credentials or logs', async () => {
  process.env.JWT_SECRET ||= 'a'.repeat(64);
  process.env.JWT_REFRESH_SECRET ||= 'b'.repeat(64);
  const { createApp } = await import('../src/app.js');
  const audits = [],
    requests = [],
    app = createApp({
      authenticate: (req, res, next) => {
        req.user = { sub: 'fixture', role: req.headers['x-role'] || 'viewer' };
        next();
      },
      connectionService: {
        perform: async (id, body) => {
          requests.push({ id, body });
          return { action: body.action, target: body.target, active: true, logs: [{ message: 'private log' }] };
        },
      },
      audit: async (_req, ...args) => audits.push(args),
    }),
    server = (app.set('trust proxy', 1), app.listen(0, '127.0.0.1'));
  await new Promise(r => server.once('listening', r));
  const url = `http://127.0.0.1:${server.address().port}/api/node-agents/paired/maintenance`;
  try {
    for (const role of ['viewer', 'operator', 'admin']) {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'x-role': role, 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      assert.equal(r.status, 403);
    }
    assert.equal(requests.length, 0);
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'x-role': 'owner', 'Content-Type': 'application/json', 'X-Forwarded-Proto': 'https' },
      body: JSON.stringify(input),
    });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(requests[0].id, 'paired');
    assert.ok(!JSON.stringify(audits).includes(input.password));
    assert.ok(!JSON.stringify(audits).includes('private log'));
  } finally {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
  }
});
test('SSH sudo transport sends passwords only on stdin and never returns raw stderr', async () => {
  const client = {
    exec(command, callback) {
      assert.ok(command.startsWith("sudo -k -S -p '' /bin/sh -c "));
      assert.ok(!command.includes(input.password));
      const stream = new EventEmitter();
      stream.stderr = new EventEmitter();
      stream.end = body => {
        assert.equal(body, input.password + '\n');
        queueMicrotask(() => {
          stream.emit('data', Buffer.from(JSON.stringify({ action: 'docker-check', service: {}, active: false })));
          stream.emit('close', 0);
        });
      };
      callback(null, stream);
    },
    end() {},
  };
  const r = await executeConnectionAction(client, 'ubuntu', input.password, 'fixed command');
  assert.equal(r.active, false);
});

test('real SSH service transport pins host identity and targets the selected guest with sudo credentials on stdin', async () => {
  const keys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }),
    key = keys.privateKey.export({ type: 'pkcs1', format: 'pem' }),
    fp =
      'SHA256:' +
      crypto.createHash('sha256').update(ssh2.utils.parseKey(key).getPublicSSH()).digest('base64').replace(/=+$/, ''),
    clients = [],
    commands = [];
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
            stream.write(
              JSON.stringify({
                action: 'docker-check',
                target: 'qemu/100',
                service: { ActiveState: 'active' },
                active: true,
                docker: { ready: true },
              }),
            );
            stream.exit(0);
            stream.end();
          });
        }),
      ),
    );
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const f = fixture();
  try {
    const service = createConnectionActions({
      persistence: { get: () => f.state },
      nodes: () => [f.node],
      begin() {},
      end() {},
    });
    const result = await service.perform('paired', {
      ...input,
      host: '127.0.0.1',
      port: server.address().port,
      username: 'ubuntu',
      fingerprint: fp,
    });
    assert.equal(result.target, 'qemu/100');
    assert.equal(commands.length, 1);
    assert.ok(commands[0].startsWith("sudo -k -S -p '' /bin/sh -c "));
    assert.ok(!commands[0].includes(input.password));
  } finally {
    for (const client of clients) client.end();
    await new Promise(r => server.close(r));
  }
});
test('concurrent service actions cannot overlap or unlock a still-running action', async () => {
  let held = false,
    release;
  const wait = new Promise(r => (release = r)),
    f = fixture({
      begin() {
        if (held) throw Object.assign(Error('Maintenance running'), { status: 409 });
        held = true;
      },
      end() {
        held = false;
      },
      run: async () => {
        await wait;
        return { action: 'docker-check', target: 'qemu/100', active: true, service: {} };
      },
    });
  const pending = f.service.perform('paired', input);
  await assert.rejects(f.service.perform('paired', input), e => e.status === 409);
  assert.equal(held, true);
  release();
  await pending;
  assert.equal(held, false);
});

test('malformed SSH JSON cannot escape the transport result handler or leak host output', async () => {
  for (const output of ['null', '[]', '"private host output"', 'not json']) {
    const client = {
      exec(_command, callback) {
        const stream = new EventEmitter();
        stream.stderr = new EventEmitter();
        stream.end = () =>
          queueMicrotask(() => {
            stream.emit('data', Buffer.from(output));
            stream.emit('close', 0);
          });
        callback(null, stream);
      },
      end() {},
    };
    await assert.rejects(
      executeConnectionAction(client, 'root', input.password, 'fixed command'),
      error => [422, 502].includes(error.status) && !error.message.includes('private host output'),
    );
  }
});

test('monitoring tools requires fresh paired-host approval and verified installation', async () => {
  const f = fixture({
    run: async () => ({ action: 'monitoring-tools', target: 'node', installed: true, message: 'Verified' }),
  });
  const body = { ...input, action: 'monitoring-tools', target: 'node' };
  for (const change of [{ confirm: false }, { password: '' }, { target: 'qemu/100' }, { fingerprint: 'wrong' }])
    await assert.rejects(f.service.perform('paired', { ...body, ...change }));
  assert.equal(f.calls.filter(c => c.startsWith('python3')).length, 0);
  assert.equal((await f.service.perform('paired', body)).installed, true);
  const g = fixture({ run: async () => ({ action: 'monitoring-tools', target: 'node', installed: false }) });
  await assert.rejects(g.service.perform('paired', body), e => e.status === 502);
});
test('monitoring tools route is owner-only, fixes the target and never audits supplied credentials', async () => {
  process.env.JWT_SECRET ||= 'a'.repeat(64);
  process.env.JWT_REFRESH_SECRET ||= 'b'.repeat(64);
  const { createApp } = await import('../src/app.js'),
    calls = [],
    audits = [],
    app = createApp({
      authenticate: (req, res, next) => {
        req.user = { sub: 'fixture', role: req.headers['x-role'] || 'viewer' };
        next();
      },
      connectionService: {
        perform: async (id, body) => {
          calls.push({ id, body });
          return { installed: true, message: 'Verified' };
        },
      },
      audit: async (_req, ...args) => audits.push(args),
      monitor: { invalidate() {} },
    }),
    server = (app.set('trust proxy', 1), app.listen(0, '127.0.0.1'));
  await new Promise(r => server.once('listening', r));
  const url = `http://127.0.0.1:${server.address().port}/api/operations/paired/tools`;
  try {
    for (const role of ['viewer', 'operator', 'admin'])
      assert.equal(
        (
          await fetch(url, {
            method: 'POST',
            headers: { 'x-role': role, 'Content-Type': 'application/json' },
            body: JSON.stringify(input),
          })
        ).status,
        403,
      );
    assert.equal(calls.length, 0);
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'x-role': 'owner', 'Content-Type': 'application/json', 'X-Forwarded-Proto': 'https' },
      body: JSON.stringify(input),
    });
    assert.equal(r.status, 200);
    assert.equal(calls[0].id, 'paired');
    assert.equal(calls[0].body.target, 'node');
    assert.equal(calls[0].body.action, 'monitoring-tools');
    assert.ok(!JSON.stringify(audits).includes(input.password));
  } finally {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
  }
});
test('monitoring package failures report their safe stage and cause without leaking repository output', async () => {
  for (const [code, expected] of [
    ['PACKAGE_REPOSITORY_AUTH', /repository rejected access/],
    ['PACKAGE_MANAGER_LOCKED', /holds the APT/],
    ['PACKAGE_DNS_FAILED', /resolve a package repository/],
    ['PACKAGE_TIMEOUT', /timed out/],
  ]) {
    const client = {
      exec(_command, callback) {
        const stream = new EventEmitter();
        stream.stderr = new EventEmitter();
        stream.end = () =>
          queueMicrotask(() => {
            stream.emit(
              'data',
              Buffer.from(
                JSON.stringify({ code, stage: 'package-index', error: 'password=private-repository-secret' }),
              ),
            );
            stream.emit('close', 1);
          });
        callback(null, stream);
      },
      end() {},
    };
    await assert.rejects(
      executeConnectionAction(client, 'root', input.password, 'fixed command'),
      error =>
        expected.test(error.message) &&
        !error.message.includes('private-repository-secret') &&
        error.message.includes('SSH login succeeded'),
    );
  }
});
