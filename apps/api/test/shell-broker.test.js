import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import ssh2 from 'ssh2';

test(
  'a private broker keeps the same SSH channel through API replacement and resumes only missing output',
  { timeout: 20000 },
  async t => {
    const root = mkdtempSync(join(tmpdir(), 'terminal-'));
    const socket = join(root, 'broker.sock');
    process.env.DATA_DIR = root;
    process.env.JWT_SECRET = 't'.repeat(64);
    process.env.JWT_REFRESH_SECRET = 'r'.repeat(64);
    const { createApp } = await import('../src/app.js');
    const { brokerCall } = await import('../src/shell-broker-client.js');
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const writes = [];
    let channel;
    const ssh = new ssh2.Server({ hostKeys: [privateKey.export({ type: 'pkcs1', format: 'pem' })] }, client => {
      client.on('error', () => {});
      client.on('authentication', ctx =>
        ctx.method === 'password' && ctx.password === 'fixture' ? ctx.accept() : ctx.reject(),
      );
      client.on('ready', () =>
        client.on('session', accept => {
          const session = accept();
          session.on('pty', accept => accept());
          session.on('shell', accept => {
            channel = accept();
            channel.on('data', data => {
              writes.push(data.toString());
              channel.write(data);
            });
          });
        }),
      );
    });
    ssh.listen(0, '127.0.0.1');
    await once(ssh, 'listening');
    const worker = spawn(
      process.execPath,
      [fileURLToPath(new URL('../src/shell-broker.js', import.meta.url)), socket],
      {
        env: { DATA_DIR: join(root, 'worker') },
        stdio: ['ignore', 'ignore', 'inherit'],
      },
    );
    let server;
    const stop = async () => {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    };
    t.after(async () => {
      if (server?.listening) await stop();
      if (worker.exitCode === null) {
        worker.kill();
        await once(worker, 'exit');
      }
      ssh.close();
      rmSync(root, { recursive: true, force: true });
      delete process.env.ICLUSTERS_SHELL_SOCKET;
    });
    for (let i = 0; i < 200 && !existsSync(socket); i++) await delay(25);
    assert.ok(existsSync(socket));
    process.env.ICLUSTERS_SHELL_SOCKET = socket;
    const start = async () => {
      const app = createApp({
        authenticate: (req, res, next) => {
          req.user = { role: 'owner', sub: 'user', sid: req.get('login') || 'first' };
          next();
        },
      });
      server = app.listen(0, '127.0.0.1');
      await once(server, 'listening');
    };
    const call = (path, body, headers = {}) =>
      fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json', ...headers },
      });
    await start();
    const target = { target: 'node:test', mode: 'shell', host: '127.0.0.1', port: ssh.address().port };
    const probe = await (await call('ssh/fingerprint', target)).json();
    assert.ok(probe.fingerprint, probe.error);
    const connected = await (
      await call('ssh/connect', { ...target, fingerprint: probe.fingerprint, username: 'user', password: 'fixture' })
    ).json();
    assert.ok(connected.id, connected.error);
    const path = 'ssh/session/' + connected.id;
    assert.deepEqual(await brokerCall('count', 'user', 'first'), {
      count: 1,
      connections: [{ id: connected.id, mode: 'shell', target: target.target }],
    });
    for (const [user, login] of [['user', 'other'], ['other', 'first'], []]) {
      assert.deepEqual(await brokerCall('count', user, login), { count: 1, connections: [] });
    }
    assert.equal((await call('updates', { revision: 'invalid' })).status, 409);
    const read = async cursor => {
      const response = await call(path + '/output', undefined, { 'X-IClusters-Output-Cursor': String(cursor) });
      assert.equal(response.status, 200);
      const reader = response.body.getReader();
      const frame = JSON.parse(new TextDecoder().decode((await reader.read()).value));
      await reader.cancel();
      return frame;
    };
    assert.equal((await call(path, { input: 'one' })).status, 200);
    const first = await read(0);
    assert.equal(first.output, 'one');
    await stop();
    channel.write('two');
    await start();
    assert.equal((await call(path, { input: 'wrong' }, { login: 'other' })).status, 404);
    assert.equal((await read(first.cursor)).output, 'two');
    assert.equal((await read(0)).output, 'onetwo');
    assert.deepEqual(writes, ['one']);
    await brokerCall('revoke', 'user', 'first');
    assert.equal((await call(path)).status, 404);
  },
);
