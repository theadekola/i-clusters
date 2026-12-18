import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, statSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import ssh2 from 'ssh2';
import { createKeyManager, editAuthorizedKeys, listManaged } from '../src/managed-ssh.js';
import { trustSSHHost, sshKeyFingerprint } from '../src/ssh-host-trust.js';
import { connectSSH, closeTargetSessions, localSession } from '../src/ssh-access.js';
import { savedSSH, saveSSH } from '../src/ssh-credentials.js';

const host = '127.0.0.1',
  target = 'lxc:node01:250',
  username = 'guest',
  user = 'owner';
function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'managed-ssh-'));
  process.env.DATA_DIR = home;
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return home;
}
test('isolated SSH guest installs, reconnects, rotates and removes only its own key', { timeout: 30000 }, async t => {
  const home = fixture(t),
    password = randomBytes(32).toString('hex');
  mkdirSync(join(home, '.ssh'));
  const file = join(home, '.ssh', 'authorized_keys');
  const unrelated = '# keep existing guest keys\n';
  writeFileSync(file, unrelated);
  const hostKey = ssh2.utils.generateKeyPairSync('ed25519');
  const fingerprint = sshKeyFingerprint(ssh2.utils.parseKey(hostKey.private).getPublicSSH());
  const server = new ssh2.Server({ hostKeys: [hostKey.private] }, client => {
    client.on('error', () => {});
    client.on('authentication', ctx => {
      if (ctx.username === username) {
        if (ctx.method === 'password' && ctx.password === password) return ctx.accept();
        if (ctx.method === 'publickey' && readFileSync(file, 'utf8').includes(ctx.key.data.toString('base64'))) {
          const key = ssh2.utils.parseKey(ctx.key.data);
          if (!ctx.signature || key.verify(ctx.blob, ctx.signature) === true) return ctx.accept();
        }
      }
      ctx.reject(['password', 'publickey']);
    });
    client.on('session', accept => {
      const session = accept();
      session.on('exec', (open, deny, info) => {
        if (info.command !== editAuthorizedKeys) return deny();
        const ch = open();
        let data = '';
        ch.on('data', chunk => (data += chunk));
        ch.on('end', () => {
          const r = spawnSync('/bin/sh', ['-c', editAuthorizedKeys], {
            env: { HOME: home, PATH: process.env.PATH },
            input: data,
          });
          ch.exit(r.status);
          ch.end();
        });
      });
      session.on('pty', accept => accept());
      session.on('shell', accept => accept());
      session.on('sftp', accept => {
        const sftp = accept();
        sftp.on('REALPATH', id => sftp.name(id, [{ filename: '/', longname: '/', attrs: {} }]));
      });
    });
  });
  server.listen(0, host);
  await once(server, 'listening');
  t.after(async () => {
    await closeTargetSessions(user, target);
    server.close();
  });
  const port = server.address().port;
  trustSSHHost(host, port, fingerprint);
  const options = {
    resolveHost: async () => host,
    closeTarget: closeTargetSessions,
    connect: (input, u, s) => connectSSH(input, u, s, undefined, true),
  };
  const manage = createKeyManager(options);
  const row = await manage(user, { action: 'prepare', target, username, port, host, fingerprint });
  assert.equal(row.status, 'pending');
  assert.equal(row.privateKey, undefined);
  const ref = { target, revision: row.revision };
  saveSSH(user, target, 'shell', { host, port, username, password, fingerprint });
  await assert.rejects(manage(user, { ...ref, action: 'verify' }), /verification failed/);
  const active = await manage(user, { ...ref, action: 'install', password });
  assert.equal(active.status, 'active');
  assert.equal(savedSSH(user, target), null);
  assert.equal(listManaged('other').length, 0);
  assert.ok(readFileSync(file, 'utf8').includes(row.publicKey));
  const storage = join(home, 'managed-ssh.json');
  assert.equal(statSync(storage).mode & 0o777, 0o600);
  assert.ok(!readFileSync(storage, 'utf8').includes('PRIVATE KEY'));
  assert.ok(!JSON.stringify(listManaged(user)).includes('PRIVATE KEY'));
  const restarted = createKeyManager(options);
  const shell = await restarted(user, { ...ref, action: 'connect', mode: 'shell' }, 'browser');
  const files = await restarted(user, { ...ref, action: 'connect', mode: 'sftp' }, 'browser');
  assert.ok(localSession(shell.id) && localSession(files.id));
  const next = await restarted(user, { ...ref, action: 'rotate' });
  assert.notEqual(next.revision, row.revision);
  assert.ok(!readFileSync(file, 'utf8').includes(row.publicKey));
  assert.ok(readFileSync(file, 'utf8').includes(next.publicKey));
  await assert.rejects(manage(user, { ...ref, action: 'revoke' }), /changed/);
  await manage(user, { target, revision: next.revision, action: 'revoke' });
  assert.equal(readFileSync(file, 'utf8').trim(), unrelated.trim());
  assert.equal(listManaged(user).length, 0);
  assert.ok(!localSession(shell.id) && !localSession(files.id));
});
test('owner, target, pin, approval and interrupted key lifecycle safeguards', async t => {
  fixture(t);
  const fingerprint = sshKeyFingerprint(randomBytes(32));
  let address = host,
    offline = false,
    denyRemoval = false;
  const manage = createKeyManager({
    resolveHost: async () => address,
    closeTarget: async () => {},
    run: async (e, c, changes = []) => {
      if (offline || (denyRemoval && changes[0]?.startsWith('-'))) throw Error('unavailable');
    },
  });
  const prepare = { target, host, username, port: 22, fingerprint, action: 'prepare' };
  await assert.rejects(manage(user, prepare), /fingerprint/);
  trustSSHHost(host, 22, fingerprint);
  await assert.rejects(manage(user, { ...prepare, target: 'node:node01' }));
  const row = await manage(user, prepare);
  const ref = { target, revision: row.revision };
  await assert.rejects(manage('someone', { ...ref, action: 'verify' }));
  await manage(user, { ...ref, action: 'verify' });
  await assert.rejects(manage(user, { ...ref, action: 'connect', mode: 'authorize' }));
  address = '192.0.2.1';
  await assert.rejects(manage(user, { ...ref, action: 'test' }), /address/);
  address = host;
  denyRemoval = true;
  await assert.rejects(manage(user, { ...ref, action: 'rotate' }));
  const [recovery] = listManaged(user);
  assert.equal(recovery.status, 'cleanup');
  denyRemoval = false;
  const rotated = await manage(user, { target, action: 'rotate', revision: recovery.revision });
  assert.equal(rotated.revision, recovery.revision);
  assert.equal(rotated.status, 'active');
  offline = true;
  const request = { target, revision: rotated.revision, action: 'revoke' };
  await assert.rejects(manage(user, request));
  assert.equal(listManaged(user)[0].status, 'disabled');
  await assert.rejects(manage(user, { ...request, action: 'connect', mode: 'shell' }), /disabled/);
  offline = false;
  await manage(user, request);
  assert.deepEqual(listManaged(user), []);
});

