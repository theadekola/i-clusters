import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'node-agents-'));
const a = await import('../src/node-agents.js');
const { connectorRelease } = await import('../src/connector-release.js');
test('node pairing is single use, credentials are hashed, requests stay bound to the selected agent', async () => {
  const pairing = a.createPairing(),
    node = a.pairNode(pairing.code, 'pve-test');
  assert.throws(() => a.pairNode(pairing.code, 'pve-other'));
  assert.throws(() => a.authenticateAgent('wrong'));
  const identity = a.authenticateAgent(node.token);
  assert.equal(identity.id, node.id);
  assert.ok(!fs.readFileSync(path.join(process.env.DATA_DIR, 'live-state.json'), 'utf8').includes(node.token));
  a.pollAgent(identity, { hosts: [{ id: 'lxc/130', name: 'docker-ct', online: true }], results: [] });
  let promise;
  a.agentContext.run({ host: node.id + ':lxc/130' }, () => {
    promise = a.agentRequest('/info');
  });
  const work = a.pollAgent(identity, { hosts: [{ id: 'lxc/130', online: true }], results: [] }).jobs;
  assert.equal(work.length, 1);
  assert.equal(work[0].host, 'lxc/130');
  a.pollAgent(identity, {
    hosts: [{ id: 'lxc/130', online: true }],
    results: [{ id: work[0].id, status: 200, body: Buffer.from('{"Name":"actual-host"}').toString('base64') }],
  });
  assert.equal((await (await promise).json()).Name, 'actual-host');
  await assert.rejects(
    () => a.agentContext.run({ host: node.id + ':lxc/130' }, () => a.agentRequest('/../../host-command')),
    /Unsupported/,
  );
  a.revokeAgent(node.id);
  assert.throws(() => a.authenticateAgent(node.token));
  assert.equal(a.agentHosts().length, 0);
});
test('setup is restricted to reported supported guests and versioned agents', async () => {
  const node = a.pairNode(a.createPairing().code, 'setup-node'),
    identity = a.authenticateAgent(node.token),
    hosts = [{ id: 'lxc/131', name: 'portfolio', online: false, setup: true }];
  a.pollAgent(identity, { hosts, results: [] });
  await assert.rejects(() => a.installAgentHost(node.id + ':lxc/131'), /Update the installed/);
  a.pollAgent(identity, { version: 2, hosts, results: [] });
  await assert.rejects(() => a.installAgentHost(node.id + ':node'), /offline/);
  const promise = a.installAgentHost(node.id + ':lxc/131');
  await assert.rejects(() => a.installAgentHost(node.id + ':lxc/131'), /already running/);
  const work = a.pollAgent(identity, { version: 2, hosts, results: [] }).jobs;
  assert.equal(work[0].operation, 'setup');
  assert.equal(work[0].host, 'lxc/131');
  a.pollAgent(identity, {
    version: 2,
    hosts,
    results: [
      { id: work[0].id, status: 200, body: Buffer.from(JSON.stringify({ message: 'verified' })).toString('base64') },
    ],
  });
  assert.equal((await promise).message, 'verified');
  a.revokeAgent(node.id);
});

test('Docker host pairing is scoped, single use, named and limited to the local Engine', async () => {
  const pairing = a.createPairing({ kind: 'docker', name: 'Media Server' });
  assert.equal(pairing.kind, 'docker');
  assert.equal(a.pairingStatus(pairing.code).paired, false);
  assert.throws(() => a.pairNode(pairing.code, 'media', 'proxmox'), /different connection type/);
  const node = a.pairNode(pairing.code, 'media', 'docker'),
    identity = a.authenticateAgent(node.token);
  assert.equal(identity.kind, 'docker');
  assert.equal(identity.name, 'Media Server');
  assert.equal(identity.hostname, 'media');
  assert.equal(a.pairingStatus(pairing.code).id, node.id);
  assert.throws(() => a.pairNode(pairing.code, 'media', 'docker'), /expired or invalid/);
  assert.throws(() => a.pollAgent(identity, { hosts: [{ id: 'qemu/100', online: true }] }), /Invalid guest identity/);
  a.pollAgent(identity, { version: 2, hosts: [{ id: 'node', name: 'media', online: true }], results: [] });
  const pending = a.agentContext.run({ host: node.id + ':node' }, () => a.agentRequest('/info'));
  const job = a.pollAgent(identity, { hosts: [{ id: 'node', online: true }] }).jobs[0];
  assert.equal(job.host, 'node');
  a.pollAgent(identity, {
    hosts: [{ id: 'node', online: true }],
    results: [{ id: job.id, status: 200, body: Buffer.from('{"ServerVersion":"fixture"}').toString('base64') }],
  });
  assert.equal((await (await pending).json()).ServerVersion, 'fixture');
  await assert.rejects(() => a.installAgentHost(node.id + ':node'), /guest|Update/);
  a.revokeAgent(node.id);
  assert.throws(() => a.authenticateAgent(node.token));
});
test('Pairing expiry and invalid choices are rejected without a reusable credential', () => {
  assert.throws(() => a.createPairing({ kind: 'shell' }), /Invalid connection type/);
  assert.throws(() => a.createPairing({ name: 'bad\nname' }), /Invalid connection name/);
  const pairing = a.createPairing({ kind: 'docker' }),
    original = Date.now;
  try {
    Date.now = () => original() + 600001;
    assert.throws(() => a.pairingStatus(pairing.code), /expired/);
    assert.throws(() => a.pairNode(pairing.code, 'media', 'docker'), /expired/);
  } finally {
    Date.now = original;
  }
});

