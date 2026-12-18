import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'storage-audit-'));
process.env.JWT_SECRET = 'a'.repeat(64);
process.env.JWT_REFRESH_SECRET = 'b'.repeat(64);
const { createApp } = await import('../src/app.js');
const { requireRole } = await import('../src/security.js');
test('failed node storage prevents a complete cluster total while preserving available readings', async () => {
  const requests = [],
    provider = http.createServer((req, res) => {
      requests.push({ method: req.method, path: req.url });
      let data;
      if (req.url === '/api2/json/nodes')
        data = [
          { node: 'a', status: 'online' },
          { node: 'b', status: 'online' },
        ];
      else if (req.url === '/api2/json/storage') data = [{ storage: 'local', shared: 0 }];
      else if (req.url === '/api2/json/nodes/a/storage')
        data = [{ storage: 'local', type: 'dir', shared: 0, active: 1, enabled: 1, total: 100, used: 40, avail: 60 }];
      else if (req.url === '/api2/json/nodes/b/storage') {
        res.statusCode = 403;
        return res.end('{"error":"Permission denied"}');
      } else {
        res.statusCode = 404;
        return res.end('{}');
      }
      res.end(JSON.stringify({ data }));
    });
  await new Promise(r => provider.listen(0, '127.0.0.1', r));
  process.env.PROXMOX_URL = `http://127.0.0.1:${provider.address().port}`;
  process.env.PROXMOX_TOKEN_ID = 'fixture@pve!test';
  process.env.PROXMOX_TOKEN_SECRET = 'fixture';
  const sample = { services: [], alerts: [], hosts: [], metrics: [] },
    app = createApp({
      authenticate: (req, res, next) => {
        req.user = { sub: 'fixture', role: 'viewer' };
        next();
      },
      authorize: requireRole,
      audit: async () => {},
      monitor: { sample: async () => sample, invalidate: () => {} },
      db: { query: async () => ({ rows: [] }) },
    }),
    server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/storage`);
    assert.equal(response.status, 200);
    const d = await response.json();
    assert.ok(d.errors.some(e => e.includes('b storage')));
    assert.equal(d.summary.complete, false);
    assert.equal(d.summary.capacity, null);
    assert.equal(d.summary.measuredCapacity, 100);
    assert.deepEqual(d.summary.coverage.missingNodes, ['b']);
    const configResponse = await fetch(`http://127.0.0.1:${server.address().port}/api/proxmox/storage/configuration`);
    assert.equal(configResponse.status, 200);
    const config = await configResponse.json();
    assert.equal(config.resources[0].id, 'local');
    assert.equal(config.resources[0].enabled, true);
    assert.ok(requests.every(r => r.method === 'GET'));
  } finally {
    await new Promise(r => server.close(r));
    await new Promise(r => provider.close(r));
    delete process.env.PROXMOX_URL;
    delete process.env.PROXMOX_TOKEN_ID;
    delete process.env.PROXMOX_TOKEN_SECRET;
    fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
  }
});

const { storageInventory, storageSummary, storageConfiguration } = await import('../src/storage.js');
const { datasetInventory } = await import('../src/datasets.js');
test('successful empty-node inventories count as covered and malformed nodes remain missing', async () => {
  for (const malformed of [false, true]) {
    const query = async p =>
      p === '/nodes'
        ? [{ node: 'a' }, { node: 'b' }]
        : p === '/storage'
          ? []
          : p.includes('/a/')
            ? [{ storage: 'local', shared: 0, active: 1, total: 100, used: 40, avail: 60 }]
            : malformed
              ? {}
              : [];
    const d = await storageInventory(query);
    assert.equal(d.coverage.complete, !malformed);
    assert.deepEqual(d.coverage.missingNodes, malformed ? ['b'] : []);
    if (!malformed) assert.ok(d.coverage.readNodes.includes('b'));
    const summary = storageSummary(
      d.resources.map(p => ({ ...p, provider: 'proxmox' })),
      d.coverage,
    );
    assert.equal(summary.capacity, malformed ? null : 100);
  }
});
test('shared-pool totals prefer current online complete readings without double counting', () => {
  const shared = { provider: 'proxmox', name: 'nfs', shared: true };
  const summary = storageSummary([
    { ...shared, id: 'a/nfs', status: 'online', capacity: 100, used: null, available: null },
    { ...shared, id: 'b/nfs', status: 'online', capacity: 100, used: 40, available: 60 },
    { ...shared, id: 'c/nfs', status: 'offline', capacity: 200, used: 50, available: 150 },
  ]);
  assert.equal(summary.complete, true);
  assert.equal(summary.capacity, 100);
  assert.equal(summary.pools, 1);
  assert.equal(summary.distribution[0].id, 'b/nfs');
});
test('dataset pool summaries preserve missing-node and unavailable TrueNAS coverage', async () => {
  const row = {
    id: 'a/local',
    name: 'local',
    node: 'a',
    provider: 'proxmox',
    shared: false,
    status: 'online',
    capacity: 100,
    used: 40,
    available: 60,
  };
  const base = {
    proxmox: true,
    inventory: async () => ({ resources: [row], errors: [], coverage: { complete: false, missingNodes: ['b'] } }),
    query: async () => [],
  };
  const partial = await datasetInventory(base);
  assert.equal(partial.summary.capacity, null);
  assert.deepEqual(partial.summary.coverage.missingNodes, ['b']);
  const tnUnavailable = await datasetInventory({
    ...base,
    inventory: async () => ({ resources: [row], errors: [], coverage: { complete: true } }),
    truenasEnabled: true,
    tn: async () => [],
    snapshot: {},
  });
  assert.equal(tnUnavailable.summary.complete, false);
  assert.equal(tnUnavailable.summary.capacity, null);
});

