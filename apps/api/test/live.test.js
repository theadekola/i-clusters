import { resolveActionApproval } from '../src/action-approval.js';
import { issueGrant, approvalTargetForPath } from '../src/ssh-access.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.JWT_SECRET = 'a'.repeat(64);
process.env.JWT_REFRESH_SECRET = 'b'.repeat(64);
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'iclusters-live-test-'));
const requests = [];
let nodeDetails = false;
const upstream = http.createServer(async (req, res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const body = Object.fromEntries(new URLSearchParams(raw));
  requests.push({ path: req.url, method: req.method, body });
  let data;
  if (
    req.method === 'POST' &&
    /^\/api2\/json\/nodes\/pve\/(?:qemu\/101|lxc\/103)\/status\/(?:start|shutdown|reboot)$/.test(req.url)
  )
    data = 'UPID:guest-power';
  else if (req.url === '/api2/json/cluster/resources')
    data = [
      { type: 'node', node: 'pve', status: 'online', cpu: 0.42, mem: 4, maxmem: 8, maxcpu: 4, uptime: 1000 },
      {
        type: 'qemu',
        node: 'pve',
        vmid: 101,
        name: 'actual-guest',
        status: 'running',
        cpu: 0.1,
        mem: 2,
        maxmem: 4,
        disk: 25,
        maxdisk: 100,
      },
      {
        type: 'lxc',
        node: 'pve',
        vmid: 103,
        name: 'actual-lxc',
        status: 'running',
        cpu: 0.05,
        mem: 1,
        maxmem: 2,
        disk: 4,
        maxdisk: 8,
        uptime: 300,
      },
      {
        type: 'storage',
        id: 'storage/pve/backup',
        node: 'pve',
        storage: 'backup',
        status: 'available',
        disk: 50,
        maxdisk: 100,
      },
    ];
  else if (req.url.startsWith('/api2/json/nodes/pve/tasks?'))
    data = [
      {
        upid: 'running-task',
        node: 'pve',
        type: 'vzdump',
        status: 'RUNNING',
        starttime: Math.floor(Date.now() / 1000),
      },
    ];
  else if (req.url === '/api2/json/nodes/pve/tasks/running-task/status') data = { status: 'running' };
  else if (req.url === '/api2/json/nodes/pve/tasks/running-task' && req.method === 'DELETE') data = null;
  else if (req.url === '/api2/json/nodes/pve/tasks/test-task/status') data = { status: 'stopped', exitstatus: 'OK' };
  else if (req.url === '/api2/json/nodes/pve/tasks/test-task/log?limit=500&start=500')
    data = [{ n: 501, t: 'next page' }];
  else if (req.url === '/api2/json/cluster/status')
    data = [
      { type: 'cluster', name: 'actual-cluster', quorate: 1 },
      { type: 'node', name: 'pve', ip: '192.0.2.10', online: 1 },
    ];
  else if (req.url === '/api2/json/cluster/nextid') data = 104;
  else if (req.url === '/api2/json/nodes/pve/lxc' && req.method === 'POST') data = 'UPID:create-ct';
  else if (req.url === '/api2/json/nodes/pve/tasks/test-task/log?limit=500') data = [{ n: 1, t: 'actual task log' }];
  else if (req.url === '/api2/json/nodes/pve/status' && req.method === 'POST') data = null;
  else if (req.url === '/api2/json/nodes/pve/version') data = { version: 'test-version' };
  else if (req.url === '/api2/json/nodes/pve/config') data = { description: 'Test node' };
  else if (req.url === '/api2/json/nodes/pve/syslog?limit=200') data = [{ n: 1, t: 'actual system log' }];
  else if (req.url === '/api2/json/nodes/pve/qemu/101/status/current')
    data = { status: 'running', cpu: 0.1, mem: 2, maxmem: 4, uptime: 500 };
  else if (req.url.split('?')[0] === '/api2/json/nodes/pve/qemu/101/config')
    data = {
      name: req.url.endsWith('?current=1') ? 'actual-guest' : 'pending-name',
      cores: 2,
      memory: 4096,
      ostype: 'l26',
      agent: '1',
    };
  else if (req.url === '/api2/json/nodes/pve/qemu/101/snapshot') data = [{ name: 'baseline', snaptime: 1700000000 }];
  else if (req.url === '/api2/json/nodes/pve/qemu/101/rrddata?timeframe=hour&cf=AVERAGE')
    data = [{ time: 1700000000, cpu: 0.12, mem: 2147483648, netin: 1024, netout: 512 }];
  else if (req.url === '/api2/json/nodes/pve/qemu/101/agent/get-osinfo')
    data = { result: { 'pretty-name': 'Ubuntu 24.04 LTS' } };
  else if (req.url === '/api2/json/nodes/pve/qemu/101/agent/get-fsinfo')
    data = { result: [{ name: '/dev/sda1', type: 'ext4', 'total-bytes': 80, 'used-bytes': 20 }] };
  else if (req.url === '/api2/json/nodes/pve/qemu/101/agent/network-get-interfaces')
    data = { result: [{ name: 'eth0', 'ip-addresses': [{ 'ip-address': '192.0.2.50', 'ip-address-type': 'ipv4' }] }] };
  else if (req.url === '/api2/json/nodes/pve/lxc/103/status/current')
    data = { status: 'running', cpu: 0.05, mem: 1, maxmem: 2, uptime: 300 };
  else if (req.url === '/api2/json/nodes/pve/lxc/103/config')
    data = { hostname: 'actual-lxc', cores: 1, memory: 512, rootfs: 'local-lvm:8', ostype: 'debian', unprivileged: 1 };
  else if (req.url === '/api2/json/nodes/pve/lxc/103/rrddata?timeframe=hour&cf=AVERAGE')
    data = [{ time: 1700000000, cpu: 0.05, mem: 1024, disk: 4096, netin: 256, netout: 128 }];
  else if (req.url === '/api2/json/nodes/pve/lxc/103/snapshot' && req.method === 'GET')
    data = [{ name: 'ct-baseline', snaptime: 1700000000 }];
  else if (req.url === '/api2/json/nodes/pve/lxc/103/snapshot' && req.method === 'POST') data = 'UPID:lxc-snapshot';
  else if (req.url === '/api2/json/nodes/pve/lxc/103/interfaces') data = [{ name: 'eth0', inet: '192.0.2.60/24' }];
  else if (nodeDetails && req.url === '/api2/json/nodes/pve/services')
    data = [{ name: 'pveproxy', service: 'pveproxy', state: 'running', 'unit-state': 'enabled' }];
  else if (nodeDetails && req.url === '/api2/json/nodes/pve/status')
    data = { cpu: 0.65, memory: { used: 6, total: 8 }, uptime: 9000, cpuinfo: { cpus: 8 } };
  else if (nodeDetails && req.url === '/api2/json/nodes/pve/qemu' && req.method === 'GET')
    data = [{ vmid: 102, name: 'node-discovered-guest', status: 'running', mem: 2, maxmem: 4 }];
  else if (nodeDetails && req.url === '/api2/json/nodes/pve/lxc')
    data = [{ vmid: 103, name: 'actual-lxc', status: 'running' }];
  else if (req.url === '/api2/json/cluster/backup' && req.method === 'GET')
    data = [
      { id: 'job', comment: 'Real job', node: 'pve', vmid: '101', storage: 'backup', schedule: '02:00', enabled: 1 },
    ];
  else if (req.url === '/api2/json/cluster/backup/job')
    data =
      req.method === 'GET'
        ? { id: 'job', node: 'pve', vmid: '101', storage: 'backup', mode: 'snapshot', enabled: 1 }
        : null;
  else if (req.url === '/api2/json/nodes') data = [{ node: 'pve', status: 'online' }];
  else if (req.url === '/api2/json/nodes/pve/network' && req.method === 'GET')
    data = [
      {
        iface: 'vmbr0',
        type: 'bridge',
        active: '1',
        bridge_ports: 'eno1',
        cidr: '192.0.2.10/24',
        bridge_vlan_aware: 1,
      },
      { iface: 'vmbr0.20', type: 'vlan', active: true, 'vlan-id': 20, 'vlan-raw-device': 'vmbr0' },
    ];
  else if (req.url === '/api2/json/nodes/pve/network' && req.method === 'POST') data = null;
  else if (req.url === '/api2/json/nodes/pve/network' && req.method === 'PUT') data = 'UPID:network-reload';
  else if (req.url === '/api2/json/nodes/pve/network/vmbr1' && req.method === 'PUT') data = null;
  else if (req.url === '/api2/json/nodes/pve/dns') data = { dns1: '192.0.2.1', search: 'example.test' };
  else if (req.url === '/api2/json/nodes/pve/rrddata?timeframe=day&cf=AVERAGE')
    data = [{ time: 1700000000, netin: 125000, netout: 250000 }];
  else if (req.url === '/api2/json/storage' && req.method === 'GET')
    data = [{ storage: 'backup', type: 'nfs', shared: 1 }];
  else if (req.url === '/api2/json/storage' && req.method === 'POST') data = null;
  else if (req.url === '/api2/json/storage/backup' && req.method === 'PUT') data = null;
  else if (req.url === '/api2/json/nodes/pve/storage')
    data = [
      {
        storage: 'backup',
        type: 'nfs',
        shared: 1,
        active: 1,
        enabled: 1,
        total: 100,
        used: 60,
        avail: 40,
        content: 'backup',
      },
      {
        storage: 'local-lvm',
        type: 'lvmthin',
        active: 1,
        enabled: 1,
        content: 'images,rootdir',
        avail: 100 * 1024 ** 3,
      },
      { storage: 'local', type: 'dir', active: 1, enabled: 1, content: 'vztmpl' },
    ];
  else if (req.url === '/api2/json/nodes/pve/storage/local/content?content=vztmpl')
    data = [{ content: 'vztmpl', volid: 'local:vztmpl/debian.tar.zst' }];
  else if (req.url === '/api2/json/nodes/pve/storage/backup/status') data = { total: 100, used: 60, avail: 40 };
  else if (req.url === '/api2/json/nodes/pve/storage/backup/content')
    data = [{ volid: 'backup:backup/test', content: 'backup', size: 50 }];
  else if (req.url === '/api2/json/nodes/pve/storage/backup/rrddata?timeframe=day&cf=AVERAGE')
    data = [{ time: 1700000000, total: 100, used: 60 }];
  else if (req.url === '/api2/json/nodes/pve/storage?content=backup') data = [{ storage: 'backup', active: 1 }];
  else if (req.url === '/api2/json/nodes/pve/storage/backup/content?content=backup')
    data = [
      { volid: 'backup:backup/vzdump-qemu-101.vma.zst', subtype: 'qemu', vmid: 101, size: 1234, ctime: 1700000000 },
    ];
  else if (req.url === '/api2/json/cluster/backup' && req.method === 'POST') data = null;
  else if (req.url === '/api2/json/nodes/pve/services/sshd/restart' && req.method === 'POST')
    data = 'UPID:service-task';
  else if (req.url.includes('/prunebackups') && req.method === 'GET')
    data = [{ volid: 'backup:old', vmid: 101, mark: 'remove' }];
  else if (
    req.url.includes('/vzdump') ||
    req.url === '/api2/json/nodes/pve/qemu' ||
    req.url.includes('/prunebackups') ||
    req.url.includes('/status/start')
  )
    data = 'UPID:real-task';
  else {
    res.statusCode = 404;
    data = null;
  }
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ data }));
});
await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
process.env.PROXMOX_URL = `http://127.0.0.1:${upstream.address().port}`;
process.env.PROXMOX_TOKEN_ID = 'test@pve!test';
process.env.PROXMOX_TOKEN_SECRET = 'test';
const { createApp } = await import('../src/app.js');
const { requireRole } = await import('../src/security.js');
const { createMonitor } = await import('../src/monitor.js');
const { proxmoxSnapshot } = await import('../src/connectors.js');
const { restoreArchive, retention } = await import('../src/infrastructure.js');
const audit = [];
const noData = {
  sampledAt: new Date().toISOString(),
  services: [{ name: 'docker', provider: 'docker', status: 'not-configured' }],
  hosts: [],
  metrics: [],
  alerts: [],
};
const app = createApp({
  authenticate: (req, res, next) => {
    req.user = { sub: 'user', email: 'owner@test', name: 'Test', role: req.headers['x-test-role'] || 'owner' };
    next();
  },
  authorize: requireRole,
  audit: async (...args) => audit.push(args),
  monitor: { sample: async () => structuredClone(noData), invalidate: () => {} },
  db: { query: async () => ({ rows: [], rowCount: 0 }) },
});
const server = app.listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
const url = `http://127.0.0.1:${server.address().port}`;
async function call(endpoint, method = 'GET', body, headers = {}) {
  if (headers['X-IClusters-Confirm']) {
    const approval = await resolveActionApproval(endpoint, body, method);
    const legacy = /^\/proxmox\/node\//.test(endpoint) ? `node:${endpoint.split('/')[3]}` : null;
    if (approval || legacy)
      headers = {
        ...headers,
        'X-IClusters-SSH-Grant': issueGrant('user', method, endpoint, body, approval?.scope || legacy),
      };
  }
  const response = await fetch(`${url}/api${endpoint}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, body: await response.json() };
}
try {
  await test('VM and CT start/shutdown/reboot require node approval and reach the exact provider status endpoint', async () => {
    for (const [kind, providerKind, id] of [
      ['vm', 'qemu', '101'],
      ['lxc', 'lxc', '103'],
    ])
      for (const operation of ['start', 'shutdown', 'reboot']) {
        const endpoint = `/actions/proxmox/${kind}/${id}/${operation}`,
          body = { node: 'pve' },
          before = requests.length;
        const challenge = await call(endpoint, 'POST', body);
        assert.equal(challenge.status, operation === 'start' ? 428 : 409);
        assert.equal(challenge.body.sshTarget, 'node:pve');
        assert.equal(requests.length, before);
        const headers = { 'X-IClusters-SSH-Grant': issueGrant('user', 'POST', endpoint, body) };
        if (challenge.body.confirmationPhrase) headers['X-IClusters-Confirm'] = challenge.body.confirmationPhrase;
        const result = await call(endpoint, 'POST', body, headers);
        assert.equal(result.status, 200);
        assert.equal(result.body.result.task, 'UPID:guest-power');
        assert.equal(requests.at(-1).path, `/api2/json/nodes/pve/${providerKind}/${id}/status/${operation}`);
        assert.equal(requests.at(-1).method, 'POST');
      }
  });
  await test('guest installation requires owner and confirmation bound to the guest payload', async () => {
    const endpoint = '/node-agents/guest/setup',
      body = { host: 'fixture:lxc/131' };
    assert.equal((await call(endpoint, 'POST', body, { 'x-test-role': 'viewer' })).status, 403);
    const challenge = await call(endpoint, 'POST', body);
    assert.equal(challenge.status, 404);
    assert.equal(challenge.body.confirmationPhrase, undefined);
    assert.equal((await call(endpoint, 'POST', { host: 'fixture:lxc/132' })).status, 404);
    assert.equal((await call(endpoint, 'POST', body)).status, 404);
    assert.equal((await call('/node-agent/setup-script', 'POST', {})).status, 401);
  });
  await test('guest setup requires a guest-bound password grant before delivering a setup job', async () => {
    const pairing = await call('/node-agents/pairing', 'POST', {}),
      paired = await call('/node-agent/pair', 'POST', { code: pairing.body.code, name: 'pve' }),
      agentHeaders = { Authorization: 'Bearer ' + paired.body.token };
    const report = {
      version: 3,
      hosts: [{ id: 'qemu/101', name: 'actual-guest', setup: true, status: 'setup_available', online: false }],
      results: [],
    };
    try {
      await call('/node-agent/poll', 'POST', report, agentHeaders);
      const endpoint = '/node-agents/guest/setup',
        body = { host: paired.body.id + ':qemu/101' };
      assert.equal((await call(endpoint, 'POST', body, { 'x-test-role': 'operator' })).status, 403);
      const challenge = await call(endpoint, 'POST', body);
      assert.equal(challenge.status, 409);
      assert.equal(challenge.body.sshTarget, 'vm:pve:101');
      assert.equal(
        (await call(endpoint, 'POST', body, { 'x-iclusters-confirm': challenge.body.confirmationPhrase })).status,
        428,
      );
      assert.equal(
        (
          await call('/ssh/connect', 'POST', {
            mode: 'authorize',
            path: endpoint,
            method: 'POST',
            body,
            target: 'node:pve',
            host: 'attacker',
            username: 'root',
            password: 'not accepted',
            fingerprint: 'fake',
          })
        ).status,
        403,
      );
      const grant = issueGrant('user', 'POST', endpoint, body, 'vm:pve:101'),
        pending = call(endpoint, 'POST', body, {
          'x-iclusters-confirm': challenge.body.confirmationPhrase,
          'X-IClusters-SSH-Grant': grant,
        });
      let job;
      for (let attempt = 0; attempt < 20 && !job; attempt++) {
        await new Promise(r => setTimeout(r, 5));
        job = (await call('/node-agent/poll', 'POST', report, agentHeaders)).body.jobs[0];
      }
      assert.ok(job);
      assert.equal(job.operation, 'setup');
      assert.equal(job.host, 'qemu/101');
      await call(
        '/node-agent/poll',
        'POST',
        {
          ...report,
          results: [
            {
              id: job.id,
              status: 200,
              body: Buffer.from(JSON.stringify({ message: 'fixture setup complete' })).toString('base64'),
            },
          ],
        },
        agentHeaders,
      );
      assert.equal((await pending).status, 200);
      assert.equal(
        (
          await call(endpoint, 'POST', body, {
            'x-iclusters-confirm': challenge.body.confirmationPhrase,
            'X-IClusters-SSH-Grant': grant,
          })
        ).status,
        428,
      );
    } finally {
      await call('/node-agents/' + paired.body.id, 'DELETE');
    }
  });
  await test('node pairing requires owner, public polling requires agent credentials, and revoked agents stop authenticating', async () => {
    assert.equal((await call('/node-agents/pairing', 'POST', {}, { 'x-test-role': 'viewer' })).status, 403);
    const pairing = await call('/node-agents/pairing', 'POST', {});
    assert.equal(pairing.status, 200);
    const node = await call('/node-agent/pair', 'POST', { code: pairing.body.code, name: 'paired-pve' });
    assert.equal(node.status, 200);
    assert.equal((await call('/node-agent/pair', 'POST', { code: pairing.body.code, name: 'replay' })).status, 401);
    assert.equal((await call('/node-agent/poll', 'POST', { hosts: [], results: [] })).status, 401);
    assert.equal(
      (
        await call(
          '/node-agent/poll',
          'POST',
          { hosts: [{ id: 'lxc/130', name: 'guest-docker', online: true }], results: [] },
          { Authorization: 'Bearer ' + node.body.token },
        )
      ).status,
      200,
    );
    const hosts = await call('/docker/hosts');
    assert.equal(hosts.body.hosts[0].name, 'guest-docker');
    assert.ok(!JSON.stringify(hosts).includes(node.body.token));
    assert.equal((await call('/node-agents/' + node.body.id, 'DELETE')).status, 200);
    assert.equal(
      (
        await call(
          '/node-agent/poll',
          'POST',
          { hosts: [], results: [] },
          { Authorization: 'Bearer ' + node.body.token },
        )
      ).status,
      401,
    );
  });
  await test('unconfigured dashboard does not invent VM counts, health scores or history', async () => {
    const response = await call('/dashboard');
    assert.equal(response.status, 200);
    assert.equal(response.body.stats.vms, null);
    assert.equal(response.body.stats.containers, null);
    assert.equal(response.body.stats.health, undefined);
    assert.deepEqual(response.body.metrics, []);
    const missing = await call('/docker');
    assert.equal(missing.status, 503);
    assert.match(missing.body.error, /not configured/);
  });
  await test('guest backup rejects storage absent on its selected node before submitting a task', async () => {
    const { proxmoxBackup } = await import('../src/connectors.js');
    const before = requests.filter(r => r.url?.includes('/vzdump')).length;
    await assert.rejects(
      () => proxmoxBackup({ node: 'pve', vmid: '101', storage: 'missing-other-node' }),
      /not available on node pve/,
    );
    assert.equal(requests.filter(r => r.url?.includes('/vzdump')).length, before);
  });
  await test('operators can request action approval but cannot open arbitrary SSH shells or approve a different host', async () => {
    assert.equal(
      (
        await call(
          '/ssh/connect',
          'POST',
          { host: 'attacker', target: 'vm:pve:101', mode: 'shell' },
          { 'x-test-role': 'operator' },
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await call(
          '/ssh/fingerprint',
          'POST',
          { host: 'attacker', target: 'vm:pve:101' },
          { 'x-test-role': 'operator' },
        )
      ).status,
      403,
    );
    const result = await call(
      '/ssh/connect',
      'POST',
      {
        mode: 'authorize',
        host: 'attacker',
        port: 22,
        target: 'vm:pve:101',
        fingerprint: 'fake',
        username: 'root',
        password: 'wrong',
      },
      { 'x-test-role': 'operator' },
    );
    assert.equal(result.status, 403);
    assert.match(result.body.error, /actual target/);
  });
  await test('Proxmox metrics come from resource measurements', async () => {
    const result = await proxmoxSnapshot();
    assert.equal(result.nodes[0].cpu, 42);
    assert.equal(result.nodes[0].memoryPercent, 50);
    assert.equal(result.vms[0].name, 'actual-guest');
    assert.equal(result.vms[0].memoryTotal, 4);
    assert.equal(result.vms[0].diskPercent, 25);
    assert.equal(result.vms[0].diskFree, 60);
    assert.equal(result.vms.find(v => v.id === '102')?.disk ?? null, null);
    assert.equal(result.storage[0].usage, 60);
    assert.equal(result.storage[0].available, 40);
    assert.equal(result.clusterStatus[0].quorate, 1);
    assert.equal(result.nodes[0].ip, '192.0.2.10');
  });
  await test('node status fills real measurements and discovers guests beyond cluster summaries', async () => {
    nodeDetails = true;
    try {
      const result = await proxmoxSnapshot();
      assert.equal(result.nodes[0].cpu, 65);
      assert.equal(result.nodes[0].memoryPercent, 75);
      assert.equal(result.nodes[0].cores, 8);
      assert.ok(result.vms.some(v => v.id === '102'));
      assert.equal(result.lxc[0].id, '103');
      assert.equal(result.nodeServices[0].name, 'pveproxy');
    } finally {
      nodeDetails = false;
    }
  });
  await test('node service actions enforce roles, confirmation and return the actual provider task', async () => {
    const endpoint = '/proxmox/node/pve/service/sshd/restart';
    assert.equal((await call(endpoint, 'POST', {}, { 'x-test-role': 'operator' })).status, 403);
    const challenge = await call(endpoint, 'POST', {});
    assert.equal(challenge.status, 409);
    const result = await call(endpoint, 'POST', {}, { 'X-IClusters-Confirm': challenge.body.confirmationPhrase });
    assert.equal(result.status, 200);
    assert.equal(result.body.result.task, 'UPID:service-task');
  });
  await test('container creation enforces roles and validation, then returns the provider task', async () => {
    const body = {
      password: 'fixture-root-password',
      name: 'test-ct',
      node: 'pve',
      ostemplate: 'local:vztmpl/debian.tar.zst',
      storage: 'local-lvm',
    };
    assert.equal((await call('/proxmox/ct', 'POST', body, { 'x-test-role': 'viewer' })).status, 403);
    assert.equal((await call('/proxmox/ct', 'POST', { ...body, disk: -1 })).status, 400);
    const result = await call('/proxmox/ct', 'POST', body, { 'x-test-role': 'operator' });
    assert.equal(result.status, 200);
    assert.equal(result.body.result.task, 'UPID:create-ct');
    assert.equal(result.body.result.vmid, '104');
  });
  await test('cluster task inventory, paged logs and task stopping enforce permissions', async () => {
    const list = await call('/proxmox/tasks?hours=168');
    assert.equal(list.status, 200);
    assert.equal(list.body.tasks[0].upid, 'running-task');
    assert.ok(requests.at(-1).path.includes('source=all&limit=500&since='));
    assert.equal((await call('/tasks/pve/test-task/log?start=500')).body.logs[0].n, 501);
    assert.equal((await call('/tasks/pve/running-task', 'DELETE', {}, { 'x-test-role': 'operator' })).status, 403);
    const c = await call('/tasks/pve/running-task', 'DELETE', {});
    assert.equal(c.status, 409);
    const r = await call('/tasks/pve/running-task', 'DELETE', {}, { 'X-IClusters-Confirm': c.body.confirmationPhrase });
    assert.equal(r.status, 200);
    assert.equal(r.body.result.requested, true);
    const done = await call('/tasks/pve/test-task', 'DELETE', {});
    assert.equal(
      (await call('/tasks/pve/test-task', 'DELETE', {}, { 'X-IClusters-Confirm': done.body.confirmationPhrase }))
        .status,
      409,
    );
  });
  await test('settings expose runtime facts and validate authorized changes', async () => {
    const original = await call('/settings');
    assert.equal(original.status, 200);
    assert.equal(original.body.system.runtime, process.version);
    assert.equal(
      original.body.system.version,
      JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version,
    );
    assert.equal(typeof original.body.system.uptime, 'number');
    const body = { siteName: 'Live test hub', description: 'Test settings', refresh: 45 };
    assert.equal((await call('/settings', 'PUT', body, { 'x-test-role': 'operator' })).status, 403);
    assert.equal((await call('/settings', 'PUT', { ...body, refresh: 1 })).status, 400);
    assert.equal((await call('/settings', 'PUT', body)).status, 200);
    assert.equal((await call('/settings')).body.settings.siteName, 'Live test hub');
    await call('/settings', 'PUT', original.body.settings);
  });
  await test('task log viewer returns actual provider log lines', async () => {
    const result = await call('/tasks/pve/test-task/log');
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.logs, [{ n: 1, t: 'actual task log' }]);
  });
  await test('node power commands require admin and payload-bound confirmation', async () => {
    const endpoint = '/proxmox/node/pve/power/reboot';
    assert.equal((await call(endpoint, 'POST', {}, { 'x-test-role': 'operator' })).status, 403);
    const challenge = await call(endpoint, 'POST', {});
    assert.equal(challenge.status, 409);
    const result = await call(endpoint, 'POST', {}, { 'X-IClusters-Confirm': challenge.body.confirmationPhrase });
    assert.equal(result.status, 200);
    assert.equal(requests.at(-1).body.command, 'reboot');
    assert.match(result.body.result.message, /submitted/);
    const unsupported = '/proxmox/node/pve/power/erase',
      bad = await call(unsupported, 'POST', {});
    assert.equal(
      (await call(unsupported, 'POST', {}, { 'X-IClusters-Confirm': bad.body.confirmationPhrase })).status,
      400,
    );
  });
  await test('node detail and system log endpoints return actual readings and partial errors', async () => {
    const details = await call('/proxmox/node/pve/details');
    assert.equal(details.status, 200);
    assert.equal(details.body.version.version, 'test-version');
    assert.equal(details.body.config.description, 'Test node');
    assert.ok(details.body.errors.some(e => e.startsWith('status:')));
    const logs = await call('/proxmox/node/pve/logs');
    assert.deepEqual(logs.body.logs, [{ n: 1, t: 'actual system log' }]);
  });
  await test('VM details return live configuration, runtime, snapshots and guest-agent networking', async () => {
    const details = await call('/proxmox/vm/pve/101/details');
    assert.equal(details.status, 200);
    assert.equal(details.body.config.name, 'actual-guest');
    assert.equal(details.body.status.status, 'running');
    assert.equal(details.body.snapshots[0].name, 'baseline');
    assert.equal(details.body.interfaces.result[0].name, 'eth0');
    assert.equal(details.body.history[0].cpu, 0.12);
    assert.equal(details.body.os.result['pretty-name'], 'Ubuntu 24.04 LTS');
    assert.deepEqual(details.body.errors, []);
  });
  await test('restart monitoring reads only the selected guest power state or VM agent', async () => {
    for (const [kind, id, view, endpoint] of [
      ['vm', '101', 'power', 'qemu/101/status/current'],
      ['lxc', '103', 'power', 'lxc/103/status/current'],
      ['vm', '101', 'agent', 'qemu/101/agent/get-osinfo'],
    ]) {
      const from = requests.length;
      const result = await call(`/proxmox/${kind}/pve/${id}/details?view=${view}`);
      assert.equal(result.status, 200);
      if (view === 'power') assert.equal(result.body.status.status, 'running');
      else assert.equal(result.body.os.result['pretty-name'], 'Ubuntu 24.04 LTS');
      assert.deepEqual(
        requests.slice(from).map(r => r.path),
        ['/api2/json/nodes/pve/' + endpoint],
      );
    }
  });
  await test('LXC details and snapshots use live Proxmox endpoints', async () => {
    const details = await call('/proxmox/lxc/pve/103/details');
    assert.equal(details.status, 200);
    assert.equal(details.body.config.hostname, 'actual-lxc');
    assert.equal(details.body.status.status, 'running');
    assert.equal(details.body.snapshots[0].name, 'ct-baseline');
    assert.equal(details.body.interfaces[0].inet, '192.0.2.60/24');
    assert.equal(details.body.history[0].cpu, 0.05);
    assert.equal(details.body.history[0].netin, 256);
    assert.deepEqual(details.body.errors, []);
    const created = await call(
      '/actions/proxmox/lxc/103/snapshot',
      'POST',
      { node: 'pve', name: 'before-upgrade' },
      {
        'X-IClusters-SSH-Grant': issueGrant('user', 'POST', '/actions/proxmox/lxc/103/snapshot', {
          node: 'pve',
          name: 'before-upgrade',
        }),
      },
    );
    assert.equal(created.status, 200);
    assert.equal(created.body.result.task, 'UPID:lxc-snapshot');
    assert.equal(requests.at(-1).body.snapname, 'before-upgrade');
  });
  await test('storage inventory and history return measured values; writes require admin and confirmation', async () => {
    const inventory = await call('/proxmox/storage');
    assert.equal(inventory.body.resources[0].capacity, 100);
    assert.equal(inventory.body.resources[0].usage, 60);
    assert.equal(inventory.body.resources[0].shared, true);
    const details = await call('/proxmox/storage/pve/backup');
    assert.equal(details.body.history[0].used, 60);
    assert.equal(details.body.content[0].size, 50);
    const before = requests.length;
    const compact = await call('/proxmox/storage/pve/backup?history=0');
    assert.equal(compact.status, 200);
    assert.equal(compact.body.history, undefined);
    assert.equal(compact.body.content[0].size, 50);
    assert.equal(
      requests.slice(before).some(r => r.path.includes('/rrddata')),
      false,
    );
    const body = { type: 'nfs', storage: 'test-nfs', server: '192.0.2.4', export: '/backup' };
    assert.equal((await call('/proxmox/storage', 'POST', body, { 'x-test-role': 'operator' })).status, 403);
    const challenge = await call('/proxmox/storage', 'POST', body);
    assert.equal(challenge.status, 409);
    const saved = await call('/proxmox/storage', 'POST', body, {
      'X-IClusters-Confirm': challenge.body.confirmationPhrase,
    });
    assert.equal(saved.status, 200);
    assert.equal(requests.at(-1).body.export, '/backup');
    const invalid = { type: 'dir', storage: 'bad id', path: '/data' },
      approval = await call('/proxmox/storage', 'POST', invalid);
    assert.equal(
      (await call('/proxmox/storage', 'POST', invalid, { 'X-IClusters-Confirm': approval.body.confirmationPhrase }))
        .status,
      400,
    );
    const disabled = { enabled: false },
      confirm = await call('/proxmox/storage/backup/enabled', 'PUT', disabled);
    assert.equal(
      (
        await call('/proxmox/storage/backup/enabled', 'PUT', disabled, {
          'X-IClusters-Confirm': confirm.body.confirmationPhrase,
        })
      ).status,
      200,
    );
    assert.equal(requests.at(-1).body.disable, '1');
  });
  await test('network inventory, traffic and staged writes use real endpoints with role and confirmation checks', async () => {
    const inventory = await call('/proxmox/network');
    assert.equal(inventory.body.interfaces[0].status, 'up');
    assert.equal(inventory.body.interfaces[1].status, 'up');
    assert.equal(inventory.body.interfaces[1]['vlan-id'], 20);
    const map = await call('/network');
    assert.equal(map.body.interfaces[0].status, 'up');
    assert.ok(map.body.interfaces[0].displayAddresses.includes('192.0.2.10/24'));
    assert.deepEqual(map.body.interfaceCoverage, inventory.body.coverage);
    assert.equal(map.body.dockerNetworksReported, false);
    const dnsReport = await call('/network/dns');
    assert.equal(dnsReport.status, 200);
    assert.equal(dnsReport.body.resolvers[0].dns1, '192.0.2.1');
    const detail = await call('/proxmox/network/pve');
    assert.equal(detail.body.history[0].netin, 125000);
    assert.equal(detail.body.dns.dns1, '192.0.2.1');
    assert.deepEqual(detail.body.errors, []);
    const dns = {
      search: 'example.test',
      dns1: '',
      dns2: '2001:db8::1',
      dns3: '',
      expectedConfig: { search: 'example.test', dns1: '192.0.2.1', dns2: '', dns3: '' },
    };
    assert.equal((await call('/network/dns/pve', 'PUT', dns, { 'x-test-role': 'operator' })).status, 403);
    const dnsChallenge = await call('/network/dns/pve', 'PUT', dns);
    assert.equal(dnsChallenge.status, 409);
    const dnsSaved = await call('/network/dns/pve', 'PUT', dns, {
      'X-IClusters-Confirm': dnsChallenge.body.confirmationPhrase,
    });
    assert.equal(dnsSaved.status, 200);
    assert.equal(requests.at(-1).body.dns1, undefined);
    assert.equal(requests.at(-1).body.dns2, '2001:db8::1');
    const staleDns = { ...dns, expectedConfig: { ...dns.expectedConfig, dns1: '192.0.2.99' } },
      staleChallenge = await call('/network/dns/pve', 'PUT', staleDns);
    const beforeDns = requests.filter(r => r.method === 'PUT' && r.path.endsWith('/dns')).length;
    assert.equal(
      (
        await call('/network/dns/pve', 'PUT', staleDns, {
          'X-IClusters-Confirm': staleChallenge.body.confirmationPhrase,
        })
      ).status,
      409,
    );
    assert.equal(requests.filter(r => r.method === 'PUT' && r.path.endsWith('/dns')).length, beforeDns);
    const body = {
      iface: 'vmbr1',
      type: 'bridge',
      bridge_ports: 'eno2',
      autostart: '1',
      bridge_vlan_aware: '1',
      cidr: '192.0.2.20/24',
    };
    assert.equal((await call('/proxmox/network/pve', 'POST', body, { 'x-test-role': 'operator' })).status, 403);
    const challenge = await call('/proxmox/network/pve', 'POST', body);
    assert.equal(challenge.status, 409);
    assert.equal(
      (await call('/proxmox/network/pve', 'POST', body, { 'X-IClusters-Confirm': challenge.body.confirmationPhrase }))
        .status,
      200,
    );
    assert.equal(requests.at(-1).body.bridge_ports, 'eno2');
    assert.equal(requests.at(-1).body.bridge_vlan_aware, '1');
    const invalid = { iface: 'bad/name', type: 'vlan', 'vlan-id': 5000 },
      bad = await call('/proxmox/network/pve', 'POST', invalid);
    assert.equal(
      (await call('/proxmox/network/pve', 'POST', invalid, { 'X-IClusters-Confirm': bad.body.confirmationPhrase }))
        .status,
      400,
    );
    const edit = await call('/proxmox/network/pve/vmbr1', 'PUT', body);
    assert.equal(
      (await call('/proxmox/network/pve/vmbr1', 'PUT', body, { 'X-IClusters-Confirm': edit.body.confirmationPhrase }))
        .status,
      200,
    );
    assert.equal(requests.at(-1).body.iface, undefined);
    const apply = await call('/proxmox/network/pve', 'PUT', {});
    assert.equal(apply.status, 409);
    const done = await call(
      '/proxmox/network/pve',
      'PUT',
      {},
      { 'X-IClusters-Confirm': apply.body.confirmationPhrase },
    );
    assert.equal(done.body.result.task, 'UPID:network-reload');
  });
  await test('schedule creation writes provider configuration and running a job returns a task', async () => {
    const response = await call('/schedules', 'POST', {
      name: 'Nightly',
      node: 'pve',
      vmid: '101',
      storage: 'backup',
      schedule: '02:00',
      retention: 'keep-last=7',
    });
    assert.equal(response.status, 200);
    const sent = requests.find(r => r.path === '/api2/json/cluster/backup' && r.method === 'POST');
    assert.equal(sent.body.schedule, '02:00');
    assert.equal(sent.body['prune-backups'], 'keep-last=7');
    const run = await call('/backups/job/run', 'POST', {});
    assert.equal(run.status, 200);
    assert.equal(run.body.result.task, 'UPID:real-task');
    assert.match(run.body.message, /accepted/);
    assert.equal(audit.at(-1)[4], 'queued');
    const viewer = await call('/schedules', 'POST', {}, { 'x-test-role': 'viewer' });
    assert.equal(viewer.status, 403);
  });
  await test('restore refuses existing VM IDs and uses the real archive for a new guest', async () => {
    const points = (await call('/backups')).body.points;
    await assert.rejects(
      restoreArchive(points[0].id, { vmid: 101, node: 'pve', storage: 'local-lvm' }),
      /already exists/,
    );
    const result = await restoreArchive(points[0].id, { vmid: 202, node: 'pve', storage: 'local-lvm' });
    assert.equal(result.task, 'UPID:real-task');
    const request = requests.findLast(r => r.path === '/api2/json/nodes/pve/qemu');
    assert.equal(request.body.archive, 'backup:backup/vzdump-qemu-101.vma.zst');
    assert.equal(request.body.force, '0');
  });
  await test('cleanup needs payload-bound confirmation and rejects retain-nothing policies', async () => {
    assert.throws(() => retention('keep-last=0'), /at least one/);
    const params = { jobId: 'job', node: 'pve', storage: 'backup', rule: 'keep-last=7', vmid: '101' };
    const preview = await call('/retention/preview?' + new URLSearchParams(params));
    assert.equal(preview.status, 200);
    const body = { ...params, previewToken: preview.body.previewToken };
    const first = await call('/retention/run', 'POST', body);
    assert.equal(first.status, 409);
    const changed = await call(
      '/retention/run',
      'POST',
      { ...body, rule: 'keep-last=1' },
      { 'X-IClusters-Confirm': first.body.confirmationPhrase },
    );
    assert.equal(changed.status, 409);
    const approved = await call('/retention/run', 'POST', body, {
      'X-IClusters-Confirm': first.body.confirmationPhrase,
    });
    assert.equal(approved.status, 200);
    assert.equal(approved.body.result.task, 'UPID:real-task');
    assert.ok(requests.some(r => r.method === 'DELETE' && r.path.includes('/prunebackups?')));
  });
  await test('monitor handles unknown data, evaluates thresholds and preserves unresolved alerts during outages', async () => {
    let failing = false,
      cpu = 95;
    const state = {
      metrics: [],
      alerts: [],
      rules: [{ id: 'cpu', name: 'High CPU', metric: 'cpu', provider: 'proxmox', severity: 'warning', threshold: 90 }],
    };
    const monitor = createMonitor(
      {
        proxmox: {
          configured: () => true,
          read: async () => {
            if (failing) throw new Error('unreachable');
            return { nodes: [{ id: 'pve', name: 'pve', status: 'online', cpu, memory: 55 }], vms: [], storage: [] };
          },
        },
        docker: {
          configured: () => false,
          read: async () => {
            throw new Error('must not call');
          },
        },
      },
      { get: () => state, mutate: fn => fn(state) },
      async () => [],
    );
    const measured = await monitor.sample(true);
    assert.equal(measured.metrics.at(-1).cpu, 95);
    assert.equal(state.alerts[0].status, 'active');
    failing = true;
    await monitor.sample(true);
    assert.equal(state.metrics.at(-1).cpu, null);
    assert.equal(state.alerts.find(a => a.key.startsWith('rule:')).status, 'active');
    failing = false;
    cpu = 20;
    await monitor.sample(true);
    assert.equal(state.alerts.find(a => a.key.startsWith('rule:')).status, 'resolved');
  });
} finally {
  await new Promise(resolve => server.close(resolve));
  await new Promise(resolve => upstream.close(resolve));
}
