// @ts-nocheck -- known type errors; remove this line once the file type-checks.
import { cacheMeasurements } from './assistant-cache.js';
import { assistantContext } from './ai.js';
import { retainAlerts } from './alert-history-cleanup.js';
import { guestAvailability, reconcileGuestAlert } from './guest-availability.js';
import { operationsView, operationalConditions, operationalRecovery } from './operations-health.js';
import { operationalNodes } from './node-agents.js';
import { dockerImageUpdates } from './docker-image-updates.js';
import { observeHeaderActivity } from './header-notifications.js';
import { notifier } from './notifications.js';
import { mobilePush } from './mobile-push.js';
import { dockerFleet, monitoredDocker } from './docker-fleet.js';
import { agentContext } from './node-agents.js';
import crypto from 'node:crypto';
import { get, mutate } from './store.js';
import { proxmoxConfigured, proxmoxSnapshot, dockerConfigured, dockerSnapshot } from './connectors.js';
import { truenasConfigured, truenasSnapshot, extraServices } from './infrastructure.js';

export const providers = {
  proxmox: { configured: proxmoxConfigured, read: proxmoxSnapshot },
  docker: { configured: dockerConfigured, read: dockerSnapshot },
  truenas: { configured: truenasConfigured, read: truenasSnapshot },
};
// Retain recent, explicitly dated observations while replacements are still pending.
export function progressServices(services, previous = [], sampledAt, now = Date.now()) {
  const recent = row => {
    const at = row.sampledAt || sampledAt;
    return Number.isFinite(Date.parse(at)) && now - Date.parse(at) <= 180000
      ? { ...row, refreshing: true, sampledAt: at }
      : null;
  };
  return services.flatMap(service => {
    if (service.status !== 'pending') return [service];
    const candidates =
      service.id === 'docker-fleet'
        ? previous.filter(row => String(row.id).startsWith('docker:'))
        : previous.filter(row => row.id === service.id);
    const kept = candidates.map(recent).filter(Boolean);
    return kept.length ? kept : [service];
  });
}
export function alertConditions(snapshot, rules, guests = guestAvailability(snapshot.proxmox)) {
  const conditions = snapshot.operations ? operationalConditions(snapshot.operations) : [];
  conditions.push(...guests.conditions);
  for (const service of snapshot.services)
    if (['error', 'partial'].includes(service.status))
      conditions.push({
        key: `connection:${service.id || service.name}`,
        connectorId: service.id || service.provider,
        title: service.status === 'partial' ? 'Incomplete monitoring' : 'Connection failed',
        source: service.name,
        provider: service.provider,
        severity: service.status === 'partial' ? 'warning' : 'critical',
        details: service.error,
      });
  for (const row of snapshot.proxmox?.storage || [])
    if (
      row.status === 'offline' &&
      String(row.content || '')
        .split(',')
        .includes('backup')
    )
      conditions.push({
        key: `backup-storage:${row.node}:${row.id}`,
        title: 'Backup storage unavailable',
        source: `${row.node} / ${row.name}`,
        node: row.node,
        resourceId: row.id,
        provider: 'proxmox',
        severity: 'warning',
        details:
          'Proxmox reports this backup storage offline. Its backup archives cannot be checked. Open Backups → Destinations to inspect its status.',
      });
  for (const task of snapshot.proxmox?.backupHistory?.tasks || []) {
    const outcome = String(task.exitstatus || task.status || '');
    const finished = Number.isFinite(task.endtime) && task.endtime > 0;
    const recent =
      Number.isFinite(task.starttime) &&
      task.starttime * 1000 >= Date.now() - 86400000 &&
      task.starttime * 1000 <= Date.now() + 60000;
    if (
      task.upid &&
      task.node &&
      recent &&
      finished &&
      outcome &&
      !['ok', 'running', 'stopped', 'unknown', 'skipped'].includes(outcome.toLowerCase())
    )
      conditions.push({
        key: `backup-task:${task.upid}`,
        title: 'Backup task failed',
        source: `${task.node} / ${task.id || 'Guest selection'}`,
        node: task.node,
        provider: 'proxmox',
        severity: 'critical',
        occurredAt: new Date(task.endtime * 1000).toISOString(),
        details:
          'Proxmox reports a failed backup task. Open Backups → Reports → Inspect Task Logs to investigate. An online destination does not establish that it is writable or that the backup succeeded.',
      });
  }
  const resources = [
    ...(snapshot.proxmox?.nodes || []).map(n => ({ ...n, provider: 'proxmox' })),
    ...monitoredDocker(snapshot).map(c => ({ ...c, id: c.monitorId, provider: 'docker', memory: c.memoryPercent })),
    ...(snapshot.proxmox?.storage || []).map(p => ({ ...p, provider: 'proxmox', storage: p.usage })),
    ...(snapshot.truenas?.pools || []).map(p => ({ ...p, provider: 'truenas', storage: p.usage })),
  ];
  for (const rule of rules.filter(r => r.enabled !== false))
    for (const resource of resources) {
      if (rule.provider !== 'all' && rule.provider !== resource.provider) continue;
      const value = resource[rule.metric];
      if (
        Number.isFinite(value) &&
        (resource.status == null ||
          ['online', 'running', 'healthy', 'available'].includes(String(resource.status).toLowerCase())) &&
        value >= rule.threshold
      )
        conditions.push({
          key: `rule:${rule.id}:${resource.provider}:${resource.id}`,
          ruleId: rule.id,
          title: rule.name,
          source: resource.host ? `${resource.host} / ${resource.name}` : resource.name,
          connectorId: resource.connectorId,
          node: resource.node || (snapshot.proxmox?.nodes || []).find(n => n.id === resource.id)?.name,
          metric: rule.metric,
          resourceId: resource.id,
          provider: resource.provider,
          severity: rule.severity,
          details: `${rule.metric}: ${value}% (threshold ${rule.threshold}%)`,
        });
    }
  for (const a of snapshot.truenas?.alerts || [])
    if (!a.dismissed)
      conditions.push({
        key: `truenas:${a.id || a.uuid}`,
        title: a.klass || 'TrueNAS alert',
        source: 'TrueNAS',
        provider: 'truenas',
        severity: ['CRITICAL', 'ALERT', 'EMERGENCY'].includes(a.level) ? 'critical' : 'warning',
        details: a.formatted || a.text || JSON.stringify(a.args),
      });
  return conditions;
}
export function createMonitor(
  sources = providers,
  persistence = { get, mutate },
  checkServices = extraServices,
  fleet = async () => ({ hosts: [] }),
  notify = async () => {},
  observeUpdates = () => {},
) {
  let latest = null,
    inFlight = null,
    progress = null,
    completed = 0,
    generation = 0;
  const readings = new Map();
  const empty = () => ({
    sampledAt: new Date().toISOString(),
    services: [],
    hosts: [],
    metrics: persistence.get().metrics,
    alerts: persistence.get().alerts,
  });
  const hosts = s => [
    ...(s.proxmox?.nodes || []).map(n => ({
      name: n.name,
      status: n.status,
      cpu: n.cpu,
      memoryPercent: n.memoryPercent,
      cores: n.cores,
      uptime: n.uptime,
    })),
    ...(s.docker ? [{ name: s.docker.host.hostname, status: 'reachable' }] : []),
    ...(s.dockerFleet?.hosts || []).map(h => ({ id: h.id, name: `${h.node} / ${h.name}`, status: h.status })),
    ...(s.truenas ? [{ name: s.truenas.info.hostname, status: 'reachable' }] : []),
  ];
  function collect(name, force = false) {
    const prior = readings.get(name);
    if (prior?.pending) return prior.pending;
    if (!force && prior?.result && Date.now() - prior.time < 10000) return Promise.resolve(prior.result);
    const ticket = generation,
      row = { ...prior },
      source = sources[name];
    const work = Promise.resolve().then(() =>
      agentContext.run({ host: '' }, async () => {
        const started = Date.now();
        let result;
        if (!source?.configured())
          result = { service: { id: name, name, provider: name, status: 'not-configured', response: null } };
        else
          try {
            const data = await source.read(),
              errors = data.errors || [];
            result = {
              data,
              service: {
                id: name,
                name,
                provider: name,
                status: errors.length ? 'partial' : 'reachable',
                response: Date.now() - started,
                ...(errors.length ? { error: errors.join('; ') } : {}),
              },
            };
          } catch (error) {
            result = {
              service: {
                id: name,
                name,
                provider: name,
                status: 'error',
                response: Date.now() - started,
                error: error.message,
              },
            };
          }
        result.service.sampledAt = new Date().toISOString();
        if (ticket === generation && readings.get(name) === row) {
          row.result = result;
          row.time = Date.now();
          row.pending = null;
        }
        return result;
      }),
    );
    row.pending = work;
    readings.set(name, row);
    return work;
  }
  async function sample(force = false) {
    if (!force && latest) {
      if (!inFlight && Date.now() - completed >= 10000) void sample(true).catch(() => {});
      latest.alerts = persistence.get().alerts;
      if (!inFlight || !progress) return latest;
      const services = progressServices(progress.services, latest.services, latest.sampledAt);
      const current = { ...progress, services, refreshing: true };
      // Retain inventory only while its own replacement is pending and the
      // previous successful reading is still recent. A failed read clears it.
      for (const name of Object.keys(sources)) {
        if (services.some(s => s.id === name && s.refreshing && ['reachable', 'partial'].includes(s.status)))
          current[name] = latest[name];
      }
      if (!current.dockerFleet && latest.dockerFleet) {
        const recent = new Set(services.filter(s => s.refreshing && s.id?.startsWith('docker:')).map(s => s.hostId));
        if (recent.size)
          current.dockerFleet = {
            ...latest.dockerFleet,
            hosts: latest.dockerFleet.hosts.filter(h => recent.has(h.id)),
          };
      }
      return { ...current, hosts: hosts(current) };
    }
    if (!inFlight) {
      const ticket = generation,
        snapshot = empty();
      progress = snapshot;
      for (const [name, source] of Object.entries(sources))
        snapshot.services.push({
          id: name,
          name,
          provider: name,
          status: source.configured() ? 'pending' : 'not-configured',
          response: null,
        });
      snapshot.services.push({
        id: 'docker-fleet',
        name: 'Docker host monitoring',
        provider: 'docker',
        status: 'pending',
        response: null,
      });
      const work = agentContext.run({ host: '' }, async () => {
        await Promise.all([
          ...Object.keys(sources).map(async name => {
            const result = await collect(name, true);
            if (result.data) snapshot[name] = result.data;
            snapshot.services = snapshot.services.map(s => (s.id === name ? result.service : s));
          }),
          (async () => {
            let services;
            try {
              snapshot.dockerFleet = await fleet();
              services = snapshot.dockerFleet.hosts.map(h => ({
                id: `docker:${h.id}`,
                name: `Docker ${h.node} / ${h.name}`,
                provider: 'docker',
                hostId: h.id,
                node: h.node,
                containerCount: h.inventory?.containers?.length,
                runningCount: h.inventory?.containers?.filter(c => c.status === 'running').length,
                status: h.status,
                response: h.response ?? null,
                error: h.error,
                sampledAt: h.sampledAt,
              }));
            } catch {
              services = [
                {
                  id: 'docker-fleet',
                  name: 'Docker host monitoring',
                  provider: 'docker',
                  status: 'error',
                  error: 'Docker host inventory failed',
                },
              ];
            }
            snapshot.services = [...snapshot.services.filter(s => s.id !== 'docker-fleet'), ...services];
          })(),
          (async () => {
            try {
              snapshot.services.push(...(await checkServices()));
            } catch (e) {
              snapshot.services.push({ name: 'Additional service configuration', status: 'error', error: e.message });
            }
          })(),
        ]);
        snapshot.operations = operationsView(operationalNodes(), Date.now(), {
          ...persistence.get().thermalAlertPolicy,
          enabled:
            persistence.get().thermalCollection !== false && persistence.get().thermalAlertPolicy?.enabled === true,
        });
        snapshot.services.push(
          ...snapshot.operations.nodes.map(n => ({
            id: `operations:${n.id}`,
            name: `Hardware ${n.name}`,
            provider: 'hardware',
            status:
              n.version < 7
                ? 'not-configured'
                : n.status === 'current'
                  ? 'reachable'
                  : n.status === 'waiting'
                    ? 'pending'
                    : 'partial',
          })),
        );
        snapshot.hosts = hosts(snapshot);
        if (ticket !== generation) return snapshot;
        const measured = snapshot.proxmox?.nodes?.filter(n => n.status === 'online') || [];
        const mean = key => {
          const values = measured.map(n => n[key]).filter(v => typeof v === 'number');
          return values.length ? Math.round(values.reduce((sum, v) => sum + v, 0) / values.length) : null;
        };
        persistence.mutate(state => {
          state.metrics.push({
            time: snapshot.sampledAt,
            cpu: mean('cpu'),
            memory: mean('memory'),
            docker: monitoredDocker(snapshot).map(c => ({
              hostId: c.hostId,
              id: c.id,
              name: c.name,
              status: c.status,
              cpu: c.cpu,
              memory: c.memoryPercent,
              memoryBytes: c.memory,
            })),
            nodes: measured.map(n => ({ name: n.name, cpu: n.cpu, memory: n.memoryPercent })),
            storage: snapshot.proxmox?.storage || [],
          });
          state.metrics = state.metrics.slice(-2880);
          const guests = guestAvailability(snapshot.proxmox);
          const conditions = alertConditions(snapshot, state.rules, guests),
            activeKeys = new Set(conditions.map(c => c.key));
          for (const existing of state.alerts)
            if (existing.status !== 'resolved' && !activeKeys.has(existing.key)) {
              if (existing.key?.startsWith('guest-availability:')) {
                reconcileGuestAlert(existing, snapshot, guests.observations);
                continue;
              }
              if (existing.key?.startsWith('docker-image:')) continue;
              if (existing.key?.startsWith('operations:')) {
                if (operationalRecovery(existing, snapshot.operations)) {
                  existing.status = 'resolved';
                  existing.resolvedAt = snapshot.sampledAt;
                }
                continue;
              }
              if (existing.key?.startsWith('backup-task:')) continue;
              if (existing.key?.startsWith('backup-storage:')) {
                const row = snapshot.proxmox?.storage?.find(
                  row => row.node === existing.node && row.id === existing.resourceId,
                );
                if (
                  row?.status === 'online' &&
                  String(row.content || '')
                    .split(',')
                    .includes('backup')
                ) {
                  existing.status = 'resolved';
                  existing.resolvedAt = snapshot.sampledAt;
                } else if (typeof row?.content === 'string' && !row.content.split(',').includes('backup')) {
                  existing.status = 'resolved';
                  existing.resolvedAt = snapshot.sampledAt;
                  existing.resolution = 'no-longer-backup-destination';
                  existing.details =
                    'This storage is no longer configured for backup content. This does not mean its filesystem mount was repaired.';
                }
                continue;
              }
              const service = snapshot.services.find(s =>
                existing.connectorId ? (s.id || s.provider) === existing.connectorId : s.provider === existing.provider,
              );
              const removedConnection =
                existing.key?.startsWith('connection:') &&
                (service?.status === 'not-configured' ||
                  (!service &&
                    existing.connectorId?.startsWith('docker:') &&
                    snapshot.dockerFleet?.connectorsComplete === true &&
                    !snapshot.dockerFleet.connectors.some(n => existing.connectorId.startsWith(`docker:${n.id}:`))));
              if (removedConnection) {
                Object.assign(existing, {
                  status: 'resolved',
                  resolvedAt: snapshot.sampledAt,
                  resolution: 'configuration-removed',
                  details: 'Monitoring configuration was removed. Connection recovery has not been verified.',
                });
                continue;
              }
              // A no-heartbeat placeholder disappears when real Docker hosts are discovered.
              // Resolve its exact connector alert only from a fresh online node report.
              const connectorRecovered =
                !existing.metric &&
                (snapshot.dockerFleet?.connectors || []).some(
                  n => n.online === true && existing.connectorId === `docker:${n.id}:node-agent`,
                );
              if (service?.status === 'reachable' || connectorRecovered) {
                if (existing.metric) {
                  let row, value;
                  if (existing.provider === 'docker') {
                    row = monitoredDocker(snapshot).find(c => c.monitorId === existing.resourceId);
                    value = existing.metric === 'memory' ? row?.memoryPercent : row?.cpu;
                  } else if (existing.provider === 'proxmox') {
                    row = (existing.metric === 'storage' ? snapshot.proxmox?.storage : snapshot.proxmox?.nodes)?.find(
                      r => r.id === existing.resourceId,
                    );
                    value = existing.metric === 'storage' ? row?.usage : row?.[existing.metric];
                  } else if (existing.provider === 'truenas') {
                    row = snapshot.truenas?.pools?.find(r => r.id === existing.resourceId);
                    value = row?.usage;
                  }
                  const rule = state.rules.find(r => r.id === (existing.ruleId || existing.key?.split(':')[1]));
                  if (
                    rule &&
                    rule.enabled !== false &&
                    (!row ||
                      !Number.isFinite(value) ||
                      (row.status != null &&
                        !['online', 'running', 'healthy', 'available'].includes(String(row.status).toLowerCase())))
                  )
                    continue;
                }
                existing.status = 'resolved';
                existing.resolvedAt = snapshot.sampledAt;
              }
            }
          for (const condition of conditions) {
            const closed = state.alerts.find(
              a => a.key === condition.key && a.status === 'resolved' && a.resolution === 'manual',
            );
            if (
              closed &&
              (condition.key.startsWith('backup-task:') ||
                Date.parse(snapshot.sampledAt) <= Date.parse(closed.resolvedAt))
            )
              continue;
            const current = state.alerts.find(a => a.key === condition.key && a.status !== 'resolved');
            if (current) {
              Object.assign(current, condition, { lastSeen: snapshot.sampledAt });
            } else
              state.alerts.unshift({
                ...condition,
                id: crypto.randomUUID(),
                status: 'active',
                triggered: snapshot.sampledAt,
                lastSeen: snapshot.sampledAt,
              });
          }
          state.alerts = retainAlerts(state.alerts);
          observeHeaderActivity(state, snapshot);
        });
        snapshot.metrics = persistence.get().metrics;
        snapshot.alerts = persistence.get().alerts;
        void cacheMeasurements(snapshot, s => assistantContext(s, Infinity)).catch(() => {});
        latest = snapshot;
        completed = Date.now();
        observeUpdates(snapshot);
        Promise.resolve()
          .then(() => notify(snapshot.alerts))
          .catch(() => {});
        return snapshot;
      });
      inFlight = work;
      void work
        .finally(() => {
          if (inFlight === work) {
            inFlight = null;
            progress = null;
          }
        })
        .catch(() => {});
    }
    if (force) return inFlight;
    // First paint is bounded. Partial scans never resolve persisted alerts.
    let timer;
    const partial = progress,
      pending = inFlight;
    return Promise.race([
      pending,
      new Promise(resolve => {
        timer = setTimeout(() => resolve({ ...partial, hosts: hosts(partial), refreshing: true }), 250);
      }),
    ]).finally(() => clearTimeout(timer));
  }
  return {
    sample,
    isRefreshing: () => !!inFlight,
    provider: async (name, { force = false } = {}) => {
      if (force) return { ...(await collect(name, true)), sampledAt: new Date().toISOString() };
      const cached = readings.get(name);
      if (cached?.result) {
        if (!cached.pending && Date.now() - cached.time >= 10000) void collect(name, true);
        return { ...cached.result, sampledAt: new Date(cached.time).toISOString() };
      }
      return { ...(await collect(name)), sampledAt: new Date().toISOString() };
    },
    invalidate: async () => {
      generation++;
      latest = null;
      progress = null;
      inFlight = null;
      readings.clear();
    },
  };
}
export const monitor = createMonitor(
  providers,
  { get, mutate },
  extraServices,
  dockerFleet,
  alerts => Promise.allSettled([notifier.deliver(alerts), mobilePush.deliver(alerts)]),
  snapshot => dockerImageUpdates.observe(snapshot),
);
