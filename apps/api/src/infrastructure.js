// @ts-nocheck -- known type errors; remove this line once the file type-checks.
import { readTrueNASBatch } from './truenas-session.js';
import { truenasTestError } from './truenas-test-error.js';
import { storageAppliesToNode } from './storage-scope.js';
import { runtimeEnvironment } from './runtime-configuration.js';
import { validateBackupSelection, validateBackupStorage } from './backup-validation.js';
import crypto from 'node:crypto';
import { truenasTls, truenasWebSocketUrl } from './truenas-tls.js';
import WebSocket from 'ws';
import { pve, request } from './connectors.js';

export const encode = encodeURIComponent;
export const httpError = (message, status = 400) => Object.assign(new Error(message), { status });
export function required(value, name) {
  if (typeof value !== 'string' || !value.trim()) throw httpError(`${name} is required`);
  return value.trim();
}
export function integer(value, name, min = 1, max = 999999999) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw httpError(`${name} must be an integer from ${min} to ${max}`);
  return n;
}
export function retention(value) {
  if (value === 'keep-all=1') return value;
  if (
    typeof value !== 'string' ||
    !/^keep-(last|hourly|daily|weekly|monthly|yearly)=\d+(,keep-(last|hourly|daily|weekly|monthly|yearly)=\d+)*$/.test(
      value,
    )
  )
    throw httpError('Use a retention rule such as keep-last=7,keep-weekly=4');
  if (!value.split(',').some(pair => Number(pair.split('=')[1]) > 0))
    throw httpError('Retention must keep at least one backup');
  const keys = value.split(',').map(pair => pair.split('=')[0]);
  if (new Set(keys).size !== keys.length) throw httpError('Each retention interval can appear only once');
  return value;
}
export const pveWrite = (path, method, body) =>
  pve(path, {
    method,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(
      Object.entries(body)
        .filter(([, v]) => v !== undefined && v !== null)
        .map(([k, v]) => [k, String(v)]),
    ),
  });
