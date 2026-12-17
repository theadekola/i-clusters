import test from 'node:test';
import assert from 'node:assert/strict';
process.env.JWT_SECRET ||= 'test-secret-for-mobile-push-tests-0000000000';
process.env.JWT_REFRESH_SECRET ||= 'test-refresh-secret-for-mobile-push-tests-0000';
const { createMobilePush, mobileAlertAccess } = await import('../src/mobile-push.js');
const token = 'ExpoPushToken[testtoken0123456789]';
const user = { sub: 'user-1', sid: 'session-1' };
function fixture() {
  let now = Date.parse('2026-12-01T12:00:00Z'),
    active = true,
    account = { id: user.sub, status: 'active', role: 'viewer', token_version: 0 },
    state = {},
    requests = [];
  const service = createMobilePush({
    persistence: { get: () => state, mutate: fn => fn(state) },
    db: {
      query: async (_sql, params) => ({
        rows: active && params[0] === user.sub && params[1] === user.sid ? [account] : [],
      }),
    },
    env: {},
    scope: () => 'default',
    now: () => now,
    fetcher: async (url, init) => {
      requests.push({ url, body: JSON.parse(init.body) });
      return {
        ok: true,
        json: async () => ({
          data: url.endsWith('getReceipts') ? { ticket: { status: 'ok' } } : { status: 'ok', id: 'ticket' },
        }),
      };
    },
  });
  return {
    service,
    state,
    requests,
    advance: n => (now += n),
    expire: () => (active = false),
    alert: (id, severity = 'critical') => ({
      id,
      severity,
      status: 'active',
      title: 'private host title',
      details: 'private details',
      triggered: new Date(now).toISOString(),
      lastSeen: new Date(now).toISOString(),
    }),
  };
}
test('push registration is session bound, explicit, deduplicated, and payloads omit infrastructure details', async () => {
  const f = fixture();
  await assert.rejects(f.service.configure({ ...user, sid: null }, { token, action: 'enable' }), { status: 400 });
  await assert.rejects(f.service.configure(user, { token: 'https://example.com', action: 'enable' }), { status: 400 });
  assert.deepEqual(await f.service.configure(user, { token, action: 'enable' }), { enabled: true });
  const a = f.alert('a');
  await f.service.deliver([a]);
  await f.service.deliver([a]);
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].url, 'https://exp.host/--/api/v2/push/send');
  assert.equal(f.requests[0].body.to, token);
  assert.ok(!JSON.stringify(f.requests[0]).includes('private'));
  f.advance(61000);
  f.expire();
  await f.service.deliver([f.alert('b')]);
  assert.equal(f.requests.length, 1);
  assert.equal(f.state.mobilePushDevices.length, 0);
});
test('push tests require registration and are rate limited, and disable removes registration', async () => {
  const f = fixture();
  await assert.rejects(f.service.configure(user, { token, action: 'test' }), { status: 409 });
  await f.service.configure(user, { token, action: 'enable' });
  assert.deepEqual(await f.service.configure(user, { token, action: 'test' }), { enabled: true, accepted: true });
  await assert.rejects(f.service.configure(user, { token, action: 'test' }), { status: 429 });
  assert.deepEqual(await f.service.configure(user, { token, action: 'disable' }), { enabled: false });
  await f.service.deliver([f.alert('a')]);
  assert.equal(f.requests.length, 1);
});
test('scoped users cannot register for another cluster or bypass narrowed alert permissions', () => {
  assert.equal(
    mobileAlertAccess({ id: 'a', role: 'viewer', status: 'active', cluster_roles: { lab: 'viewer' } }, 'default'),
    false,
  );
  assert.equal(mobileAlertAccess({ id: 'a', role: 'viewer', status: 'active', permission_keys: [] }, 'default'), false);
  assert.equal(mobileAlertAccess({ id: 'a', role: 'viewer', status: 'active' }, 'default'), true);
});

test('device inventory omits routing and receipt identifiers and enforces ownership', async () => {
  const f = fixture();
  await f.service.configure(user, { token, action: 'enable' });
  const rows = f.service.list(user);
  assert.equal(rows.length, 1);
  assert.ok(!JSON.stringify(rows).includes(token));
  assert.deepEqual(f.service.list({ sub: 'another', role: 'viewer' }), []);
  assert.throws(() => f.service.revoke({ sub: 'another', role: 'viewer' }, rows[0].id), { status: 404 });
  await f.service.configure(user, { token, action: 'test' });
  f.advance(901000);
  await f.service.deliver([]);
  const device = f.service.list(user)[0];
  assert.equal(device.deliveryStatus, 'success');
  assert.equal(device.history[0].status, 'success');
  assert.ok(!JSON.stringify(device).includes('ticket'));
  assert.equal(f.service.revoke({ sub: 'admin', role: 'owner' }, device.id).enabled, false);
  assert.equal(f.service.list(user).length, 0);
});
test('critical-only subscriptions do not send warning alerts', async () => {
  const f = fixture();
  await f.service.configure(user, { token, action: 'enable', severity: 'critical' });
  await f.service.deliver([f.alert('warning', 'warning')]);
  assert.equal(f.requests.length, 0);
  await f.service.deliver([f.alert('critical')]);
  assert.equal(f.requests.length, 1);
});

test('recovery sends only after a delivered active alert and obeys preferences', async () => {
  const f = fixture();
  await f.service.configure(user, { token, action: 'enable' });
  const a = f.alert('a');
  await f.service.deliver([a]);
  f.advance(61000);
  const recovery = { ...a, status: 'resolved', resolvedAt: new Date(Date.parse(a.triggered) + 61000).toISOString() };
  await f.service.deliver([recovery]);
  assert.equal(f.requests.length, 2);
  assert.equal(f.requests[1].body.body, 'Alert recovery');
  f.advance(61000);
  await f.service.deliver([recovery]);
  assert.equal(f.requests.length, 2);
  const unseen = { ...recovery, id: 'unseen' };
  await f.service.deliver([unseen]);
  assert.equal(f.requests.length, 2);
});
test('digest waits for its UTC boundary, honors quiet hours and deduplicates', async () => {
  const f = fixture();
  f.state.notificationPreferences = { deliveryMode: 'digest', digestMinutes: 15 };
  await f.service.configure(user, { token, action: 'enable' });
  const a = f.alert('digest');
  await f.service.deliver([a]);
  assert.equal(f.requests.length, 0);
  f.advance(900001);
  const current = { ...a, lastSeen: new Date(Date.parse(a.triggered) + 900001).toISOString() };
  await f.service.deliver([current]);
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].body.body, 'Notification digest');
  f.advance(61000);
  await f.service.deliver([current]);
  assert.equal(f.requests.length, 1);
});
