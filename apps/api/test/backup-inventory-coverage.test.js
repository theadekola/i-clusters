import test from 'node:test';
import assert from 'node:assert/strict';
import { backupArchives } from '../src/infrastructure.js';

test('backup inventory distinguishes a successfully checked empty store from an unavailable store', async () => {
  for (const active of [1, 0, undefined]) {
    const paths = [],
      result = await backupArchives(async path => {
        paths.push(path);
        if (path.startsWith('/access/permissions?')) {
          const scope = decodeURIComponent(path.split('path=')[1]);
          return { [scope]: { 'Datastore.AllocateSpace': 1, 'VM.Backup': 1 } };
        }
        if (path === '/nodes') return [{ node: 'node01', status: 'online' }];
        if (path === '/storage') return [];
        if (path.endsWith('/storage?content=backup')) return [{ storage: 'backup', active }];
        return [];
      });
    assert.deepEqual(result.points, []);
    assert.equal(result.coverage.complete, active === 1);
    assert.deepEqual(result.coverage.completeNodes, active === 1 ? ['node01'] : []);
    assert.equal(result.coverage.checkedStorage, active === 1 ? 1 : 0);
    assert.equal(
      paths.some(p => p.includes('/backup/content')),
      active === 1,
    );
    if (active !== 1) assert.match(result.errors[0], /node01\/backup.*unavailable/);
  }
});
test('offline nodes and hidden node inventory cannot establish a zero backup count', async () => {
  for (const nodes of [[], [{ node: 'node01', status: 'offline' }], [{ node: 'node01' }]]) {
    const result = await backupArchives(async path => (path === '/nodes' ? nodes : []));
    assert.equal(result.coverage.complete, false);
    assert.ok(result.errors.length);
    assert.equal(result.coverage.checkedNodes, 0);
  }
  await assert.rejects(() => backupArchives(async () => ({ unexpected: true })), { status: 502 });
});
test('backup scan retains visible archives while reporting inaccessible and malformed storage results', async () => {
  const result = await backupArchives(async path => {
    if (path === '/nodes') return [{ node: 'node01', status: 'online' }];
    if (path === '/storage') return [];
    if (path.endsWith('/storage?content=backup'))
      return ['good', 'denied', 'invalid'].map(storage => ({ storage, active: 1 }));
    if (path.includes('/denied/')) throw Error('Permission denied');
    if (path.includes('/invalid/')) return { unexpected: true };
    return [{ volid: 'good:backup/vzdump-qemu-100.vma.zst', vmid: 100 }];
  });
  assert.equal(result.points.length, 1);
  assert.equal(result.coverage.complete, false);
  assert.equal(result.coverage.checkedStorage, 1);
  assert.equal(result.coverage.visibleStorage, 3);
  assert.ok(result.errors.some(e => e.includes('Permission denied')));
  assert.ok(result.errors.some(e => e.includes('Unexpected backup archive inventory')));
});
test('a valid node scan with no visible backup storage reports its limited scope', async () => {
  const result = await backupArchives(async path => (path === '/nodes' ? [{ node: 'node01', status: 'online' }] : []));
  assert.equal(result.coverage.complete, true);
  assert.equal(result.coverage.checkedNodes, 1);
  assert.equal(result.coverage.visibleStorage, 0);
  assert.deepEqual(result.points, []);
});

test('unavailable mount-point storage includes actionable coverage without reading an unmounted path', async () => {
  const calls = [];
  const result = await backupArchives(async path => {
    calls.push(path);
    if (path === '/nodes') return [{ node: 'node02', status: 'online' }];
    if (path === '/storage')
      return [{ storage: 'media-storage', type: 'dir', is_mountpoint: 1, path: '/mnt/pve/media-storage' }];
    return [{ storage: 'media-storage', active: 0 }];
  });
  assert.equal(result.coverage.complete, false);
  assert.equal(result.coverage.checkedStorage, 0);
  assert.equal(result.coverage.issues[0].code, 'storage-unavailable');
  assert.match(result.coverage.issues[0].help, /\/mnt\/pve\/media-storage.*mounted on node02/);
  assert.match(result.coverage.issues[0].help, /Do not disable/);
  assert.ok(!calls.some(path => path.includes('/content')));
});

test('backup archives only treat storage as unavailable on nodes assigned to that storage', async () => {
  const calls = [];
  const result = await backupArchives(async path => {
    calls.push(path);
    if (path === '/nodes')
      return [
        { node: 'node01', status: 'online' },
        { node: 'node02', status: 'online' },
      ];
    if (path === '/storage') return [{ storage: 'backup-ssd', nodes: 'node01' }];
    if (path.endsWith('/storage?content=backup'))
      return [
        {
          storage: 'backup-ssd',
          active: path.includes('/node01/') ? 1 : 0,
          enabled: path.includes('/node01/') ? 1 : 0,
        },
      ];
    return [{ volid: 'backup-ssd:backup/one.vma.zst' }];
  });
  assert.equal(result.coverage.complete, true);
  assert.equal(result.coverage.visibleStorage, 1);
  assert.equal(result.points.length, 1);
  assert.deepEqual(result.errors, []);
  assert.ok(!calls.some(path => path.includes('/node02/storage/backup-ssd/content')));
});

