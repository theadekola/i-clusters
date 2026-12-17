import { normalizeHardware } from './hardware-monitoring.js';
const text = (v, n = 100) => (typeof v === 'string' ? v.slice(0, n) : '');
const number = (v, min, max) =>
  (typeof v === 'number' || (typeof v === 'string' && v !== '')) &&
  Number.isFinite(Number(v)) &&
  Number(v) >= min &&
  Number(v) <= max
    ? Number(v)
    : null;
export const defaultThermalPolicy = { enabled: false, system: 85, drive: 65 };
export function validateThermalPolicy(input) {
  if (
    typeof input?.enabled !== 'boolean' ||
    !Number.isInteger(input.system) ||
    input.system < 40 ||
    input.system > 110 ||
    !Number.isInteger(input.drive) ||
    input.drive < 30 ||
    input.drive > 90
  )
    throw Object.assign(Error('Choose valid system (40–110°C) and drive (30–90°C) thresholds.'), { status: 400 });
  const overrides = input.overrides ?? [];
  if (!Array.isArray(overrides) || overrides.length > 512)
    throw Object.assign(Error('Invalid temperature threshold overrides.'), { status: 400 });
  const seen = new Set(),
    validated = overrides.map(row => {
      if (
        !row ||
        typeof row.agent !== 'string' ||
        !/^[a-f0-9-]{36}$/.test(row.agent) ||
        !['system', 'drive'].includes(row.kind) ||
        typeof row.sensor !== 'string' ||
        !/^[a-f0-9]{64}$/.test(row.sensor) ||
        !Number.isInteger(row.limit) ||
        row.limit < (row.kind === 'system' ? 40 : 30) ||
        row.limit > (row.kind === 'system' ? 110 : 90)
      )
        throw Object.assign(Error('Invalid temperature threshold overrides.'), { status: 400 });
      const key = [row.agent, row.kind, row.sensor].join(':');
      if (seen.has(key)) throw Object.assign(Error('Invalid temperature threshold overrides.'), { status: 400 });
      seen.add(key);
      return { agent: row.agent, kind: row.kind, sensor: row.sensor, limit: row.limit };
    });
  return {
    enabled: input.enabled,
    system: input.system,
    drive: input.drive,
    ...(validated.length ? { overrides: validated } : {}),
  };
}
const thermalLimit = (policy, agent, kind, sensor) =>
  policy.overrides?.find(row => row.agent === agent && row.kind === kind && row.sensor === sensor)?.limit ??
  policy[kind];
