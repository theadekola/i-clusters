// @ts-nocheck -- known type errors; remove this line once the file type-checks.
import { hardwareIdentity } from './hardware-monitoring.js';
import { recordMeasurements } from './measurement-history.js';
import { recordDiskReport } from './disk-telemetry.js';
import { publicOperations, validateOperationalAction } from './operations-health.js';
import { connectorUpdateInfo, connectorRelease } from './connector-release.js';
import crypto from 'node:crypto';
import { acceptNetworkReport } from './network-telemetry.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { get, mutate } from './store.js';
const contexts = new AsyncLocalStorage(),
  pairings = new Map(),
  nodes = new Map(),
  jobs = new Map();
const updating = new Set();
export function beginConnectorUpdate(id) {
  if (
    updating.has(id) ||
    nodes.get(id)?.updatePending ||
    [...jobs.values()].some(j => j.agent === id && (j.operation === 'setup' || j.method !== 'GET'))
  )
    fail('Wait for connector management actions to finish before updating', 409);
  updating.add(id);
}
export function beginAutomaticConnectorUpdate(id) {
  if ([...jobs.values()].some(j => j.agent === id)) fail('Connector is busy', 409);
  beginConnectorUpdate(id);
}
export function endConnectorUpdate(id) {
  updating.delete(id);
}
const hash = s => crypto.createHash('sha256').update(s).digest('hex');
const fail = (m, status = 400) => {
  throw Object.assign(new Error(m), { status });
};
export const agentContext = contexts;
export function selectedAgentHost() {
  return contexts.getStore()?.host || '';
}
export function createPairing({ kind = 'proxmox', name = '', monitoringOnly = false } = {}, pairingTarget) {
  for (const [key, p] of pairings) if (p.expires < Date.now()) pairings.delete(key);
  if (!['proxmox', 'docker'].includes(kind)) fail('Invalid connection type');
  if (typeof name !== 'string' || (name && (!name.trim() || !/^[a-zA-Z0-9 _.()-]{1,100}$/.test(name))))
    fail('Invalid connection name');
  const code = crypto.randomBytes(24).toString('hex'),
    expires = Date.now() + 600000;
  pairings.set(hash(code), {
    expires,
    kind,
    name: name.trim(),
    pairingTarget,
    monitoringOnly: kind === 'proxmox' && monitoringOnly === true,
  });
  return { code, kind, expiresAt: new Date(expires).toISOString() };
}
export function pairNode(code, name, kind = 'proxmox') {
  const digest = hash(String(code)),
    pairing = pairings.get(digest);
  if (!pairing || pairing.id || pairing.expires < Date.now()) fail('Pairing code expired or invalid', 401);
  if (kind !== pairing.kind) fail('Pairing code is for a different connection type', 401);
  if (!/^[a-zA-Z0-9_.-]{1,100}$/.test(name)) fail('Invalid node name');
  const id = crypto.randomUUID(),
    token = crypto.randomBytes(32).toString('hex');
  mutate(s => {
    s.nodeAgents ??= [];
    if (
      kind === 'docker' &&
      s.nodeAgents.some(
        n =>
          n.kind === 'docker' &&
          ((n.hostname || n.name).toLowerCase() === name.toLowerCase() ||
            (pairing.pairingTarget && n.pairingTarget === pairing.pairingTarget)),
      )
    )
      fail('This Docker host is already paired.', 409);
    s.nodeAgents.push({
      id,
      ...(pairing.pairingTarget ? { pairingTarget } : {}),
      name: pairing.name || name,
      hostname: name,
      kind,
      ...(pairing.monitoringOnly ? { monitoringOnly: true } : {}),
      tokenHash: hash(token),
    });
  });
  pairing.id = id;
  return { id, token, kind, ...(pairing.monitoringOnly ? { monitoringOnly: true } : {}) };
}
export function pairingStatus(code) {
  const pairing = pairings.get(hash(String(code)));
  if (!pairing || pairing.expires < Date.now()) fail('Pairing code expired or invalid', 401);
  return { paired: !!pairing.id, id: pairing.id || null, kind: pairing.kind };
}
// Recovery stages a replacement credential while preserving the original agent ID.
const recoveryLifetime = 30 * 60 * 1000;
const pendingRecovery = (agent, now = Date.now()) =>
  !!agent.recoveryTokenHash && Number.isFinite(agent.recoveryExpiresAt) && agent.recoveryExpiresAt > now;
