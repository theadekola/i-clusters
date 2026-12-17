// @ts-nocheck -- known type errors; remove this line once the file type-checks.
import { createGuestAddressReader } from './guest-addresses.js';
import { dockerPullProgress } from './docker-pull-progress.js';
import { publicComposeLabels } from './docker-public.js';
import { createVmReadingCache } from './vm-reading-cache.js';
import { vmDiskSizes } from './proxmox-volume.js';
import { createHash } from 'node:crypto';
import { guestNetwork, ctExtra, guestGeneral, allocateGuestId, vmHardware } from './guest-create-options.js';
import { assertGuestPlacement } from './ssh-target.js';
import { validateBackupSelection } from './backup-validation.js';
import { selectedAgentHost, selectedAgentVersion, agentRequest, agentContainerStats } from './node-agents.js';
import { dockerConfig, dockerTlsConfig } from './docker-config.js';
import { mergeNodeStorage, reconcileNodeInventory } from './proxmox-inventory.js';
import { backgroundGuestInventory } from './guest-discovery.js';
import fs from 'node:fs';
import https from 'node:https';
import http from 'node:http';
import { clusterConfig } from './cluster-config.js';

// Per-connection TLS settings; never disable certificate checks globally.
export function request(url, init = {}, tls = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const transport = target.protocol === 'https:' ? https : http;
    const req = transport.request(
      target,
      {
        method: init.method || 'GET',
        headers: {
          ...(init.headers || {}),
          ...(init.body != null ? { 'Content-Length': Buffer.byteLength(String(init.body)) } : {}),
        },
        ...tls,
      },
      res => {
        const chunks = [];
        let size = 0;
        res.on('data', chunk => {
          if (init.onChunk) {
            try {
              init.onChunk(chunk);
            } catch (error) {
              req.destroy(error);
            }
            return;
          }
          size += chunk.length;
          if (size > 32 * 1024 * 1024) {
            req.destroy(new Error('Connector response exceeds 32 MiB'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('error', reject);
        res.on('end', () => {
          const buffer = Buffer.concat(chunks);
          resolve({
            ok: res.statusCode >= 200 && res.statusCode < 300,
            status: res.statusCode,
            statusText: res.statusMessage,
            text: async () => buffer.toString('utf8'),
            json: async () => JSON.parse(buffer.toString('utf8')),
            buffer,
          });
        });
      },
    );
    const timeout = setTimeout(
      () => req.destroy(new Error('Connector request timed out')),
      init.timeoutMs || Number(process.env.CONNECTOR_TIMEOUT_MS) || 15000,
    );
    req.on('close', () => clearTimeout(timeout));
    req.on('error', reject);
    if (init.body) req.write(String(init.body));
    req.end();
  });
}

export function pveConnectionOptions(config) {
  const { url, tokenId, tokenSecret, verifyTls, ca } = config;
  if (!url || !tokenId || !tokenSecret) throw Object.assign(new Error('Proxmox is not configured'), { status: 503 });
  return {
    headers: { Authorization: `PVEAPIToken=${tokenId}=${tokenSecret}` },
    rejectUnauthorized: verifyTls,
    ...(ca ? { ca } : {}),
  };
}

export async function pve(path, init = {}, config = clusterConfig()) {
  if (config.accessMode === 'monitoring' && !['GET', 'HEAD'].includes(String(init.method || 'GET').toUpperCase()))
    throw Object.assign(
      Error('This Proxmox connection is monitoring-only. Edit the cluster connection to enable management.'),
      { status: 403 },
    );
  const { headers, ...tls } = pveConnectionOptions(config);
  const res = await request(
    `${config.url}/api2/json${path}`,
    { ...init, headers: { ...headers, ...init.headers } },
    tls,
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok)
    throw Object.assign(
      new Error(
        body?.errors
          ? JSON.stringify(body.errors)
          : `Proxmox HTTP ${res.status}: ${res.statusText || 'Request failed'}`,
      ),
      { status: 502, providerStatus: res.status },
    );
  return body.data;
}
const form = obj =>
  new URLSearchParams(
    Object.entries(obj)
      .filter(([, v]) => v !== undefined && v !== null)
      .map(([k, v]) => [k, String(v)]),
  );

export function proxmoxConfigured() {
  const c = clusterConfig();
  return !!(c.url && c.tokenId && c.tokenSecret);
}
const readGuestAddresses = createGuestAddressReader();
const readGuestFilesystems = createVmReadingCache('agent/get-fsinfo', guestFilesystemUsage);
const readVmDisks = createVmReadingCache('config?current=1', vmDiskSizes);
export async function proxmoxSnapshot(query = pve) {
  const inventory = await query('/cluster/resources');
  if (!Array.isArray(inventory)) throw new Error('Unexpected cluster resource inventory');
  let resources = inventory.map(row => ({ ...row })),
    nodeInventory = { complete: false, members: [] };
  const errors = [],
    nodeServices = [],
    nodeCoverage = [];
  try {
    ({ resources, nodeInventory } = reconcileNodeInventory(resources, await query('/nodes')));
  } catch (e) {
    errors.push(`Node inventory: ${e.message}`);
  }
  const nodes = resources.filter(r => r.type === 'node');
  for (let i = 0; i < nodes.length; i += 5)
    await Promise.all(
      nodes.slice(i, i + 5).map(async node => {
        const coverage = {
          node: node.node,
          status: node.status === 'online' ? 'available' : 'offline',
          readings: [],
          errors: [],
        };
        nodeCoverage.push(coverage);
        if (node.status !== 'online') return;
        const base = `/nodes/${encodeURIComponent(node.node)}`;
        await Promise.all(
          ['status', 'qemu', 'lxc', 'services', 'storage'].map(async type => {
            try {
              const data = await query(`${base}/${type}`);
              if (type === 'status') {
                if (!data || Array.isArray(data)) throw new Error('Unexpected node status response');
                if (typeof data.cpu === 'number') node.cpu = data.cpu;
                if (data.memory) {
                  node.mem = data.memory.used;
                  node.maxmem = data.memory.total;
                }
                node.uptime = data.uptime ?? node.uptime;
                node.maxcpu = data.cpuinfo?.cpus ?? node.maxcpu;
              } else if (type === 'storage') {
                if (!Array.isArray(data) || data.some(row => !row || typeof row.storage !== 'string' || !row.storage))
                  throw new Error('Unexpected storage inventory response');
                const present = new Set(data.map(row => row.storage));
                resources = resources.filter(
                  row => row.type !== 'storage' || row.node !== node.node || present.has(row.storage),
                );
                mergeNodeStorage(resources, node.node, data);
              } else if (type === 'services') {
                if (!Array.isArray(data)) throw new Error('Unexpected service inventory response');
                for (const service of data)
                  if (service.name && service['unit-state'] !== 'not-found')
                    nodeServices.push({
                      id: `${node.node}:${service.service || service.name}`,
                      node: node.node,
                      name: service.name,
                      service: service.service || service.name,
                      status: service.state || service['active-state'] || 'unknown',
                    });
              } else {
                if (
                  !Array.isArray(data) ||
                  data.some(guest => !guest || guest.vmid == null || !Number.isInteger(Number(guest.vmid)))
                )
                  throw new Error('Unexpected guest inventory response');
                const present = new Set(data.map(guest => String(guest.vmid)));
                resources = resources.filter(
                  row => row.type !== type || row.node !== node.node || present.has(String(row.vmid)),
                );
                for (const row of data)
                  if (row.vmid != null) {
                    const guest = {
                      ...row,
                      networkSample: { at: Date.now(), rx: row.netin, tx: row.netout, uptime: row.uptime },
                    };
                    const existing = resources.find(r => r.type === type && String(r.vmid) === String(guest.vmid));
                    if (existing) Object.assign(existing, guest, { node: node.node });
                    else resources.push({ ...guest, type, node: node.node });
                  }
              }
              coverage.readings.push(type);
            } catch (e) {
              coverage.status = 'partial';
              coverage.errors.push(`${type}: ${e.message}`);
              errors.push(`${node.node} ${type}: ${e.message}`);
            }
          }),
        );
      }),
    );
  const knownNodes = new Set(nodes.map(node => node.node)),
    unavailable = new Set([
      ...nodes.filter(node => node.status !== 'online').map(node => node.node),
      ...resources.filter(row => row.node && !knownNodes.has(row.node)).map(row => row.node),
    ]);
  for (const row of resources)
    if (unavailable.has(row.node)) {
      for (const key of ['cpu', 'mem', 'maxmem', 'maxcpu', 'uptime', 'disk', 'maxdisk', 'available']) row[key] = null;
      if (row.type !== 'node') {
        row.reportedStatus = row.status;
        row.status = row.type === 'storage' ? 'offline' : 'unknown';
        row.nodeAvailable = false;
      }
    }
  const percent = (used, total) =>
    typeof used === 'number' && typeof total === 'number' && total > 0 ? Math.round((used / total) * 100) : null;
  const running = resources.filter(r => r.type === 'qemu' && r.status === 'running');
  const identity = createHash('sha256').update(JSON.stringify(clusterConfig())).digest('hex');
  const [vmFilesystems, vmDisks, addressReadings] = await Promise.all([
    readGuestFilesystems(running, query, identity),
    readVmDisks(
      resources.filter(r => r.type === 'qemu' && !unavailable.has(r.node)),
      query,
      identity,
    ),
    readGuestAddresses(
      resources.filter(r => ['qemu', 'lxc'].includes(r.type)),
      query,
      identity,
    ),
  ]);
  const guests = type =>
    resources
      .filter(r => r.type === type)
      .map(r => ({
        networkSample: !unavailable.has(r.node) && r.status === 'running' ? (r.networkSample ?? null) : null,
        ...addressReadings.get(`${r.node}/${r.type}/${r.vmid}`),
        id: String(r.vmid),
        name: r.name || String(r.vmid),
        node: r.node,
        type,
        status: r.status,
        template: r.template === true || Number(r.template) === 1,
        powerStatus:
          type === 'qemu' && r.status === 'running' && ['paused', 'suspended'].includes(r.qmpstatus)
            ? r.qmpstatus
            : r.status,
        nodeAvailable: !unavailable.has(r.node),
        reportedStatus: r.reportedStatus,
        cpu: r.cpu == null ? null : Math.round(r.cpu * 100),
        memory: r.mem == null ? null : r.mem,
        memoryTotal: r.maxmem ?? null,
        memoryPercent: percent(r.mem, r.maxmem),
        disk: type === 'qemu' ? (vmFilesystems.get(String(r.vmid))?.used ?? null) : (r.disk ?? null),
        diskTotal: type === 'qemu' ? (vmFilesystems.get(String(r.vmid))?.total ?? null) : (r.maxdisk ?? null),
        diskFree: type === 'qemu' ? (vmFilesystems.get(String(r.vmid))?.free ?? null) : null,
        diskCapacity: r.maxdisk ?? null,
        ...(type === 'qemu' ? { attachedDisks: vmDisks.get(String(r.vmid)) ?? null } : {}),
        diskPercent:
          type === 'qemu'
            ? percent(vmFilesystems.get(String(r.vmid))?.used, vmFilesystems.get(String(r.vmid))?.total)
            : percent(r.disk, r.maxdisk),
        uptime: r.uptime ?? null,
      }));
  let clusterStatus = [];
  try {
    const rows = await query('/cluster/status');
    if (!Array.isArray(rows) || rows.some(r => !r || typeof r !== 'object'))
      throw new Error('Unexpected cluster status response');
    clusterStatus = rows;
  } catch (e) {
    errors.push(`Cluster status: ${e.message}`);
  }
  const backupHistory = { verified: false, tasks: [] };
  try {
    const tasks = await query('/cluster/tasks');
    if (Array.isArray(tasks)) {
      backupHistory.tasks = tasks.filter(t => t?.type === 'vzdump');
      backupHistory.verified = true;
    }
  } catch {
    /* Preserve prior backup alerts when task history is unavailable. */
  }
  const config = clusterConfig();
  const guestInventory = backgroundGuestInventory(guests('qemu'), query, `${config.url}:${config.tokenId}`);
  return {
    guestAlertScope: createHash('sha256')
      .update(config.url || '')
      .digest('hex'),
    backupHistory,
    resourceInventoryComplete: true,
    nodeInventory,
    nodeCoverage,
    clusterStatus,
    guestInventory,
    errors,
    nodeServices,
    nodes: resources
      .filter(r => r.type === 'node')
      .map(r => ({
        id: r.node,
        name: r.node,
        ip: clusterStatus.find(n => n.type === 'node' && n.name === r.node)?.ip ?? null,
        status: r.status,
        cpu: r.cpu == null ? null : Math.round(r.cpu * 100),
        memory: percent(r.mem, r.maxmem),
        memoryPercent: percent(r.mem, r.maxmem),
        cores: r.maxcpu ?? null,
        memoryBytes: r.mem ?? null,
        memoryTotal: r.maxmem ?? null,
        uptime: r.uptime ?? null,
      })),
    vms: guests('qemu'),
    lxc: guests('lxc'),
    storage: resources
      .filter(r => r.type === 'storage')
      .map(r => ({
        id: r.id,
        node: r.node,
        storage: r.storage,
        name: r.storage,
        type: r.plugintype ?? 'Proxmox',
        status: r.status,
        nodeAvailable: !unavailable.has(r.node),
        capacity: r.maxdisk ?? null,
        used: r.disk ?? null,
        available: r.available ?? (r.maxdisk == null || r.disk == null ? null : r.maxdisk - r.disk),
        content: r.content ?? null,
        usage: percent(r.disk, r.maxdisk),
      })),
  };
}
export async function proxmoxVmAction(node, id, action, payload = {}, call = pve) {
  await assertGuestPlacement(node, id, 'qemu', call);
  const statusActions = new Set(['start', 'stop', 'shutdown', 'reboot', 'reset', 'suspend', 'resume']);
  if (statusActions.has(action))
    return call(`/nodes/${encodeURIComponent(node)}/qemu/${encodeURIComponent(id)}/status/${action}`, {
      method: 'POST',
    });
  if (action === 'snapshot')
    return call(`/nodes/${encodeURIComponent(node)}/qemu/${encodeURIComponent(id)}/snapshot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form({
        snapname: payload.name || `iclusters-${Date.now()}`,
        description: payload.description || 'Created by i-Clusters',
        vmstate: payload.vmstate ? 1 : 0,
      }),
    });
  if (action === 'delete-snapshot')
    return call(
      `/nodes/${encodeURIComponent(node)}/qemu/${encodeURIComponent(id)}/snapshot/${encodeURIComponent(payload.name)}`,
      { method: 'DELETE' },
    );
  if (action === 'clone')
    return call(`/nodes/${encodeURIComponent(node)}/qemu/${encodeURIComponent(id)}/clone`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form({
        newid: payload.newid,
        name: payload.name,
        target: payload.target,
        full: payload.full === false ? 0 : 1,
        storage: payload.storage,
      }),
    });
  if (action === 'delete')
    return call(`/nodes/${encodeURIComponent(node)}/qemu/${encodeURIComponent(id)}`, { method: 'DELETE' });
  throw new Error(`Unsupported Proxmox VM action: ${action}`);
}
export async function proxmoxLxcAction(node, id, action, payload = {}, call = pve) {
  await assertGuestPlacement(node, id, 'lxc', call);
  const statusActions = new Set(['start', 'stop', 'shutdown', 'reboot', 'suspend', 'resume']);
  const base = `/nodes/${encodeURIComponent(node)}/lxc/${encodeURIComponent(id)}`;
  if (statusActions.has(action)) return call(`${base}/status/${action}`, { method: 'POST' });
  if (action === 'snapshot')
    return call(`${base}/snapshot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form({
        snapname: payload.name || `iclusters-${Date.now()}`,
        description: payload.description || 'Created by i-Clusters',
      }),
    });
  if (action === 'delete-snapshot')
    return call(`${base}/snapshot/${encodeURIComponent(payload.name)}`, { method: 'DELETE' });
  throw new Error(`Unsupported Proxmox LXC action: ${action}`);
}
const vmInputError = message => Object.assign(new Error(message), { status: 400 });
const vmIdentifier = (value, label) => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(value)) throw vmInputError(`Invalid ${label}`);
  return value;
};
const supports = (store, content) =>
  store?.active === 1 &&
  store.enabled !== 0 &&
  String(store.content || '')
    .split(',')
    .map(s => s.trim())
    .includes(content);
