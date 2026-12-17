import test from 'node:test';
import assert from 'node:assert/strict';
import { isolationPatch, safeToBoot, createRecoveryTests } from '../src/recovery-tests.js';
test('isolation removes network, host devices, scripts and physical disks', () => {
  const config = {
    net0: 'virtio',
    hostpci0: 'x',
    usb0: 'x',
    args: 'x',
    hookscript: 'x',
    virtiofs0: 'x',
    scsi0: '/dev/sda',
    scsi1: 'local:disk',
    unused0: '/mnt/raw',
    onboot: 1,
  };
  const patch = isolationPatch(config);
  for (const k of patch.delete.split(',')) delete config[k];
  Object.assign(config, { onboot: patch.onboot });
  assert.equal(safeToBoot(config), true);
  assert.equal(config.scsi1, 'local:disk');
  assert.equal(safeToBoot({ ...config, net1: 'changed' }), false);
});
test('recovery workflow never boots before completed restore and verified isolation, and needs explicit evidence', async () => {
  const state = { recoveryTests: [] },
    writes = [];
  let config = { net0: 'virtio', onboot: 1 },
    running = false,
    done = false;
  const runner = createRecoveryTests({
    state: () => state,
    change: fn => fn(state),
    archives: async () => ({ points: [{ id: 'archive', type: 'qemu', node: 'node' }] }),
    restore: async (_id, body) => {
      assert.equal(body.start, 0);
      assert.equal(body.unique, true);
      return { task: 'task' };
    },
    query: async path =>
      path.endsWith('/tasks/task/status')
        ? { status: done ? 'stopped' : 'running', exitstatus: 'OK' }
        : path.endsWith('/config')
          ? config
          : { status: running ? 'running' : 'stopped' },
    write: async (path, method, body) => {
      writes.push({ path, method, body });
      if (path.endsWith('/config')) {
        for (const k of (body.delete || '').split(',')) delete config[k];
        Object.assign(config, body);
        delete config.delete;
      } else running = true;
      return 'start-task';
    },
  });
  const row = await runner.start({ archiveId: 'archive', vmid: 900, node: 'node', storage: 'local' }, 'owner');
  await assert.rejects(() => runner.boot(row.id));
  await assert.rejects(() => runner.isolate(row.id));
  assert.equal(writes.length, 0);
  done = true;
  await runner.isolate(row.id);
  assert.equal(running, false);
  await runner.boot(row.id);
  await assert.rejects(() =>
    runner.attest(row.id, { files: true, services: false, notes: 'Checked console files' }, 'owner'),
  );
  await runner.attest(
    row.id,
    { files: true, services: true, notes: 'Checked console files and service startup' },
    'owner',
  );
  assert.equal(state.recoveryTests[0].dataVerified, true);
  config.net1 = 'changed';
  assert.equal((await runner.inspect(row.id)).isolated, false);
});

test('LXC isolation rejects privileged guests, host paths, raw configuration and retained attachments', () => {
  const config = {
    unprivileged: 1,
    onboot: 0,
    rootfs: 'local-lvm:vm-901-disk-0',
    net0: 'eth0',
    mp0: '/srv/data',
    dev0: '/dev/dri',
    features: 'nesting=1',
  };
  for (const key of isolationPatch(config, 'lxc').delete.split(',')) delete config[key];
  assert.equal(safeToBoot(config, 'lxc'), true);
  for (const extra of [
    { unprivileged: 0 },
    { rootfs: '/srv/root' },
    { 'lxc.mount.entry': '/host' },
    { lxc: [['mount.entry', '/host']] },
    { dev1: '/dev/sda' },
  ])
    assert.equal(safeToBoot({ ...config, ...extra }, 'lxc'), false);
});
