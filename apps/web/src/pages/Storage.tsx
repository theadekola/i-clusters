import { PageFilter } from '../components/WorkspaceSearch';
import { chartColors as colors } from '../chart-colors';
import { Navigate } from 'react-router-dom';
import { tabKeys } from '../components/UI';
import { isActionCancelled } from '../action-cancellation';
import RefreshButton from '../components/RefreshButton';
import { cardValue } from '../components/ReportLoading';
import DistributionSummary from '../components/DistributionSummary';
import ReportLoading from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import StorageConfiguration from './StorageConfiguration';
import { storageTabs } from '../storage-navigation';
import { storageStatus, storageLocation, storageUses, storageAssignment } from '../storage-location';
import PageIcon from '../components/PageIcon';
import { InspectableRow, TableAction, SelectionBody } from '../components/TableActions';
import StorageRegistration from '../components/StorageRegistration';

import StorageSnapshots from './StorageSnapshots';
import StorageShares from './StorageShares';

import StorageDatasets from './StorageDatasets';
import StorageDisks from './StorageDisks';
import { useState, useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Play,
  Pause,
  RefreshCw as ScrubIcon,
  Database,
  HardDrive,
  Folder,
  Camera,
  Activity,
  RefreshCw,
  Plus,
  Shield,
  Search,
  AlertTriangle,
  CheckCircle,
  Eye,
  Layers,
  ListChecks,
} from 'lucide-react';
import { useApi, useResourceRefresh } from '../hooks';
import { confirmedApi } from '../api';
import { Card, Badge, Modal } from '../components/UI';
const bytes = (n: any) =>
  typeof n !== 'number' || !Number.isFinite(n)
    ? 'Unavailable'
    : n >= 1024 ** 4
      ? `${(n / 1024 ** 4).toFixed(1)} TiB`
      : n >= 1024 ** 3
        ? `${(n / 1024 ** 3).toFixed(1)} GiB`
        : `${(n / 1024 ** 2).toFixed(1)} MiB`;