test('connector maintenance rejects known pending writes and blocks new management jobs until unlocked', async () => {
  const node = a.pairNode(a.createPairing().code, 'update-node'),
    identity = a.authenticateAgent(node.token),
    hosts = [{ id: 'node', online: true }];
  a.pollAgent(identity, { version: 5, hosts, results: [] });
  const host = node.id + ':node';
  const pending = a.agentContext.run({ host }, () => a.agentRequest('/containers/example/start', { method: 'POST' }));
  assert.throws(
    () => a.beginConnectorUpdate(node.id),
    e => e.status === 409,
  );
  const job = a.pollAgent(identity, { version: 5, hosts, results: [] }).jobs[0];
  a.pollAgent(identity, { version: 5, hosts, results: [{ id: job.id, status: 204, body: '' }] });
  await pending;
  a.beginConnectorUpdate(node.id);
  try {
    await assert.rejects(
      () => a.agentContext.run({ host }, () => a.agentRequest('/containers/example/start', { method: 'POST' })),
      e => e.status === 409,
    );
  } finally {
    a.endConnectorUpdate(node.id);
    a.revokeAgent(node.id);
  }
});
test('live pull callbacks accept only the selected agent and complete independently from progress', async () => {
  const node = a.pairNode(a.createPairing().code, 'pull-node'),
    identity = a.authenticateAgent(node.token),
    hosts = [{ id: 'qemu/100', online: true }],
    seen = [];
  a.pollAgent(identity, { version: 5, hosts, results: [] });
  const { docker } = await import('../src/connectors.js');
  await assert.rejects(
    () =>
      a.agentContext.run({ host: node.id + ':qemu/100' }, () =>
        docker('/images/create?fromImage=nginx', { method: 'POST', onProgress() {} }),
      ),
    e => e.code === 'CONNECTOR_UPDATE_REQUIRED' && e.status === 409,
  );
  a.pollAgent(identity, { version: 6, hosts, results: [] });
  const pending = a.agentContext.run({ host: node.id + ':qemu/100' }, () =>
    a.agentRequest('/images/create?fromImage=nginx', {
      method: 'POST',
      timeoutMs: 900000,
      onProgress: e => seen.push(e),
    }),
  );
  const job = a.pollAgent(identity, { version: 6, hosts, results: [] }).jobs[0];
  assert.equal(job.progress, true);
  const record = { id: 'layer', status: 'Downloading', progressDetail: { current: 1, total: 10 } };
  a.pollAgent(
    { id: 'other-agent', kind: 'proxmox' },
    { version: 6, hosts, progress: [{ id: job.id, events: [record] }], results: [] },
  );
  assert.equal(seen.length, 0);
  a.pollAgent(identity, { version: 6, hosts, progress: [{ id: job.id, events: [record] }], results: [] });
  assert.deepEqual(seen, [record]);
  a.pollAgent(identity, {
    version: 6,
    hosts,
    results: [{ id: job.id, status: 200, body: Buffer.from('{"status":"done"}').toString('base64') }],
  });
  assert.equal((await pending).status, 200);
  a.revokeAgent(node.id);
});

test('operational requests target only the paired node and never publish private VPN fields', async () => {
  const paired = a.pairNode(a.createPairing().code, 'ops-node'),
    identity = a.authenticateAgent(paired.token);
  a.pollAgent(identity, { version: 6, hosts: [], results: [] });
  await assert.rejects(
    () => a.operationalAction(paired.id, { action: 'vpn-setup', address: '10.77.0.1/24', port: 51820 }),
    /version 7/,
  );
  a.pollAgent(identity, {
    version: 7,
    hosts: [],
    operations: { sampledAt: 1, vpn: { privateKey: 'secret' } },
    results: [],
  });
  assert.ok(!JSON.stringify(a.operationalNodes()).includes('privateKey'));
  const waiting = a.operationalAction(paired.id, { action: 'network-check', url: 'http://untrusted' });
  const job = a.pollAgent(identity, { version: 7, hosts: [], results: [] }).jobs[0];
  assert.equal(job.host, 'node');
  assert.equal(job.operation, 'operations');
  assert.deepEqual(JSON.parse(Buffer.from(job.body, 'base64')), { action: 'network-check' });
  await assert.rejects(() => a.operationalAction(paired.id, { action: 'network-check' }), /already|Another/);
  a.pollAgent(identity, {
    version: 7,
    hosts: [],
    results: [{ id: job.id, status: 200, body: Buffer.from('{"checks":[]}').toString('base64') }],
  });
  assert.deepEqual(await waiting, { checks: [] });
  a.revokeAgent(paired.id);
});

