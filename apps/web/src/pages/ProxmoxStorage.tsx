import { PageFilter } from '../components/WorkspaceSearch';
import { chartColors as colors } from '../chart-colors';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import { isActionCancelled } from '../action-cancellation';
import ProxmoxSectionHeader from '../components/ProxmoxSectionHeader';
import PageIcon from '../components/PageIcon';
import RefreshButton from '../components/RefreshButton';
import DistributionSummary from '../components/DistributionSummary';
import ReportLoading from '../components/ReportLoading';
import { storageStatus, storageLocation, storageUses, storageAssignment } from '../storage-location';
import StorageRegistration from '../components/StorageRegistration';
import { storageCapacity, storageDistribution } from '../storage-presentation';
import { distinctStorage, inventoryComplete } from '../proxmox-state';
import { useEffect, useMemo, useState } from 'react';
import {
  Database,
  HardDrive,
  Folder,
  Search,
  RefreshCw,
  Plus,
  ShieldCheck,
  ExternalLink,
  Network,
  Layers,
  Server,
  CheckCircle2,
  AlertTriangle,
  Eye,
} from 'lucide-react';
import { Tooltip, ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';
import { useApi } from '../hooks';
import { confirmedApi } from '../api';
import { Card, Badge, Modal } from '../components/UI';
const bytes = (v: any) =>
  v == null
    ? 'Unavailable'
    : `${(v / (v >= 1024 ** 4 ? 1024 ** 4 : 1024 ** 3)).toFixed(1)} ${v >= 1024 ** 4 ? 'TiB' : 'GiB'}`;
const total = (rows: any[], key: string) =>
  rows.length && rows.every(r => typeof r[key] === 'number') ? rows.reduce((n, r) => n + r[key], 0) : null;
// Shared storage has one cluster capacity; local stores remain distinct per node.
const distinct = distinctStorage;
export default function ProxmoxStorage({
  navigation,
  role,
  clusterUrl,
}: {
  navigation?: import('react').ReactNode;
  role?: string;
  clusterUrl?: string;
}) {
  const live = useApi<any>('/proxmox/storage', null),
    rows = live.data?.resources || [],
    admin = ['admin', 'owner'].includes(role || '');
  const [search, setSearch] = useState(''),
    [node, setNode] = useState('all'),
    [type, setType] = useState('all'),
    [selected, setSelected] = useState(''),
    [modal, setModal] = useState(false),
    [addType, setAddType] = useState('dir'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const filtered = useMemo(
    () =>
      rows.filter(
        (r: any) =>
          (node === 'all' || r.node === node) &&
          (type === 'all' || r.type === type) &&
          `${r.name} ${r.node} ${r.type}`.toLowerCase().includes(search.toLowerCase()),
      ),
    [rows, node, type, search],
  );
  useEffect(() => {
    if (!filtered.some((r: any) => r.id === selected)) setSelected(filtered[0]?.id || '');
  }, [filtered, selected]);
  const current = filtered.find((r: any) => r.id === selected),
    unique = distinct(rows),
    local = unique.filter((r: any) => r.shared === false),
    shared = unique.filter((r: any) => r.shared === true);
  const capacity = storageCapacity(rows),
    distribution = storageDistribution(rows),
    nodeCount = live.data?.nodes?.length || new Set(rows.map((r: any) => r.node)).size;
  const selectStorage = (resource: any) => {
    setNode('all');
    setType('all');
    setSearch('');
    setSelected(resource.id);
  };
  const add = (kind: string) => {
    setAddType(kind);
    setError('');
    setModal(true);
  };
  const toggle = async () => {
    if (!current || current.applicable === false || current.scopeVerified === false) return;
    setBusy(true);
    setError('');
    try {
      await confirmedApi(`/proxmox/storage/${encodeURIComponent(current.name)}/enabled`, {
        method: 'PUT',
        body: JSON.stringify({ enabled: current.status === 'disabled' }),
      });
      setMessage('Storage configuration updated.');
      await live.refresh();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const offline = rows.filter((r: any) => r.status === 'offline').length,
    warnings = rows.filter((r: any) => r.usage >= 80).length,
    healthy = rows.filter((r: any) => r.status === 'online' && r.usage != null && r.usage < 80).length;
  return (
    <section className="vm-manager pve-storage">
      <ProxmoxSectionHeader
        title={
          <>
            <PageIcon name="storage" className="page-title-icon" />
            Storage
          </>
        }
        description="Manage storage resources and monitor capacity across your Proxmox cluster."
        actions={
          <>
            {!navigation && (
              <RefreshButton
                className="btn secondary"
                aria-busy={live.loading}
                disabled={live.loading}
                onClick={live.refresh}
              >
                <RefreshCw size={14} />
                Refresh
              </RefreshButton>
            )}
            {admin && (
              <button className="btn primary" onClick={() => add('dir')}>
                <Plus size={14} />
                Add Storage
              </button>
            )}
          </>
        }
      />
      {(live.error || error) && (
        <p role="alert" className="login-error">
          {error || live.error}
        </p>
      )}
      {message && (
        <p role="status" className="vm-message">
          {message}
        </p>
      )}
      <div className="vm-stats metric-grid">
        {[
          [Database, 'Total Storage', unique],
          [HardDrive, 'Local Storage', local],
          [Database, 'Shared Storage', shared],
        ].map(([Icon, label, list]: any) => {
          const summary = storageCapacity(list),
            known =
              !!live.data && !live.error && (summary.measured.length > 0 || inventoryComplete(live.data, live.error));
          return (
            <div className="vm-stat" key={label}>
              <Icon size={25} />
              <div>
                <small>{label}</small>
                <strong>{bytes(known ? summary.capacity : null)}</strong>
                <span>
                  {known ? bytes(summary.used) + ' used' : 'Readings unavailable'}
                  {label === 'Total Storage' ? ` / ${nodeCount} nodes` : ''}
                  {summary.partial || live.data?.errors?.length ? ' / known capacity' : ''}
                </span>
                <Usage
                  value={summary.capacity > 0 && summary.used != null ? (summary.used / summary.capacity) * 100 : null}
                />
              </div>
            </div>
          );
        })}
        <div className="vm-stat">
          <Folder size={25} />
          <div>
            <small>Storage Resources</small>
            <strong>{inventoryComplete(live.data, live.error) ? unique.length : 'Unknown'}</strong>
            <span>{rows.filter((r: any) => r.status === 'online').length} online node entries</span>
          </div>
        </div>
      </div>
      {navigation}
      <div className="storage-workspace">
        <div className="storage-main">
          <Card className="vm-list-card">
            <div className="widget-title">
              <div>
                <h3>Storage Resources</h3>
              </div>
            </div>
            <div className="vm-filters">
              <PageFilter apply={setSearch}>
                <label className="vm-search">
                  <Search size={14} />
                  <input
                    aria-label="Search storage"
                    placeholder="Search storage…"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                  />
                </label>
              </PageFilter>
              <select aria-label="Storage type" value={type} onChange={e => setType(e.target.value)}>
                <option value="all">All Types</option>
                {Array.from(new Set(rows.map((r: any) => r.type))).map((value: any) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
              <select aria-label="Storage node" value={node} onChange={e => setNode(e.target.value)}>
                <option value="all">All Nodes</option>
                {Array.from(new Set(rows.map((r: any) => r.node))).map((value: any) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </div>
            <div className="table-wrap">
              <table className="storage-table">
                <thead>
                  <tr>
                    {['Name', 'Type', 'Node', 'Total', 'Used', 'Available', 'Usage', 'Status'].map(label => (
                      <th key={label}>{label}</th>
                    ))}
                  </tr>
                </thead>
                <SelectionBody>
                  {filtered.map((r: any) => (
                    <InspectableRow
                      key={r.id}
                      className={selected === r.id ? 'selected' : ''}
                      onInspect={() => setSelected(r.id)}
                      aria-label={`Storage ${r.name || r.id}`}
                    >
                      <td>
                        <span className="pve-storage-name">
                          <HardDrive size={16} />
                          <b>{r.name}</b>
                        </span>
                        <small className="storage-availability-detail">
                          {storageLocation(r)} · Assigned: {storageAssignment(r)}
                          <br />
                          Supports: {storageUses(r)}
                        </small>
                        {r.shared === true && <small className="storage-shared">Shared</small>}
                      </td>
                      <td>{r.type}</td>
                      <td>{r.node}</td>
                      <td>{bytes(r.applicable === false ? null : r.capacity)}</td>
                      <td>{bytes(r.applicable === false ? null : r.used)}</td>
                      <td>{bytes(r.applicable === false ? null : r.available)}</td>
                      <td>
                        <Usage value={r.usage} />
                      </td>
                      <td>
                        <Badge tone={r.status === 'online' ? 'green' : r.status === 'offline' ? 'red' : 'gray'}>
                          {storageStatus(r)}
                        </Badge>
                        {r.availabilityReason && (
                          <small className="storage-availability-detail">{r.availabilityReason}</small>
                        )}
                      </td>
                    </InspectableRow>
                  ))}
                </SelectionBody>
              </table>
            </div>
            {!filtered.length && (
              <p className="vm-empty">
                {live.loading ? (
                  <ReportLoading />
                ) : live.error ? (
                  'Storage could not be loaded. Check the connection and token permissions.'
                ) : (
                  'No storage resources match these filters.'
                )}
              </p>
            )}
          </Card>
        </div>
        <div className="storage-side">
          <Card className="storage-distribution-card">
            <h3>Storage Distribution</h3>
            <DistributionSummary
              items={distribution.map((r: any, i: number) => ({
                id: r.id,
                title: `${r.node} / ${r.name}`,
                name: r.shared ? r.name : `${r.name} (${r.node})`,
                value: r.capacity,
                color: colors[i % colors.length],
                onClick: () => selectStorage(r),
              }))}
              total={bytes(capacity.capacity)}
              label="Total capacity"
              format={bytes}
              footer={`All ${nodeCount} reporting nodes. Shared storage counted once.${capacity.partial || live.data?.errors?.length ? ' Some capacities are unavailable.' : ''}`}
            />
          </Card>
          <Card className="storage-health-card">
            <h3>Storage Health</h3>
            <div className="storage-health-banner">
              {offline ? <AlertTriangle size={30} /> : <ShieldCheck size={30} />}
              <span>
                {live.loading && !live.data ? (
                  <ReportLoading />
                ) : live.error ? (
                  'Storage health unavailable.'
                ) : offline ? (
                  `${offline} storage entries are offline.`
                ) : (
                  'No offline storage reported.'
                )}
              </span>
            </div>
            <div className="storage-health">
              <span>
                <b>{live.data ? offline : '--'}</b>Offline
              </span>
              <span>
                <b>{live.data ? warnings : '--'}</b>High usage
              </span>
              <span>
                <b>{live.data ? healthy : '--'}</b>Healthy
              </span>
            </div>
            <small className="muted">Healthy: online with reported usage below 80%.</small>
            {!!live.data?.errors?.length && (
              <details>
                <summary>{live.data.errors.length} readings unavailable</summary>
                {live.data.errors.map((e: string) => (
                  <p key={e}>{e}</p>
                ))}
              </details>
            )}
          </Card>
          <Card className="storage-top-card">
            <h3>Top Storage Usage</h3>
            {[...unique]
              .filter((r: any) => r.usage != null && r.status === 'online')
              .sort((a: any, b: any) => b.usage - a.usage)
              .slice(0, 5)
              .map((r: any, index: number) => (
                <button className="storage-top" key={r.id} onClick={() => selectStorage(r)}>
                  <small>{index + 1}.</small>
                  <span title={`${r.name} (${r.node})`}>
                    {r.name} ({r.node})
                  </span>
                  <b>
                    {bytes(r.applicable === false ? null : r.used)} ({Math.round(r.usage)}%)
                  </b>
                  <i>
                    <span
                      style={{
                        width: `${Math.max(0, Math.min(100, r.usage))}%`,
                        background: colors[index % colors.length],
                      }}
                    />
                  </i>
                </button>
              ))}
            {!unique.some((r: any) => r.status === 'online' && r.usage != null) && (
              <p className="muted">Usage readings unavailable.</p>
            )}
          </Card>
        </div>
      </div>
      <Modal open={modal} title="Add Proxmox Storage" onClose={() => !busy && setModal(false)}>
        <StorageRegistration
          initialType={addType}
          onBusy={setBusy}
          onSaved={() => {
            setModal(false);
            setMessage('Storage registered.');
            void live.refresh();
          }}
        />
      </Modal>
    </section>
  );
}
function Usage({ value }: { value: any }) {
  return (
    <div className="storage-usage">
      <span>{value == null ? 'Unknown' : `${Math.round(value)}%`}</span>
      <i>
        <b
          style={{
            width: `${Math.max(0, Math.min(100, value || 0))}%`,
            background: value >= 90 ? '#f05265' : value >= 80 ? '#ffac33' : '#1dd59c',
          }}
        />
      </i>
    </div>
  );
}
