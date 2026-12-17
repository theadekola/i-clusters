import { DatabaseSync, backup } from 'node:sqlite';
import {
  mkdirSync,
  mkdtempSync,
  chmodSync,
  readdirSync,
  lstatSync,
  rmSync,
  existsSync,
  renameSync,
  rmdirSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const day = 86400000;
const periods = { hour: 3600000, day, week: 7 * day, month: 30 * day, year: 365 * day };
let connection;
let nextCleanup = 0;

// Each cluster worker owns a separate runtime directory. Store only measured
// temperatures and throughput, never raw device counters or full SMART reports.
function database() {
  if (connection) return connection;
  const directory = process.env.DATA_DIR || fileURLToPath(new URL('../runtime', import.meta.url));
  mkdirSync(directory, { recursive: true });
  connection = new DatabaseSync(path.join(directory, 'measurements.sqlite'));
  connection.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS samples(
      agent TEXT NOT NULL, kind TEXT NOT NULL, sensor TEXT NOT NULL, time INTEGER NOT NULL,
      label TEXT NOT NULL, value REAL, secondary REAL,
      PRIMARY KEY(agent,kind,sensor,time)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS samples_time ON samples(time);`);
  return connection;
}

const backupDirectory = () =>
  path.join(process.env.DATA_DIR || fileURLToPath(new URL('../runtime', import.meta.url)), 'recovery-backups');
export async function backupMeasurements() {
  const parent = backupDirectory();
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  chmodSync(parent, 0o700);
  const folder = mkdtempSync(path.join(parent, 'pending-'));
  chmodSync(folder, 0o700);
  const target = path.join(folder, 'measurements.sqlite');
  try {
    await backup(database(), target);
    chmodSync(target, 0o600);
    const id = 'measurements-' + path.basename(folder).slice('pending-'.length);
    renameSync(folder, path.join(parent, id));
    return id;
  } catch (error) {
    rmSync(folder, { recursive: true, force: true });
    throw error;
  }
}
function backupFile(id) {
  if (typeof id !== 'string' || !/^measurements-[A-Za-z0-9]{6}$/.test(id))
    throw Object.assign(Error('Invalid measurement backup.'), { status: 400 });
  const folder = path.join(backupDirectory(), id),
    file = path.join(folder, 'measurements.sqlite');
  if (!existsSync(file) || !lstatSync(folder).isDirectory() || !lstatSync(file).isFile())
    throw Object.assign(Error('Measurement backup not found.'), { status: 404 });
  return file;
}
export function measurementBackups() {
  if (!existsSync(backupDirectory())) return [];
  return readdirSync(backupDirectory())
    .filter(id => /^measurements-[A-Za-z0-9]{6}$/.test(id))
    .flatMap(id => {
      try {
        const stat = lstatSync(backupFile(id));
        return [{ id, bytes: stat.size, createdAt: stat.mtime.toISOString() }];
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
}
export function measurementRetention(days = 90, keep = 5, now = Date.now()) {
  if (!Number.isInteger(days) || days < 7 || days > 3650 || !Number.isInteger(keep) || keep < 1 || keep > 100)
    throw Object.assign(Error('Invalid measurement backup retention.'), { status: 400 });
  const backups = measurementBackups();
  return {
    days,
    keep,
    eligible: backups
      .slice(keep)
      .filter(row => Date.parse(row.createdAt) < now - days * day && !busyBackups.has(row.id)),
  };
}
export function pruneMeasurementBackups(days, keep, ids) {
  if (!Array.isArray(ids) || ids.length > 1000 || new Set(ids).size !== ids.length)
    throw Object.assign(Error('Invalid measurement backup retention.'), { status: 400 });
  const preview = measurementRetention(days, keep),
    eligible = preview.eligible.map(row => row.id);
  if (ids.length !== eligible.length || ids.some(id => !eligible.includes(id)))
    throw Object.assign(Error('Measurement backup selection changed. Refresh before deleting.'), { status: 409 });
  return { deleted: ids.map(id => deleteMeasurementBackup(id).id) };
}
export function inspectMeasurementBackup(id) {
  const file = backupFile(id),
    source = new DatabaseSync(file, { readOnly: true });
  try {
    const check = source.prepare('PRAGMA quick_check').get();
    if (Object.values(check)[0] !== 'ok')
      throw Object.assign(Error('Measurement backup integrity check failed.'), { status: 409 });
    const summary = source
      .prepare(
        'SELECT count(*) AS samples,min(time) AS firstSeen,max(time) AS lastSeen,count(DISTINCT agent) AS agents FROM samples',
      )
      .get();
    return { id, ...summary };
  } finally {
    source.close();
  }
}
const busyBackups = new Set();
export async function restoreMeasurementBackup(id) {
  if (busyBackups.has(id))
    throw Object.assign(Error('Measurement backup operation is already running.'), { status: 409 });
  busyBackups.add(id);
  try {
    return await mergeMeasurementBackup(id);
  } finally {
    busyBackups.delete(id);
  }
}
async function mergeMeasurementBackup(id) {
  const file = backupFile(id);
  inspectMeasurementBackup(id);
  const safetyBackup = await backupMeasurements(),
    db = database();
  db.prepare('ATTACH DATABASE ? AS recovery_source').run(file);
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = db
        .prepare(
          "INSERT OR IGNORE INTO main.samples SELECT agent,kind,sensor,time,label,value,secondary FROM recovery_source.samples WHERE kind IN ('system','drive','power','io')",
        )
        .run();
      db.exec('COMMIT');
      return { id, added: Number(result.changes), safetyBackup };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  } finally {
    db.exec('DETACH DATABASE recovery_source');
  }
}
export function deleteMeasurementBackup(id) {
  if (busyBackups.has(id))
    throw Object.assign(Error('Measurement backup operation is already running.'), { status: 409 });
  const file = backupFile(id);
  rmSync(file);
  try {
    rmdirSync(path.dirname(file));
  } catch {}
  return { id, deleted: true };
}
export function recordMeasurements(agent, rows, time = Date.now()) {
  if (!rows.length) return;
  const db = database();
  const write = db.prepare('INSERT OR REPLACE INTO samples VALUES(?,?,?,?,?,?,?)');
  db.exec('BEGIN');
  try {
    for (const { kind, id, label, value, secondary = null } of rows) {
      const resolution = kind === 'io' ? 30000 : 60000;
      write.run(agent, kind, id, Math.floor(time / resolution) * resolution, label, value, secondary);
    }
    if (time >= nextCleanup) db.prepare('DELETE FROM samples WHERE time<?').run(time - 30 * day);
    db.exec('COMMIT');
    if (time >= nextCleanup) nextCleanup = time + 3600000;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function diskHistory(agent, period, now) {
  const duration = Math.min(periods[period] || day, 30 * day);
  const interval = duration > day ? Math.ceil(duration / 720) : 30000;
  const points = database()
    .prepare(
      `SELECT CAST(time / ? AS INTEGER)*? AS time,avg(value) AS diskRead,avg(secondary) AS diskWrite
    FROM samples WHERE agent=? AND kind='io' AND time BETWEEN ? AND ?
    GROUP BY CAST(time / ? AS INTEGER) ORDER BY time`,
    )
    .all(interval, interval, agent, now - duration, now, interval);
  const series = [];
  for (const point of points) {
    const previous = series.at(-1);
    if (previous && point.time - previous.time > interval) {
      series.push({ time: previous.time + interval, diskRead: null, diskWrite: null });
    }
    series.push(point);
  }
  return series;
}

export function physicalReportNodes(inventory, agents) {
  const nodes = agents.filter(agent => agent.kind === 'proxmox');
  if (!inventory) return nodes.map(agent => ({ ...agent, name: agent.hostname }));
  const matched = new Set();
  const current = inventory.map(({ name }) => {
    const exact = nodes.filter(agent => agent.hostname === name);
    const matches = exact.length ? exact : nodes.filter(agent => agent.hostname.split('.')[0] === name);
    for (const match of matches) matched.add(match.id);
    return matches.length === 1
      ? { ...matches[0], name }
      : { id: 'node:' + name, name, paired: false, ...(matches.length > 1 ? { pairingConflict: true } : {}) };
  });
  return [
    ...current,
    ...nodes
      .filter(agent => !matched.has(agent.id))
      .map(agent => ({ ...agent, name: agent.hostname, registeredOnly: true })),
  ];
}

export function temperatureReport(agents, query, enabled, now = Date.now(), power = false) {
  const period = query.period || 'day';
  if (!['day', 'week', 'month'].includes(period))
    throw Object.assign(Error('Invalid temperature report period'), { status: 400 });
  const hosts = agents.map(
    ({
      id,
      name,
      online,
      version,
      paired = true,
      pairingConflict,
      recoveryPending,
      recoveryExpiresAt,
      recoveryExpired,
      recoveryHostname,
      registeredOnly,
    }) => ({
      id,
      name,
      online,
      version,
      paired,
      ...(pairingConflict ? { pairingConflict: true } : {}),
      ...(recoveryPending || recoveryExpired
        ? {
            recoveryPending: !!recoveryPending,
            recoveryExpiresAt,
            recoveryHostname,
            recoveryExpired: !!recoveryExpired,
          }
        : {}),
      ...(registeredOnly ? { registeredOnly: true } : {}),
    }),
  );
  const host =
    hosts.find(h => h.id === query.host || 'node:' + h.name === query.host) || (query.host ? null : hosts[0]);
  if (query.host && !host) throw Object.assign(Error('Connector not found'), { status: 404 });
  const result = {
    enabled,
    hosts,
    host: host?.id || null,
    sensors: [],
    series: [],
    period,
    generatedAt: new Date(now).toISOString(),
  };
  if (!host || !host.paired) return result;
  const kinds = power ? ['power'] : ['system', 'drive'];
  const from = now - periods[period],
    db = database();
  result.sensors = db
    .prepare(
      `WITH stats AS (
     SELECT kind,sensor,min(value) AS minimum,max(value) AS maximum,max(time) AS lastSeen
     FROM samples WHERE agent=? AND kind IN (${kinds.map(() => '?').join(',')}) AND time BETWEEN ? AND ?
     GROUP BY kind,sensor
   )
   SELECT stats.kind,stats.sensor AS id,current.label,stats.minimum,stats.maximum,stats.lastSeen,current.value AS latest
   FROM stats JOIN samples AS current
     ON current.agent=? AND current.kind=stats.kind AND current.sensor=stats.sensor AND current.time=stats.lastSeen
   ORDER BY stats.kind,current.label,stats.sensor`,
    )
    .all(host.id, ...kinds, from, now, host.id);
  const interval = period === 'day' ? 60000 : period === 'week' ? 900000 : 3600000;
  for (const kind of kinds) {
    const sensor =
      result.sensors.find(s => s.kind === kind && s.id === query[kind]) || result.sensors.find(s => s.kind === kind);
    if (!sensor) continue;
    const points = db
      .prepare(
        `SELECT CAST(time / ? AS INTEGER)*? AS time,avg(value) AS value,
      min(value) AS minimum,max(value) AS maximum FROM samples
      WHERE agent=? AND kind=? AND sensor=? AND time BETWEEN ? AND ?
      GROUP BY CAST(time / ? AS INTEGER) ORDER BY time`,
      )
      .all(interval, interval, host.id, kind, sensor.id, from, now, interval);
    const bins = new Map(points.map(p => [p.time, p]));
    const series = [];
    for (let time = Math.floor(from / interval) * interval; time <= now; time += interval)
      series.push(bins.get(time) || { time, value: null, minimum: null, maximum: null });
    result.series.push({ ...sensor, points: series });
  }
  return result;
}
