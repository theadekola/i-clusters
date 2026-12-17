import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
const result = await build({
  entryPoints: [fileURLToPath(new URL('../src/alert-history.ts', import.meta.url))],
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
});
const { historyBounds, alertDuration, historyTimeline } = await import(
  'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64')
);
test('history dates reject reversed and impossible dates and include the final millisecond', () => {
  assert.throws(() => historyBounds('30', '2026-10-15', '2026-10-01'), /start date/);
  assert.throws(() => historyBounds('30', '2026-02-31', '2026-03-01'), /valid date/);
  const b = historyBounds('30', '2026-10-01', '2026-10-01');
  assert.equal(new Date(b.end).getMilliseconds(), 999);
  assert.equal(new Date(b.end).getHours(), 23);
  assert.deepEqual(historyBounds('all', '', ''), { start: null, end: null });
});
test('history duration requires valid resolution timestamps in chronological order', () => {
  assert.equal(alertDuration({ triggered: '2026-10-15T10:00:00Z', resolvedAt: '2026-10-15T10:01:00Z' }), 60000);
  assert.equal(alertDuration({ status: 'resolved', triggered: '2026-10-15T10:00:00Z' }), null);
  assert.equal(alertDuration({ triggered: '2026-10-15T10:00:00Z', resolvedAt: '2026-10-15T09:59:00Z' }), null);
});
test('history timeline separates trigger severity from resolution events', () => {
  const rows = [
    { severity: 'critical', status: 'resolved', triggered: '2026-10-01T10:00:00Z', resolvedAt: '2026-10-02T10:00:00Z' },
    { severity: 'warning', status: 'active', triggered: '2026-10-01T11:00:00Z' },
  ];
  const days = historyTimeline(rows, { start: null, end: null });
  assert.equal(days.length, 2);
  assert.equal(days[0].critical + days[0].warning, 2);
  assert.equal(days[0].resolved, 0);
  assert.equal(days[1].critical + days[1].warning, 0);
  assert.equal(days[1].resolved, 1);
});
