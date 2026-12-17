import test from 'node:test';
import assert from 'node:assert/strict';
import {
  publicOperations,
  operationsView,
  operationalConditions,
  validateOperationalAction,
  operationalRecovery,
} from '../src/operations-health.js';
import { createReportPerformance } from '../src/report-performance.js';
test('operational readings whitelist public fields and preserve unavailable values', () => {
  const r = publicOperations({
    temperatures: [{ name: 'CPU', celsius: 85 }],
    disks: [{ name: '/dev/sda', healthy: false }],
    ups: [{ name: 'ups', status: 'OB LB', charge: '10', runtime: '30' }],
    vpn: {
      status: 'configured',
      privateKey: 'SECRET',
      publicKey: 'A'.repeat(43) + '=',
      address: '10.77.0.1/24',
      peers: [{ publicKey: 'A'.repeat(43) + '=', presharedKey: 'SECRET', address: '10.77.0.2/32', lastHandshake: 12 }],
    },
  });
  assert.equal('celsius' in r.disks[0], false);
  assert.equal('temperatures' in r, false);
  assert.equal(r.ups[0].charge, 10);
  assert.ok(!JSON.stringify(r).includes('SECRET'));
  const view = operationsView([{ id: 'a', name: 'node', online: true, version: 7, operations: r }]);
  assert.equal(view.nodes[0].status, 'current');
  assert.equal(operationalConditions(view).length, 2);
  assert.equal(
    operationalConditions(operationsView([{ id: 'a', online: false, version: 7, operations: r }])).length,
    0,
  );
});
test('missing and stale operational reports cannot look healthy', () => {
  assert.equal(operationsView([{ online: true, version: 6 }]).nodes[0].status, 'update-required');
  assert.equal(operationsView([{ online: true, version: 7 }]).nodes[0].status, 'waiting');
  assert.equal(
    operationsView([{ online: true, version: 7, operations: { receivedAt: 0 } }], 200000).nodes[0].status,
    'stale',
  );
});
test('VPN requests accept only fixed actions, private gateways and public device keys', () => {
  assert.deepEqual(validateOperationalAction({ action: 'network-check', url: 'http://secret' }), {
    action: 'network-check',
  });
  for (const body of [
    { action: 'shell' },
    { action: 'vpn-setup', address: '8.8.8.1/24', port: 51820 },
    { action: 'vpn-setup', address: '10.1.0.1/24', port: 22 },
    { action: 'vpn-add', publicKey: 'secret', address: '10.1.0.2/32' },
  ])
    assert.throws(() => validateOperationalAction(body));
  assert.throws(() => validateOperationalAction({ action: 'vpn-setup', address: '10.77.0.1/24', port: 51820 }));
});
test('response-time summaries are bounded, route-only, and expire old samples', () => {
  let time = 0;
  const p = createReportPerformance({ now: () => time, limit: 3, windowMs: 100 });
  p.record('/api/auth/me', 99, 200);
  for (const n of [5, 10, 20, 30]) p.record('/api/docker', n, n === 30 ? 502 : 200);
  const r = p.snapshot().routes[0];
  assert.equal(r.samples, 3);
  assert.equal(r.p50, 20);
  assert.equal(r.p95, 30);
  assert.equal(r.errors, 1);
  time = 101;
  assert.deepEqual(p.snapshot().routes, []);
});

test('missing measurements never resolve an existing hardware alert', () => {
  const alert = { key: 'operations:node:disk:/dev/sda', connectorId: 'operations:node' },
    view = { nodes: [{ id: 'node', status: 'current', report: { disks: [], temperatures: [], ups: [] } }] };
  assert.equal(operationalRecovery(alert, view), false);
  view.nodes[0].report.disks = [{ name: '/dev/sda', healthy: null }];
  assert.equal(operationalRecovery(alert, view), false);
  view.nodes[0].report.disks[0].healthy = true;
  assert.equal(operationalRecovery(alert, view), true);
  view.nodes[0].status = 'stale';
  assert.equal(operationalRecovery(alert, view), false);
});