export function publicOperations(input, receivedAt = Date.now(), previous = null) {
  if (!input || typeof input !== 'object') return null;
  if (previous && previous.sampledAt === input.sampledAt) return previous;
  const list = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
  return {
    receivedAt,
    ...(Array.isArray(input.thermalSamples)
      ? {
          thermalSamples: list(input.thermalSamples, 512)
            .filter(
              s =>
                s &&
                ['system', 'drive'].includes(s.kind) &&
                /^[a-f0-9]{64}$/.test(s.id || '') &&
                typeof s.label === 'string' &&
                Number.isFinite(s.value) &&
                s.value >= -80 &&
                s.value <= 200,
            )
            .map(s => ({ kind: s.kind, id: s.id, label: text(s.label, 160), value: s.value })),
        }
      : {}),
    ...(input.hardware ? { hardware: normalizeHardware(input.hardware) } : {}),
    sampledAt: number(input.sampledAt, 0, 1e12),
    disks: list(input.disks, 16).map(r => ({
      name: text(r?.name),
      healthy: typeof r?.healthy === 'boolean' ? r.healthy : null,
    })),
    ...(Number.isSafeInteger(input.driveCount) && input.driveCount >= 0 ? { driveCount: input.driveCount } : {}),
    ups: list(input.ups, 8).map(r => ({
      name: text(r?.name),
      status: text(r?.status, 80),
      charge: number(r?.charge, 0, 100),
      runtime: number(r?.runtime, 0, 1e9),
    })),
    errors: list(input.errors, 32).map(v => text(v, 240)),
  };
}
export function operationsView(nodes, now = Date.now(), thermalPolicy = defaultThermalPolicy) {
  return {
    sampledAt: new Date(now).toISOString(),
    thermalPolicy,
    nodes: nodes.map(n => ({
      id: n.id,
      name: n.name,
      online: n.online,
      version: n.version,
      status: !n.online
        ? 'offline'
        : n.version < 7
          ? 'update-required'
          : !n.operations
            ? 'waiting'
            : now - n.operations.receivedAt > 180000
              ? 'stale'
              : 'current',
      ...{ report: n.operations || null },
    })),
  };
}
export function operationalConditions(view) {
  const rows = [];
  for (const node of view.nodes.filter(n => n.status === 'current')) {
    const add = (id, title, severity, details) =>
      rows.push({
        key: `operations:${node.id}:${id}`,
        connectorId: `operations:${node.id}`,
        provider: 'hardware',
        source: node.name,
        title,
        severity,
        details,
      });
    if (view.thermalPolicy?.enabled && Math.abs(Date.parse(view.sampledAt) - node.report.sampledAt * 1000) < 180000)
      for (const sensor of node.report.thermalSamples || []) {
        const limit = thermalLimit(view.thermalPolicy, node.id, sensor.kind, sensor.id);
        if (sensor.value >= limit)
          add(
            'thermal-limit:' + sensor.kind + ':' + sensor.id,
            'Hardware temperature above configured limit',
            'warning',
            sensor.label +
              ' reports ' +
              sensor.value +
              ' °C; configured limit ' +
              limit +
              ' °C. Check manufacturer limits and cooling.',
          );
      }
    for (const disk of node.report.disks)
      if (disk.healthy === false)
        add(
          'disk:' + disk.name,
          'Disk health failure',
          'critical',
          `${disk.name} reports a failed SMART health assessment. Protect data and inspect the disk.`,
        );
    for (const ups of node.report.ups) {
      const flags = ups.status.split(/\s+/);
      if (flags.includes('LB'))
        add('ups:' + ups.name, 'UPS battery low', 'critical', 'Protect workloads and check the UPS shutdown policy.');
      else if (flags.includes('OB'))
        add(
          'ups:' + ups.name,
          'UPS running on battery',
          'warning',
          'Mains power is unavailable. Check remaining runtime.',
        );
    }
  }
  return rows;
}
export function validateOperationalAction(body) {
  const fail = m => {
    throw Object.assign(Error(m), { status: 400 });
  };
  if (!body || typeof body !== 'object') fail('Invalid operational request');
  const action = body.action;
  if (!['network-check', 'install-tools'].includes(action)) fail('Unsupported operational action');
  const result = { action };
  return result;
}
export function operationalRecovery(alert, view) {
  const node = view?.nodes?.find(n => alert.connectorId === `operations:${n.id}`);
  if (node?.status !== 'current') return false;
  const suffix = alert.key?.slice(`operations:${node.id}:`.length);
  if (suffix?.startsWith('thermal-limit:')) {
    if (
      !view.thermalPolicy?.enabled ||
      !Number.isFinite(node.report.sampledAt) ||
      !Number.isFinite(Date.parse(view.sampledAt)) ||
      Math.abs(Date.parse(view.sampledAt) - node.report.sampledAt * 1000) >= 180000
    )
      return false;
    const [, kind, id] = suffix.split(':');
    return (node.report.thermalSamples || []).some(
      s => s.kind === kind && s.id === id && s.value <= thermalLimit(view.thermalPolicy, node.id, kind, id) - 3,
    );
  }
  if (suffix?.startsWith('disk:')) return node.report.disks.some(r => r.name === suffix.slice(5) && r.healthy === true);
  if (suffix?.startsWith('ups:'))
    return node.report.ups.some(
      r =>
        r.name === suffix.slice(4) &&
        r.status.split(/\s+/).includes('OL') &&
        !r.status.split(/\s+/).some(v => ['OB', 'LB'].includes(v)),
    );
  return false;
}
