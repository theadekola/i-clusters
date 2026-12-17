import test from 'node:test';
import assert from 'node:assert/strict';
import { passwordGuard } from '../src/password-recovery.js';
import { hardwarePlan, updateHardware } from '../src/guest-hardware.js';
import { permits } from '../src/permission-policy.js';

test('only the 11th failure locks sign-in, independent by source, for exactly five minutes', async () => {
  let now = 0,
    status,
    body;
  const guard = passwordGuard(() => now);
  const res = {
    set() {
      return this;
    },
    status(value) {
      status = value;
      return this;
    },
    json(value) {
      body = value;
    },
  };
  const req = { ip: '192.0.2.10' };
  const wrong = async () => null;
  for (let i = 0; i < 10; i++) {
    await guard(req, res, wrong);
    assert.equal(status, 401);
  }
  await guard(req, res, wrong);
  assert.equal(status, 429);
  assert.equal(body.retryAfter, 300);
  assert.equal(await guard({ ip: '192.0.2.11' }, res, async () => true), true);
  now = 299999;
  await guard(req, res, () => assert.fail());
  assert.equal(body.retryAfter, 1);
  now = 300000;
  assert.equal(await guard(req, res, async () => true), true);
  for (let i = 0; i < 10; i++) await guard(req, res, wrong);
  await guard(req, res, async () => true);
  await guard(req, res, wrong);
  assert.equal(status, 401);
});

test('hardware writes require the corresponding edit permission and current guest digest', async () => {
  const params = { node: 'node01', kind: 'vm', id: '123' },
    path = '/proxmox/vm/node01/123/hardware';
  assert.equal(permits(['vm.manage'], 'PUT', path), false);
  assert.equal(permits(['vm.edit'], 'PUT', path), true);
  assert.equal(permits(['vm.edit'], 'PUT', path.replace('/vm/', '/lxc/')), false);
  const body = { digest: 'old', group: 'cpu', cores: '4', args: 'unsafe' };
  let sent;
  const query = async (url, init) => {
    if (url === '/cluster/resources') return [{ node: 'node01', vmid: 123, type: 'qemu' }];
    assert.equal(url, '/nodes/node01/qemu/123/config');
    if (!init) return { digest: 'new' };
    sent = Object.fromEntries(init.body);
  };
  await assert.rejects(updateHardware({ params, body }, query), { status: 409 });
  assert.equal(sent, undefined);
  await updateHardware({ params, body: { ...body, digest: 'new' } }, query);
  assert.deepEqual(sent, { cores: '4', digest: 'new' });
});
test('all VM device types allocate dedicated slots and reject unsafe values', () => {
  const fields = {
    storage: 'local',
    size: '10',
    mapping: 'device1',
    bridge: 'vmbr0',
    media: 'none',
    source: 'local:import/image.raw',
  };
  assert.throws(() =>
    hardwarePlan(
      false,
      { ide2: 'local-lvm:vm-100-cloudinit,media=cdrom' },
      { group: 'disk', device: 'ide2', media: 'none' },
    ),
  );
  const slots = {
    disk: 'scsi1',
    import: 'scsi1',
    network: 'net0',
    cd: 'ide0',
    efi: 'efidisk0',
    tpm: 'tpmstate0',
    usb: 'usb0',
    pci: 'hostpci0',
    serial: 'serial0',
    cloudinit: 'ide0',
    audio: 'audio0',
    rng: 'rng0',
    virtiofs: 'virtiofs0',
  };
  for (const [add, key] of Object.entries(slots))
    assert.deepEqual(Object.keys(hardwarePlan(false, { scsi0: 'used' }, { ...fields, add })), [key]);
  for (const body of [
    { add: 'usb', mapping: '/dev/test' },
    { add: 'network', bridge: 'a,tag=4' },
    { add: 'import', storage: 'local', source: '/etc/passwd' },
    { add: 'efi', storage: 'local:1' },
    { group: 'cpu', cores: 0 },
  ])
    assert.throws(() => hardwarePlan(false, {}, body));
  assert.throws(() => hardwarePlan(true, {}, { add: 'pci', mapping: 'test' }));
  assert.deepEqual(hardwarePlan(true, {}, { add: 'disk', ...fields, mount: '/data' }), { mp0: 'local:10,mp=/data' });
  assert.deepEqual(
    hardwarePlan(
      false,
      { net0: 'virtio=AA,bridge=vmbr1,firewall=1,tag=20' },
      { group: 'network', device: 'net0', bridge: 'vmbr0', tag: '' },
    ),
    { net0: 'virtio=AA,firewall=1,bridge=vmbr0' },
  );
  assert.deepEqual(
    hardwarePlan(true, { rootfs: 'local:vm-123-disk-0' }, { group: 'disk', device: 'rootfs', grow: '5' }),
    { disk: 'rootfs', size: '+5G' },
  );
});