test('separate manual codes cannot register the same Docker host twice', () => {
  const first = a.createPairing({ kind: 'docker' }),
    second = a.createPairing({ kind: 'docker' });
  const registered = a.pairNode(first.code, 'duplicate-fixture', 'docker');
  try {
    assert.throws(() => a.pairNode(second.code, 'Duplicate-Fixture', 'docker'), { status: 409 });
  } finally {
    a.revokeAgent(registered.id);
  }
});

test('recovery retains the original agent ID and only activates the new credential after authentication', () => {
  const old = a.pairNode(a.createPairing({ monitoringOnly: true }).code, 'recovery-node');
  try {
    assert.throws(() => a.stageNodeRecovery(old.id, 'wrong-node'), { status: 409 });
    const cancelled = a.stageNodeRecovery(old.id, 'recovery-node');
    a.cancelNodeRecovery(old.id, cancelled.token);
    assert.throws(() => a.authenticateAgent(cancelled.token));
    assert.equal(a.authenticateAgent(old.token).id, old.id);
    const replacement = a.stageNodeRecovery(old.id, 'recovery-node');
    assert.equal(replacement.id, old.id);
    assert.equal(replacement.monitoringOnly, true);
    assert.equal(a.agentNodes().find(n => n.id === old.id).recoveryPending, true);
    assert.equal(a.authenticateAgent(old.token).id, old.id);
    assert.throws(() => a.authenticateAgent(replacement.token));
    assert.throws(() =>
      a.authenticateAgent(replacement.token, { recoveryPoll: { hostname: 'other', hosts: [], ...connectorRelease } }),
    );
    assert.throws(() =>
      a.authenticateAgent(replacement.token, {
        recoveryPoll: { hostname: 'recovery-node', hosts: [], ...connectorRelease, revision: 'a'.repeat(64) },
      }),
    );
    assert.throws(() =>
      a.authenticateAgent(replacement.token, {
        recoveryPoll: { hostname: 'recovery-node', hosts: [null], ...connectorRelease },
      }),
    );
    assert.equal(a.authenticateAgent(old.token).id, old.id);
    const recovered = a.authenticateAgent(replacement.token, {
      recoveryPoll: { hostname: 'recovery-node', hosts: [], ...connectorRelease },
    });
    assert.throws(() => a.authenticateAgent(old.token));
    assert.equal(recovered.id, old.id);
    assert.equal(a.agentNodes().filter(n => n.id === old.id).length, 1);
    assert.equal(a.agentNodes().find(n => n.id === old.id).recoveryPending, undefined);
    assert.deepEqual(
      a.pollAgent(recovered, { version: 12, hosts: [{ id: 'node', online: true }], results: [] }).jobs,
      [],
    );
    assert.equal(a.agentHosts().filter(h => h.agent === old.id).length, 0);
    assert.throws(() => a.stageNodeRecovery(old.id, 'recovery-node'), { status: 409 });
    assert.ok(!fs.readFileSync(path.join(process.env.DATA_DIR, 'live-state.json'), 'utf8').includes(replacement.token));
  } finally {
    a.revokeAgent(old.id);
  }
});
test('recovery expires, cannot silently overwrite a pending credential, and renaming preserves the ID', () => {
  const old = a.pairNode(a.createPairing().code, 'old-node'),
    clock = Date.now;
  try {
    const replacement = a.stageNodeRecovery(old.id, 'new-node', 'old-node');
    assert.throws(() => a.stageNodeRecovery(old.id, 'new-node', 'old-node'), { status: 409 });
    assert.equal(a.pendingNodeRecovery(old.id, 'new-node').id, old.id);
    Date.now = () => clock() + 31 * 60000;
    const poll = { hostname: 'new-node', hosts: [], ...connectorRelease };
    assert.throws(() => a.authenticateAgent(replacement.token, { recoveryPoll: poll }));
    assert.equal(a.agentNodes().find(n => n.id === old.id).recoveryExpired, true);
    assert.equal(a.authenticateAgent(old.token).id, old.id);
    a.cancelPendingNodeRecovery(old.id);
    Date.now = clock;
    const next = a.stageNodeRecovery(old.id, 'new-node', 'old-node');
    assert.equal(a.authenticateAgent(next.token, { recoveryPoll: poll }).hostname, 'new-node');
    assert.equal(a.agentNodes().find(n => n.id === old.id).id, old.id);
  } finally {
    Date.now = clock;
    a.revokeAgent(old.id);
  }
});
