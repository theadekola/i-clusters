import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
const result = await build({
  entryPoints: [fileURLToPath(new URL('../src/task-presentation.ts', import.meta.url))],
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
});
const { taskHistory, taskCategory, taskLabel } = await import(
  'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64')
);
test('task history sorts dates chronologically and retains failed and unknown states', () => {
  const early = 1700000000,
    late = early + 86400;
  const rows = taskHistory(
    [
      { starttime: late, status: 'Failed' },
      { starttime: early, status: 'Completed' },
      { starttime: late, status: 'Unknown' },
      { starttime: null, status: 'Completed' },
    ],
    t => t.status,
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0].Completed, 1);
  assert.equal(rows[1].Failed, 1);
  assert.equal(rows[1].Unknown, 1);
  assert.ok(rows[0].stamp < rows[1].stamp);
});
test('task categories and labels preserve provider operation semantics', () => {
  assert.equal(taskCategory('vzdump'), 'Backup Operations');
  assert.equal(taskCategory('qmstart'), 'VM Operations');
  assert.equal(taskCategory('vzclone'), 'LXC Operations');
  assert.equal(taskLabel('qmstart'), 'VM Start');
  assert.equal(taskLabel('vendor-task'), 'vendor-task');
});