test('managed key API requires HTTPS and owner, protects audit and isolates the encrypted store', async t => {
  fixture(t);
  process.env.TRUST_PROXY = '1';
  process.env.JWT_REFRESH_SECRET = randomBytes(32).toString('hex');
  const { createApp } = await import('../src/app.js');
  const logs = [];
  const app = createApp({
    authenticate: (req, res, next) => {
      req.user = { sub: user, sid: 's', role: req.get('x-fixture-role') || 'owner' };
      next();
    },
    managedGuestHost: async () => host,
    audit: async (_req, ...fields) => logs.push(fields),
  });
  const server = app.listen(0, host);
  await once(server, 'listening');
  t.after(() => server.close());
  const request = (body, role = 'owner', proto = 'https') =>
    fetch('http://' + host + ':' + server.address().port + '/api/ssh/keys', {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', 'x-fixture-role': role, 'x-forwarded-proto': proto },
      body: JSON.stringify(body),
    });
  const fingerprint = sshKeyFingerprint(randomBytes(32));
  trustSSHHost(host, 22, fingerprint);
  const prepare = { target, host, username, port: 22, fingerprint, action: 'prepare' };
  assert.equal((await request(prepare, 'admin')).status, 403);
  assert.equal((await request(prepare, 'owner', 'http')).status, 403);
  const response = await request(prepare);
  const row = await response.json();
  assert.equal(response.status, 200, JSON.stringify(row));
  assert.equal(row.status, 'pending');
  const get = await request();
  assert.equal(get.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await get.json(), { keys: [row] });
  assert.equal(JSON.stringify(row).includes('PRIVATE KEY'), false);
  const password = randomBytes(24).toString('hex');
  assert.equal((await request({ target, action: 'install', revision: 'invalid', password })).status, 409);
  assert.ok(logs.some(line => line.includes('failed')));
  assert.ok(!JSON.stringify(logs).includes(password));
  process.env.ICLUSTERS_CLUSTER_PROFILE = 'other';
  assert.throws(() => listManaged(user));
  delete process.env.ICLUSTERS_CLUSTER_PROFILE;
  assert.equal(listManaged(user).length, 1);
});