const clearRecovery = agent => {
  delete agent.recoveryTokenHash;
  delete agent.recoveryExpiresAt;
  delete agent.recoveryHostname;
  delete agent.recoveryRevision;
  delete agent.recoveryVersion;
};
export function stageNodeRecovery(id, node, previousHostname = node) {
  const agents = get().nodeAgents || [],
    agent = agents.find(n => n.id === id && n.kind === 'proxmox' && n.hostname === previousHostname);
  if (
    !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(node) ||
    agents.some(n => n.id !== id && n.kind === 'proxmox' && (n.hostname === node || n.hostname?.split('.')[0] === node))
  )
    fail('Select exactly one offline connector for recovery.', 409);
  if (
    !agent ||
    agentNodes().find(n => n.id === id)?.online ||
    updating.has(id) ||
    [...jobs.values()].some(j => j.agent === id)
  )
    fail('Only an offline, idle, matching Proxmox connector can be recovered.', 409);
  if (pendingRecovery(agent)) fail('Cancel or finish the pending connector recovery first.', 409);
  const token = crypto.randomBytes(32).toString('hex');
  mutate(s => {
    const n = s.nodeAgents.find(n => n.id === id);
    n.recoveryTokenHash = hash(token);
    n.recoveryExpiresAt = Date.now() + recoveryLifetime;
    n.recoveryHostname = node;
    n.recoveryRevision = connectorRelease.revision;
    n.recoveryVersion = connectorRelease.version;
  });
  return { id, token, kind: 'proxmox', ...(agent.monitoringOnly ? { monitoringOnly: true } : {}) };
}
export function pendingNodeRecovery(id, node) {
  const agent = (get().nodeAgents || []).find(n => n.id === id && n.kind === 'proxmox');
  if (
    !agent ||
    !pendingRecovery(agent) ||
    agent.recoveryHostname !== node ||
    agentNodes().find(n => n.id === id)?.online ||
    updating.has(id)
  )
    fail('Cancel or finish the pending connector recovery first.', 409);
  return {
    id,
    tokenHash: agent.recoveryTokenHash,
    revision: agent.recoveryRevision || connectorRelease.revision,
    kind: 'proxmox',
    ...(agent.monitoringOnly ? { monitoringOnly: true } : {}),
  };
}
export function cancelNodeRecovery(id, token) {
  const agent = (get().nodeAgents || []).find(n => n.id === id);
  if (agent?.recoveryTokenHash === hash(token))
    mutate(s => {
      clearRecovery(s.nodeAgents.find(n => n.id === id));
    });
}
export function cancelPendingNodeRecovery(id) {
  const agent = (get().nodeAgents || []).find(n => n.id === id && n.kind === 'proxmox');
  if (!agent) fail('Paired connector not found', 404);
  if (updating.has(id) || [...jobs.values()].some(j => j.agent === id)) fail('Connector is busy', 409);
  if (agent.recoveryTokenHash) mutate(s => clearRecovery(s.nodeAgents.find(n => n.id === id)));
  return { id, cancelled: true };
}
export function authenticateAgent(token, { recoveryPoll } = {}) {
  const digest = hash(String(token || '')),
    agents = get().nodeAgents || [];
  const current = agents.find(n => n.tokenHash === digest);
  if (current) return current;
  const replacement = agents.find(n => n.recoveryTokenHash === digest && pendingRecovery(n));
  if (
    !replacement ||
    !recoveryPoll ||
    recoveryPoll.hostname !== replacement.recoveryHostname ||
    !Array.isArray(recoveryPoll.hosts) ||
    recoveryPoll.hosts.length > 500 ||
    recoveryPoll.version !== (replacement.recoveryVersion || connectorRelease.version) ||
    recoveryPoll.revision !== (replacement.recoveryRevision || connectorRelease.revision) ||
    recoveryPoll.hosts.some(h => !h || typeof h !== 'object' || !/^(node|qemu\/\d+|lxc\/\d+)$/.test(h.id || '')) ||
    !Array.isArray(recoveryPoll.results ?? []) ||
    nodes.get(replacement.id)?.time > Date.now() - 90000 ||
    updating.has(replacement.id)
  )
    fail('Agent authentication rejected', 401);
  mutate(s => {
    const n = s.nodeAgents.find(n => n.id === replacement.id);
    n.tokenHash = digest;
    if (n.recoveryHostname) {
      if (n.name === n.hostname) n.name = n.recoveryHostname;
      n.hostname = n.recoveryHostname;
    }
    clearRecovery(n);
  });
  return get().nodeAgents.find(n => n.id === replacement.id);
}
export function agentNodes() {
  return (get().nodeAgents || []).map(
    ({
      id,
      name,
      hostname = name,
      kind = 'proxmox',
      pairingTarget,
      monitoringOnly,
      recoveryTokenHash,
      recoveryExpiresAt,
      recoveryHostname,
    }) => {
      const report = nodes.get(id),
        node = {
          id,
          name,
          hostname,
          kind,
          ...(monitoringOnly ? { monitoringOnly: true } : {}),
          ...(recoveryTokenHash
            ? {
                recoveryPending: pendingRecovery({ recoveryTokenHash, recoveryExpiresAt }),
                recoveryExpiresAt: recoveryExpiresAt || null,
                recoveryHostname: recoveryHostname || hostname,
                recoveryExpired: !pendingRecovery({ recoveryTokenHash, recoveryExpiresAt }),
              }
            : {}),
          ...(pairingTarget ? { pairingTarget } : {}),
          lastSeen: report?.lastSeen || null,
          hosts: report?.hosts || [],
          version: report?.version || 1,
          revision: report?.revision || null,
          online: Date.now() - (report?.time || 0) < 90000,
        };
      return { ...node, update: connectorUpdateInfo(node) };
    },
  );
}
export function operationalNodes() {
  return agentNodes().map(n => ({ ...n, operations: nodes.get(n.id)?.operations || null }));
}
export function agentDiskReports() {
  return agentNodes().map(n => ({ ...n, disk: nodes.get(n.id)?.disk || null }));
}
export function agentNetworkReports() {
  return agentNodes().map(n => ({
    id: n.id,
    hostname: n.hostname,
    kind: n.kind,
    online: n.online,
    version: n.version,
    network: nodes.get(n.id)?.network || null,
  }));
}
export function agentHosts() {
  return agentNodes().flatMap(n =>
    n.hosts.map(h => ({
      ...h,
      id: `${n.id}:${h.id}`,
      agent: n.id,
      node: n.name,
      kind: n.kind,
      online: n.online && h.online,
    })),
  );
}
export function revokeAgent(id) {
  mutate(s => {
    s.nodeAgents = (s.nodeAgents || []).filter(n => n.id !== id);
  });
  nodes.delete(id);
  for (const [key, j] of jobs)
    if (j.agent === id) {
      j.reject(new Error('Node agent revoked'));
      jobs.delete(key);
    }
}
export function pollAgent(agent, input) {
  if (!Array.isArray(input.hosts) || input.hosts.length > 500) fail('Invalid host report');
  const hosts = (agent.monitoringOnly ? [] : input.hosts).map(h => {
    if ((agent.kind === 'docker' && h.id !== 'node') || !/^(node|qemu\/\d+|lxc\/\d+)$/.test(h.id))
      fail('Invalid guest identity');
    return {
      id: h.id,
      name: String(h.name || h.id).slice(0, 100),
      online: h.online === true,
      error: String(h.error || '').slice(0, 400),
      setup: h.setup === true,
      status: String(h.status || 'unavailable').slice(0, 40),
    };
  });
  const previous = nodes.get(agent.id);
  const thermalEnabled = agent.kind !== 'docker' && get().thermalCollection !== false;
  const operationInput =
    thermalEnabled || !input.operations ? input.operations : { ...input.operations, thermalSamples: undefined };
  const operations = publicOperations(
    operationInput,
    Date.now(),
    !thermalEnabled && previous?.operations?.thermalSamples ? null : previous?.operations,
  );
  if (
    agent.kind !== 'docker' &&
    operations !== previous?.operations &&
    operations?.hardware?.fingerprint &&
    Math.abs(Date.now() / 1000 - operations.sampledAt) < 180
  ) {
    const prior = get().hardwareIdentities?.[agent.id],
      identity = hardwareIdentity(prior, operations.hardware, Date.now());
    if (identity !== prior)
      mutate(state => {
        state.hardwareIdentities ??= {};
        state.hardwareIdentities[agent.id] = identity;
      });
  }
  if (
    agent.kind !== 'docker' &&
    get().thermalCollection !== false &&
    operations &&
    operations !== previous?.operations &&
    Array.isArray(input.operations?.thermalSamples)
  ) {
    const samples = input.operations.thermalSamples
      .slice(0, 512)
      .filter(
        s =>
          s &&
          ['system', 'drive'].includes(s.kind) &&
          typeof s.id === 'string' &&
          /^[a-f0-9]{64}$/.test(s.id) &&
          typeof s.label === 'string' &&
          Number.isFinite(s.value) &&
          s.value >= -80 &&
          s.value <= 200,
      );
    if (Math.abs(Date.now() / 1000 - operations.sampledAt) < 180)
      recordMeasurements(
        agent.id,
        samples.map(s => ({ ...s, label: s.label.slice(0, 160) })),
        operations.sampledAt * 1000,
      );
  }
  if (
    agent.kind !== 'docker' &&
    operations &&
    operations !== previous?.operations &&
    Math.abs(Date.now() / 1000 - operations.sampledAt) < 180 &&
    Array.isArray(input.operations?.powerSamples)
  ) {
    const samples = input.operations.powerSamples
      .slice(0, 64)
      .filter(
        s =>
          s &&
          typeof s.id === 'string' &&
          /^[a-f0-9]{64}$/.test(s.id) &&
          typeof s.label === 'string' &&
          Number.isFinite(s.value) &&
          s.value >= 0 &&
          s.value <= 1000000,
      );
    recordMeasurements(
      agent.id,
      samples.map(s => ({ kind: 'power', id: s.id, label: s.label.slice(0, 160), value: s.value })),
      operations.sampledAt * 1000,
    );
  }
  nodes.set(agent.id, {
    disk: recordDiskReport(agent.id, nodes.get(agent.id)?.disk, input.disk),
    version: Number.isInteger(input.version) && input.version > 0 && input.version <= 1000 ? input.version : 1,
    revision: /^[a-f0-9]{64}$/.test(input.revision || '') ? input.revision : null,
    time: Date.now(),
    lastSeen: new Date().toISOString(),
    hosts,
    updatePending: input.connectorUpdatePending === true,
    operations,
    network: input.network ? acceptNetworkReport(nodes.get(agent.id)?.network, input.network) : null,
  });
  for (const p of (Array.isArray(input.progress) ? input.progress : []).slice(0, 20)) {
    const j = jobs.get(p?.id);
    if (!j || j.agent !== agent.id || !j.onProgress) continue;
    for (const e of (Array.isArray(p.events) ? p.events : []).slice(0, 256)) j.onProgress(e);
  }
  for (const r of (input.results || []).slice(0, 20)) {
    const j = jobs.get(r.id);
    if (!j || j.agent !== agent.id) continue;
    jobs.delete(r.id);
    if (r.error) j.reject(new Error(String(r.error).slice(0, 400)));
    else if (typeof r.body === 'string' && r.body.length <= 2500000 && Number.isInteger(r.status)) j.resolve(r);
    else j.reject(new Error('Invalid agent response'));
  }
  const pending = [];
  if (agent.monitoringOnly || updating.has(agent.id) || input.connectorUpdatePending === true) return { jobs: pending };
  for (const [id, j] of jobs)
    if (j.agent === agent.id && !j.sent) {
      j.sent = true;
      pending.push({
        id,
        host: j.host,
        path: j.path,
        method: j.method,
        body: j.body,
        operation: j.operation || 'docker',
        expiresAt: j.expiresAt,
        ...(j.onProgress ? { progress: true } : {}),
      });
      if (pending.length === 5) break;
    }
  return { jobs: pending };
}
export function selectedAgentVersion() {
  const host = agentHosts().find(h => h.id === selectedAgentHost());
  return agentNodes().find(n => n.id === host?.agent)?.version || 0;
}
function queueAgentRead(host, payload, duration) {
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID(),
      timeout = setTimeout(() => {
        jobs.delete(id);
        reject(new Error('Node agent request timed out'));
      }, duration);
    jobs.set(id, {
      agent: host.agent,
      host: host.id.slice(host.agent.length + 1),
      ...payload,
      expiresAt: Date.now() + duration,
      sent: false,
      resolve: r => {
        clearTimeout(timeout);
        resolve(r);
      },
      reject: e => {
        clearTimeout(timeout);
        reject(e);
      },
    });
  });
}
export async function agentContainerStats(ids, { timeoutMs = 15000 } = {}) {
  const host = agentHosts().find(h => h.id === selectedAgentHost());
  if (!host?.online) fail('Selected Docker host is offline or unavailable', 503);
  if (selectedAgentVersion() < 5) fail('Update the paired connector to version 5 for batched statistics', 409);
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 16 ||
    ids.some(id => typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(id))
  )
    fail('Invalid container statistics request');
  const body = Buffer.from(JSON.stringify(ids)).toString('base64'),
    duration = Math.max(1000, Math.min(timeoutMs, 30000));
  const result = await queueAgentRead(host, { operation: 'stats', path: '', method: 'GET', body }, duration);
  if (result.status !== 200) fail('Connector statistics collection failed', 502);
  const data = JSON.parse(Buffer.from(result.body, 'base64').toString('utf8'));
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail('Invalid connector statistics response', 502);
  return data;
}
export async function agentRequest(path, init = {}) {
  const identity = selectedAgentHost(),
    host = agentHosts().find(h => h.id === identity);
  if (!host?.online) fail('Selected Docker host is offline or unavailable', 503);
  if (
    !/^\/(info|version|containers|images|networks|volumes|system|events|build|distribution)([/?]|$)/.test(path) ||
    /[\r\n]/.test(path) ||
    path.length > 4096
  )
    fail('Unsupported Docker request');
  const method = init.method || 'GET';
  if (method !== 'GET' && (updating.has(host.agent) || nodes.get(host.agent)?.updatePending))
    fail('Connector update is in progress. Retry management actions after verification.', 409);
  if (!['GET', 'POST', 'DELETE'].includes(method)) fail('Unsupported method');
  const body =
    init.body == null
      ? ''
      : (Buffer.isBuffer(init.body) ? init.body : Buffer.from(String(init.body), 'utf8')).toString('base64');
  if (body.length > 1500000) fail('Request exceeds agent size limit');
  const livePull =
    method === 'POST' &&
    path.startsWith('/images/create?') &&
    typeof init.onProgress === 'function' &&
    selectedAgentVersion() >= 6;
  const duration = Math.max(
    1000,
    Math.min(
      (Number(init.timeoutMs) || (method === 'GET' ? 15000 : 330000)) + (livePull ? 30000 : 0),
      livePull ? 930000 : 330000,
    ),
  );
  const result = await queueAgentRead(
    host,
    { path, method, body, ...(livePull ? { onProgress: init.onProgress } : {}) },
    duration,
  );
  const buffer = Buffer.from(result.body, 'base64');
  return {
    ok: result.status >= 200 && result.status < 300,
    status: result.status,
    buffer,
    text: async () => buffer.toString('utf8'),
    json: async () => JSON.parse(buffer.toString('utf8')),
  };
}

