import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.JWT_SECRET = 'a'.repeat(64);
process.env.JWT_REFRESH_SECRET = 'b'.repeat(64);
const { createApp } = await import('../src/app.js');
const { createDockerUpdateProgress } = await import('../src/docker-update-progress.js');
test('recovery endpoint rejects overlapping requests before another provider call and releases after verified completion', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recovery-route-')),
    file = path.join(dir, 'journal.json'),
    container = 'a'.repeat(64),
    id = 'route-recovery-attempt-1234';
  const journal = createDockerUpdateProgress({ file }),
    job = journal.start('owner', 'direct', container, id);
  job.checkpoint({ oldId: container, newId: 'b'.repeat(64), newImage: 'new', oldName: 'web', plan: { running: true } });
  job.fail('Interrupted');
  let enter,
    release,
    calls = 0;
  const entered = new Promise(r => (enter = r)),
    blocked = new Promise(r => (release = r));
  const app = createApp({
    operationJournalFile: file,
    authenticate: (req, res, next) => {
      req.user = { sub: 'owner', role: 'owner' };
      next();
    },
    audit: async () => {},
    monitor: { invalidate() {} },
    dockerUpdateQuery: async p => {
      calls++;
      if (p.includes(container)) {
        enter();
        await blocked;
        throw Object.assign(Error('missing'), { dockerStatus: 404 });
      }
      return { Id: 'b'.repeat(64), Name: '/web', Image: 'new', State: { Running: true } };
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api/docker/updates/${container}`,
    body = JSON.stringify({ operationId: id }),
    headers = { 'Content-Type': 'application/json' };
  try {
    const challenge = await fetch(base + '/recover', { method: 'POST', headers, body });
    assert.equal(challenge.status, 409);
    const phrase = (await challenge.json()).confirmationPhrase;
    const approved = { ...headers, 'x-iclusters-confirm': phrase };
    const first = fetch(base + '/recover', { method: 'POST', headers: approved, body });
    await entered;
    const second = await fetch(base + '/recover', { method: 'POST', headers: approved, body });
    assert.equal(second.status, 409);
    assert.match((await second.json()).error, /already running/);
    assert.equal(calls, 1);
    release();
    const result = await first;
    assert.equal(result.status, 200);
    assert.equal((await result.json()).result.reconciled, true);
    const progress = await (await fetch(base + '/progress?operation=' + id)).json();
    assert.equal(progress.progress.status, 'completed');
  } finally {
    release();
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
