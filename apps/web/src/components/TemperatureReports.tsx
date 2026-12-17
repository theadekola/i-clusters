import './temperature-reports.css';
import { Link } from 'react-router-dom';
import { useCallback, useState } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../api';
import { useApi } from '../hooks';
import { reportCluster, clusterReportFilename } from '../cluster-context';
import { reportCsv } from '../backup-reports';
import { Card, Modal } from './UI';
import AutomaticNodePairing from './AutomaticNodePairing';
import ConnectionActionDialog, { type ConnectionAction } from './ConnectionActionDialog';
import ConnectorUpdateDialog from './ConnectorUpdateDialog';

type Sensor = {
  id: string;
  kind: 'system' | 'drive' | 'power';
  label: string;
  minimum: number;
  maximum: number;
  lastSeen: number;
  latest: number | null;
};
type Series = Sensor & {
  points: { time: number; value: number | null; minimum: number | null; maximum: number | null }[];
};
type AlertOverride = { agent: string; kind: 'system' | 'drive'; sensor: string; limit: number };
type AlertPolicy = { enabled: boolean; system: number; drive: number; overrides?: AlertOverride[] };
type Report = {
  driveSnapshotRequired?: boolean;
  enabled: boolean;
  host: string | null;
  hosts: {
    id: string;
    name: string;
    online: boolean;
    version: number;
    paired?: boolean;
    pairingConflict?: boolean;
    registeredOnly?: boolean;
    recoveryPending?: boolean;
    recoveryExpired?: boolean;
    recoveryExpiresAt?: number;
    recoveryHostname?: string;
  }[];
  sensors: Sensor[];
  series: Series[];
  generatedAt: string;
};
const ranges = [
  ['day', 'Last 24 hours'],
  ['week', 'Last 7 days'],
  ['month', 'Last 30 days'],
];

