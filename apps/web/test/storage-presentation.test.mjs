import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
const result = await build({
  entryPoints: [fileURLToPath(new URL('../src/storage-presentation.ts', import.meta.url))],
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
});
const { storageCapacity, storageDistribution } = await import(
  'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64')
);
test('capacity includes local stores on all nodes and counts a shared pool once', () => {
  const rows = [
    { id: 'a/local', name: 'local', node: 'a', shared: false, status: 'online', capacity: 100, used: 30 },
    { id: 'b/local', name: 'local', node: 'b', shared: false, status: 'online', capacity: 200, used: 50 },
    { id: 'a/nfs', name: 'nfs', node: 'a', shared: true, status: 'offline', capacity: null },
    { id: 'b/nfs', name: 'nfs', node: 'b', shared: true, status: 'online', capacity: 400, used: 100 },
  ];
  const result = storageCapacity(rows);
  assert.equal(result.capacity, 700);
  assert.equal(result.used, 180);
  assert.equal(result.unique.length, 3);
  assert.equal(result.partial, false);
  assert.deepEqual(
    storageDistribution(rows).map(r => r.id),
    ['b/nfs', 'b/local', 'a/local'],
  );
});
test('unavailable capacity is explicitly partial and does not erase known nodes', () => {
  const result = storageCapacity([
    { id: 'a', status: 'online', capacity: 100, used: 20 },
    { id: 'b', status: 'offline', capacity: null },
  ]);
  assert.equal(result.capacity, 100);
  assert.equal(result.partial, true);
  assert.equal(storageCapacity([{ id: 'a', capacity: 100, used: 120 }]).used, null);
  assert.equal(storageCapacity([]).capacity, 0);
});

test('one missing usage reading does not suppress another pool and offline stale capacity is excluded', () => {
  const result = storageCapacity([
    { id: 'a', status: 'online', capacity: 100, used: 20 },
    { id: 'b', status: 'online', capacity: 200, used: null },
    { id: 'c', status: 'offline', capacity: 900, used: 800 },
  ]);
  assert.equal(result.capacity, 300);
  assert.equal(result.used, 20);
  assert.equal(result.usedCapacity, 100);
  assert.equal(result.partial, true);
});