export async function proxmoxInstallationMedia(node, call = pve) {
  vmIdentifier(node, 'node');
  const stores = await call(`/nodes/${encodeURIComponent(node)}/storage`);
  if (!Array.isArray(stores)) throw new Error('Unexpected storage inventory');
  const isos = [],
    errors = [];
  for (const store of stores.filter(s => supports(s, 'iso'))) {
    try {
      const files = await call(
        `/nodes/${encodeURIComponent(node)}/storage/${encodeURIComponent(store.storage)}/content?content=iso`,
      );
      if (!Array.isArray(files)) throw new Error('Unexpected ISO inventory');
      for (const file of files)
        if (
          file.content === 'iso' &&
          typeof file.volid === 'string' &&
          file.volid.startsWith(`${store.storage}:iso/`) &&
          /\.iso$/i.test(file.volid)
        )
          isos.push({
            volid: file.volid,
            storage: store.storage,
            name: file.volid.split('/').at(-1),
            size: file.size ?? null,
          });
    } catch (error) {
      errors.push(`${store.storage}: ${error.message}`);
    }
  }
  return { node, isos, errors };
}
export async function proxmoxCreateVm(payload, call = pve, { start = false } = {}) {
  const node = vmIdentifier(payload.node, 'node');
  const storage = vmIdentifier(payload.storage || process.env.PROXMOX_DEFAULT_STORAGE || 'local-lvm', 'disk storage');
  const net0 = guestNetwork(payload, 'vm'),
    general = await guestGeneral(payload, call);
  const diskGB = Number(payload.disk ?? 40),
    cores = Number(payload.cores ?? 2),
    memory = Number(payload.memory ?? 4096);
  for (const [label, value, min, max] of [
    ['Disk GB', diskGB, 1, 65536],
    ['Cores', cores, 1, 128],
    ['Memory MB', memory, 128, 1048576],
  ])
    if (!Number.isInteger(value) || value < min || value > max) throw vmInputError(`Invalid ${label}`);
  const iso = payload.iso || '',
    bootOrder = payload.bootOrder || (iso ? 'cdrom-first' : 'disk-first');
  if (!['cdrom-first', 'disk-first'].includes(bootOrder) || (!iso && bootOrder === 'cdrom-first'))
    throw vmInputError('CD-ROM boot requires an installation ISO');
  const diskBus = payload.diskBus || 'scsi';
  if (!['scsi', 'sata'].includes(diskBus)) throw vmInputError('Invalid disk controller');
  const hardware = vmHardware(payload, { storage, diskBus, memory, cores });
  if (
    iso &&
    (typeof iso !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9_.-]*:iso\/[^,;\s\x00-\x1f]+\.iso$/i.test(iso) ||
      iso.split('/').includes('..'))
  )
    throw vmInputError('Invalid ISO volume');
  const stores = await call(`/nodes/${encodeURIComponent(node)}/storage`);
  if (!Array.isArray(stores)) throw new Error('Unexpected storage inventory');
  const target = stores.find(s => s.storage === storage);
  if (!supports(target, 'images'))
    throw vmInputError('Selected disk storage must be active, enabled and support images on this node');
  if (['iscsi', 'iscsidirect'].includes(target.type))
    throw vmInputError(
      'This storage uses existing LUNs and cannot allocate a new VM disk. Select allocating disk storage.',
    );
  if (typeof target.avail === 'number' && target.avail < diskGB * 1024 ** 3)
    throw vmInputError('Selected disk storage has insufficient free space');
  if (iso) {
    const isoStore = iso.split(':')[0];
    if (
      !supports(
        stores.find(s => s.storage === isoStore),
        'iso',
      )
    )
      throw vmInputError('Selected ISO storage is unavailable or does not support ISO content on this node');
    const files = await call(
      `/nodes/${encodeURIComponent(node)}/storage/${encodeURIComponent(isoStore)}/content?content=iso`,
    );
    if (!Array.isArray(files) || !files.some(f => f.content === 'iso' && f.volid === iso))
      throw vmInputError('Selected ISO is no longer available on this node. Refresh installation media.');
  }
  // Validate explicit guestId availability; creation never uses force or replaces guests.
  const vmid = await allocateGuestId(payload, call),
    diskDevice = `${diskBus}0`;
  const body = form({
    vmid,
    name: payload.name,
    cores,
    memory,
    ...hardware.properties,
    [diskDevice]: [`${storage}:${diskGB}`, ...hardware.diskOptions].join(','),
    ide2: iso ? `${iso},media=cdrom` : undefined,
    boot: `order=${iso ? (bootOrder === 'cdrom-first' ? `ide2;${diskDevice}` : `${diskDevice};ide2`) : diskDevice}`,
    net0,
    ...general,
    onboot: 0,
    start: start ? 1 : 0,
  });
  const task = await call(`/nodes/${encodeURIComponent(node)}/qemu`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  return { vmid: String(vmid), node, task, installationReady: Boolean(iso) };
}
export async function proxmoxBackup(payload) {
  const node = payload.node;
  if (!node) throw new Error('node required');
  await validateBackupSelection(payload, pve);
  return pve(`/nodes/${encodeURIComponent(node)}/vzdump`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form({
      vmid: payload.vmid,
      storage: payload.storage,
      mode: payload.mode || 'snapshot',
      compress: payload.compress || 'zstd',
      'notes-template': payload.notes || 'i-Clusters',
    }),
  });
}