export default function TemperatureReports({
  role,
  power = false,
  onCloseAlerts,
}: {
  role?: string;
  power?: boolean;
  onCloseAlerts?: () => void;
}) {
  const [host, setHost] = useState(''),
    [period, setPeriod] = useState('day'),
    [system, setSystem] = useState(''),
    [drive, setDrive] = useState('');
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [maintenance, setMaintenance] = useState<ConnectionAction | 'update' | null>(null);
  const [alertDraft, setAlertDraft] = useState<AlertPolicy | null>(null);
  const [backupId, setBackupId] = useState(''),
    [backupApproved, setBackupApproved] = useState(false),
    [backupAction, setBackupAction] = useState<'restore' | 'delete'>('restore');
  const [retentionDays, setRetentionDays] = useState(90),
    [retentionKeep, setRetentionKeep] = useState(5),
    [retentionApproved, setRetentionApproved] = useState(false);
  const [recoveryApproved, setRecoveryApproved] = useState(false),
    [previousAgent, setPreviousAgent] = useState('');
  const [notice, setNotice] = useState('');
  const [trustPin, setTrustPin] = useState(''),
    [trustApproved, setTrustApproved] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [recoveryId, setRecoveryId] = useState('');
  const [setupNode, setSetupNode] = useState(''),
    [pairingBusy, setPairingBusy] = useState(false);
  const closePairing = useCallback(() => {
    setSetupNode('');
    setRecoveryId('');
  }, []);
  const [powerSensor, setPowerSensor] = useState('');
  const unit = power ? 'W' : '°C';
  const display = (value: number | null) =>
    value == null ? 'Not reported' : value.toLocaleString(undefined, { maximumFractionDigits: 2 }) + ' ' + unit;
  const query = new URLSearchParams({ period, host, system, drive, power: powerSensor });
  const live = useApi<Report | null>((power ? '/operations/power?' : '/monitoring/temperatures?') + query, null, 60000);
  const report = live.data,
    selected = report?.hosts?.find(h => h.id === report.host);
  const fallback = useApi<{
    readings: (Pick<Sensor, 'id' | 'label' | 'latest'> & { lastSeen: number | null })[];
  } | null>(
    !power &&
      report?.enabled &&
      selected &&
      (report.driveSnapshotRequired ?? (selected.paired === false || !selected.online || selected.version < 11))
      ? '/monitoring/temperatures/drives?' + new URLSearchParams({ node: selected.name })
      : null,
    null,
    60000,
  );
  const diagnostics = useApi<{
    connector: string;
    hardware: {
      manufacturer: string;
      model: string;
      cpu: string;
      tools: Record<string, boolean>;
      sensorDrivers?: string[];
      cpuDriver?: string | null;
      cpuDriverAvailable?: boolean;
    } | null;
    identity: {
      current: { manufacturer: string; model: string; cpu: string; observedAt: string };
      previous: { manufacturer: string; model: string; cpu: string; observedAt: string } | null;
    } | null;
    checks: { key: string; status: string; detail: string | number }[];
    lastSeen: string | null;
    update: { available?: boolean; version: number; revision: string } | null;
    monitoringOnly: boolean;
  } | null>(
    !power && selected ? '/monitoring/temperatures/diagnostics?' + new URLSearchParams({ node: selected.name }) : null,
    null,
    60000,
  );

  const ssh = useApi<{
    host: string;
    port: number;
    observed: string | null;
    expected: string[];
    status: string;
  } | null>(
    !power && role === 'owner' && selected && !selected.registeredOnly && diagnosticsOpen
      ? '/monitoring/temperatures/ssh-identity?' + new URLSearchParams({ node: selected.name })
      : null,
    null,
    0,
  );
  const alertPolicy = useApi<AlertPolicy | null>(
    !power && role === 'owner' && onCloseAlerts ? '/monitoring/temperatures/alerts' : null,
    null,
    0,
  );
  const alertForm = alertDraft || alertPolicy.data;
  const [alertError, setAlertError] = useState('');
  function closeAlerts() {
    setAlertDraft(null);
    setAlertError('');
    onCloseAlerts?.();
  }
  const backups = useApi<{ backups: { id: string; bytes: number; createdAt: string }[] } | null>(
    !power && role === 'owner' && diagnosticsOpen ? '/monitoring/temperatures/recovery-backups' : null,
    null,
    0,
  );
  const retention = useApi<{
    days: number;
    keep: number;
    eligible: { id: string; bytes: number; createdAt: string }[];
  } | null>(
    !power &&
      role === 'owner' &&
      diagnosticsOpen &&
      Number.isInteger(retentionDays) &&
      retentionDays >= 7 &&
      retentionDays <= 3650 &&
      Number.isInteger(retentionKeep) &&
      retentionKeep >= 1 &&
      retentionKeep <= 100
      ? '/monitoring/temperatures/recovery-backups/retention?' +
          new URLSearchParams({ days: String(retentionDays), keep: String(retentionKeep) })
      : null,
    null,
    0,
  );
  const inspectedBackup = useApi<{
    id: string;
    samples: number;
    agents: number;
    firstSeen: number | null;
    lastSeen: number | null;
  } | null>(
    !power && role === 'owner' && diagnosticsOpen && backupId
      ? '/monitoring/temperatures/recovery-backups/' + encodeURIComponent(backupId)
      : null,
    null,
    0,
  );
  const oldConnectors = report?.hosts?.filter(h => h.registeredOnly && !h.online) || [];
  async function manageBackup() {
    if (!backupId || !backupApproved || window.location.protocol !== 'https:') return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await api(
        '/monitoring/temperatures/recovery-backups/' + encodeURIComponent(backupId) + '/' + backupAction,
        { method: 'POST', body: JSON.stringify({ confirm: true }) },
      );
      setNotice(
        backupAction === 'restore' ? 'Measurement history restoration completed.' : 'Measurement backup deleted.',
      );
      setBackupApproved(false);
      setBackupId('');
      await backups.refresh();
      await retention.refresh();
      await live.refresh();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function pruneBackups() {
    const preview = retention.data;
    if (
      !preview ||
      preview.days !== retentionDays ||
      preview.keep !== retentionKeep ||
      !preview.eligible.length ||
      !retentionApproved ||
      window.location.protocol !== 'https:'
    )
      return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api('/monitoring/temperatures/recovery-backups/retention', {
        method: 'POST',
        body: JSON.stringify({
          days: preview.days,
          keep: preview.keep,
          ids: preview.eligible.map(row => row.id),
          confirm: true,
        }),
      });
      setRetentionApproved(false);
      setBackupId('');
      await backups.refresh();
      await retention.refresh();
      setNotice('Measurement backup deletion completed.');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function cancelRecovery() {
    if (!selected || !recoveryApproved || window.location.protocol !== 'https:') return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api('/monitoring/temperatures/recovery/' + encodeURIComponent(selected.id) + '/cancel', {
        method: 'POST',
        body: JSON.stringify({ confirm: true }),
      });
      setRecoveryApproved(false);
      await live.refresh();
      setNotice('Pending recovery cancelled.');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  function setOverride(sensor: Sensor, raw: string) {
    if (!alertForm || !selected || sensor.kind === 'power') return;
    const rows = (alertForm.overrides || []).filter(
      row => !(row.agent === selected.id && row.kind === sensor.kind && row.sensor === sensor.id),
    );
    if (raw !== '') rows.push({ agent: selected.id, kind: sensor.kind, sensor: sensor.id, limit: Number(raw) });
    setAlertDraft({ ...alertForm, overrides: rows });
  }
  async function saveAlertPolicy() {
    if (!alertForm) return;
    setBusy(true);
    setAlertError('');
    try {
      await api('/monitoring/temperatures/alerts', { method: 'PUT', body: JSON.stringify(alertForm) });
      alertPolicy.setData(alertForm);
      closeAlerts();
      void alertPolicy.refresh();
    } catch (e: any) {
      setAlertError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function replaceTrust() {
    if (
      !selected ||
      !ssh.data ||
      ssh.data.status !== 'changed' ||
      !trustApproved ||
      trustPin.trim() !== ssh.data.observed
    )
      return;
    setBusy(true);
    setError('');
    try {
      await api('/monitoring/temperatures/ssh-trust', {
        method: 'POST',
        body: JSON.stringify({
          node: selected.name,
          host: ssh.data.host,
          port: ssh.data.port,
          expected: ssh.data.expected,
          verifiedFingerprint: trustPin.trim(),
          confirm: true,
        }),
      });
      setTrustPin('');
      setTrustApproved(false);
      await ssh.refresh();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function toggle() {
    if (!report) return;
    setBusy(true);
    setError('');
    try {
      await api('/monitoring/temperatures', { method: 'PUT', body: JSON.stringify({ enabled: !report.enabled }) });
      await live.refresh();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  function download() {
    if (!report) return;
    const rows = report.series.flatMap(sensor =>
      sensor.points
        .filter(p => p.value !== null)
        .map(p => [
          reportCluster().id,
          selected?.name,
          sensor.kind,
          sensor.id,
          sensor.label,
          new Date(p.time).toISOString(),
          p.minimum,
          p.value,
          p.maximum,
        ]),
    );
    const csv = reportCsv([
      [
        'Cluster',
        'Host',
        'Type',
        'Sensor ID',
        'Sensor',
        'Interval start UTC',
        'Minimum ' + unit,
        'Average ' + unit,
        'Maximum ' + unit,
      ],
      ...rows,
    ]);
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = clusterReportFilename((power ? 'power-' : 'temperatures-') + period + '.csv');
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const pairedNode =
    selected && selected.paired !== false
      ? { id: selected.id, name: selected.name, hostname: selected.name, update: diagnostics.data?.update }
      : null;
  const refreshMonitoring = () => {
    void live.refresh();
    void diagnostics.refresh();
    void fallback.refresh();
  };
  return (
    <section aria-label={power ? 'Node power' : 'Temperature reports'} className="thermal-reports">
      {maintenance &&
        pairedNode &&
        role === 'owner' &&
        (maintenance === 'update' ? (
          <ConnectorUpdateDialog node={pairedNode} onClose={() => setMaintenance(null)} onUpdated={refreshMonitoring} />
        ) : (
          <ConnectionActionDialog
            node={pairedNode}
            target="node"
            targetName={pairedNode.name}
            action={maintenance}
            onClose={() => setMaintenance(null)}
            onChanged={refreshMonitoring}
          />
        ))}
      {setupNode && role === 'owner' && (
        <Modal open portal closeDisabled={pairingBusy} onClose={closePairing} title="Set up temperature collection">
          <div className="node-pairing ssh-pairing-popup">
            <AutomaticNodePairing
              node={setupNode}
              temperature
              recoveryId={recoveryId || undefined}
              onBusy={setPairingBusy}
              onComplete={() => {
                closePairing();
                setSystem('');
                setDrive('');
                void live.refresh();
              }}
            />
          </div>
        </Modal>
      )}
      {power && <h2>Node power</h2>}
      <div className="header-actions">
        <label>
          Proxmox node{' '}
          <select
            value={selected?.id || ''}
            onChange={e => {
              setHost(e.target.value);
              setPreviousAgent('');
              setRecoveryApproved(false);
              setTrustPin('');
              setTrustApproved(false);
              setSystem('');
              setDrive('');
              setPowerSensor('');
            }}
          >
            {!selected && <option value="">No Proxmox nodes</option>}
            {report?.hosts?.map(h => (
              <option key={h.id} value={h.id}>
                {h.name}
                {h.registeredOnly ? ' (retained history)' : ''}
              </option>
            ))}
          </select>
        </label>
        <label>
          Report period{' '}
          <select value={period} onChange={e => setPeriod(e.target.value)}>
            {ranges.map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        {!power && ['owner', 'admin'].includes(role || '') && (
          <label>
            <input
              type="checkbox"
              role="switch"
              checked={report?.enabled === true}
              disabled={!report || busy}
              onChange={toggle}
            />{' '}
            Collect temperatures
          </label>
        )}
        {!power && selected && (
          <button
            className="btn secondary"
            type="button"
            onClick={() => {
              setDiagnosticsOpen(v => !v);
              void diagnostics.refresh();
              void fallback.refresh();
              void live.refresh();
              if (diagnosticsOpen) void ssh.refresh();
            }}
          >
            Run hardware diagnostics
          </button>
        )}
        <button className="btn secondary" disabled={!report?.series?.length} onClick={download}>
          Export CSV
        </button>
      </div>
      {notice && <p role="status">{notice}</p>}
      {(live.error || error) && <p role="alert">{live.error || error}</p>}
      {report && !report.enabled && (
        <p>Temperature collection is off for this cluster. An administrator can enable it here.</p>
      )}
      {!power && diagnostics.data?.identity?.previous && (
        <p role="status">
          Hardware change observed: {diagnostics.data.identity.previous.manufacturer}{' '}
          {diagnostics.data.identity.previous.model} → {diagnostics.data.identity.current.manufacturer}{' '}
          {diagnostics.data.identity.current.model}. Existing connector and history retained.
        </p>
      )}
      {!power && diagnosticsOpen && (
        <Card>
          <h3>Hardware diagnostics</h3>
          {diagnostics.error && <p role="alert">{diagnostics.error}</p>}
          {diagnostics.data && (
            <>
              <p>
                {[
                  diagnostics.data.hardware?.manufacturer,
                  diagnostics.data.hardware?.model,
                  diagnostics.data.hardware?.cpu,
                ]
                  .filter(Boolean)
                  .join(' · ') || 'Hardware inventory requires an online updated connector.'}
              </p>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Check</th>
                      <th>Status</th>
                      <th>Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {diagnostics.data.checks.map(check => (
                      <tr key={check.key}>
                        <th scope="row">{check.key}</th>
                        <td>{check.status}</td>
                        <td>{check.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {fallback.data && (
                <p>
                  SMART snapshot: {fallback.data.readings.filter(d => d.latest !== null).length} of{' '}
                  {fallback.data.readings.length} drives reporting.
                </p>
              )}
              <p>
                Diagnostics are read-only. Existing connections are not removed. Use the existing connector update or
                recovery options in Settings if a pairing is already registered.
              </p>
            </>
          )}
          {role === 'owner' && !selected?.registeredOnly && (
            <>
              <h4>SSH host identity</h4>
              {ssh.loading && <p role="status">Checking SSH host key…</p>}
              {ssh.error && <p role="alert">{ssh.error}</p>}
              {ssh.data && (
                <>
                  <p>
                    {ssh.data.host}:{ssh.data.port} · {ssh.data.status}
                  </p>
                  <p>Observed: {ssh.data.observed || 'Not available'}</p>
                  {ssh.data.expected.map(pin => (
                    <p key={pin}>Trusted: {pin}</p>
                  ))}
                  {['changed', 'unverified'].includes(ssh.data.status) && (
                    <p role="alert">
                      Verify the fingerprint through a trusted console before authorising changes. No SSH trust records
                      were changed.
                    </p>
                  )}
                  {ssh.data.status === 'changed' && (
                    <div className="form-grid">
                      <label>
                        Fingerprint verified independently
                        <input
                          value={trustPin}
                          autoComplete="off"
                          onChange={e => {
                            setTrustPin(e.target.value);
                            setTrustApproved(false);
                          }}
                          placeholder="SHA256:…"
                        />
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          checked={trustApproved}
                          onChange={e => setTrustApproved(e.target.checked)}
                        />{' '}
                        Approve replacing SSH trust for this address. Saved credentials are retained but fresh
                        credentials are required.
                      </label>
                      <button
                        type="button"
                        className="btn secondary"
                        disabled={
                          busy ||
                          !trustApproved ||
                          !trustPin ||
                          trustPin.trim() !== ssh.data.observed ||
                          window.location.protocol !== 'https:'
                        }
                        onClick={replaceTrust}
                      >
                        Approve verified SSH identity
                      </button>
                    </div>
                  )}
                </>
              )}
            </>
          )}
          {pairedNode && !selected?.registeredOnly && role === 'owner' && (
            <div className="action-row">
              <button type="button" className="btn secondary" onClick={() => setMaintenance('connector-check')}>
                Check Connector
              </button>
              {!selected?.online && (
                <button type="button" className="btn secondary" onClick={() => setMaintenance('connector-start')}>
                  Start Connector
                </button>
              )}
              {diagnostics.data?.update?.available && (
                <button type="button" className="btn secondary" onClick={() => setMaintenance('update')}>
                  Update Connector
                </button>
              )}
              {diagnostics.data?.hardware?.cpuDriverAvailable &&
                diagnostics.data.hardware.cpuDriver &&
                !diagnostics.data.hardware.sensorDrivers?.includes(diagnostics.data.hardware.cpuDriver) && (
                  <button type="button" className="btn secondary" onClick={() => setMaintenance('sensor-drivers')}>
                    Enable CPU Temperature Sensor
                  </button>
                )}
              {diagnostics.data?.hardware?.tools?.smartctl === false && (
                <button type="button" className="btn secondary" onClick={() => setMaintenance('monitoring-tools')}>
                  Install Monitoring Tools
                </button>
              )}
            </div>
          )}
          {diagnostics.loading && <p role="status">Checking monitoring availability…</p>}
        </Card>
      )}
      {!power && role === 'owner' && diagnosticsOpen && (
        <Card>
          <h3>Measurement recovery backups</h3>
          <p>
            Restore merges missing samples without replacing existing measurements. Deletion removes only the selected
            backup.
          </p>
          {backups.error && <p role="alert">{backups.error}</p>}
          <label>
            Backup
            <select
              value={backupId}
              onChange={e => {
                setBackupId(e.target.value);
                setBackupApproved(false);
              }}
            >
              <option value="">Select backup</option>
              {(backups.data?.backups || []).map(b => (
                <option key={b.id} value={b.id}>
                  {new Date(b.createdAt).toLocaleString()} · {b.id} · {Math.ceil(b.bytes / 1024)} KiB
                </option>
              ))}
            </select>
          </label>
          {inspectedBackup.error && <p role="alert">{inspectedBackup.error}</p>}
          {inspectedBackup.data && (
            <p>
              Samples: {inspectedBackup.data.samples} · Connectors: {inspectedBackup.data.agents}
            </p>
          )}
          <details>
            <summary>Backup retention</summary>
            <p>Preview older backups and explicitly approve deletion. Recent backups are protected.</p>
            <div className="form-grid">
              <label>
                Retention days
                <input
                  type="number"
                  min="7"
                  max="3650"
                  value={retentionDays}
                  onChange={e => {
                    setRetentionDays(Number(e.target.value));
                    setRetentionApproved(false);
                  }}
                />
              </label>
              <label>
                Minimum backups to keep
                <input
                  type="number"
                  min="1"
                  max="100"
                  value={retentionKeep}
                  onChange={e => {
                    setRetentionKeep(Number(e.target.value));
                    setRetentionApproved(false);
                  }}
                />
              </label>
            </div>
            {retention.error && <p role="alert">{retention.error}</p>}
            {retention.data && retention.data.days === retentionDays && retention.data.keep === retentionKeep && (
              <>
                <p>Eligible backups: {retention.data.eligible.length}</p>
                {retention.data.eligible.map(row => (
                  <p key={row.id}>
                    {row.id} · {new Date(row.createdAt).toLocaleString()}
                  </p>
                ))}
                <label>
                  <input
                    type="checkbox"
                    checked={retentionApproved}
                    onChange={e => setRetentionApproved(e.target.checked)}
                  />{' '}
                  Approve deletion of listed backups
                </label>
                <button
                  type="button"
                  className="btn secondary"
                  disabled={
                    busy ||
                    !retentionApproved ||
                    !retention.data.eligible.length ||
                    window.location.protocol !== 'https:'
                  }
                  onClick={pruneBackups}
                >
                  Delete eligible backups
                </button>
              </>
            )}
          </details>
          {backupId && (
            <>
              <label>
                Action
                <select
                  value={backupAction}
                  onChange={e => {
                    setBackupAction(e.target.value as 'restore' | 'delete');
                    setBackupApproved(false);
                  }}
                >
                  <option value="restore">Restore missing samples</option>
                  <option value="delete">Delete backup</option>
                </select>
              </label>
              <label>
                <input type="checkbox" checked={backupApproved} onChange={e => setBackupApproved(e.target.checked)} />{' '}
                Approve selected backup action
              </label>
              <button
                type="button"
                className="btn secondary"
                disabled={busy || !backupApproved || !inspectedBackup.data || window.location.protocol !== 'https:'}
                onClick={manageBackup}
              >
                Apply
              </button>
            </>
          )}
        </Card>
      )}
      {selected?.paired === false && (
        <p role="status">
          Pair a connector on the physical Proxmox node to collect readings.{' '}
          {!power && role === 'owner' && !selected.pairingConflict ? (
            <button type="button" className="btn primary" onClick={() => setSetupNode(selected.name)}>
              Set up temperature collection
            </button>
          ) : (
            <Link to="/settings?tab=Connections">Manage Connections</Link>
          )}
        </p>
      )}
      {!power &&
        role === 'owner' &&
        selected?.paired === false &&
        !selected.pairingConflict &&
        oldConnectors.length > 0 && (
          <Card>
            <h3>Recover a renamed node</h3>
            <p>Select the previous offline connector only if this is its verified replacement.</p>
            <label>
              Previous connector
              <select value={previousAgent} onChange={e => setPreviousAgent(e.target.value)}>
                <option value="">Select connector</option>
                {oldConnectors.map(h => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="btn secondary"
              disabled={!previousAgent}
              onClick={() => {
                setRecoveryId(previousAgent);
                setSetupNode(selected.name);
              }}
            >
              Recover existing connector
            </button>
          </Card>
        )}
      {!power && role === 'owner' && selected && (selected.recoveryPending || selected.recoveryExpired) && (
        <Card>
          <h3>Pending connector recovery</h3>
          <p>
            {selected.recoveryExpired ? 'Recovery credential expired.' : 'Recovery credential is awaiting a heartbeat.'}{' '}
            {selected.recoveryExpiresAt ? new Date(selected.recoveryExpiresAt).toLocaleString() : ''}
          </p>
          <label>
            <input type="checkbox" checked={recoveryApproved} onChange={e => setRecoveryApproved(e.target.checked)} />{' '}
            Approve cancellation of the pending recovery credential
          </label>
          <button
            type="button"
            className="btn secondary"
            disabled={busy || !recoveryApproved || window.location.protocol !== 'https:'}
            onClick={cancelRecovery}
          >
            Cancel recovery
          </button>
        </Card>
      )}
      {selected && selected.paired !== false && (!selected.online || selected.version < 11) && (
        <p role="status">
          {!selected.online
            ? 'Connector offline. Showing retained readings.'
            : 'Update this connector to collect temperatures.'}{' '}
          {!power && role === 'owner' && (
            <>
              <Link to="/settings?tab=Connections">Manage existing connector</Link>
              {!selected.online && !selected.registeredOnly && !selected.recoveryExpired && (
                <button
                  type="button"
                  className="btn secondary"
                  onClick={() => {
                    setRecoveryId(selected.id);
                    setSetupNode(selected.recoveryHostname || selected.name);
                  }}
                >
                  {selected.recoveryPending ? 'Resume pending recovery' : 'Recover missing connector'}
                </button>
              )}
            </>
          )}
        </p>
      )}
      {!power && role === 'owner' && onCloseAlerts && (
        <Modal open portal title="Temperature alerts" closeDisabled={busy} onClose={closeAlerts}>
          <div className="temperature-alert-editor">
            {(alertError || alertPolicy.error) && (
              <p role="alert" className="error">
                {alertError || alertPolicy.error}
              </p>
            )}
            {!alertForm && alertPolicy.loading && <p role="status">Loading readings…</p>}
            {alertForm && (
              <>
                <p className="muted">
                  Optional cluster-wide thresholds in Celsius. Check each device's manufacturer limits before enabling.
                  Missing or stale readings cannot resolve an alert.
                </p>
                <label className="alert-switch">
                  <input
                    type="checkbox"
                    checked={alertForm.enabled}
                    onChange={e => setAlertDraft({ ...alertForm, enabled: e.target.checked })}
                  />{' '}
                  Enable temperature alerts
                </label>
                <div className="temperature-limits">
                  <label>
                    System limit (°C)
                    <input
                      type="number"
                      min="40"
                      max="110"
                      step="1"
                      value={alertForm.system}
                      onChange={e => setAlertDraft({ ...alertForm, system: Number(e.target.value) })}
                    />
                  </label>
                  <label>
                    Drive limit (°C)
                    <input
                      type="number"
                      min="30"
                      max="90"
                      step="1"
                      value={alertForm.drive}
                      onChange={e => setAlertDraft({ ...alertForm, drive: Number(e.target.value) })}
                    />
                  </label>
                  {selected &&
                    selected.paired !== false &&
                    report?.sensors
                      .filter(s => s.kind !== 'power' && /^[a-f0-9]{64}$/.test(s.id))
                      .map(sensor => (
                        <label key={sensor.id}>
                          {sensor.label}
                          <input
                            aria-label={'Temperature threshold: ' + sensor.label}
                            type="number"
                            step="1"
                            min={sensor.kind === 'system' ? 40 : 30}
                            max={sensor.kind === 'system' ? 110 : 90}
                            placeholder="Use default"
                            value={
                              alertForm.overrides?.find(
                                row =>
                                  row.agent === selected.id && row.kind === sensor.kind && row.sensor === sensor.id,
                              )?.limit ?? ''
                            }
                            onChange={e => setOverride(sensor, e.target.value)}
                          />
                        </label>
                      ))}
                </div>
                <button
                  className="btn primary"
                  type="button"
                  disabled={
                    busy ||
                    !alertDraft ||
                    (alertForm.overrides || []).some(
                      row =>
                        !Number.isInteger(row.limit) ||
                        row.limit < (row.kind === 'system' ? 40 : 30) ||
                        row.limit > (row.kind === 'system' ? 110 : 90),
                    ) ||
                    !Number.isInteger(alertForm.system) ||
                    alertForm.system < 40 ||
                    alertForm.system > 110 ||
                    !Number.isInteger(alertForm.drive) ||
                    alertForm.drive < 30 ||
                    alertForm.drive > 90
                  }
                  onClick={saveAlertPolicy}
                >
                  Save alert settings
                </button>
              </>
            )}
          </div>
        </Modal>
      )}
      {!power && selected && (
        <div className="performance-charts thermal-summary">
          {(['system', 'drive'] as const).map(kind => {
            const fresh = (report?.sensors || []).filter(
              s =>
                s.kind === kind &&
                s.latest !== null &&
                report?.enabled &&
                selected.online &&
                !selected.registeredOnly &&
                Math.abs(Date.now() - s.lastSeen) <= 180000,
            );
            const snapshots =
              kind === 'drive'
                ? (fallback.data?.readings || []).filter(
                    s => s.latest !== null && s.lastSeen !== null && Date.now() - s.lastSeen <= 180000,
                  )
                : [];
            const values = fresh.length ? fresh : snapshots;
            return (
              <Card key={kind}>
                <h3>{kind === 'system' ? 'Hottest system sensor' : 'Hottest drive'}</h3>
                <strong>{values.length ? display(Math.max(...values.map(s => s.latest!))) : 'Not reported'}</strong>
                <p>
                  {values.length} {kind === 'system' ? 'System sensors reporting' : 'Drives reporting temperatures'}
                </p>
                <small>
                  {fresh.length ? 'Connector readings' : snapshots.length ? 'Proxmox SMART snapshot' : 'Not reported'}
                </small>
              </Card>
            );
          })}
        </div>
      )}
      <div className="performance-charts">
        {(power ? (['power'] as const) : (['system', 'drive'] as const)).map(kind => {
          const series = report?.series?.find(s => s.kind === kind);
          const readings = report?.sensors?.filter(s => s.kind === kind) || [];
          const selectSensor = kind === 'power' ? setPowerSensor : kind === 'system' ? setSystem : setDrive;
          return (
            <Card key={kind}>
              <h3>
                {kind === 'power'
                  ? 'Measured power by sensor'
                  : kind === 'system'
                    ? 'System temperature'
                    : 'Drive temperature'}
              </h3>
              {kind === 'drive' &&
                selected &&
                (report?.driveSnapshotRequired ??
                  (selected.paired === false || !selected.online || selected.version < 11)) &&
                report?.enabled && (
                  <>
                    {fallback.data?.readings.length ? (
                      <div className="table-wrap thermal-readings">
                        <table aria-label="Drive temperatures">
                          <thead>
                            <tr>
                              <th scope="col">Drive</th>
                              <th scope="col">Latest reading</th>
                              <th scope="col">Last updated</th>
                            </tr>
                          </thead>
                          <tbody>
                            {fallback.data.readings.map(reading => (
                              <tr key={reading.id}>
                                <th scope="row">{reading.label}</th>
                                <td>{display(reading.latest)}</td>
                                <td>{reading.lastSeen === null ? '—' : new Date(reading.lastSeen).toLocaleString()}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : null}
                    <p className="muted">
                      {fallback.loading
                        ? 'Loading readings…'
                        : fallback.error
                          ? 'Proxmox SMART readings are unavailable.'
                          : 'Proxmox SMART snapshot. An online compatible connector is required for history.'}
                    </p>
                  </>
                )}
              {!power && readings.length > 0 && (
                <div className="table-wrap thermal-readings">
                  <table aria-label={kind === 'drive' ? 'Drive temperatures' : 'System temperatures'}>
                    <thead>
                      <tr>
                        <th scope="col">Sensor</th>
                        <th scope="col">Latest reading</th>
                        <th scope="col">Last updated</th>
                      </tr>
                    </thead>
                    <tbody>
                      {readings.map(reading => (
                        <tr key={reading.id}>
                          <th scope="row">
                            <button
                              className="btn secondary"
                              type="button"
                              aria-pressed={series?.id === reading.id}
                              onClick={() => selectSensor(reading.id)}
                            >
                              {reading.label}
                            </button>
                          </th>
                          <td>
                            {display(reading.latest)}
                            {!report?.enabled ||
                            !selected?.online ||
                            selected.registeredOnly ||
                            Date.now() - reading.lastSeen > 180000
                              ? ' (stale)'
                              : ''}
                          </td>
                          <td>
                            {Number.isFinite(reading.lastSeen) ? new Date(reading.lastSeen).toLocaleString() : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {series ? (
                <>
                  <label>
                    Sensor{' '}
                    <select value={series.id} onChange={e => selectSensor(e.target.value)}>
                      {report?.sensors
                        ?.filter(s => s.kind === kind)
                        .map(s => (
                          <option key={s.id} value={s.id}>
                            {s.label}
                          </option>
                        ))}
                    </select>
                  </label>
                  <p>
                    Last {display(series.latest)} · Min {display(series.minimum)} · Max {display(series.maximum)}
                  </p>
                  <ResponsiveContainer width="100%" height={220}>
                    <AreaChart data={series.points}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis
                        dataKey="time"
                        type="number"
                        domain={['dataMin', 'dataMax']}
                        tickFormatter={t =>
                          period === 'day'
                            ? new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                            : new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' })
                        }
                      />
                      <YAxis unit={unit} width={42} />
                      <Tooltip
                        labelFormatter={v => new Date(Number(v)).toLocaleString()}
                        formatter={(v: any) => display(Number(v))}
                      />
                      <Area
                        name="Average"
                        dataKey="value"
                        stroke={kind === 'system' ? 'var(--material-blue)' : 'var(--material-purple)'}
                        fill={kind === 'system' ? 'var(--material-blue)' : 'var(--material-purple)'}
                        fillOpacity={0.13}
                        strokeWidth={2}
                        dot={p =>
                          p.value == null ? (
                            <g key={p.index} />
                          ) : (
                            <circle key={p.index} cx={p.cx} cy={p.cy} r={2} fill="currentColor" />
                          )
                        }
                        connectNulls={false}
                        isAnimationActive={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                  <small>Last reading {new Date(series.lastSeen).toLocaleString()}</small>
                </>
              ) : !power && selected?.paired === false ? (
                kind === 'system' ? (
                  <p>System readings need a connector on the physical node.</p>
                ) : null
              ) : (
                <p>
                  {live.loading
                    ? 'Loading readings…'
                    : power
                      ? 'No power readings for this period. Update the node connector and check that the node exposes a Linux hardware power sensor.'
                      : 'No temperature readings for this period. Check collection and sensor support on the selected node.'}
                </p>
              )}
            </Card>
          );
        })}
      </div>
    </section>
  );
}
