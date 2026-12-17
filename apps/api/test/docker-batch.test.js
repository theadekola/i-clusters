import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.JWT_SECRET = 'a'.repeat(64);
process.env.JWT_REFRESH_SECRET = 'b'.repeat(64);
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'docker-batch-'));
const a = await import('../src/node-agents.js'),
  { dockerSnapshot, dockerMetrics } = await import('../src/connectors.js');
test.after(() => fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }));
const stats = {
  cpu_stats: { cpu_usage: { total_usage: 300 }, system_cpu_usage: 1000, online_cpus: 4 },
  precpu_stats: { cpu_usage: { total_usage: 200 }, system_cpu_usage: 500 },
  memory_stats: { usage: 1000, limit: 2000, stats: { inactive_file: 200 } },
};
test('sixteen-container paired snapshots use one stats job, share in-flight work and isolate per-container errors', async () => {
  const node = a.pairNode(a.createPairing({ kind: 'docker' }).code, 'batch-host', 'docker'),
    identity = a.authenticateAgent(node.token),
    hosts = [{ id: 'node', name: 'fixture', online: true }],
    containers = Array.from({ length: 16 }, (_, i) => ({
      Id: 'id' + i,
      Names: ['/app' + i],
      State: 'running',
      Ports: [
        { PrivatePort: 80, PublicPort: 8080, Type: 'tcp', IP: '0.0.0.0' },
        { PrivatePort: 80, PublicPort: 8080, Type: 'tcp', IP: '::' },
        { PrivatePort: 80, PublicPort: 8080, Type: 'udp' },
      ],
    }));
  a.pollAgent(identity, { version: 5, hosts, results: [] });
  const select = () => a.agentContext.run({ host: node.id + ':node' }, () => dockerSnapshot({ timeoutMs: 3000 })),
    first = select(),
    second = select();
  assert.equal(first, second);
  let finished = false;
  first.finally(() => (finished = true)).catch(() => {});
  let results = [],
    seen = [];
  try {
    for (let turns = 0; turns < 50 && !finished; turns++) {
      const jobs = a.pollAgent(identity, { version: 5, hosts, results }).jobs;
      results = [];
      for (const job of jobs) {
        seen.push(job);
        let body;
        if (job.operation === 'stats') {
          const ids = JSON.parse(Buffer.from(job.body, 'base64').toString());
          assert.equal(ids.length, 16);
          body = Object.fromEntries(ids.map(id => [id, id === 'id5' ? { error: 'Docker HTTP 409' } : { stats }]));
        } else
          body = job.path.startsWith('/containers/json')
            ? containers
            : job.path === '/info'
              ? { Name: 'fixture', ServerVersion: '29', NCPU: 4 }
              : job.path === '/volumes'
                ? { Volumes: [] }
                : [];
        results.push({ id: job.id, status: 200, body: Buffer.from(JSON.stringify(body)).toString('base64') });
      }
      await new Promise(r => setTimeout(r, 1));
    }
    a.pollAgent(identity, { version: 5, hosts, results });
    const inventory = await first;
    assert.equal(inventory.containers.length, 16);
    assert.equal(inventory.containers.filter(c => c.cpu !== null).length, 15);
    assert.equal(inventory.containers[15].cpu, 80);
    assert.equal(inventory.containers[15].memory, 800);
    assert.equal(inventory.containers[0].ports, '8080:80, 8080:80/udp');
    assert.equal(inventory.errors.length, 1);
    assert.equal(seen.length, 6);
    assert.equal(seen.filter(j => j.operation === 'stats').length, 1);
    assert.ok(!seen.some(j => j.path.includes('/stats?')));
  } finally {
    a.revokeAgent(node.id);
  }
});
test('batch jobs stay bound to their connector and reject unsafe or oversized container lists', async () => {
  const n = a.pairNode(a.createPairing({ kind: 'docker' }).code, 'batch-scope', 'docker'),
    identity = a.authenticateAgent(n.token),
    hosts = [{ id: 'node', online: true }];
  a.pollAgent(identity, { version: 5, hosts, results: [] });
  try {
    for (const ids of [['a;touch /tmp/unexpected'], ['../outside'], Array(17).fill('safe'), []])
      await assert.rejects(
        a.agentContext.run({ host: n.id + ':node' }, () => a.agentContainerStats(ids)),
        /Invalid container/,
      );
    const pending = a.agentContext.run({ host: n.id + ':node' }, () => a.agentContainerStats(['safe'])),
      job = a.pollAgent(identity, { version: 5, hosts }).jobs[0];
    assert.equal(job.operation, 'stats');
    assert.equal(job.host, 'node');
    a.pollAgent(identity, {
      version: 5,
      hosts,
      results: [{ id: job.id, status: 200, body: Buffer.from('{"safe":{"stats":{}}}').toString('base64') }],
    });
    assert.ok((await pending).safe);
    a.pollAgent(identity, { version: 4, hosts });
    await assert.rejects(
      a.agentContext.run({ host: n.id + ':node' }, () => a.agentContainerStats(['safe'])),
      /version 5/,
    );
  } finally {
    a.revokeAgent(n.id);
  }
});
test('incomplete or reset CPU counters stay unknown and memory cache is bounded', () => {
  assert.deepEqual(dockerMetrics(null), { cpu: null, memory: null, memoryPercent: null });
  assert.equal(dockerMetrics({ cpu_stats: {}, memory_stats: {} }).cpu, null);
  assert.equal(dockerMetrics({ ...stats, precpu_stats: {} }).cpu, null);
  assert.equal(
    dockerMetrics({ ...stats, precpu_stats: { cpu_usage: { total_usage: 500 }, system_cpu_usage: 500 } }).cpu,
    null,
  );
  assert.equal(
    dockerMetrics({ ...stats, memory_stats: { usage: 100, limit: 1000, stats: { inactive_file: 200 } } }).memory,
    0,
  );
  assert.equal(dockerMetrics({ ...stats, memory_stats: { usage: 100, stats: {} } }).memoryPercent, null);
});
test('direct host verification is read-only for viewers and cannot fall back to another selected host', async () => {
  const http = await import('node:http'),
    { createApp } = await import('../src/app.js'),
    requests = [];
  const engine = http.createServer((req, res) => {
    requests.push(req.url);
    res.end(JSON.stringify({ Name: 'direct-fixture', ServerVersion: '29' }));
  });
  await new Promise(r => engine.listen(0, '127.0.0.1', r));
  process.env.DOCKER_API_URL = `http://127.0.0.1:${engine.address().port}`;
  const server = createApp({
    authenticate: (req, res, next) => {
      req.user = { sub: 'viewer', role: 'viewer' };
      next();
    },
    monitor: { invalidate() {}, sample: async () => ({ services: [] }) },
  }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  try {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/docker/hosts/direct/verify`, {
      headers: { 'X-IClusters-Docker-Host': 'missing:node' },
    });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).host.hostname, 'direct-fixture');
    assert.deepEqual(requests, ['/info']);
    delete process.env.DOCKER_API_URL;
    const missing = await fetch(`http://127.0.0.1:${server.address().port}/api/docker/hosts/direct/verify`);
    assert.equal(missing.status, 503);
  } finally {
    delete process.env.DOCKER_API_URL;
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    await new Promise(r => engine.close(r));
  }
});

test('one-shot CPU samples use a bounded host-specific baseline and never invent a first reading', async () => {
  const { createDockerMetricSampler } = await import('../src/connectors.js');
  let time = 0;
  const sample = createDockerMetricSampler(() => time);
  const current = (total, system) => ({
    cpu_stats: { cpu_usage: { total_usage: total }, system_cpu_usage: system, online_cpus: 4 },
    precpu_stats: { cpu_usage: { total_usage: 0 }, system_cpu_usage: 0 },
    memory_stats: { usage: 1000, limit: 2000, stats: { inactive_file: 200 } },
  });
  assert.equal(sample('host-a', 'same-id', current(100, 1000)).cpu, null);
  time += 1000;
  assert.equal(sample('host-a', 'same-id', current(200, 2000)).cpu, 40);
  assert.equal(sample('host-b', 'same-id', current(200, 2000)).cpu, null);
  assert.equal(sample('host-a', 'same-id', current(1, 100)).cpu, null);
  time += 1000;
  assert.equal(sample('host-a', 'same-id', current(11, 1100)).cpu, 4);
  time += 120001;
  assert.equal(sample('host-a', 'same-id', current(21, 2100)).cpu, null);
  assert.equal(sample('host-a', 'same-id', null).memory, null);
});
test('direct snapshots request one-shot stats and calculate CPU on the next observation', async () => {
  const http = await import('node:http');
  let count = 0;
  const requests = [];
  const engine = http.createServer((req, res) => {
    requests.push(req.url);
    const body = req.url.startsWith('/containers/json')
      ? [{ Id: 'oneshot-id', Names: ['/fixture'], State: 'running' }]
      : req.url.startsWith('/containers/oneshot-id/stats?')
        ? {
            cpu_stats: { cpu_usage: { total_usage: ++count * 100 }, system_cpu_usage: count * 1000, online_cpus: 4 },
            precpu_stats: {},
            memory_stats: { usage: 100, limit: 1000 },
          }
        : req.url === '/info'
          ? { ID: 'oneshot-engine', Name: 'fixture', NCPU: 4 }
          : req.url === '/volumes'
            ? { Volumes: [] }
            : [];
    res.end(JSON.stringify(body));
  });
  await new Promise(r => engine.listen(0, '127.0.0.1', r));
  process.env.DOCKER_API_URL = `http://127.0.0.1:${engine.address().port}`;
  try {
    const first = await a.agentContext.run({ host: '' }, () => dockerSnapshot());
    const second = await a.agentContext.run({ host: '' }, () => dockerSnapshot());
    assert.equal(first.containers[0].cpu, null);
    assert.equal(second.containers[0].cpu, 40);
    assert.equal(second.containers[0].memory, 100);
    assert.deepEqual(
      requests.filter(p => p.includes('/stats?')),
      Array(2).fill('/containers/oneshot-id/stats?stream=false&one-shot=true'),
    );
  } finally {
    delete process.env.DOCKER_API_URL;
    await new Promise(r => engine.close(r));
  }
});