export async function installAgentHost(identity) {
  const host = agentHosts().find(h => h.id === identity),
    node = agentNodes().find(n => n.id === host?.agent);
  if (!node?.online) fail('Node agent is offline', 503);
  if (updating.has(node.id) || nodes.get(node.id)?.updatePending) fail('Connector update is in progress', 409);
  if (node.version < 2) fail('Update the installed node agent before using guest setup', 409);
  if (!host.setup || host.id.endsWith(':node')) fail('Guest setup requires a reachable Debian/Ubuntu guest', 400);
  if (
    [...jobs.values()].some(
      j => j.operation === 'setup' && j.agent === host.agent && j.host === host.id.slice(host.agent.length + 1),
    )
  )
    fail('Setup is already running for this guest', 409);
  const result = await new Promise((resolve, reject) => {
    const id = crypto.randomUUID(),
      timeout = setTimeout(() => {
        jobs.delete(id);
        reject(new Error('Guest setup timed out; inspect the guest before retrying'));
      }, 960000);
    jobs.set(id, {
      agent: host.agent,
      host: host.id.slice(host.agent.length + 1),
      operation: 'setup',
      path: '',
      method: 'POST',
      body: '',
      expiresAt: Date.now() + 960000,
      sent: false,
      resolve: r => {
        clearTimeout(timeout);
        resolve(r);
      },
      reject: e => {
        clearTimeout(timeout);
        reject(e);
      },
    });
  });
  return JSON.parse(Buffer.from(result.body, 'base64').toString('utf8'));
}

export async function operationalAction(id, input) {
  const node = agentNodes().find(n => n.id === id);
  if (node?.monitoringOnly) fail('Management actions are disabled for monitoring-only connectors', 403);
  if (!node?.online) fail('Paired host is offline or unavailable', 503);
  if (node.version < 7) fail('Update this connector to version 7 for operational tools', 409);
  if (
    updating.has(id) ||
    nodes.get(id)?.updatePending ||
    [...jobs.values()].some(j => j.agent === id && j.operation === 'operations')
  )
    fail('Another operational action or connector update is running on this host', 409);
  const body = validateOperationalAction(input),
    duration = body.action === 'install-tools' ? 360000 : 25000;
  const result = await queueAgentRead(
    { agent: id, id: id + ':node' },
    { operation: 'operations', path: '', method: 'POST', body: Buffer.from(JSON.stringify(body)).toString('base64') },
    duration,
  );
  if (result.status !== 200) fail('Operational action failed', 502);
  return JSON.parse(Buffer.from(result.body, 'base64').toString('utf8'));
}
