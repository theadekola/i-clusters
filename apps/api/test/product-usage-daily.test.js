import test from 'node:test';
import assert from 'node:assert/strict';
import { count, reportDailyUsage, usageSchema } from '../src/product-usage.js';

test('daily reports require explicit opt-in and preserve monthly counting', async () => {
  assert.match(usageSchema, /usage_reporting_daily boolean NOT NULL DEFAULT false/);
  for (const [monthly, daily] of [
    [true, false],
    [true, true],
    [false, true],
  ]) {
    const calls = [];
    const db = {
      connect: async () => ({
        query: async (sql, params) => {
          calls.push([sql, params]);
          return { rows: [{ usage_reporting: monthly, usage_reporting_daily: daily }] };
        },
        release() {},
      }),
    };
    await count(db, 'local-account', 'view.dashboard');
    assert.equal(
      calls.some(([sql]) => sql.includes('INSERT INTO product_usage_month')),
      monthly,
    );
    assert.equal(
      calls.some(([sql]) => sql.includes('INSERT INTO product_usage_day(')),
      monthly && daily,
    );
    assert.ok(calls.some(([sql]) => sql === 'COMMIT'));
  }
});

test('daily delivery sends only aggregate fields and acknowledges only after success', async () => {
  const row = {
    id: 'rotating-key',
    period: '2026-12-31',
    version: '1.0.2',
    accounts: 1,
    counts: { 'view.dashboard': 3 },
    events: '3',
  };
  const calls = [],
    sent = [];
  const db = {
    query: async (sql, params) => {
      calls.push([sql, params]);
      return { rows: [row] };
    },
  };
  await assert.rejects(
    reportDailyUsage(db, async () => {
      throw Error('offline');
    }),
  );
  assert.ok(!calls.some(([sql]) => sql.startsWith('UPDATE')));
  await reportDailyUsage(db, async (path, body) => sent.push([path, body]));
  assert.deepEqual(sent, [
    [
      'usage',
      { id: row.id, period: row.period, version: row.version, accounts: 1, counts: row.counts, granularity: 'day' },
    ],
  ]);
  assert.deepEqual(calls.at(-1)[1], [row.id, '3']);
});