test('node and archive failures identify the affected nodes for targeted backup actions', async () => {
  const result = await backupArchives(async path => {
    if (path === '/nodes')
      return [
        { node: 'offline', status: 'offline' },
        { node: 'denied', status: 'online' },
        { node: 'archives', status: 'online' },
      ];
    if (path === '/storage') return [];
    if (path.includes('/denied/')) throw Error('Access denied');
    if (path.endsWith('/storage?content=backup')) return [{ storage: 'local', active: 1 }];
    throw Error('Archive access denied');
  });
  assert.deepEqual(result.coverage.issues.map(i => [i.node, i.code]).sort(), [
    ['archives', 'archive-read-failed'],
    ['denied', 'node-inventory-failed'],
    ['offline', 'node-unavailable'],
  ]);
  for (const issue of result.coverage.issues) assert.ok(result.errors.includes(issue.message));
  assert.equal(result.coverage.issues.find(i => i.node === 'archives').storage, 'local');
});

test('a stalled archive read returns healthy archives within the overall deadline and ignores late replies', async () => {
  let release;
  const stalled = new Promise(resolve => (release = resolve));
  const result = await backupArchives(
    async (path, options) => {
      assert.ok(options.timeoutMs > 0 && options.timeoutMs <= 12000);
      if (path === '/nodes')
        return [
          { node: 'node01', status: 'online' },
          { node: 'node02', status: 'online' },
        ];
      if (path === '/storage')
        return [
          { storage: 'usb', shared: 1 },
          { storage: 'media', nodes: 'node02' },
        ];
      if (path.endsWith('/storage?content=backup'))
        return [
          { storage: 'usb', active: 1, shared: 1 },
          ...(path.includes('/node02/') ? [{ storage: 'media', active: 1 }] : []),
        ];
      if (path.includes('/media/')) return stalled;
      return [{ volid: 'usb:backup/one.vma.zst', vmid: 100 }];
    },
    { timeoutMs: 100 },
  );
  assert.equal(result.points.length, 2);
  assert.equal(result.coverage.checkedStorage, 2);
  assert.equal(result.coverage.complete, false);
  assert.deepEqual(
    result.coverage.issues.map(i => [i.node, i.storage, i.code]),
    [['node02', 'media', 'archive-read-failed']],
  );
  assert.match(result.errors[0], /timed out/);
  release([{ volid: 'media:backup/late' }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(result.points.length, 2);
});

test('an audit-only token cannot establish a zero archive count from a filtered empty response', async () => {
  const result = await backupArchives(async path => {
    if (path === '/nodes') return [{ node: 'node01', status: 'online' }];
    if (path === '/storage') return [];
    if (path.endsWith('/storage?content=backup')) return [{ storage: 'backup', active: 1 }];
    if (path.startsWith('/access/permissions?')) return { '/storage/backup': { 'Datastore.Audit': 1 } };
    return [];
  });
  assert.equal(result.coverage.complete, false);
  assert.equal(result.coverage.checkedStorage, 0);
  assert.match(result.errors[0], /Datastore.AllocateSpace.*Proxmox can hide archives/);
});
test('storage privileges without guest backup privileges do not prove an empty destination', async () => {
  const result = await backupArchives(async path => {
    if (path === '/nodes') return [{ node: 'node01', status: 'online' }];
    if (path === '/storage') return [];
    if (path.endsWith('/storage?content=backup')) return [{ storage: 'backup', active: 1 }];
    if (path.includes('/access/permissions'))
      return { '/storage/backup': { 'Datastore.AllocateSpace': 1 }, '/vms': { 'VM.Audit': 1 } };
    return [];
  });
  assert.equal(result.coverage.complete, false);
  assert.match(result.errors[0], /VM.Backup.*guest-scoped/);
});
test('permission-check errors preserve visible archives and report unknown visibility', async () => {
  const result = await backupArchives(async path => {
    if (path === '/nodes') return [{ node: 'node01', status: 'online' }];
    if (path === '/storage') return [];
    if (path.endsWith('/storage?content=backup')) return ['good', 'empty'].map(storage => ({ storage, active: 1 }));
    if (path.startsWith('/access/permissions')) throw Error('Denied');
    return path.includes('/good/') ? [{ volid: 'good:backup/test.vma.zst' }] : [];
  });
  assert.equal(result.points.length, 1);
  assert.equal(result.coverage.complete, false);
  assert.match(result.errors[0], /Cannot verify archive visibility/);
});

test('shared destination counts require a successful archive read on that specific node', async () => {
  const result = await backupArchives(async path => {
    if (path === '/storage') return [{ storage: 'nas', shared: 1 }];
    if (path === '/nodes') return ['node01', 'node02'].map(node => ({ node, status: 'online' }));
    if (path.endsWith('/storage?content=backup')) return [{ storage: 'nas', active: 1 }];
    if (path.includes('/node02/storage/nas/content')) throw Error('403 Permission denied');
    if (path.startsWith('/access/permissions?')) {
      const scope = decodeURIComponent(path.split('path=')[1]);
      return { [scope]: { 'VM.Backup': 1, 'Datastore.AllocateSpace': 1 } };
    }
    return [];
  });
  assert.deepEqual(result.coverage.destinations, [{ node: 'node01', storage: 'nas', count: 0 }]);
  assert.ok(Number.isFinite(Date.parse(result.coverage.checkedAt)));
  assert.match(result.coverage.issues[0].message, /node02\/nas.*403 Permission denied/);
});
