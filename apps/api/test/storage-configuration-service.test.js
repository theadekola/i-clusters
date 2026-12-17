import test from 'node:test';
import assert from 'node:assert/strict';
import { createStorageConfigurationService } from '../src/storage-configuration-service.js';
import { approvalTargetForPath, resolveActionApproval } from '../src/action-approval.js';
function fixture() {
  const config = {
      type: 'dir',
      content: 'iso,import',
      path: '/mnt/pve/media',
      nodes: 'one',
      digest: 'abc',
      disable: 0,
    },
    writes = [],
    state = { files: [], mounts: [{ path: '/mnt/pve/new', device: '/dev/sdb1', type: 'ext4' }] };
  const query = async (path, init) => {
    if (init) {
      writes.push({ path, init });
      return null;
    }
    if (path === '/nodes')
      return [
        { node: 'one', status: 'online' },
        { node: 'two', status: 'online' },
      ];
    if (path === '/storage') return [{ storage: 'media', ...config }];
    if (path === '/storage/media') return config;
    if (path.endsWith('/disks/directory')) return state.mounts;
    if (path.endsWith('/status')) return { active: 1 };
    if (path.endsWith('/content')) return state.files;
    throw Error(path);
  };
  return { service: createStorageConfigurationService({ query }), config, writes, state };
}
test('configuration changes use a fresh revision and digest and preserve backing storage', async () => {
  const f = fixture(),
    m = await f.service.inspect('media');
  await f.service.configure({
    id: 'media',
    node: 'one',
    revision: m.revision,
    content: ['iso', 'import', 'backup'],
    nodes: ['one'],
    enabled: true,
    shared: false,
    path: '/wrong',
    format: true,
  });
  const body = new URLSearchParams(f.writes[0].init.body);
  assert.equal(f.writes[0].path, '/storage/media');
  assert.equal(body.get('content'), 'iso,import,backup');
  assert.equal(body.get('digest'), 'abc');
  assert.equal(body.has('path'), false);
  assert.equal(body.has('type'), false);
});
test('stale, incompatible, occupied removal and controller changes never mutate storage', async () => {
  for (const mode of ['stale', 'incompatible', 'occupied', 'guard']) {
    const f = fixture(),
      m = await f.service.inspect('media');
    let content = ['iso', 'import'];
    if (mode === 'stale') f.config.digest = 'changed';
    if (mode === 'incompatible') content = ['invalid'];
    if (mode === 'occupied') {
      content = ['iso'];
      f.state.files = [{ content: 'import', volid: 'media:import/disk.qcow2' }];
    }
    await assert.rejects(
      f.service.configure(
        { id: 'media', node: 'one', revision: m.revision, content, nodes: ['one'], enabled: true, shared: false },
        () => {
          if (mode === 'guard') throw Error('connection changed');
        },
      ),
    );
    assert.equal(f.writes.length, 0);
  }
});
test('new disk registration must select a detected unused mount and scopes it to that node', async () => {
  const f = fixture();
  await f.service.configure({
    mode: 'mount',
    id: 'new-disk',
    node: 'one',
    mount: '/mnt/pve/new',
    content: ['iso', 'backup'],
  });
  const body = new URLSearchParams(f.writes[0].init.body);
  assert.equal(body.get('path'), '/mnt/pve/new');
  assert.equal(body.get('nodes'), 'one');
  assert.equal(body.get('is_mountpoint'), '1');
  assert.equal(body.get('type'), 'dir');
  for (const mount of ['/', '/not/detected', '/mnt/pve/media'])
    await assert.rejects(f.service.configure({ mode: 'mount', id: 'x', node: 'one', mount, content: ['iso'] }));
});
test('contents and import targets use the selected active node and reject collisions, traversal and unsupported files', async () => {
  const f = fixture();
  f.state.files = [{ volid: 'media:iso/linux.iso', content: 'iso', size: 10 }];
  assert.equal((await f.service.browse('one', 'media')).files.length, 1);
  for (const input of [
    { filename: 'linux.iso', content: 'iso' },
    { filename: '../other.iso', content: 'iso' },
    { filename: 'doc.pdf', content: 'import' },
    { filename: 'file.iso', content: 'backup' },
    { filename: 'file.iso', content: 'iso', node: 'two' },
  ])
    await assert.rejects(f.service.uploadTarget({ id: 'media', node: 'one', size: 10, ...input }));
  const good = await f.service.uploadTarget({
    id: 'media',
    node: 'one',
    filename: 'new.iso',
    size: 10,
    content: 'iso',
  });
  assert.equal(good.filename, 'new.iso');
  assert.ok(good.revision);
});
test('LVM storage accepts volumes and rejects ISO and file purposes', async () => {
  const f = fixture();
  f.config.type = 'lvmthin';
  f.config.content = 'images,rootdir';
  const m = await f.service.inspect('media');
  assert.deepEqual(m.allowedContent, ['images', 'rootdir']);
  assert.deepEqual((await f.service.browse('one', 'media')).uploadTypes, []);
  await assert.rejects(
    f.service.configure({
      id: 'media',
      node: 'one',
      revision: m.revision,
      content: ['iso'],
      nodes: ['one'],
      enabled: true,
      shared: false,
    }),
  );
});
test('file imports require node password approval and malformed node targets fail closed', async () => {
  assert.equal(approvalTargetForPath('/proxmox/storage-file-upload', { node: 'one' }, 'POST'), 'node:one');
  await assert.rejects(
    resolveActionApproval('/proxmox/storage-file-upload', { node: '../one' }, 'POST'),
    /Invalid node/,
  );
});
test('unreported shared settings remain at the provider default unless explicitly changed', async () => {
  const f = fixture(),
    m = await f.service.inspect('media');
  assert.equal(m.shared, null);
  await f.service.configure({
    id: 'media',
    node: 'one',
    revision: m.revision,
    content: ['iso', 'import', 'backup'],
    nodes: ['one'],
    enabled: true,
    shared: null,
  });
  assert.equal(new URLSearchParams(f.writes[0].init.body).has('shared'), false);
});
