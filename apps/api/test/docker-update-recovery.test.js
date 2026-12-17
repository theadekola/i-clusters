import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { recoverDockerUpdate } from '../src/docker-update-recovery.js';
const hash = v => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
function fixture() {
  const old = {
      Id: 'a'.repeat(64),
      Name: '/backup-original',
      Image: 'old-image',
      Config: { Env: ['SECRET=unchanged'] },
      HostConfig: { RestartPolicy: { Name: 'no' } },
      State: { Running: false },
      NetworkSettings: { Networks: {} },
    },
    next = { Id: 'b'.repeat(64), Name: '/web', Image: 'new-image', State: { Running: true } },
    calls = [];
  const checkpoint = {
    oldId: old.Id,
    oldImage: old.Image,
    oldName: 'web',
    backupName: 'backup-original',
    tempName: 'temp',
    newId: next.Id,
    newImage: 'new-image',
    configHash: hash(old.Config),
    hostHash: hash({ ...old.HostConfig, RestartPolicy: null }),
    plan: { running: true, networks: { app: { Aliases: ['web'] } }, host: { RestartPolicy: { Name: 'always' } } },
  };
  let replacement = next;
  return {
    old,
    next,
    calls,
    checkpoint,
    sleep: async () => {},
    query: async (p, init) => {
      calls.push([p, init]);
      if (p.endsWith('/json')) {
        if (p.includes(old.Id)) return structuredClone(old);
        if (replacement) return structuredClone(replacement);
        throw Object.assign(Error('missing'), { dockerStatus: 404 });
      }
      if (p === `/containers/${next.Id}?v=false`) replacement = null;
      if (p.includes(old.Id + '/rename')) old.Name = '/web';
      if (p.includes(old.Id + '/start')) old.State.Running = true;
      if (p.includes(old.Id + '/update')) old.HostConfig.RestartPolicy = JSON.parse(init.body).RestartPolicy;
      if (p === '/networks/app/connect') old.NetworkSettings.Networks.app = JSON.parse(init.body).EndpointConfig;
      return {};
    },
  };
}
test('recovery restores a renamed original with its policy and networks, without deleting volumes', async () => {
  const f = fixture(),
    r = await recoverDockerUpdate(f.checkpoint, f);
  assert.equal(r.restored, true);
  assert.ok(f.calls.some(([p]) => p === '/networks/app/connect'));
  assert.ok(f.calls.some(([p]) => p.endsWith('?v=false')));
  assert.ok(!f.calls.some(([p]) => p.includes('v=true')));
});
test('recovery rejects foreign images or changed original configuration before any mutation', async () => {
  for (const mutate of [f => (f.next.Image = 'foreign'), f => (f.old.Config.Env = ['changed'])]) {
    const f = fixture();
    mutate(f);
    await assert.rejects(() => recoverDockerUpdate(f.checkpoint, f), /ambiguous/);
    assert.ok(f.calls.every(([, i]) => !i?.method));
  }
});
test('preparation-only interruption can be released without any provider writes', async () => {
  const f = fixture();
  const r = await recoverDockerUpdate(null, f);
  assert.equal(r.interrupted, true);
  assert.equal(f.calls.length, 0);
});

test('recovery does not claim success when Docker silently fails to restore policy or network aliases', async () => {
  for (const defect of ['policy', 'aliases']) {
    const f = fixture(),
      query = f.query;
    f.query = async (p, init) => {
      const result = await query(p, init);
      if (defect === 'policy' && p.includes('/update')) f.old.HostConfig.RestartPolicy = { Name: 'no' };
      if (defect === 'aliases' && p === '/networks/app/connect') f.old.NetworkSettings.Networks.app.Aliases = [];
      return result;
    };
    await assert.rejects(() => recoverDockerUpdate(f.checkpoint, f), /ambiguous/);
  }
});

test('recovery rejects a mismatched provider container identity before any write', async () => {
  for (const original of [true, false]) {
    const f = fixture(),
      query = f.query;
    f.query = async (p, init) => {
      const value = await query(p, init);
      if (p.endsWith('/json') && p.includes(original ? f.checkpoint.oldId : f.checkpoint.newId))
        value.Id = 'f'.repeat(64);
      return value;
    };
    await assert.rejects(() => recoverDockerUpdate(f.checkpoint, f), /ambiguous/);
    assert.ok(f.calls.every(([, init]) => !init?.method));
  }
});
