import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateAcceptance, requiredChecks } from '../../../deployment/acceptance-gate.mjs';
import { probeReports, reportRoutes } from '../../../deployment/probe-reports.mjs';
const revision = 'a'.repeat(40),
  date = '2026-10-20T12:00:00Z';
const record = () => ({
  schema: 1,
  scope: 'dedicated-controller-production',
  installation: 'Private evaluation',
  version: '1.0.0',
  revision,
  reviewer: 'Test reviewer',
  approved: true,
  reviewedAt: date,
  providerVersions: [{ provider: 'docker', version: 'recorded-version' }],
  capacity: { hosts: 2, concurrentUsers: 2 },
  operations: {
    supportContact: 'private contact',
    securityContact: 'private security contact',
    maintenanceWindow: 'agreed window',
    backupRetention: 'agreed retention',
    keyCustodian: 'named custodian',
    rpoMinutes: 60,
    rtoMinutes: 120,
  },
  checks: Object.fromEntries(
    requiredChecks.map(k => [
      k,
      {
        status: 'passed',
        reviewer: 'Test reviewer',
        testedAt: date,
        revision,
        evidence: ['private evidence reference'],
      },
    ]),
  ),
});
test('acceptance requires evidence for every gate and exact deployed revision', () => {
  assert.equal(evaluateAcceptance(record()).ready, true);
  for (const key of requiredChecks) {
    const r = record();
    r.checks[key].status = 'not-verified';
    assert.equal(evaluateAcceptance(r).ready, false, key);
    r.checks[key].status = 'passed';
    r.checks[key].revision = 'b'.repeat(40);
    assert.equal(evaluateAcceptance(r).ready, false, key);
  }
});
test('acceptance rejects unsupported tenancy missing operations future dates and unapproved evidence', () => {
  for (const mutate of [
    r => (r.scope = 'shared-saas'),
    r => (r.approved = false),
    r => (r.reviewedAt = '2099-01-01'),
    r => (r.reviewedAt = '2026-10-19'),
    r => (r.checks.security.evidence = []),
    r => (r.operations.rpoMinutes = 0),
    r => (r.operations.securityContact = ''),
    r => (r.capacity.hosts = 0),
    r => (r.providerVersions = []),
  ]) {
    const r = record();
    mutate(r);
    assert.equal(evaluateAcceptance(r).ready, false);
  }
  assert.equal(evaluateAcceptance(null).ready, false);
});
test('read probe bounds concurrency emits only summaries and never performs writes or follows redirects', async () => {
  let active = 0,
    maximum = 0,
    t = 0;
  const calls = [];
  const result = await probeReports({
    base: 'https://controller.test:6002',
    token: 'private-token',
    dockerHost: 'private-host',
    rounds: 2,
    concurrency: 3,
    clock: () => ++t,
    fetcher: async (url, init) => {
      calls.push({ url, init });
      active++;
      maximum = Math.max(maximum, active);
      await new Promise(r => setTimeout(r, 1));
      active--;
      return new Response(
        JSON.stringify({
          services: [],
          sampledAt: new Date().toISOString(),
          nodes: [],
          containers: [],
          pools: [],
          interfaces: [],
          points: [],
          alerts: [],
          system: { serverTime: new Date().toISOString() },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    },
  });
  assert.equal(result.passed, true);
  assert.equal(calls.length, reportRoutes.length * 2);
  assert.ok(maximum <= 3);
  assert.ok(calls.every(c => c.init.method === 'GET' && c.init.redirect === 'error'));
  assert.ok(!JSON.stringify(result).includes('private'));
  assert.ok(!JSON.stringify(result).includes('controller.test'));
});
test('probe reports unavailable providers invalid responses slow responses and transport failures honestly', async () => {
  let t = 0;
  const result = await probeReports({
    base: 'https://controller.test/api',
    token: 'token',
    rounds: 1,
    concurrency: 1,
    p95LimitMs: 5,
    clock: () => (t += 10),
    fetcher: async url => {
      if (url.endsWith('/backups')) throw Error('private network detail');
      return new Response('not saved', {
        status: url.endsWith('/docker') ? 503 : 200,
        headers: { 'content-type': url.endsWith('/settings') ? 'text/html' : 'application/json' },
      });
    },
  });
  assert.equal(result.passed, false);
  assert.equal(result.routes.find(r => r.route === '/docker').failures, 1);
  assert.equal(result.routes.find(r => r.route === '/settings').failures, 1);
  assert.ok(!JSON.stringify(result).includes('private network detail'));
  assert.equal(result.routes.find(r => r.route === '/dashboard').p95Ms, 20);
});
test('probe refuses insecure URLs credentials in URLs and unbounded load before making requests', async () => {
  let calls = 0;
  for (const patch of [
    { base: 'http://controller.test' },
    { base: 'https://u:p@controller.test' },
    { base: 'https://controller.test/private' },
    { base: 'https://controller.test?token=secret' },
    { rounds: 101 },
    { concurrency: 9 },
    { token: 'x\ny' },
  ])
    await assert.rejects(() =>
      probeReports({
        base: 'https://controller.test',
        token: 'token',
        fetcher: async () => {
          calls++;
        },
        ...patch,
      }),
    );
  assert.equal(calls, 0);
});
test('probe cancellation remains bounded and records timeouts', async () => {
  const r = await probeReports({
    base: 'https://controller.test',
    token: 'token',
    rounds: 1,
    concurrency: 8,
    timeoutMs: 100,
    fetcher: async (_url, { signal }) =>
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(Error('timeout')), { once: true })),
  });
  assert.equal(r.passed, false);
  assert.equal(
    r.routes.reduce((sum, x) => sum + x.timeouts, 0),
    reportRoutes.length,
  );
});

test('a JSON object missing the report fields fails even with HTTP 200', async () => {
  const result = await probeReports({
    base: 'https://controller.test',
    token: 'fixture',
    rounds: 1,
    fetcher: async () => Response.json({}),
  });
  assert.equal(result.passed, false);
  assert.ok(result.routes.every(row => row.outcomes['missing-fields'] === 1));
});
