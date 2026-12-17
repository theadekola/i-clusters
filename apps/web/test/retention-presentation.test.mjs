import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../src/retention-presentation.ts', import.meta.url))],
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
});
const code = bundle.outputFiles[0].text;
const { retentionRule, policyMatchesArchive } = await import(
  'data:text/javascript;base64,' + Buffer.from(code).toString('base64')
);
test('provider object and textual retention forms normalize to equivalent editable rules', () => {
  const object = retentionRule({ 'keep-last': 7, 'keep-daily': '14', 'keep-weekly': 4 }),
    text = retentionRule('keep-last=7,keep-daily=14,keep-weekly=4');
  assert.deepEqual(object, text);
  assert.equal(object.configured, true);
  assert.equal(object.items[1].value, 'Keep 14');
});
test('invalid nested, duplicate, prototype and boolean settings remain unconfigured', () => {
  for (const value of [
    { 'keep-last': true },
    { 'keep-daily': {} },
    { 'keep-weekly': -1 },
    'keep-last=7,keep-last=2',
    JSON.parse('{"__proto__":7}'),
    { 'keep-last': 0 },
  ]) {
    const rule = retentionRule(value);
    assert.equal(rule.valid, false);
    assert.equal(rule.configured, false);
    assert.ok(rule.issues.length);
    assert.ok(!rule.text.includes('[object Object]'));
  }
  assert.equal(retentionRule(null).configured, false);
  assert.equal(retentionRule({ 'keep-last': 7, 'keep-daily': 0 }).configured, true);
});
test('archive association respects node scope, shared storage and excluded guests', () => {
  const policy = { provider: 'proxmox', node: 'a', storage: 'backup', all: 1, exclude: '102' },
    point = { node: 'b', storage: 'backup', vmid: 101 };
  assert.equal(policyMatchesArchive(policy, point), false);
  assert.equal(policyMatchesArchive(policy, { ...point, shared: true }), true);
  assert.equal(policyMatchesArchive(policy, { ...point, node: 'a', vmid: 102 }), false);
  assert.equal(policyMatchesArchive({ ...policy, all: '0', vmid: '101,103' }, { ...point, node: 'a' }), true);
  assert.equal(policyMatchesArchive({ ...policy, all: '0', vmid: '', pool: 'web' }, { ...point, node: 'a' }), false);
});
test('snapshot matching requires an explicit matching dataset and provider type', () => {
  assert.equal(
    policyMatchesArchive({ provider: 'truenas', dataset: 'tank/data' }, { __snapshot: true, dataset: 'tank/data' }),
    true,
  );
  assert.equal(
    policyMatchesArchive({ provider: 'truenas', dataset: 'tank/data' }, { __snapshot: false, dataset: 'tank/data' }),
    false,
  );
  assert.equal(
    policyMatchesArchive({ provider: 'truenas', dataset: 'tank/data' }, { __snapshot: true, dataset: 'tank/other' }),
    false,
  );
});
