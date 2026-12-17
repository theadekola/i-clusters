import test from 'node:test';
import assert from 'node:assert/strict';
import { proxmoxSnapshot } from '../src/connectors.js';

test('offline node cannot erase healthy readings or contribute stale guest and storage measurements; recovery is fresh', async () => {
  let recovered = false;
  const calls = [];
  const query = async path => {
    calls.push(path);
    if (path === '/cluster/resources')
      return [
        { type: 'node', node: 'healthy', status: 'online' },
        {
          type: 'node',
          node: 'returning',
          status: recovered ? 'online' : 'offline',
          cpu: 0.99,
          mem: 999,
          maxmem: 1000,
        },
        { type: 'qemu', vmid: 123, node: 'returning', status: 'running', cpu: 0.99, mem: 999, maxmem: 1000 },
        {
          type: 'storage',
          id: 'returning/local',
          node: 'returning',
          storage: 'local',
          status: 'online',
          disk: 999,
          maxdisk: 1000,
        },
      ];
    if (path === '/nodes')
      return [
        { node: 'healthy', status: 'online' },
        { node: 'returning', status: recovered ? 'online' : 'offline' },
      ];
    if (path === '/cluster/status') return [{ type: 'cluster', quorate: recovered ? 1 : 0 }];
    if (path.endsWith('/status'))
      return {
        cpu: path.includes('healthy') ? 0.25 : 0.5,
        cpuinfo: { cpus: 8 },
        memory: { used: 40, total: 100 },
        uptime: 120,
      };
    if (path.endsWith('/storage'))
      return [{ storage: 'local', active: 1, enabled: 1, used: 30, total: 100, avail: 70 }];
    if (path.endsWith('/qemu') || path.endsWith('/lxc') || path.endsWith('/services')) return [];
    throw Error('Unexpected query ' + path);
  };
  const partial = await proxmoxSnapshot(query);
  assert.equal(partial.resourceInventoryComplete, true);
  assert.equal(partial.nodes.find(n => n.name === 'healthy').cpu, 25);
  assert.equal(partial.nodes.find(n => n.name === 'returning').cpu, null);
  assert.equal(partial.storage.find(s => s.node === 'healthy').used, 30);
  assert.equal(partial.storage.find(s => s.node === 'returning').used, null);
  assert.equal(partial.vms[0].status, 'unknown');
  assert.equal(partial.vms[0].reportedStatus, 'running');
  assert.equal(partial.vms[0].memory, null);
  assert.equal(partial.nodeCoverage.find(n => n.node === 'returning').status, 'offline');
  assert.ok(!calls.some(p => p.startsWith('/nodes/returning/')));
  recovered = true;
  calls.length = 0;
  const full = await proxmoxSnapshot(query);
  assert.equal(full.nodes.find(n => n.name === 'returning').cpu, 50);
  assert.equal(full.storage.find(s => s.node === 'returning').used, 30);
  assert.equal(full.nodeCoverage.find(n => n.node === 'returning').status, 'available');
  assert.ok(calls.includes('/nodes/returning/status'));
});

test('one denied node reading preserves successful sections and exposes its diagnostic', async () => {
  const snapshot = await proxmoxSnapshot(async path => {
    if (path === '/cluster/resources' || path === '/nodes')
      return [{ type: 'node', node: 'healthy', status: 'online' }];
    if (path === '/cluster/status') return [];
    if (path.endsWith('/services')) throw Error('HTTP 403');
    if (path.endsWith('/status')) return { cpu: 0.2, cpuinfo: { cpus: 4 }, memory: { used: 25, total: 100 } };
    return [];
  });
  assert.equal(snapshot.nodes[0].cpu, 20);
  assert.equal(snapshot.nodes[0].memoryPercent, 25);
  assert.equal(snapshot.nodeCoverage[0].status, 'partial');
  assert.match(snapshot.errors[0], /services.*403/);
  assert.ok(snapshot.nodeCoverage[0].readings.includes('status'));
});