export async function proxmoxCtTemplates(node, call = pve) {
  vmIdentifier(node, 'node');
  const stores = await call(`/nodes/${encodeURIComponent(node)}/storage`),
    templates = [],
    errors = [];
  if (!Array.isArray(stores)) throw new Error('Unexpected storage inventory');
  for (const store of stores.filter(s => supports(s, 'vztmpl')))
    try {
      const rows = await call(
        `/nodes/${encodeURIComponent(node)}/storage/${encodeURIComponent(store.storage)}/content?content=vztmpl`,
      );
      if (!Array.isArray(rows)) throw new Error('Unexpected template inventory');
      templates.push(
        ...rows
          .filter(
            r =>
              r.content === 'vztmpl' && typeof r.volid === 'string' && r.volid.startsWith(`${store.storage}:vztmpl/`),
          )
          .map(r => ({ volid: r.volid, name: r.volid.split('/').at(-1), storage: store.storage })),
      );
    } catch (e) {
      errors.push(`${store.storage}: ${e.message}`);
    }
  return { node, templates, errors };
}
export async function proxmoxCreateCt(payload, call = pve, { start = false } = {}) {
  const node = vmIdentifier(payload.node, 'node'),
    storage = vmIdentifier(payload.storage, 'root storage');
  const net0 = guestNetwork(payload, 'ct'),
    extra = ctExtra(payload),
    general = await guestGeneral(payload, call);
  const disk = Number(payload.disk ?? 8),
    cores = Number(payload.cores ?? 2),
    memory = Number(payload.memory ?? 1024);
  for (const [label, value, min, max] of [
    ['Disk GB', disk, 1, 65536],
    ['Cores', cores, 1, 128],
    ['Memory MB', memory, 128, 1048576],
  ])
    if (!Number.isInteger(value) || value < min || value > max) throw vmInputError(`Invalid ${label}`);
  if (typeof payload.password !== 'string' || !payload.password)
    throw vmInputError('Initial root password is required');
  const template = payload.ostemplate;
  if (
    typeof template !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9_.-]*:vztmpl\/[^,;\s\x00-\x1f]+$/.test(template) ||
    template.split('/').includes('..')
  )
    throw vmInputError('Invalid template volume');
  const stores = await call(`/nodes/${encodeURIComponent(node)}/storage`),
    target = Array.isArray(stores) && stores.find(s => s.storage === storage),
    templateStore = Array.isArray(stores) && stores.find(s => s.storage === template.split(':')[0]);
  if (!supports(target, 'rootdir'))
    throw vmInputError('Selected root storage is not available on node ' + node + ' or does not support rootdir');
  if (typeof target.avail === 'number' && target.avail < disk * 1024 ** 3)
    throw vmInputError('Selected root storage has insufficient free space');
  if (!supports(templateStore, 'vztmpl')) throw vmInputError('Selected template storage is unavailable on this node');
  const files = await call(
    `/nodes/${encodeURIComponent(node)}/storage/${encodeURIComponent(templateStore.storage)}/content?content=vztmpl`,
  );
  if (!Array.isArray(files) || !files.some(f => f.content === 'vztmpl' && f.volid === template))
    throw vmInputError('Template is not available on the selected node');
  const vmid = await allocateGuestId(payload, call);
  const body = form({
    vmid,
    hostname: payload.name,
    ostemplate: template,
    cores,
    memory,
    rootfs: `${storage}:${disk}`,
    net0,
    password: payload.password,
    ...extra,
    ...general,
    start: start ? 1 : 0,
    onboot: 0,
    'ssh-public-keys': payload.sshKey || undefined,
  });
  return {
    vmid: String(vmid),
    node,
    task: await call(`/nodes/${encodeURIComponent(node)}/lxc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    }),
  };
}
export function dockerConfigured() {
  return !!dockerConfig().url;
}
export async function docker(path, init = {}) {
  const config = dockerConfig(),
    dockerUrl = config.url;
  if (!dockerUrl && !selectedAgentHost())
    throw Object.assign(new Error('Docker API is not configured'), { status: 503 });
  const pull =
    path.startsWith('/images/create?') && init.method === 'POST' && typeof init.onProgress === 'function'
      ? dockerPullProgress(init.onProgress)
      : null;
  const paired = !!selectedAgentHost();
  if (pull && paired && selectedAgentVersion() < 6)
    throw Object.assign(
      Error(
        'Update the paired connector in Settings → Connections before installing image updates. Version 6 is required for reliable image downloads.',
      ),
      { code: 'CONNECTOR_UPDATE_REQUIRED', status: 409 },
    );
  const res = paired
    ? await agentRequest(path, { ...init, ...(pull ? { onProgress: pull.event } : {}) })
    : await request(
        `${dockerUrl}${path}`,
        { ...init, ...(pull ? { onChunk: chunk => pull.chunk(chunk) } : {}) },
        dockerTlsConfig(config),
      );
  if (!res.ok && res.status !== 304) {
    const text = await res.text().catch(() => '');
    throw Object.assign(new Error(`Docker HTTP ${res.status}${text ? `: ${text}` : ''}`), { dockerStatus: res.status });
  }
  if (pull && !paired) return pull.finish();
  const text = await res.text();
  if (!text) return {};
  if (path.startsWith('/images/create?') || path.startsWith('/build?') || path.startsWith('/events?')) {
    const events = text
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map(line => JSON.parse(line));
    const failed = events.find(event => event.error || event.errorDetail);
    if (failed) throw new Error(failed.error || failed.errorDetail.message || 'Image pull failed');
    return events;
  }
  return JSON.parse(text);
}
const dockerSnapshotsInFlight = new Map();
export function dockerSnapshot(options = {}) {
  const key = createHash('sha256')
    .update(
      JSON.stringify([selectedAgentHost(), selectedAgentHost() ? null : dockerConfig(), options.metrics !== false]),
    )
    .digest('hex');
  if (dockerSnapshotsInFlight.has(key)) return dockerSnapshotsInFlight.get(key);
  const pending = collectDockerSnapshot(options).finally(() => {
    if (dockerSnapshotsInFlight.get(key) === pending) dockerSnapshotsInFlight.delete(key);
  });
  dockerSnapshotsInFlight.set(key, pending);
  return pending;
}
export function dockerMetrics(stats, previousSample) {
  if (
    previousSample &&
    !(stats?.precpu_stats?.system_cpu_usage > 0 && Number.isFinite(stats?.precpu_stats?.cpu_usage?.total_usage))
  )
    stats = { ...stats, precpu_stats: previousSample };
  const finite = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
  const current = stats?.cpu_stats,
    previous = stats?.precpu_stats,
    total = current?.cpu_usage?.total_usage,
    prior = previous?.cpu_usage?.total_usage,
    system = current?.system_cpu_usage,
    priorSystem = previous?.system_cpu_usage;
  const cpu =
    finite(total) &&
    finite(prior) &&
    finite(system) &&
    finite(priorSystem) &&
    priorSystem > 0 &&
    total >= prior &&
    system > priorSystem
      ? Math.round(
          ((total - prior) / (system - priorSystem)) *
            (current.online_cpus || current.cpu_usage?.percpu_usage?.length || 1) *
            1000,
        ) / 10
      : null;
  const usage = stats?.memory_stats?.usage,
    limit = stats?.memory_stats?.limit,
    cache =
      stats?.memory_stats?.stats?.total_inactive_file ??
      stats?.memory_stats?.stats?.inactive_file ??
      stats?.memory_stats?.stats?.cache;
  const memory = finite(usage) ? Math.max(0, usage - (finite(cache) ? Math.min(cache, usage) : 0)) : null;
  return {
    cpu,
    memory,
    memoryPercent: memory !== null && finite(limit) && limit > 0 ? Math.round((memory / limit) * 100) : null,
  };
}
export function createDockerMetricSampler(now = () => Date.now()) {
  const previous = new Map();
  return (host, id, stats) => {
    const key = JSON.stringify([host, id]),
      at = now(),
      prior = previous.get(key);
    for (const [k, v] of previous) if (at - v.at > 120000) previous.delete(k);
    const result = dockerMetrics(stats, prior && at >= prior.at && at - prior.at <= 120000 ? prior.cpu : undefined);
    if (
      stats?.cpu_stats &&
      Number.isFinite(stats.cpu_stats.system_cpu_usage) &&
      Number.isFinite(stats.cpu_stats.cpu_usage?.total_usage)
    ) {
      previous.delete(key);
      previous.set(key, { at, cpu: structuredClone(stats.cpu_stats) });
      while (previous.size > 5000) previous.delete(previous.keys().next().value);
    }
    return result;
  };
}
const sampleDockerMetrics = createDockerMetricSampler();
async function collectDockerSnapshot({ timeoutMs, metrics = true } = {}) {
  const deadline = Date.now() + (timeoutMs || 15000);
  const read = path => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('Docker measurement time budget exceeded');
    return docker(path, { timeoutMs: remaining });
  };
  const [containers, images, info, networks, volumes] = await Promise.all([
    read('/containers/json?all=1'),
    read('/images/json'),
    read('/info'),
    read('/networks'),
    read('/volumes'),
  ]);
  const samples = new Map(),
    running = containers.filter(c => c.State === 'running'),
    batch = selectedAgentVersion() >= 5;
  if (metrics && batch) {
    for (let i = 0; i < running.length; i += 16) {
      const group = running.slice(i, i + 16);
      try {
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw Error('Docker measurement time budget exceeded');
        const result = await agentContainerStats(
          group.map(c => c.Id),
          { timeoutMs: remaining },
        );
        for (const c of group)
          samples.set(
            c.Id,
            Object.hasOwn(result, c.Id) ? result[c.Id] : { error: 'Container statistics not reported' },
          );
      } catch (error) {
        for (const c of group) samples.set(c.Id, { error: error.message });
      }
    }
  } else if (metrics) {
    for (let i = 0; i < running.length; i += 5)
      await Promise.all(
        running.slice(i, i + 5).map(async c => {
          try {
            samples.set(c.Id, {
              stats: await read(`/containers/${encodeURIComponent(c.Id)}/stats?stream=false&one-shot=true`),
            });
          } catch (error) {
            samples.set(c.Id, { error: error.message });
          }
        }),
      );
  }
  const metricsHost = createHash('sha256')
    .update(JSON.stringify([selectedAgentHost(), selectedAgentHost() ? null : dockerConfig(), info.ID || info.Name]))
    .digest('hex');
  const measured = containers.map(c => {
    const sample = samples.get(c.Id);
    return {
      id: c.Id,
      name: (c.Names?.[0] || c.Id).replace(/^\//, ''),
      image: c.Labels?.['io.iclusters.update.image'] || c.Labels?.['io.homecloud.update.image'] || c.Image,
      imageId: c.ImageID,
      mounts: c.Mounts || [],
      networks: c.NetworkSettings?.Networks || {},
      status: c.State,
      portBindings: (c.Ports || [])
        .filter(p => p.PublicPort)
        .map(p => ({
          hostIp: p.IP || '',
          hostPort: p.PublicPort,
          containerPort: p.PrivatePort,
          protocol: p.Type || 'tcp',
        })),
      ports: [
        ...new Set(
          (c.Ports || []).map(
            p =>
              (p.PublicPort ? `${p.PublicPort}:${p.PrivatePort}` : String(p.PrivatePort)) +
              (p.Type && p.Type !== 'tcp' ? `/${p.Type}` : ''),
          ),
        ),
      ].join(', '),
      ...sampleDockerMetrics(metricsHost, c.Id, sample?.stats),
      statsError: sample?.error ? String(sample.error).slice(0, 400) : null,
      labels: publicComposeLabels(c.Labels),
    };
  });
  return {
    errors: measured
      .filter(c => c.statsError)
      .map(
        c =>
          `${c.name}: statistics unavailable${/timed out|timeout|time budget/i.test(c.statsError) ? ' (measurement deadline exceeded)' : /Docker HTTP (401|403)/.test(c.statsError) ? ' (Docker Engine access rejected)' : ''}`,
      ),
    host: {
      engineId: info.ID || null,
      hostname: info.Name,
      version: info.ServerVersion,
      cores: info.NCPU,
      memoryTotal: info.MemTotal,
      os: info.OperatingSystem,
      kernel: info.KernelVersion,
      storageDriver: info.Driver,
      rootDirectory: info.DockerRootDir,
      labels: info.Labels || [],
    },
    containers: measured,
    images: images.map(i => ({
      id: i.Id,
      name: i.RepoTags?.join(', ') || i.Id,
      tags: i.RepoTags || [],
      digests: i.RepoDigests || [],
      size: i.Size,
      created: i.Created,
      containers: i.Containers,
    })),
    networks: networks.map(n => ({
      id: n.Id,
      name: n.Name,
      driver: n.Driver,
      scope: n.Scope,
      subnets: n.IPAM?.Config?.map(c => c.Subnet).join(', ') || '',
      internal: n.Internal,
      gateways:
        n.IPAM?.Config?.map(c => c.Gateway)
          .filter(Boolean)
          .join(', ') || '',
      created: n.Created,
      labels: n.Labels || {},
    })),
    volumes: (volumes.Volumes || []).map(v => ({
      id: v.Name,
      name: v.Name,
      driver: v.Driver,
      mountpoint: v.Mountpoint,
      scope: v.Scope,
      created: v.CreatedAt,
      labels: {},
    })),
    stacks: [...new Set(measured.map(c => c.labels['com.docker.compose.project']).filter(Boolean))].map(name => ({
      id: name,
      name,
      containers: measured.filter(c => c.labels['com.docker.compose.project'] === name).length,
    })),
  };
}
export async function dockerAction(id, action, payload = {}) {
  if (['start', 'stop', 'restart', 'pause', 'unpause', 'kill'].includes(action))
    return docker(`/containers/${encodeURIComponent(id)}/${action}`, { method: 'POST' });
  if (action === 'remove')
    return docker(
      `/containers/${encodeURIComponent(id)}?force=${payload.force ? 'true' : 'false'}&v=${payload.volumes ? 'true' : 'false'}`,
      { method: 'DELETE' },
    );
  if (action === 'rename')
    return docker(`/containers/${encodeURIComponent(id)}/rename?name=${encodeURIComponent(payload.name)}`, {
      method: 'POST',
    });
  throw new Error(`Unsupported Docker action: ${action}`);
}
export async function dockerCreateContainer(payload) {
  if (!payload.name || !payload.image) throw new Error('Container name and image are required');
  if (payload.ports) {
    const match = String(payload.ports).match(/^(\d+):(\d+)$/);
    if (!match) throw new Error('Port mapping must be HOST_PORT:CONTAINER_PORT');
    payload = { ...payload, port: match[1], containerPort: match[2] };
  }
  for (const port of [payload.port, payload.containerPort]) {
    if (port !== undefined && (!Number.isInteger(Number(port)) || Number(port) < 1 || Number(port) > 65535))
      throw new Error('Ports must be integers between 1 and 65535');
  }
  const body = {
    Image: payload.image,
    Env: Array.isArray(payload.env) ? payload.env : [],
    Labels: { 'iclusters.managed': 'true' },
    HostConfig: {
      RestartPolicy: { Name: payload.restartPolicy || 'unless-stopped' },
      PortBindings: {},
    },
    ExposedPorts: {},
  };
  if (payload.port && payload.containerPort) {
    body.ExposedPorts[`${payload.containerPort}/tcp`] = {};
    body.HostConfig.PortBindings[`${payload.containerPort}/tcp`] = [{ HostPort: String(payload.port) }];
  }
  // Use the local image first, including locally built and untagged images.
  // Only a genuine missing-image response permits a registry pull.
  try {
    await docker(`/images/${encodeURIComponent(payload.image)}/json`);
  } catch (error) {
    if (error.dockerStatus !== 404) throw error;
    await docker(`/images/create?fromImage=${encodeURIComponent(payload.image)}`, {
      method: 'POST',
      timeoutMs: Number(process.env.ACTION_TIMEOUT_MS) || 300000,
    });
  }
  const created = await docker(`/containers/create?name=${encodeURIComponent(payload.name)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (payload.start === true) await docker(`/containers/${created.Id}/start`, { method: 'POST' });
  return created;
}
export async function dockerLogs(id, tail = 200) {
  const config = dockerConfig(),
    dockerUrl = config.url;
  if (!dockerUrl && !selectedAgentHost()) throw new Error('Docker API is not configured');
  if (!Number.isInteger(tail) || tail < 1 || tail > 10000) throw new Error('Log tail must be between 1 and 10000');
  const logPath = `/containers/${encodeURIComponent(id)}/logs?stdout=1&stderr=1&timestamps=1&tail=${tail}`;
  const res = selectedAgentHost()
    ? await agentRequest(logPath)
    : await request(`${dockerUrl}${logPath}`, {}, dockerTlsConfig(config));
  if (!res.ok) throw new Error(`Docker HTTP ${res.status}`);
  const data = res.buffer;
  if (data.length >= 8 && [0, 1, 2].includes(data[0]) && data[1] === 0 && data[2] === 0 && data[3] === 0) {
    let offset = 0;
    const frames = [];
    while (offset + 8 <= data.length) {
      const size = data.readUInt32BE(offset + 4);
      if (offset + 8 + size > data.length) throw new Error('Incomplete Docker log frame');
      frames.push(data.subarray(offset + 8, offset + 8 + size));
      offset += 8 + size;
    }
    return Buffer.concat(frames).toString('utf8');
  }
  return await res.text();
}
export async function dockerPrune(kind) {
  const map = {
    containers: '/containers/prune',
    images: '/images/prune',
    volumes: '/volumes/prune',
    networks: '/networks/prune',
  };
  if (!map[kind]) throw new Error('Invalid prune kind');
  return docker(map[kind], { method: 'POST' });
}

export async function dockerBuildImage({ tag, dockerfile }) {
  if (typeof tag !== 'string' || !tag.trim() || typeof dockerfile !== 'string' || !dockerfile.trim())
    throw new Error('Image tag and Dockerfile are required');
  if (Buffer.byteLength(dockerfile) > 262144) throw new Error('Dockerfile must be under 256 KiB');
  const file = Buffer.from(dockerfile),
    header = Buffer.alloc(512);
  header.write('Dockerfile');
  header.write('0000644\0', 100);
  header.write('0000000\0', 108);
  header.write('0000000\0', 116);
  header.write(file.length.toString(8).padStart(11, '0') + '\0', 124);
  header.write('00000000000\0', 136);
  header.fill(32, 148, 156);
  header.write('0', 156);
  header.write('ustar\0', 257);
  header.write('00', 263);
  const checksum = header.reduce((sum, b) => sum + b, 0);
  header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148);
  return docker(`/build?t=${encodeURIComponent(tag.trim())}&rm=true`, {
    method: 'POST',
    timeoutMs: Number(process.env.ACTION_TIMEOUT_MS) || 300000,
    headers: { 'Content-Type': 'application/x-tar' },
    body: Buffer.concat([header, file, Buffer.alloc(((512 - (file.length % 512)) % 512) + 1024)]),
  });
}
export function guestFilesystemUsage(response) {
  const rows = Array.isArray(response) ? response : response?.result;
  if (!Array.isArray(rows)) return null;
  const seen = new Set();
  let used = 0,
    total = 0;
  for (const row of rows) {
    const capacity = row['total-bytes'],
      usage = row['used-bytes'],
      key = row.name || row.mountpoint;
    if (
      !key ||
      seen.has(key) ||
      typeof capacity !== 'number' ||
      typeof usage !== 'number' ||
      capacity <= 0 ||
      usage < 0 ||
      usage > capacity ||
      ['tmpfs', 'devtmpfs', 'overlay', 'squashfs', 'proc', 'sysfs'].includes(row.type)
    )
      continue;
    seen.add(key);
    total += capacity;
    used += usage;
  }
  return total ? { used, total, free: total - used } : null;
}