export async function backupJobs() {
  return pve('/cluster/backup');
}
function backupOption(value, options, label) {
  if (!options.includes(value)) throw httpError(`Invalid ${label}`);
  return value;
}
export async function createBackupJob(body, { query = pve, write = pveWrite } = {}) {
  const node = body.node === 'all' ? undefined : required(body.node, 'Node');
  const storage = required(body.storage, 'Backup storage');
  const selection = backupOption(body.selection ?? 'include', ['include', 'all', 'exclude', 'pool'], 'guest selection');
  const options = {
    id: `iclusters-${crypto.randomUUID()}`,
    node,
    storage,
    comment: required(body.name, 'Name'),
    schedule: required(body.schedule, 'Proxmox calendar schedule'),
    enabled: Number(backupOption(String(body.enabled ?? 1), ['0', '1'], 'enabled status')),
    mode: backupOption(body.mode ?? 'snapshot', ['snapshot', 'suspend', 'stop'], 'backup mode'),
    compress: backupOption(body.compress ?? 'zstd', ['0', 'lzo', 'gzip', 'zstd'], 'compression'),
  };
  if (body.retention) options['prune-backups'] = retention(body.retention);
  if (body.notification) {
    options['notification-mode'] = backupOption(
      body.notification,
      ['notification-system', 'legacy-sendmail'],
      'notification mode',
    );
    if (body.notification === 'legacy-sendmail') {
      const recipients = required(body.mailto, 'Recipients')
        .split(/[;,\s]+/)
        .filter(Boolean);
      if (!recipients.length || recipients.some(email => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)))
        throw httpError('Enter valid recipient email addresses');
      options.mailto = recipients.join(',');
      options.mailnotification = backupOption(
        body.mailnotification ?? 'always',
        ['always', 'failure'],
        'notification timing',
      );
    }
  }

  if (!node) {
    const nodes = await query('/nodes');
    if (!Array.isArray(nodes) || !nodes.length) throw httpError('No backup nodes are available');
    await Promise.all(nodes.map(row => validateBackupStorage(row.node, storage, query)));
  }
  if (selection === 'include' || selection === 'exclude') {
    const { vmid } = await validateBackupSelection({ node, storage, vmid: body.vmid }, query, { cluster: !node });
    if (selection === 'include') options.vmid = vmid;
    else Object.assign(options, { all: 1, exclude: vmid });
  } else {
    if (node) await validateBackupStorage(node, storage, query);
    if (selection === 'all') options.all = 1;
    else {
      const pool = required(body.pool, 'Resource pool');
      const pools = await query('/pools');
      if (!Array.isArray(pools) || !pools.some(row => row.poolid === pool))
        throw httpError('Selected resource pool is unavailable');
      options.pool = pool;
    }
  }

  await write('/cluster/backup', 'POST', options);
  return { id: options.id };
}
export async function runBackupJob(id, { query = pve, write = pveWrite } = {}) {
  const job = await query(`/cluster/backup/${encode(id)}`);
  const nodes = String(job.node ?? '')
    .split(/[,\s]+/)
    .filter(Boolean);
  if (nodes.length !== 1)
    throw httpError(
      'Choose a node-specific job to run from i-Clusters; cluster-wide jobs run through the Proxmox scheduler',
    );
  const options = {};
  for (const key of [
    'vmid',
    'all',
    'exclude',
    'pool',
    'storage',
    'mode',
    'compress',
    'bwlimit',
    'ionice',
    'mailto',
    'mailnotification',
    'prune-backups',
    'protected',
    'notes-template',
    'notification-mode',
    'notification-target',
    'fleecing',
    'performance',
    'pbs-change-detection-mode',
  ])
    if (job[key] != null) options[key] = job[key];
  if (!options.vmid && !options.all && !options.pool) throw httpError('Job has no guest selection');
  return { node: nodes[0], task: await write(`/nodes/${encode(nodes[0])}/vzdump`, 'POST', options) };
}
export async function toggleBackupJob(id) {
  const job = await pve(`/cluster/backup/${encode(id)}`);
  await pveWrite(`/cluster/backup/${encode(id)}`, 'PUT', {
    enabled: job.enabled === 0 || job.enabled === false ? 1 : 0,
  });
}
export async function backupArchives(query = pve, { timeoutMs = 20000 } = {}) {
  // Bound the whole scan, not just each sequential provider request. A slow
  // destination must not discard archives already read from healthy stores.
  const deadline = Date.now() + timeoutMs;
  const read = async path => {
    const remaining = Math.min(12000, deadline - Date.now());
    if (remaining <= 0) throw Error('Backup inventory scan timed out; retry this destination.');
    let timer;
    try {
      return await Promise.race([
        Promise.resolve().then(() => query(path, { timeoutMs: remaining })),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(Error('Backup inventory scan timed out; retry this destination.')),
            remaining,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
  // Sharing metadata is optional, but must not serialize the node scan.
  const configWork = read('/storage').then(
    value => ({ value }),
    error => ({ error }),
  );
  const nodes = await read('/nodes');
  if (!Array.isArray(nodes) || nodes.some(n => !n || typeof n.node !== 'string' || !n.node))
    throw httpError('Unexpected backup node inventory', 502);
  const points = [],
    errors = [],
    coverage = {
      nodes: nodes.length,
      checkedNodes: 0,
      completeNodes: [],
      destinations: [],
      visibleStorage: 0,
      checkedStorage: 0,
      issues: [],
    };
  let configs = [];
  if (!nodes.length)
    errors.push('No Proxmox nodes are visible to the backup inventory. Check the API token permissions.');
  let sharingKnown = false;
  try {
    const result = await configWork;
    if (result.error) throw result.error;
    configs = result.value;
    if (!Array.isArray(configs)) throw Error('Invalid storage configuration');
    sharingKnown = true;
  } catch (e) {
    configs = [];
    errors.push(`Storage sharing configuration: ${e.message}`);
  }
  await Promise.all(
    nodes.map(async n => {
      if (n.status !== 'online') {
        const message = `${n.node}: node is ${n.status || 'unavailable'}; its backup archives were not checked.`;
        errors.push(message);
        coverage.issues.push({ code: 'node-unavailable', node: n.node, message });
        return;
      }
      let stores;
      try {
        stores = await read(`/nodes/${encode(n.node)}/storage?content=backup`);
        if (!Array.isArray(stores) || stores.some(s => !s || typeof s.storage !== 'string' || !s.storage))
          throw Error('Unexpected backup storage inventory');
        coverage.checkedNodes++;
      } catch (e) {
        const message = `${n.node}: ${e.message}`;
        errors.push(message);
        coverage.issues.push({ code: 'node-inventory-failed', node: n.node, message });
        return;
      }
      coverage.visibleStorage += stores.length;
      const applicableStores = stores.filter(store =>
        storageAppliesToNode(configs.find(config => config.storage === store.storage) || {}, n.node),
      );
      coverage.visibleStorage -= stores.length - applicableStores.length;
      await Promise.all(
        applicableStores.map(async store => {
          if (![1, true, '1'].includes(store.active) || [0, false, '0'].includes(store.enabled)) {
            const message = `${n.node}/${store.storage}: backup storage is inactive, disabled or unavailable; archives were not checked.`,
              config = configs.find(c => c.storage === store.storage),
              mount = config?.type === 'dir' && [1, true, '1'].includes(config.is_mountpoint);
            errors.push(message);
            coverage.issues.push({
              code: 'storage-unavailable',
              node: n.node,
              storage: store.storage,
              message,
              help: mount
                ? `Confirm ${config.path || 'the configured directory'} is mounted on ${n.node}, then retry inventory. Do not disable the mount-point check or write backups into an unmounted directory.`
                : 'Check that this storage is enabled, online and accessible on this node in Proxmox, then retry inventory.',
            });
            return;
          }
          try {
            const files = await read(
              `/nodes/${encode(n.node)}/storage/${encode(store.storage)}/content?content=backup`,
            );
            if (!Array.isArray(files) || files.some(f => !f || typeof f.volid !== 'string' || !f.volid))
              throw Error('Unexpected backup archive inventory');
            // Proxmox silently filters backup volumes by privileges. An HTTP 200
            // with [] is not evidence of an empty destination for an audit-only token.
            if (!files.length) {
              const scopes = [
                { path: `/storage/${store.storage}`, privilege: 'Datastore.AllocateSpace' },
                { path: '/vms', privilege: 'VM.Backup' },
              ];
              for (const scope of scopes) {
                let permissions;
                try {
                  permissions = await read(`/access/permissions?path=${encode(scope.path)}`);
                } catch {
                  throw Error(
                    `Cannot verify archive visibility at ${scope.path}; check the connection account and token permissions. An empty API response does not prove there are no backups.`,
                  );
                }
                const privileges = permissions?.[scope.path];
                if (!privileges || ![1, true, '1'].includes(privileges[scope.privilege]))
                  throw Error(
                    `Backup archive visibility is incomplete: ${scope.privilege} is not confirmed at ${scope.path}. Proxmox can hide archives from this account. Check both the user and token permissions; guest-scoped access may intentionally show only some backups.`,
                  );
              }
            }
            coverage.checkedStorage++;
            coverage.destinations.push({ node: n.node, storage: store.storage, count: files.length });
            for (const f of files)
              points.push({
                id: Buffer.from(JSON.stringify({ node: n.node, storage: store.storage, volid: f.volid })).toString(
                  'base64url',
                ),
                provider: 'proxmox',
                node: n.node,
                storage: store.storage,
                shared:
                  (store.shared ?? configs.find(c => c.storage === store.storage)?.shared) === 1 ||
                  (store.shared ?? configs.find(c => c.storage === store.storage)?.shared) === true,
                volid: f.volid,
                name: f.volid,
                type: f.subtype || (/vzdump-lxc/.test(f.volid) ? 'lxc' : 'qemu'),
                vmid: f.vmid ?? null,
                guestName: f['vm-name'] || null,
                created: f.ctime ? new Date(f.ctime * 1000).toISOString() : null,
                size: f.size ?? null,
                protected: [true, 1, '1'].includes(f.protected),
              });
          } catch (e) {
            const message = `${n.node}/${store.storage}: ${e.message}`;
            errors.push(message);
            coverage.issues.push({ code: 'archive-read-failed', node: n.node, storage: store.storage, message });
          }
        }),
      );
      if (sharingKnown && !coverage.issues.some(issue => issue.node === n.node)) coverage.completeNodes.push(n.node);
    }),
  );
  return {
    points,
    errors,
    coverage: { ...coverage, checkedAt: new Date().toISOString(), complete: errors.length === 0 },
  };
}
export async function restoreArchive(id, body, { query = pve, archives = backupArchives, write = pveWrite } = {}) {
  const inventory = await archives();
  const point = inventory.points.find(p => p.id === id);
  if (!point) throw httpError('Backup archive not found or inaccessible', 404);
  const vmid = integer(body.vmid, 'New VM/container ID', 100);
  const storage = required(body.storage, 'Destination storage');
  const node = required(body.node || point.node, 'Destination node');
  const content = point.type === 'lxc' ? 'rootdir' : point.type === 'qemu' ? 'images' : null;
  if (!content) throw httpError('Unknown backup type');
  // Volume IDs for local storage are node-scoped. A matching name alone is not shared-source evidence.
  if (node !== point.node) {
    const configs = await query('/storage'),
      source = Array.isArray(configs) && configs.find(s => s.storage === point.storage);
    if (!(source?.shared === 1 || source?.shared === true))
      throw httpError('Local backup archives must be restored on their source node');
    const sourceStores = await query(`/nodes/${encode(node)}/storage`),
      sourceStore = Array.isArray(sourceStores) && sourceStores.find(s => s.storage === point.storage);
    if (
      !sourceStore ||
      sourceStore.active !== 1 ||
      sourceStore.enabled === 0 ||
      !String(sourceStore.content || '')
        .split(',')
        .includes('backup')
    )
      throw httpError('Shared backup storage is unavailable on the destination node');
    const volumes = await query(`/nodes/${encode(node)}/storage/${encode(point.storage)}/content?content=backup`);
    if (!Array.isArray(volumes) || !volumes.some(v => v.volid === point.volid))
      throw httpError('Selected backup archive is unavailable on the destination node');
  }
  const stores = await query(`/nodes/${encode(node)}/storage`),
    destination = Array.isArray(stores) && stores.find(s => s.storage === storage);
  if (
    !destination ||
    destination.active !== 1 ||
    destination.enabled === 0 ||
    !String(destination.content || '')
      .split(',')
      .includes(content)
  )
    throw httpError(`Destination storage must be active and support ${content} on the selected node`);
  if (content === 'images' && ['iscsi', 'iscsidirect'].includes(destination.type))
    throw httpError('Destination storage cannot allocate a new VM disk');
  // Never overwrite an existing guest. The provider also checks for concurrent allocation.
  const resources = await query('/cluster/resources');
  if (resources.some(r => Number(r.vmid) === vmid))
    throw httpError('That VM ID already exists; choose an unused ID', 409);
  if (point.type === 'lxc')
    return {
      node,
      task: await write(`/nodes/${encode(node)}/lxc`, 'POST', {
        vmid,
        ostemplate: point.volid,
        storage,
        restore: 1,
        force: 0,
        ...(body.unique === true ? { start: 0, unprivileged: 1, onboot: 0 } : {}),
      }),
    };
  if (point.type !== 'qemu') throw httpError('Unknown backup type');
  return {
    node,
    task: await write(`/nodes/${encode(node)}/qemu`, 'POST', {
      vmid,
      archive: point.volid,
      storage,
      force: 0,
      ...(body.unique === true ? { unique: 1, start: 0 } : {}),
    }),
  };
}
export function truenasConfigured(env = runtimeEnvironment()) {
  return Boolean(env.TRUENAS_URL && env.TRUENAS_API_KEY);
}
export async function truenas(method, params = [], env = runtimeEnvironment(), options = {}) {
  try {
    return await truenasCall(method, params, env, options);
  } catch (error) {
    if (
      method.startsWith('pool.snapshot.') &&
      (error.code === -32601 || /method.*not found|method.*does not exist/i.test(error.message))
    )
      return truenasCall(method.replace('pool.snapshot.', 'zfs.snapshot.'), params, env, options);
    throw error;
  }
}
async function truenasCall(method, params = [], env = runtimeEnvironment(), options = {}) {
  if (!truenasConfigured(env)) throw httpError('TrueNAS is not configured', 503);
  const legacy = env.TRUENAS_API_MODE === 'legacy';
  const target = truenasWebSocketUrl(env);
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(target, { ...truenasTls(env), maxPayload: 32 * 1024 * 1024 });
    let finished = false;
    const finish = (error, result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      ws.close();
      error ? reject(error) : resolve(result);
    };
    const timer = setTimeout(
      () => {
        finish(Object.assign(new Error('TrueNAS request timed out'), { code: 'ETIMEDOUT' }));
        ws.terminate();
      },
      options.timeoutMs || Number(process.env.CONNECTOR_TIMEOUT_MS) || 15000,
    );
    ws.on('unexpected-response', (_request, response) => {
      response.resume();
      finish(Object.assign(new Error('TrueNAS WebSocket upgrade rejected'), { providerStatus: response.statusCode }));
    });
    ws.on('error', error => finish(error));
    ws.on('close', () => {
      if (!finished) finish(Object.assign(new Error('TrueNAS closed the connection'), { truenasFailure: 'closed' }));
    });
    const send = (id, method, params) =>
      ws.send(
        JSON.stringify(
          legacy ? { msg: 'method', id: String(id), method, params } : { jsonrpc: '2.0', id, method, params },
        ),
      );
    ws.on('open', () =>
      legacy
        ? ws.send(JSON.stringify({ msg: 'connect', version: '1', support: ['1'] }))
        : send(1, 'auth.login_with_api_key', [env.TRUENAS_API_KEY]),
    );
    ws.on('message', raw => {
      let message;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        return finish(Object.assign(new Error('Invalid TrueNAS response'), { truenasFailure: 'response' }));
      }
      if (!message || typeof message !== 'object' || Array.isArray(message))
        return finish(Object.assign(new Error('Invalid TrueNAS response'), { truenasFailure: 'response' }));
      if (legacy && message.msg === 'ping') {
        ws.send(JSON.stringify({ msg: 'pong', id: message.id }));
        return;
      }
      if (legacy && message.msg === 'connected') {
        send(1, 'auth.login_with_api_key', [env.TRUENAS_API_KEY]);
        return;
      }
      if (legacy && message.msg === 'failed')
        return finish(Object.assign(new Error('TrueNAS legacy protocol rejected'), { truenasFailure: 'protocol' }));
      if (Number(message.id) !== 1 && Number(message.id) !== 2) return;
      if (message.error)
        return finish(
          Object.assign(
            new Error(
              Number(message.id) === 1
                ? 'TrueNAS authentication rejected'
                : message.error.data?.reason || message.error.reason || message.error.message || 'TrueNAS API error',
            ),
            {
              code: message.error.code,
              providerErrno: message.error.data?.error ?? message.error.data?.errno ?? message.error.error,
              truenasFailure: Number(message.id) === 1 ? 'authentication' : 'request',
            },
          ),
        );
      if (Number(message.id) === 1) {
        if (message.result !== true)
          return finish(
            Object.assign(new Error('TrueNAS authentication rejected'), { truenasFailure: 'authentication' }),
          );
        send(2, legacy ? method.replace('pool.snapshot.', 'zfs.snapshot.') : method, params);
      } else finish(null, message.result);
    });
  });
}
export async function truenasSnapshot() {
  const env = runtimeEnvironment();
  if (!truenasConfigured(env)) throw httpError('TrueNAS is not configured', 503);
  const calls = [
    ['system.info'],
    ['pool.query'],
    ['pool.dataset.query', [[], { extra: { flat: true } }]],
    ['pool.snapshot.query', [[], { limit: 1000 }]],
    ['disk.query'],
    ['alert.list'],
    ['core.get_jobs', [[], { limit: 100 }]],
    ['pool.snapshottask.query'],
  ];
  const results = await readTrueNASBatch(calls, env);
  if (results[0].error) throw results[0].error;
  const info = results[0].value,
    errors = [];
  const [pools, datasets, snapshots, disks, alerts, jobs, schedules] = results.slice(1).map((result, index) => {
    if (result.error) {
      errors.push(`${calls[index + 1][0]}: ${truenasTestError(result.error)}`);
      return [];
    }
    if (!Array.isArray(result.value)) {
      errors.push(`${calls[index + 1][0]}: Invalid TrueNAS inventory response`);
      return [];
    }
    return result.value;
  });
  const number = v => {
    if (v == null) return null;
    const n = Number(v?.parsed ?? v?.rawvalue ?? v?.value ?? v);
    return Number.isFinite(n) ? n : null;
  };
  return {
    info,
    pools: pools.map(p => {
      const root = datasets.find(d => d.name === p.name);
      const used = number(root?.used),
        available = number(root?.available);
      return {
        id: String(p.id),
        provider: 'truenas',
        name: p.name,
        type: 'ZFS',
        status: p.status,
        used,
        available,
        capacity: used == null || available == null ? null : used + available,
        usage: used == null || available == null ? null : Math.round((used / (used + available)) * 100),
      };
    }),
    datasets: datasets.map(d => ({
      id: d.id,
      name: d.name,
      type: d.type,
      used: number(d.used),
      available: number(d.available),
      mountpoint: d.mountpoint?.value ?? null,
    })),
    snapshots: snapshots.map(s => ({
      id: s.id,
      name: s.name || s.id,
      dataset: s.dataset,
      created: s.properties?.creation?.value ?? null,
      provider: 'truenas',
      type: 'snapshot',
    })),
    disks: disks.map(d => ({
      id: d.identifier || d.name,
      name: d.name,
      model: d.model,
      serial: d.serial,
      size: d.size,
      type: d.type,
    })),
    alerts,
    jobs,
    schedules,
    errors,
  };
}
export async function extraServices() {
  const configured = JSON.parse(process.env.SERVICE_CHECKS_JSON || '[]');
  if (!Array.isArray(configured)) throw new Error('SERVICE_CHECKS_JSON must be an array');
  return Promise.all(
    configured.map(async check => {
      const start = Date.now();
      try {
        const target = new URL(check.url);
        if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password)
          throw new Error('Invalid service URL');
        const response = await request(target.toString(), { method: 'GET' });
        return {
          name: check.name,
          status: response.ok ? 'reachable' : 'error',
          response: Date.now() - start,
          httpStatus: response.status,
        };
      } catch (e) {
        return { name: check.name, status: 'error', response: null, error: e.message };
      }
    }),
  );
}