const enc = encodeURIComponent;
const online = (r: any) => ['online', 'ONLINE'].includes(r.status);
export default function Storage() {
  const [rowsPerPage, setRowsPerPage] = useState(8);
  const reports = useResourceRefresh(['/storage', '/proxmox/storage', '/proxmox/tasks']);
  const live = useApi<any>('/storage?view=pools', null),
    session = useApi<any>('/auth/me', null),
    tasks = useApi<any>('/proxmox/tasks?hours=24', { tasks: [] });
  const d = live.data,
    pools = (d?.pools || []).filter((pool: any) => pool.applicable !== false && pool.status !== 'not-assigned'),
    summary = d?.summary || {},
    admin = ['owner', 'admin'].includes(session.data?.user?.role),
    operator = admin || session.data?.user?.role === 'operator';
  const [provider, setProvider] = useState('all'),
    [availability, setAvailability] = useState('all');
  const [search, setSearch] = useState(''),
    [type, setType] = useState('all'),
    [node, setNode] = useState('all'),
    [selected, setSelected] = useState(''),
    [page, setPage] = useState(0),
    [modal, setModal] = useState(''),
    [inspecting, setInspecting] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const [params, setParams] = useSearchParams(),
    tabs = storageTabs,
    tab = tabs.includes(params.get('tab') || '') ? params.get('tab')! : 'Storage Pools';
  useEffect(() => {
    setSearch('');
    setType('all');
    setNode('all');
    setProvider('all');
    setAvailability('all');
    setPage(0);
    setInspecting(false);
    setModal('');
  }, [tab]);
  const key = undefined,
    rows = pools;
  const filtered = rows.filter(
    (r: any) =>
      (provider === 'all' || r.provider === provider) &&
      (availability === 'all' ||
        (availability === 'online'
          ? online(r)
          : availability === 'not-assigned'
            ? r.applicable === false || r.status === 'not-assigned'
            : !online(r) && r.applicable !== false && r.status !== 'not-assigned')) &&
      (type === 'all' || r.type === type) &&
      (node === 'all' || r.node === node) &&
      `${r.name} ${r.node || ''} ${r.provider || ''} ${r.model || ''} ${storageLocation(r)} ${storageUses(r)} ${storageAssignment(r)}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const count = Math.max(1, Math.ceil(filtered.length / rowsPerPage)),
    actual = Math.min(page, count - 1),
    shown = filtered.slice(actual * rowsPerPage, actual * rowsPerPage + rowsPerPage),
    current =
      (tab === 'Storage Pools' ? filtered : pools).find((r: any) => `${r.provider}:${r.id}` === selected) ||
      (tab === 'Storage Pools' ? filtered : pools).find((r: any) => r.provider === 'proxmox' && online(r)) ||
      (tab === 'Storage Pools' ? filtered : pools)[0];
  const inspected = pools.find((pool: any) => `${pool.provider}:${pool.id}` === selected);
  useEffect(() => {
    if (inspecting && !inspected) setInspecting(false);
  }, [inspecting, selected, !!inspected]);
  const change = (value: string) => {
    const next = new URLSearchParams(params);
    next.set('tab', tabs.includes(value) ? value : 'Storage Pools');
    setParams(next);
    setSearch('');
    setType('all');
    setNode('all');
    setProvider('all');
    setAvailability('all');
    setPage(0);
  };
  const execute = async (path: string, method = 'POST', body: any = {}) => {
    setBusy(true);
    setError('');
    try {
      const r = await confirmedApi(path, { method, body: JSON.stringify(body) });
      setMessage(r.message || 'Operation completed.');
      await live.refresh();
      return r;
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
      return null;
    } finally {
      setBusy(false);
    }
  };
  const submit = async (e: any) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.currentTarget));
    const path = modal === 'Create Dataset' ? '/truenas/dataset' : '/truenas/snapshot';
    if (await execute(path, 'POST', body)) setModal('');
  };
  const storageTasks = (tasks.error ? [] : tasks.data.tasks || [])
    .filter((t: any) => /vzdump|restore|snapshot|prune|imgcopy|move_volume/i.test(t.type || ''))
    .slice(0, 5);
  const truenas =
    d?.services?.find((s: any) => s.provider === 'truenas') &&
    ['reachable', 'partial'].includes(d.services.find((s: any) => s.provider === 'truenas')?.status);
  if (tab === 'Configuration')
    return (
      <StorageConfiguration
        onTab={change}
        admin={admin}
        onChanged={() => {
          void live.refresh();
        }}
      />
    );
  if (tab === 'Datasets / Volumes') return <StorageDatasets onTab={change} />;
  if (params.get('tab') === 'Performance')
    return (
      <Navigate
        replace
        to={'/monitoring?' + new URLSearchParams({ ...Object.fromEntries(params), tab: 'Performance Reports' })}
      />
    );
  if (tab === 'Shares') return <StorageShares onTab={change} />;

  if (tab === 'Snapshots') return <StorageSnapshots onTab={change} />;
  if (tab === 'Disks') return <StorageDisks onTab={change} />;
  return (
    <section className="storage-overview">
      <div className="page-header">
        <div>
          <h1>
            <PageIcon name="storage" className="page-title-icon" />
            Storage Overview
          </h1>
          <p className="muted">Monitor and manage storage across your connected hosts.</p>
        </div>
        <div className="header-actions">
          <Link className="btn secondary" to="/settings?tab=Connections&setup=truenas">
            Connect TrueNAS
          </Link>
          <RefreshButton
            className="btn secondary"
            aria-busy={live.loading || reports.refreshing}
            disabled={live.loading || reports.refreshing}
            onClick={reports.refresh}
          >
            <RefreshCw size={14} />
            Refresh
          </RefreshButton>
          {admin && (
            <button className="btn primary" onClick={() => setModal('Add Storage')}>
              <Plus size={14} />
              Add Storage
            </button>
          )}
        </div>
      </div>
      {(error || live.error) && (
        <p className="error" role="alert">
          {error || live.error}
        </p>
      )}
      {message && (
        <p className="storage-feedback" role="status">
          {message}
          <button className="btn ghost small" onClick={() => setMessage('')}>
            Dismiss
          </button>
        </p>
      )}

      <div className="storage-overview-stats metric-grid">
        {[
          [Database, 'Storage Pools', d ? summary.pools : '--', `${summary.online || 0} online pools`],
          [
            Activity,
            'Measured Capacity',
            bytes(summary.capacity ?? (summary.measured > 0 ? summary.measuredCapacity : null)),
            summary.complete === false
              ? 'Partial measured online pools; shared capacity counted once'
              : 'Online pools; shared capacity counted once',
          ],
          [
            HardDrive,
            'Used Capacity',
            bytes(summary.used ?? summary.measuredUsed),
            summary.capacity
              ? `${Math.round((summary.used / summary.capacity) * 100)}% of measured capacity`
              : summary.measured > 0
                ? 'Available measured pools; coverage incomplete'
                : 'Measurements unavailable',
          ],
          [
            Folder,
            'Available Capacity',
            bytes(summary.available ?? summary.measuredAvailable),
            'Provider-reported free space',
          ],
          [Camera, 'Snapshots', d ? (d.snapshots || []).length : '--', 'Reported by TrueNAS'],
          [Shield, 'Active Alerts', d ? (d.alerts || []).length : '--', 'Connected storage providers'],
        ].map(([Icon, label, value, sub]: any) => (
          <Card key={label}>
            <div>
              <small className="muted">{label}</small>
              <strong>{cardValue(value, live)}</strong>
              <small className="muted">{sub}</small>
            </div>
            <span>
              <Icon size={24} />
            </span>
          </Card>
        ))}
      </div>

      {summary.coverage?.complete === false && (
        <p role="status" className="muted">
          Showing measured storage from available hosts. Full inventory coverage is incomplete.
          {summary.coverage.missingNodes?.length
            ? ` Missing nodes: ${summary.coverage.missingNodes.join(', ')}.`
            : null}
        </p>
      )}
      <div className="tabs" role="tablist" onKeyDown={tabKeys}>
        {storageTabs.map(t => (
          <button
            key={t}
            role="tab"
            tabIndex={tab === t ? 0 : -1}
            aria-selected={tab === t}
            className={tab === t ? 'active' : ''}
            onClick={() => change(t)}
          >
            {t}
          </button>
        ))}
      </div>
      <div className="storage-overview-grid storage-pools-full-width">
        <div className="storage-overview-main">
          <Card className="storage-pool-table">
            <div className="storage-overview-toolbar storage-pools-toolbar">
              <h3>{tab}</h3>
              <PageFilter
                apply={value => {
                  setSearch(value);
                  setPage(0);
                }}
              >
                <label>
                  <Search size={14} />
                  <input
                    aria-label="Search storage resources"
                    placeholder="Search storage..."
                    value={search}
                    onChange={e => {
                      setSearch(e.target.value);
                      setPage(0);
                    }}
                  />
                </label>
              </PageFilter>
              <select
                aria-label="Storage type"
                value={type}
                onChange={e => {
                  setType(e.target.value);
                  setPage(0);
                }}
              >
                <option value="all">All Types</option>
                {[...new Set(rows.map((r: any) => r.type).filter(Boolean))].map((v: any) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
              {tab === 'Storage Pools' && (
                <select
                  aria-label="Storage node"
                  value={node}
                  onChange={e => {
                    setNode(e.target.value);
                    setPage(0);
                  }}
                >
                  <option value="all">All Nodes</option>
                  {[...new Set(pools.map((r: any) => r.node).filter(Boolean))].map((v: any) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              )}
              <select
                aria-label="Storage provider"
                value={provider}
                onChange={e => {
                  setProvider(e.target.value);
                  setPage(0);
                }}
              >
                <option value="all">All Providers</option>
                {[...new Set(rows.map((r: any) => r.provider).filter(Boolean))].map((id: any) => (
                  <option key={id}>{id}</option>
                ))}
              </select>
              <select
                aria-label="Storage availability"
                value={availability}
                onChange={e => {
                  setAvailability(e.target.value);
                  setPage(0);
                }}
              >
                <option value="all">All Availability</option>
                <option value="online">Available</option>
                <option value="attention">Needs Attention</option>
              </select>
              {admin && tab === 'Datasets / Volumes' && (
                <button className="btn primary small" disabled={!truenas} onClick={() => setModal('Create Dataset')}>
                  Create Dataset
                </button>
              )}
            </div>
            <div className="table-wrap">
              <table className="single-line-table">
                <thead>
                  <tr>
                    {(tab === 'Storage Pools'
                      ? [
                          'Name / Host',
                          'Type',
                          'Status',
                          'Location / Supported Uses',
                          'Capacity',
                          'Used',
                          'Available',
                          'Usage',
                          'Health',
                          'Actions',
                        ]
                      : tab === 'Disks'
                        ? ['Disk', 'Model', 'Serial', 'Size', 'Type']
                        : tab === 'Datasets / Volumes'
                          ? ['Dataset', 'Type', 'Used', 'Available', 'Mountpoint', 'Actions']
                          : tab === 'Snapshots'
                            ? ['Snapshot', 'Dataset', 'Created', 'Actions']
                            : ['Volume', 'Driver', 'Mountpoint']
                    ).map(c => (
                      <th key={c}>{c}</th>
                    ))}
                  </tr>
                </thead>
                <SelectionBody>
                  {shown.map((r: any) => (
                    <InspectableRow
                      onInspect={() => setSelected(`${r.provider}:${r.id}`)}
                      aria-label={`Inspect ${r.name} on ${r.node || r.provider}`}
                      key={`${r.provider || key}:${r.id || r.name}`}
                      className={selected === `${r.provider}:${r.id}` ? 'selected' : ''}
                    >
                      <td>
                        {tab === 'Storage Pools' ? (
                          <span className="resource-identity storage-resource-name">
                            <Database size={15} />
                            {r.name}
                          </span>
                        ) : (
                          <b>{r.name}</b>
                        )}
                        {tab === 'Storage Pools' && (
                          <small className="docker-image">
                            {r.provider} {r.node ? `/ ${r.node}` : ''}
                            {r.shared ? ' / Shared' : ''}
                            <br />
                            Assigned: {storageAssignment(r)}
                          </small>
                        )}
                      </td>
                      {tab === 'Storage Pools' ? (
                        <>
                          <td>{r.type}</td>
                          <td>
                            <Badge tone={online(r) ? 'green' : r.status === 'offline' ? 'red' : 'gray'}>
                              {storageStatus(r)}
                            </Badge>
                            {r.availabilityReason && (
                              <small className="storage-availability-detail">{r.availabilityReason}</small>
                            )}
                          </td>
                          <td>
                            <span className="storage-resource-location">{storageLocation(r)}</span>
                            <small className="storage-availability-detail">Supports: {storageUses(r)}</small>
                          </td>
                          <td>{bytes(r.applicable !== false && r.capacity > 0 ? r.capacity : null)}</td>
                          <td>{bytes(online(r) ? r.used : null)}</td>
                          <td>{bytes(online(r) ? r.available : null)}</td>
                          <td>
                            <Usage value={online(r) ? r.usage : null} />
                          </td>
                          <td>
                            <span className={online(r) && r.usage < 80 ? 'pool-health good' : 'pool-health warning'}>
                              {online(r) && r.usage != null ? (
                                r.usage >= 80 ? (
                                  <>
                                    <AlertTriangle size={12} />
                                    Warning
                                  </>
                                ) : (
                                  <>
                                    <CheckCircle size={12} />
                                    Available
                                  </>
                                )
                              ) : (
                                'Not measured'
                              )}
                            </span>
                          </td>
                          <td>
                            <div className="table-actions">
                              <TableAction
                                label={`Inspect ${r.name} on ${r.node || r.provider}`}
                                onClick={() => {
                                  setSelected(`${r.provider}:${r.id}`);
                                  setInspecting(true);
                                }}
                              >
                                <Eye size={16} />
                              </TableAction>
                              {admin &&
                                r.applicable !== false &&
                                r.status !== 'not-assigned' &&
                                (r.provider === 'proxmox' ? (
                                  <TableAction
                                    label={`${r.status === 'disabled' ? 'Enable' : 'Disable'} ${r.name} on ${r.node} (all assigned nodes)`}
                                    disabled={busy || r.scopeVerified === false}
                                    onClick={() =>
                                      execute(`/proxmox/storage/${enc(r.name)}/enabled`, 'PUT', {
                                        enabled: r.status === 'disabled',
                                      })
                                    }
                                  >
                                    {r.status === 'disabled' ? <Play size={16} /> : <Pause size={16} />}
                                  </TableAction>
                                ) : (
                                  <TableAction
                                    label={`Scrub ${r.name}`}
                                    disabled={busy}
                                    onClick={() => execute(`/truenas/pool/${enc(r.id)}/scrub`)}
                                  >
                                    <ScrubIcon size={16} />
                                  </TableAction>
                                ))}
                            </div>
                          </td>
                        </>
                      ) : tab === 'Disks' ? (
                        <>
                          <td>{r.model || 'Not reported'}</td>
                          <td>{r.serial || 'Not reported'}</td>
                          <td>{bytes(r.size == null ? null : Number(r.size))}</td>
                          <td>{r.type || 'Not reported'}</td>
                        </>
                      ) : tab === 'Datasets / Volumes' ? (
                        <>
                          <td>{r.type}</td>
                          <td>{bytes(r.used)}</td>
                          <td>{bytes(r.available)}</td>
                          <td>{r.mountpoint || 'Not reported'}</td>
                          <td>
                            {operator && (
                              <button
                                className="btn secondary small"
                                onClick={() => {
                                  setSelected(r.name);
                                  setModal('Create Snapshot');
                                }}
                              >
                                Snapshot
                              </button>
                            )}
                          </td>
                        </>
                      ) : tab === 'Snapshots' ? (
                        <>
                          <td>{r.dataset}</td>
                          <td>{r.created || 'Not reported'}</td>
                          <td>
                            <div className="table-actions">
                              {admin && (
                                <>
                                  <button
                                    className="btn secondary small"
                                    aria-busy={busy}
                                    disabled={busy}
                                    onClick={() => execute(`/truenas/snapshot/${enc(r.id)}/rollback`)}
                                  >
                                    Rollback
                                  </button>
                                  <button
                                    className="btn danger small"
                                    aria-busy={busy}
                                    disabled={busy}
                                    onClick={() => execute(`/truenas/snapshot/${enc(r.id)}`, 'DELETE')}
                                  >
                                    Delete
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </>
                      ) : (
                        <>
                          <td>{r.driver}</td>
                          <td>{r.mountpoint}</td>
                        </>
                      )}
                    </InspectableRow>
                  ))}
                </SelectionBody>
              </table>
            </div>
            {!shown.length && (
              <p className="muted">
                {live.loading ? <ReportLoading /> : 'No matching resources reported by connected providers.'}
              </p>
            )}
            <Pagination
              className="storage-overview-pagination"
              label="Storage entries"
              total={filtered.length}
              page={actual}
              pageSize={rowsPerPage}
              onPageChange={setPage}
              onPageSizeChange={setRowsPerPage}
            />
          </Card>
        </div>
      </div>
      <div className="storage-overview-bottom">
        {current?.provider === 'proxmox' && online(current) ? (
          <PoolDetails pool={current} />
        ) : (
          <Card>
            <h3>Pool Details</h3>
            <p className="muted">{current ? `${current.name}: ${current.status}` : 'Select a pool to inspect it.'}</p>
          </Card>
        )}
        <Card>
          <h3>Highest Space Usage</h3>
          {[...pools]
            .filter(r => r.applicable !== false && online(r) && r.used > 0)
            .sort((a, b) => b.used - a.used)
            .slice(0, 5)
            .map((r: any) => (
              <button
                className="storage-top"
                key={`${r.provider}:${r.id}`}
                onClick={() => setSelected(`${r.provider}:${r.id}`)}
              >
                <span>
                  {r.name}
                  <small className="docker-image">{r.node || r.provider}</small>
                </span>
                <Usage value={r.usage} />
                <b>{bytes(r.used)}</b>
              </button>
            ))}
          {!pools.some((r: any) => r.applicable !== false && online(r) && r.used > 0) && (
            <p className="muted">No usage measurements reported.</p>
          )}
        </Card>
        <Card>
          <div className="widget-title">
            <h3>Recent Storage Tasks</h3>
            <Link to="/proxmox?tab=Tasks%20%26%20Logs">View All</Link>
          </div>
          {storageTasks.map((t: any) => (
            <div className="storage-task-item" key={t.upid}>
              <b>
                {t.type} {t.id || ''}
              </b>
              <small>
                {t.node} / {new Date(t.starttime * 1000).toLocaleString()}
              </small>
              <Badge tone={t.status === 'OK' ? 'green' : t.status === 'RUNNING' ? 'blue' : 'gray'}>
                {t.status === 'OK' ? 'Completed' : t.status === 'RUNNING' ? 'Running' : t.status ? 'Failed' : 'Unknown'}
              </Badge>
              {t.status && !['OK', 'RUNNING'].includes(t.status) && (
                <small className="storage-task-error">{t.status}</small>
              )}
            </div>
          ))}
          {!storageTasks.length && (
            <p className="muted">{tasks.error || 'No storage tasks reported in the last 24 hours.'}</p>
          )}
          {d?.jobs
            ?.filter((j: any) => /pool|snapshot|disk/i.test(j.method || ''))
            .slice(0, 3)
            .map((j: any) => (
              <div className="storage-task-item" key={j.id}>
                <b>{j.method}</b>
                <Badge tone="gray">{j.state}</Badge>
              </div>
            ))}
        </Card>
      </div>
      {!!d?.errors?.length && (
        <details>
          <summary>Unavailable storage readings</summary>
          {d.errors.map((e: string) => (
            <p key={e}>{e}</p>
          ))}
        </details>
      )}
      <p className="muted">
        Enable and Disable change a Proxmox storage ID across all its assigned nodes. They do not mount disks or make a
        TrueNAS-owned disk local to Proxmox.
      </p>
      <small className="muted">
        Last measurement: {d?.sampledAt ? new Date(d.sampledAt).toLocaleString() : 'Not available'}. Pool usage does not
        establish backup coverage.
      </small>
      <Modal open={inspecting && !!inspected} title="Inspect Pool" onClose={() => setInspecting(false)}>
        {inspected && (
          <div className="storage-pool-inspection">
            <Card className="storage-distribution">
              <h3>Capacity Distribution</h3>
              <DistributionSummary
                items={(summary.distribution || []).map((r: any, i: number) => ({
                  id: r.key,
                  name: r.name,
                  detail: r.node || r.provider,
                  value: r.capacity,
                  color: colors[i % colors.length],
                  onClick: () => setSelected(r.key),
                }))}
                total={bytes(summary.complete === false ? summary.measuredCapacity : summary.capacity)}
                label={summary.complete === false ? 'Partial capacity' : 'Total capacity'}
                format={bytes}
                footer="Measured online pools only. Shared Proxmox pools counted once."
              />
            </Card>
            <div className="storage-inspected-pool">
              <h3>{inspected.name}</h3>
              <dl className="task-details">
                {Object.entries({
                  Host: inspected.node || inspected.provider,
                  Type: inspected.type,
                  Status: storageStatus(inspected),
                  'Assigned nodes': storageAssignment(inspected),
                  Location: storageLocation(inspected),
                  'Supported uses': storageUses(inspected),
                  Availability: inspected.availabilityReason || 'See provider status',
                  Capacity: bytes(inspected.capacity),
                  Used: bytes(inspected.used),
                  Available: bytes(inspected.available),
                }).map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{String(v ?? 'Not reported')}</dd>
                  </div>
                ))}
              </dl>
              {!(inspected.provider === 'proxmox' && online(inspected)) && (
                <p className="muted">Live history and contents are unavailable for this pool.</p>
              )}
            </div>
          </div>
        )}
      </Modal>
      <Modal open={modal === 'Add Storage'} title="Add Storage" onClose={() => !busy && setModal('')}>
        <StorageRegistration
          onBusy={setBusy}
          onSaved={() => {
            setModal('');
            setMessage('Storage registered.');
            void live.refresh();
          }}
        />
      </Modal>
      <Modal open={!!modal && modal !== 'Add Storage'} title={modal} onClose={() => !busy && setModal('')}>
        <form className="form-grid" onSubmit={submit}>
          <>
            <label>
              {modal === 'Create Dataset' ? 'Dataset path' : 'Snapshot name'}
              <input name="name" required placeholder={modal === 'Create Dataset' ? 'pool/dataset' : 'snapshot-name'} />
            </label>
            {modal === 'Create Snapshot' && (
              <label>
                Dataset
                <input name="dataset" value={selected} readOnly />
              </label>
            )}
          </>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button className="btn primary" aria-busy={busy} disabled={busy}>
            {busy ? 'Working...' : 'Submit'}
          </button>
        </form>
      </Modal>
    </section>
  );
}
function Usage({ value }: { value: any }) {
  return (
    <div className="storage-usage">
      <span>{value == null ? 'Unavailable' : `${Math.round(value)}%`}</span>
      <i>
        <b
          style={{
            width: `${Math.max(0, Math.min(100, value || 0))}%`,
            background: value >= 80 ? '#ffab38' : '#51c878',
          }}
        />
      </i>
    </div>
  );
}
function PoolDetails({ pool }: { pool: any }) {
  const detail = useApi<any>(`/proxmox/storage/${enc(pool.node)}/${enc(pool.name)}?timeframe=day`, null);
  return (
    <Card>
      <div className="widget-title">
        <h3>Pool Details</h3>
        <Link
          to={
            '/monitoring?' +
            new URLSearchParams({ tab: 'Performance Reports', source: 'node:' + pool.node, pool: pool.name })
          }
        >
          Usage history
        </Link>
      </div>
      <details>
        <summary>Stored Content ({detail.data?.content?.length || 0})</summary>
        {(detail.data?.content || []).slice(0, 20).map((r: any) => (
          <p key={r.volid}>
            {r.volid} / {bytes(r.size)}
          </p>
        ))}
      </details>
      {detail.error && (
        <p role="alert" className="error">
          {detail.error}
        </p>
      )}
      {detail.data?.errors?.map((e: string) => (
        <small className="docker-image" key={e}>
          {e}
        </small>
      ))}
      <small className="muted">Enable/disable changes a Proxmox storage ID across its configured nodes.</small>
    </Card>
  );
}