test('successful node inventory removes departed nodes and their stale guests/storage without probing them', async () => {
  const calls = [];
  let includeRemoved = true;
  const query = async path => {
    calls.push(path);
    if (path === '/cluster/resources')
      return [
        { type: 'node', node: 'node01', status: 'online' },
        { type: 'node', node: 'node02', status: 'online' },
        { type: 'qemu', vmid: 200, node: 'node02', status: 'running' },
        { type: 'lxc', vmid: 201, node: 'node02', status: 'running' },
        { type: 'storage', node: 'node02', storage: 'media', status: 'online' },
      ];
    if (path === '/nodes')
      return [{ node: 'node01', status: 'online' }, ...(includeRemoved ? [{ node: 'node02', status: 'offline' }] : [])];
    if (path === '/cluster/status') return [];
    if (path.endsWith('/status')) return { cpu: 0.2, memory: { used: 20, total: 100 } };
    return [];
  };
  const before = await proxmoxSnapshot(query);
  assert.equal(before.nodes.length, 2);
  assert.equal(before.vms.length, 1);
  assert.equal(before.vms[0].status, 'unknown');
  includeRemoved = false;
  calls.length = 0;
  const after = await proxmoxSnapshot(query);
  assert.deepEqual(after.nodeInventory, { complete: true, members: ['node01'] });
  assert.deepEqual(
    after.nodes.map(n => n.name),
    ['node01'],
  );
  assert.deepEqual(after.vms, []);
  assert.deepEqual(after.lxc, []);
  assert.ok(!after.storage.some(s => s.node === 'node02'));
  assert.ok(!after.nodeCoverage.some(n => n.node === 'node02'));
  assert.ok(!calls.some(p => p.startsWith('/nodes/node02/')));
});
test('failed node discovery retains reported nodes instead of declaring them removed', async () => {
  const result = await proxmoxSnapshot(async path => {
    if (path === '/cluster/resources')
      return [
        { type: 'node', node: 'node02', status: 'offline' },
        { type: 'qemu', vmid: 200, node: 'node02', status: 'running' },
      ];
    if (path === '/nodes') throw Error('permission denied');
    if (path === '/cluster/status') return [];
    throw Error('Unexpected ' + path);
  });
  assert.equal(result.nodeInventory.complete, false);
  assert.equal(result.nodes[0].name, 'node02');
  assert.equal(result.vms[0].status, 'unknown');
  assert.ok(result.errors.some(e => e.includes('Node inventory')));
});

test('successful per-node inventories remove deleted guests and storage while failed sections retain uncertainty', async () => {
  let denied = false;
  const query = async path => {
    if (path === '/cluster/resources')
      return [
        { type: 'node', node: 'one', status: 'online' },
        { type: 'qemu', node: 'one', vmid: 100, status: 'stopped' },
        { type: 'lxc', node: 'one', vmid: 130, status: 'stopped' },
        { type: 'storage', node: 'one', storage: 'gone', status: 'online', maxdisk: 100, disk: 50 },
      ];
    if (path === '/nodes') return [{ node: 'one', status: 'online' }];
    if (path === '/cluster/status') return [];
    if (path.endsWith('/status')) return { cpu: 0.1 };
    if (denied && path === '/nodes/one/qemu') throw Error('denied');
    return [];
  };
  const current = await proxmoxSnapshot(query);
  assert.deepEqual(current.vms, []);
  assert.deepEqual(current.lxc, []);
  assert.deepEqual(current.storage, []);
  denied = true;
  const partial = await proxmoxSnapshot(query);
  assert.equal(partial.vms.length, 1);
  assert.ok(partial.errors.some(e => e.includes('qemu')));
});
test('unconfirmed orphan guests never report running metrics or trigger guest probes when membership fails', async () => {
  const calls = [];
  const result = await proxmoxSnapshot(async path => {
    calls.push(path);
    if (path === '/cluster/resources')
      return [{ type: 'qemu', node: 'orphan', vmid: 200, status: 'running', cpu: 0.9, mem: 90, maxmem: 100 }];
    if (path === '/nodes') throw Error('denied');
    if (path === '/cluster/status') return [];
    throw Error('Unexpected ' + path);
  });
  assert.equal(result.vms[0].status, 'unknown');
  assert.equal(result.vms[0].cpu, null);
  assert.equal(result.vms[0].memory, null);
  assert.equal(result.vms[0].nodeAvailable, false);
  assert.ok(!calls.some(p => p.startsWith('/nodes/orphan/')));
});

test('malformed per-node inventories cannot masquerade as successful empty sections', async () => {
  const result = await proxmoxSnapshot(async path => {
    if (path === '/cluster/resources')
      return [
        { type: 'node', node: 'one', status: 'online' },
        { type: 'qemu', node: 'one', vmid: 100, status: 'stopped' },
        { type: 'storage', node: 'one', storage: 'local', status: 'online' },
      ];
    if (path === '/nodes') return [{ node: 'one', status: 'online' }];
    if (path === '/cluster/status') return [];
    if (path.endsWith('/status')) return { cpu: 0.1 };
    if (path.endsWith('/qemu') || path.endsWith('/storage')) return [{}];
    return [];
  });
  assert.equal(result.vms.length, 1);
  assert.equal(result.storage.length, 1);
  assert.ok(result.errors.some(e => e.includes('guest inventory')));
  assert.ok(result.errors.some(e => e.includes('storage inventory')));
});