test('repeated heartbeats do not make a frozen operational sample fresh', () => {
  const input = { sampledAt: 123 },
    first = publicOperations(input, 1000);
  const repeat = publicOperations(input, 200000, first);
  assert.equal(repeat.receivedAt, 1000);
  assert.equal(operationsView([{ online: true, version: 7, operations: repeat }], 200000).nodes[0].status, 'stale');
});

test('legacy temperature data is discarded while SMART and UPS remain operational', () => {
  const report = publicOperations({
    temperatures: [{ name: 'CPU', celsius: 126 }],
    disks: [{ name: '/dev/sda', healthy: false, celsius: 99 }],
    ups: [{ name: 'ups', status: 'OB' }],
  });
  assert.equal('temperatures' in report, false);
  assert.equal('celsius' in report.disks[0], false);
  const conditions = operationalConditions({ nodes: [{ id: 'node', name: 'node', status: 'current', report }] });
  assert.deepEqual(
    conditions.map(c => c.title),
    ['Disk health failure', 'UPS running on battery'],
  );
});

test('temperature notifications require opted-in fresh readings and resolve only below the hysteresis margin', async () => {
  const { validateThermalPolicy } = await import('../src/operations-health.js');
  const now = Date.now(),
    id = 'a'.repeat(64),
    policy = validateThermalPolicy({ enabled: true, system: 85, drive: 65 });
  assert.throws(() => validateThermalPolicy({ ...policy, drive: 999 }));
  const make = (value, sampledAt = now / 1000) =>
    operationsView(
      [
        {
          id: 'agent',
          name: 'node',
          online: true,
          version: 12,
          operations: publicOperations(
            { sampledAt, thermalSamples: [{ id, kind: 'system', label: 'CPU', value }] },
            now,
          ),
        },
      ],
      now,
      policy,
    );
  const hot = make(90),
    conditions = operationalConditions(hot);
  assert.equal(conditions.length, 1);
  assert.equal(conditions[0].severity, 'warning');
  const alert = conditions[0];
  assert.equal(operationalRecovery(alert, make(84)), false);
  assert.equal(operationalRecovery(alert, make(82)), true);
  assert.equal(operationalRecovery(alert, make(60, now / 1000 - 300)), false);
  assert.equal(operationalConditions(make(90, now / 1000 - 300)).length, 0);
  assert.equal(operationalConditions({ ...hot, thermalPolicy: { ...policy, enabled: false } }).length, 0);
});
test('sensor overrides stay bound to agent and sensor identity and apply to measured recovery', async () => {
  const { validateThermalPolicy } = await import('../src/operations-health.js');
  const now = Date.now(),
    agent = '12345678-1234-1234-1234-123456789abc',
    sensor = 'a'.repeat(64);
  const base = { enabled: true, system: 85, drive: 65, overrides: [{ agent, kind: 'system', sensor, limit: 70 }] },
    policy = validateThermalPolicy(base);
  assert.throws(() => validateThermalPolicy({ ...base, overrides: [...base.overrides, ...base.overrides] }));
  const view = value =>
    operationsView(
      [
        {
          id: agent,
          name: 'node',
          online: true,
          version: 13,
          operations: publicOperations(
            { sampledAt: now / 1000, thermalSamples: [{ id: sensor, kind: 'system', label: 'CPU', value }] },
            now,
          ),
        },
      ],
      now,
      policy,
    );
  const alert = operationalConditions(view(75))[0];
  assert.ok(alert);
  assert.equal(operationalRecovery(alert, view(69)), false);
  assert.equal(operationalRecovery(alert, view(67)), true);
  assert.equal(operationalConditions({ ...view(75), thermalPolicy: { ...policy, overrides: [] } }).length, 0);
});