test('storage inventory distinguishes node assignments from globally disabled or offline storage', async () => {
  const configs = [
    { storage: 'backup-ssd', nodes: 'node01', type: 'dir', path: '/mnt/backup', content: 'backup', shared: 0 },
    {
      storage: 'media-storage',
      nodes: 'node02',
      type: 'dir',
      path: '/mnt/pve/media-storage',
      is_mountpoint: 1,
      content: 'backup',
      shared: 0,
    },
    { storage: 'paused', nodes: 'node01', disable: 1, shared: 0 },
  ];
  const query = async path =>
    path === '/nodes'
      ? [{ node: 'node01' }, { node: 'node02' }]
      : path === '/storage'
        ? configs
        : path.includes('/node01/')
          ? [
              { storage: 'backup-ssd', active: 1, enabled: 1, total: 100, used: 30, avail: 70 },
              { storage: 'media-storage', active: 0, enabled: 0 },
              { storage: 'paused', active: 0, enabled: 0 },
            ]
          : [
              { storage: 'backup-ssd', active: 0, enabled: 0 },
              { storage: 'media-storage', active: 0, enabled: 1 },
            ];
  const result = await storageInventory(query),
    foreign = result.resources.find(row => row.id === 'node02/backup-ssd'),
    offline = result.resources.find(row => row.id === 'node02/media-storage');
  assert.equal(foreign, undefined);
  assert.ok(result.resources.every(row => row.applicable !== false));
  assert.equal(offline.status, 'offline');
  assert.match(offline.availabilityReason, /required mount point.*media-storage/);
  assert.equal(result.resources.find(row => row.id === 'node01/paused').status, 'disabled');
  const summary = storageSummary(
    result.resources.map(row => ({ ...row, provider: 'proxmox' })),
    result.coverage,
  );
  assert.equal(summary.notAssigned, 0);
  assert.equal(summary.pools, 3);
  assert.equal(summary.capacity, 100);
});
test('registered storage missing from a node response remains visible without fabricated capacity', async () => {
  const result = await storageInventory(async path =>
    path === '/nodes'
      ? [{ node: 'node01' }]
      : path === '/storage'
        ? [{ storage: 'registered', nodes: 'node01', type: 'dir', path: '/mnt/data', shared: 0 }]
        : [],
  );
  assert.equal(result.resources.length, 1);
  const row = result.resources[0];
  assert.equal(row.reported, false);
  assert.equal(row.status, 'unknown');
  assert.equal(row.capacity, null);
  assert.equal(row.scopeVerified, true);
  assert.equal(row.path, '/mnt/data');
});
test('unknown node assignment does not authorize storage configuration changes', async () => {
  const result = await storageInventory(async path =>
    path === '/nodes'
      ? [{ node: 'node01' }]
      : path === '/storage'
        ? []
        : [{ storage: 'unlisted', active: 1, total: 100, used: 20, avail: 80 }],
  );
  assert.equal(result.resources[0].scopeVerified, false);
  assert.equal(result.resources[0].scope, 'unknown');
  assert.equal(result.resources[0].status, 'online');
});

test('storage registered on an unreachable node stays visible with unavailable measurements', async () => {
  const result = await storageInventory(async path => {
    if (path === '/nodes') return [{ node: 'node01' }, { node: 'node02' }];
    if (path === '/storage')
      return [{ storage: 'backup-ssd', nodes: 'node02', type: 'dir', shared: 0, path: '/mnt/backup' }];
    if (path.includes('/node02/')) throw Error('Node unreachable');
    return [];
  });
  assert.equal(result.resources.length, 1);
  assert.equal(result.resources[0].id, 'node02/backup-ssd');
  assert.equal(result.resources[0].status, 'unknown');
  assert.equal(result.resources[0].capacity, null);
  assert.match(result.resources[0].availabilityReason, /Node unreachable/);
  assert.equal(result.coverage.complete, false);
  assert.deepEqual(result.coverage.missingNodes, ['node02']);
});

