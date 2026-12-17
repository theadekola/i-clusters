import { pve } from './connectors.js';
import { encode, httpError } from './infrastructure.js';

export function normalizeDisk(d, node) {
  const device = d.devpath || d.name;
  return {
    id: `proxmox:${node}:${device}`,
    provider: 'proxmox',
    node,
    name: device,
    model: d.model || null,
    serial: d.serial || null,
    type: d.type || 'Unknown',
    size: Number.isFinite(Number(d.size)) && d.size != null ? Number(d.size) : null,
    health: /^(unknown|n\/a)$/i.test(d.health || d.status || '') ? null : d.health || d.status || null,
    assignment: d.used || null,
    wearout: d.wearout ?? null,
    gpt: d.gpt ?? null,
  };
}
export async function diskInventory(query = pve) {
  const resources = [],
    errors = [],
    nodes = await query('/nodes');
  for (let i = 0; i < nodes.length; i += 5)
    await Promise.all(
      nodes.slice(i, i + 5).map(async n => {
        if (n.status && n.status !== 'online') {
          errors.push(`${n.node}: node is offline`);
          return;
        }
        try {
          const disks = await query(`/nodes/${encode(n.node)}/disks/list`);
          resources.push(...disks.map(d => normalizeDisk(d, n.node)));
        } catch (e) {
          errors.push(`${n.node} disks: ${e.message}`);
        }
      }),
    );
  return { resources, errors };
}
export async function diskSmart(node, disk, query = pve) {
  if (typeof disk !== 'string' || !disk.startsWith('/dev/')) throw httpError('Select a detected disk');
  const disks = await query(`/nodes/${encode(node)}/disks/list`);
  if (!disks.some(d => d.devpath === disk)) throw httpError('Disk is not in the node inventory', 404);
  return {
    report: await query(`/nodes/${encode(node)}/disks/smart?disk=${encode(disk)}`),
    sampledAt: new Date().toISOString(),
  };
}

export async function driveTemperatures(node, query = pve) {
  const endpoint = `/nodes/${encode(node)}/disks`;
  const drives = await query(endpoint + '/list', { timeoutMs: 4000 });
  const sampledAt = Date.now();
  const inventory = drives.filter(d => /^\/dev\/[A-Za-z0-9_./-]+$/.test(d.devpath || ''));
  const readings = [];
  for (let i = 0; i < inventory.length; i += 4) {
    if (Date.now() - sampledAt >= 8000) {
      readings.push(
        ...inventory.slice(i).map(({ devpath, model }) => ({
          id: devpath,
          label: [devpath, model].filter(Boolean).join(' '),
          latest: null,
          lastSeen: null,
        })),
      );
      break;
    }
    const batch = await Promise.all(
      inventory.slice(i, i + 4).map(async ({ devpath, model }) => {
        let latest = null;
        try {
          const report = await query(endpoint + '/smart?disk=' + encode(devpath), { timeoutMs: 4000 });
          const attribute =
            report.attributes?.find(row => Number(row.id) === 194 && /temperature/i.test(row.name)) ??
            report.attributes?.find(row => Number(row.id) === 190 && /temperature/i.test(row.name));
          const raw =
            String(attribute?.raw ?? '').match(/^\s*(-?\d+)(?:\s*\(|\s*$)/)?.[1] ??
            report.text?.match(/^\s*(?:Current Drive )?Temperature:\s*(-?\d+)\s+(?:Celsius|C)\b/im)?.[1];
          if (raw !== undefined && Number(raw) >= -80 && Number(raw) <= 200) latest = Number(raw);
        } catch {
          /* A device without a readable SMART report stays unavailable. */
        }
        return {
          id: devpath,
          label: [devpath, model].filter(Boolean).join(' '),
          latest,
          lastSeen: latest === null ? null : sampledAt,
        };
      }),
    );
    readings.push(...batch);
  }
  return { readings };
}
