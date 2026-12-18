// Read-only monitoring diagnostics. No shell access, host changes or pairing mutations.
const text = (value, max = 160) =>
  typeof value === 'string'
    ? value
        .replace(/[\x00-\x1f\x7f]/g, ' ')
        .trim()
        .slice(0, max)
    : '';
export function normalizeHardware(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const fingerprint = /^[a-f0-9]{64}$/.test(input.fingerprint || '') ? input.fingerprint : null;
  const manufacturer = text(input.manufacturer),
    model = text(input.model),
    cpu = text(input.cpu);
  const tools = {};
  for (const name of ['smartctl', 'sensors', 'nvme', 'python3'])
    if (typeof input.tools?.[name] === 'boolean') tools[name] = input.tools[name];
  const sensorDrivers = Array.isArray(input.sensorDrivers)
    ? [...new Set(input.sensorDrivers.filter(v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(v)))].slice(
        0,
        64,
      )
    : [];
  const cpuDriver = ['coretemp', 'k10temp'].includes(input.cpuDriver) ? input.cpuDriver : null;
  return {
    fingerprint,
    manufacturer,
    model,
    cpu,
    tools,
    ...(Array.isArray(input.sensorDrivers)
      ? { sensorDrivers, cpuDriver, cpuDriverAvailable: input.cpuDriverAvailable === true }
      : {}),
  };
}
export function hardwareIdentity(previous, hardware, now) {
  if (!hardware?.fingerprint) return previous || null;
  if (previous?.current?.fingerprint === hardware.fingerprint) return previous;
  const current = {
    fingerprint: hardware.fingerprint,
    manufacturer: hardware.manufacturer,
    model: hardware.model,
    cpu: hardware.cpu,
    observedAt: new Date(now).toISOString(),
  };
  return { current, previous: previous?.current || null };
}
export function needsDriveSnapshot(host, report, now = Date.now(), expectedCount) {
  if (host.registeredOnly) return false;
  const fresh = (report?.sensors || []).filter(
    s => s.kind === 'drive' && Number.isFinite(s.latest) && now - s.lastSeen <= 180000 && s.lastSeen <= now + 60000,
  ).length;
  return (
    host.paired === false ||
    !host.online ||
    host.version < 11 ||
    !fresh ||
    (Number.isSafeInteger(expectedCount) && expectedCount > fresh)
  );
}
export function hardwareDiagnostics({ host, agent, report, identity, enabled, now = Date.now() }) {
  const readings = report?.sensors || [],
    fresh = readings.filter(
      s => host.online && Number.isFinite(s.latest) && now - s.lastSeen <= 180000 && s.lastSeen <= now + 60000,
    );
  const operations = agent?.operations,
    operationalFresh =
      !!agent?.online &&
      operations &&
      Number.isFinite(operations.sampledAt) &&
      Math.abs(now - operations.sampledAt * 1000) < 180000;
  const hardware = operationalFresh ? operations.hardware || null : null;
  const status =
    host.paired === false
      ? host.pairingConflict
        ? 'conflict'
        : 'unpaired'
      : !host.online
        ? 'offline'
        : host.version < 11
          ? 'update-required'
          : 'online';
  const checks = [
    {
      key: 'collection',
      status: enabled ? 'passed' : 'disabled',
      detail: enabled ? 'Temperature collection enabled' : 'Temperature collection disabled',
    },
    { key: 'connector', status: status === 'online' ? 'passed' : 'attention', detail: status },
    {
      key: 'system',
      status: !enabled ? 'disabled' : fresh.some(s => s.kind === 'system') ? 'passed' : 'unavailable',
      detail: fresh.filter(s => s.kind === 'system').length,
    },
    {
      key: 'drive',
      status: !enabled ? 'disabled' : fresh.some(s => s.kind === 'drive') ? 'passed' : 'unavailable',
      detail: fresh.filter(s => s.kind === 'drive').length,
    },
    ...(hardware?.cpuDriver
      ? [
          {
            key: 'kernel',
            status: hardware.sensorDrivers.includes(hardware.cpuDriver)
              ? 'passed'
              : hardware.cpuDriverAvailable
                ? 'attention'
                : 'unavailable',
            detail: hardware.cpuDriver,
          },
        ]
      : []),
    {
      key: 'smartctl',
      status:
        hardware?.tools?.smartctl === true ? 'passed' : hardware?.tools?.smartctl === false ? 'attention' : 'unknown',
      detail: hardware?.tools?.smartctl === false ? 'smartmontools is missing' : 'SMART utility availability',
    },
  ];
  return {
    node: host.name,
    connector: status,
    hardware,
    identity: identity || null,
    checks,
    lastSeen: agent?.lastSeen || null,
    update: agent?.update || null,
    monitoringOnly: agent?.monitoringOnly === true,
    generatedAt: new Date(now).toISOString(),
  };
}
