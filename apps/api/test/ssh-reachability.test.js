import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { EventEmitter } from 'node:events';
import { explainSSHUnavailable, overlappingLocalNetwork, probeSSHPort } from '../src/ssh-reachability.js';

const listen = handler =>
  new Promise(resolve => {
    const server = net.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
const noInterfaces = {};

test('a closed port is reported as SSH not running, with the console as the way in', async () => {
  const server = await listen(() => {});
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  assert.equal(await probeSSHPort('127.0.0.1', port), 'refused');
  const message = await explainSSHUnavailable('127.0.0.1', port, { interfaces: noInterfaces });
  assert.match(message, /SSH is not running on 127\.0\.0\.1:\d+\. The guest refused the connection/);
  assert.match(message, /Install and start the OpenSSH server inside it/);
  assert.match(message, /Open Proxmox Console/);
});

test('a real SSH banner keeps the original error, while silent or non-SSH services are named', async () => {
  const ssh = await listen(socket => socket.write('SSH-2.0-OpenSSH_9.6\r\n'));
  const silent = await listen(() => {});
  const web = await listen(socket => socket.write('HTTP/1.1 400 Bad Request\r\n'));
  try {
    assert.equal(await probeSSHPort('127.0.0.1', ssh.address().port), 'ssh');
    assert.equal(await explainSSHUnavailable('127.0.0.1', ssh.address().port, { interfaces: noInterfaces }), null);
    assert.equal(await probeSSHPort('127.0.0.1', silent.address().port, { timeout: 300 }), 'no-banner');
    assert.equal(await probeSSHPort('127.0.0.1', web.address().port), 'not-ssh');
    assert.match(
      await explainSSHUnavailable('127.0.0.1', web.address().port, { interfaces: noInterfaces }),
      /accepted the connection but no SSH server answered/,
    );
  } finally {
    for (const server of [ssh, silent, web]) server.close();
  }
});

test('dropped packets and missing routes are told apart', async () => {
  const fake = event => () => {
    const socket = Object.assign(new EventEmitter(), { destroy() {} });
    if (event) setImmediate(() => socket.emit('error', Object.assign(new Error(event), { code: event })));
    return socket;
  };
  assert.equal(await probeSSHPort('192.0.2.10', 22, { connect: fake(null), timeout: 50 }), 'timeout');
  assert.equal(await probeSSHPort('192.0.2.10', 22, { connect: fake('EHOSTUNREACH') }), 'unreachable');
  assert.match(
    await explainSSHUnavailable('192.0.2.10', 22, { connect: fake(null), timeout: 50, interfaces: noInterfaces }),
    /could not reach 192\.0\.2\.10:22\. A firewall may be dropping SSH/,
  );
  assert.match(
    await explainSSHUnavailable('192.0.2.10', 22, { connect: fake('ENETUNREACH'), interfaces: noInterfaces }),
    /no route to 192\.0\.2\.10/,
  );
});

test('a guest address inside the controller’s own Docker network is reported before probing', async () => {
  const interfaces = {
    lo: [{ family: 'IPv4', address: '127.0.0.1', netmask: '255.0.0.0', internal: true }],
    eth0: [{ family: 'IPv4', address: '192.168.16.3', netmask: '255.255.240.0', internal: false }],
  };
  assert.deepEqual(overlappingLocalNetwork('192.168.25.5', interfaces), { name: 'eth0', cidr: '192.168.16.0/20' });
  assert.equal(overlappingLocalNetwork('192.168.32.5', interfaces), null);
  assert.equal(overlappingLocalNetwork('fe80::1', interfaces), null);
  let probed = false;
  const message = await explainSSHUnavailable('192.168.25.5', 22, {
    interfaces,
    connect: () => {
      probed = true;
      throw Error('must not probe');
    },
  });
  assert.equal(probed, false);
  assert.match(message, /192\.168\.25\.5 is inside the controller’s own network 192\.168\.16\.0\/20 \(eth0\)/);
});
