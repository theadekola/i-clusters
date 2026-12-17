import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeHardware, hardwareIdentity, hardwareDiagnostics } from '../src/hardware-monitoring.js';
import { classifySSHIdentity, probeSSHIdentity } from '../src/hardware-ssh-diagnostics.js';
import { EventEmitter } from 'node:events';
test('hardware identity retains previous observed hardware without changing agent identity', () => {
  const old = normalizeHardware({
    fingerprint: 'a'.repeat(64),
    manufacturer: 'Dell',
    model: 'Micro',
    tools: { smartctl: true },
    serial: 'private',
  });
  const initial = hardwareIdentity(null, old, 0);
  assert.equal(old.serial, undefined);
  assert.equal(hardwareIdentity(initial, old, 100), initial);
  const next = hardwareIdentity(
    initial,
    normalizeHardware({ fingerprint: 'b'.repeat(64), manufacturer: 'HP', model: 'G9' }),
    100,
  );
  assert.equal(next.previous.manufacturer, 'Dell');
  assert.equal(next.current.manufacturer, 'HP');
  assert.equal(hardwareIdentity(next, {}, 200), next);
});
test('offline and disabled readings are not reported as current', () => {
  const now = 200000,
    report = { sensors: [{ kind: 'system', latest: 43, lastSeen: now - 1000 }] };
  const host = { name: 'node01', paired: true, online: false, version: 12 };
  const d = hardwareDiagnostics({ host, report, enabled: true, now });
  assert.equal(d.connector, 'offline');
  assert.equal(d.checks.find(c => c.key === 'system').status, 'unavailable');
  assert.equal(
    hardwareDiagnostics({ host: { ...host, online: true }, report, enabled: false, now }).checks.find(
      c => c.key === 'system',
    ).status,
    'disabled',
  );
  assert.equal(
    hardwareDiagnostics({ host: { name: 'node01', paired: false, pairingConflict: true }, report, enabled: true, now })
      .connector,
    'conflict',
  );
});
test('SSH identity is unknown until trusted and changed keys are not verified', () => {
  assert.equal(classifySSHIdentity('a', []), 'unverified');
  assert.equal(classifySSHIdentity('a', ['a']), 'verified');
  assert.equal(classifySSHIdentity('a', ['a', 'b']), 'changed');
  assert.equal(classifySSHIdentity(null, ['a']), 'unavailable');
});
test('SSH identity probe rejects host key before authentication', async () => {
  class FakeClient extends EventEmitter {
    connect(options) {
      assert.equal(options.password, undefined);
      assert.equal(options.hostVerifier(Buffer.from('test')), false);
    }
    end() {}
  }
  const observed = await probeSSHIdentity('192.0.2.1', 22, { clientFactory: () => new FakeClient() });
  assert.match(observed, /^SHA256:[A-Za-z0-9+/]{43}$/);
});

test('SMART fallback covers an online connector with stale or partial drive coverage', async () => {
  const { needsDriveSnapshot } = await import('../src/hardware-monitoring.js');
  const host = { name: 'node', paired: true, online: true, version: 13 },
    now = 1000000,
    report = { sensors: [{ kind: 'drive', latest: 40, lastSeen: now - 1000 }] };
  assert.equal(needsDriveSnapshot(host, report, now, 1), false);
  assert.equal(needsDriveSnapshot(host, report, now, 2), true);
  assert.equal(needsDriveSnapshot(host, { sensors: [] }, now), true);
  assert.equal(needsDriveSnapshot(host, report, now + 180000), true);
  assert.equal(needsDriveSnapshot({ ...host, registeredOnly: true }, { sensors: [] }, now), false);
});