test('cluster storage configuration stays enabled independently of node activity and exposes no credentials', async () => {
  const paths = [];
  const result = await storageConfiguration(async path => {
    paths.push(path);
    if (path !== '/storage') throw Error('Nodes offline');
    return [
      {
        storage: 'media-storage',
        type: 'dir',
        content: 'images, backup,iso',
        path: '/mnt/pve/media-storage',
        nodes: 'node02',
        active: 0,
        enabled: 0,
        password: 'hidden-password',
        username: 'private-user',
        secret: 'hidden-secret',
      },
      { storage: 'local-lvm', type: 'lvmthin', content: 'images,rootdir', vgname: 'pve', thinpool: 'data' },
      { storage: 'disabled', disable: 1, shared: 1 },
      { storage: 'invalid', disable: 'unexpected' },
    ];
  });
  assert.deepEqual(paths, ['/storage']);
  assert.equal(result.resources.length, 4);
  assert.equal(result.resources[0].enabled, true);
  assert.deepEqual(result.resources[0].nodes, ['node02']);
  assert.deepEqual(result.resources[0].content, ['images', 'backup', 'iso']);
  assert.equal(result.resources[1].enabled, true);
  assert.deepEqual(result.resources[1].nodes, []);
  assert.equal(result.resources[2].enabled, false);
  assert.equal(result.resources[2].shared, true);
  assert.equal(result.resources[3].enabled, null);
  assert.ok(!JSON.stringify(result).includes('hidden-'));
  assert.ok(!JSON.stringify(result).includes('private-user'));
});
test('invalid cluster storage configuration is not shown as an empty or enabled inventory', async () => {
  for (const value of [{}, [null], [{ type: 'dir' }]])
    await assert.rejects(() => storageConfiguration(async () => value), { status: 502 });
  assert.deepEqual((await storageConfiguration(async () => [])).resources, []);
});

test('unavailable TrueNAS inventory cannot look like a successful empty disk or snapshot report', async () => {
  const priorUrl = process.env.TRUENAS_URL,
    priorKey = process.env.TRUENAS_API_KEY;
  process.env.TRUENAS_URL = 'https://truenas.fixture';
  process.env.TRUENAS_API_KEY = 'fixture';
  let sample = {
    services: [{ provider: 'truenas', status: 'error', error: 'Fixture authentication rejected' }],
    alerts: [],
    hosts: [],
    metrics: [],
    sampledAt: new Date().toISOString(),
  };
  const app = createApp({
      authenticate: (req, res, next) => {
        req.user = { sub: 'fixture', role: 'viewer' };
        next();
      },
      authorize: requireRole,
      audit: async () => {},
      monitor: { sample: async () => sample, invalidate: () => {} },
      db: { query: async () => ({ rows: [] }) },
    }),
    server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  try {
    const root = `http://127.0.0.1:${server.address().port}/api`;
    const disks = await (await fetch(root + '/storage/disks')).json();
    assert.deepEqual(disks.resources, []);
    assert.ok(disks.errors.some(e => /TrueNAS disk inventory unavailable/.test(e)));
    sample = {
      ...sample,
      services: [{ provider: 'truenas', status: 'partial' }],
      truenas: { pools: [], snapshots: [], errors: ['pool.snapshot.query: Fixture permission denied'] },
    };
    const storage = await (await fetch(root + '/storage?view=pools')).json();
    assert.ok(storage.errors.some(e => e.includes('pool.snapshot.query')));
  } finally {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    for (const [key, value] of [
      ['TRUENAS_URL', priorUrl],
      ['TRUENAS_API_KEY', priorKey],
    ]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('a single connected node never exposes storage assigned only to another node', async () => {
  const result = await storageInventory(async path =>
    path === '/nodes'
      ? [{ node: 'node01', status: 'online' }]
      : path === '/storage'
        ? [
            { storage: 'local', type: 'dir' },
            { storage: 'media-storage', type: 'dir', nodes: 'node02' },
          ]
        : [
            { storage: 'local', active: 1, enabled: 1, total: 100, used: 30, avail: 70 },
            { storage: 'media-storage', active: 0, enabled: 0 },
          ],
  );
  assert.deepEqual(
    result.resources.map(row => row.id),
    ['node01/local'],
  );
  assert.deepEqual(result.reportedNodes, ['node01']);
  assert.equal(result.coverage.complete, true);
});
