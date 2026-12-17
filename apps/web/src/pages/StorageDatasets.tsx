import { PageFilter } from '../components/WorkspaceSearch';
import { chartColors as colors } from '../chart-colors';
import { tabKeys } from '../components/UI';
import { isActionCancelled } from '../action-cancellation';
import StorageResourceEditor from '../components/StorageResourceEditor';
import RefreshButton from '../components/RefreshButton';
import { cardValue } from '../components/ReportLoading';
import DistributionSummary from '../components/DistributionSummary';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import ReportLoading from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import { storageTabs } from '../storage-navigation';
import PageIcon from '../components/PageIcon';
import { Link } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { useStorageDialog } from '../storage-dialog';
import { Database, HardDrive, Folder, Camera, Plus, RefreshCw, Search, Copy, Shield } from 'lucide-react';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip } from 'recharts';
import { useApi } from '../hooks';
import { api, confirmedApi } from '../api';
import { Card, Badge, Modal } from '../components/UI';
const bytes = (n: any) =>
  typeof n === 'number' && Number.isFinite(n)
    ? n >= 1024 ** 4
      ? `${(n / 1024 ** 4).toFixed(1)} TiB`
      : n >= 1024 ** 3
        ? `${(n / 1024 ** 3).toFixed(1)} GiB`
        : n >= 1024 ** 2
          ? `${(n / 1024 ** 2).toFixed(1)} MiB`
          : n >= 1024
            ? `${(n / 1024).toFixed(1)} KiB`
            : `${n} B`
    : 'Not reported';
const tabs = storageTabs;
const poolKey = (r: any) => (r.pool ? `${r.provider}:${r.pool}` : 'Host attachments');
export default function StorageDatasets({ onTab }: { onTab: (t: string) => void }) {
  const [refreshFailure, setRefreshFailure] = useState('');
  const [editing, setEditing] = useState<any>(null);
  const [rowsPerPage, setRowsPerPage] = useState(8);
  const live = useApi<any>('/storage/datasets', null),
    session = useApi<any>('/auth/me', null);
  const [search, setSearch] = useState(''),
    [pool, setPool] = useState('all'),
    [type, setType] = useState('all'),
    [selected, setSelected] = useState(''),
    [page, setPage] = useState(0),
    [working, setBusy] = useState(false),
    [message, setMessage] = useState('');
  const d = live.data,
    rows = [...(d?.resources || [])].sort(
      (a: any, b: any) =>
        Number(b.provider === 'truenas') - Number(a.provider === 'truenas') || a.name.localeCompare(b.name),
    ),
    summary = d?.summary || {},
    admin = ['owner', 'admin'].includes(session.data?.user?.role),
    operator = admin || session.data?.user?.role === 'operator',
    resource =
      rows
        .filter(
          (r: any) =>
            (pool === 'all' || poolKey(r) === pool) &&
            (type === 'all' || r.type === type) &&
            `${r.name} ${r.node || ''} ${r.mountpoint || ''}`.toLowerCase().includes(search.toLowerCase()),
        )
        .find((r: any) => r.id === selected) ||
      rows.find(
        (r: any) =>
          (pool === 'all' || poolKey(r) === pool) &&
          (type === 'all' || r.type === type) &&
          `${r.name} ${r.node || ''} ${r.mountpoint || ''}`.toLowerCase().includes(search.toLowerCase()),
      ),
    tn = resource?.provider === 'truenas',
    filesystem = tn && resource.type === 'Dataset',
    snapshots = (d?.snapshots || []).filter((s: any) => s.dataset === resource?.resourceId);
  const filtered = rows.filter(
      (r: any) =>
        (pool === 'all' || poolKey(r) === pool) &&
        (type === 'all' || r.type === type) &&
        `${r.name} ${r.node || ''} ${r.mountpoint || ''}`.toLowerCase().includes(search.toLowerCase()),
    ),
    pages = Math.max(1, Math.ceil(filtered.length / rowsPerPage)),
    active = Math.min(page, pages - 1),
    shown = filtered.slice(active * rowsPerPage, active * rowsPerPage + rowsPerPage);
  const filesystems = rows.filter(r => r.type === 'Dataset' || r.type?.startsWith('CT '));
  const mountPoints = filesystems.length
    ? filesystems.filter(r => r.mountpoint && r.mountpoint !== 'none').length
    : rows.length
      ? 'Not applicable'
      : d && !d.errors?.length
        ? 0
        : 'Not reported';
  const measuredResources = rows.filter(r => Number.isFinite(r.used) && r.used >= 0);
  const showSizes = measuredResources.length === 0;
  const chartRows = (
    showSizes ? rows.filter(r => r.provider === 'proxmox' && Number.isFinite(r.size) && r.size > 0) : measuredResources
  )
    .map(r => ({ resource: r, value: showSizes ? r.size : r.used }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 8);
  const distribution = rows
    .map((r: any) => ({
      ...r,
      chartUsed:
        r.provider === 'truenas'
          ? (r.usedByDataset ??
            (rows.some((c: any) => c.provider === 'truenas' && c.name.startsWith(r.name + '/')) ? null : r.used))
          : r.used,
    }))
    .filter((r: any) => typeof r.chartUsed === 'number' && r.chartUsed > 0);
  const dialog = useStorageDialog(resource, setMessage),
    { modal, target, extra, error, setError } = dialog,
    busy = working || dialog.reading;
  const choose = (r: any) => {
    setSelected(r.id);
    setError('');
  };
  const open = (name: string) => dialog.open(name, !['Create Dataset', 'Create ZFS Volume'].includes(name));
  const read = (kind: string) =>
    dialog.read(kind, (selected, signal) =>
      api(
        `/storage/datasets/${kind === 'Browse' ? 'browse' : 'permissions'}?dataset=${encodeURIComponent(selected.resourceId)}`,
        { signal },
      ),
    );
  useEffect(() => setRefreshFailure(''), [live.data]);
  const refresh = async () => {
    try {
      setBusy(true);
      live.setData(await api('/storage/datasets?refresh=1'));
      setError('');
      setRefreshFailure('');
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
      setRefreshFailure(e.message);
    } finally {
      setBusy(false);
    }
  };
  const submit = async (e: any) => {
    e.preventDefault();
    const f: any = Object.fromEntries(new FormData(e.currentTarget));
    if (busy || (!admin && modal !== 'Take Snapshot') || (!operator && modal === 'Take Snapshot')) return;
    if (['Set Permissions', 'Take Snapshot', 'Clone Dataset'].includes(modal) && !dialog.valid()) {
      dialog.close();
      setMessage('The selected dataset is no longer available. Select it again.');
      return;
    }
    let path = '/truenas/dataset',
      method = 'POST',
      body: any = { name: f.name };
    if (modal === 'Set Permissions') {
      path = '/truenas/dataset/permissions';
      method = 'PUT';
      body = { dataset: target.resourceId, mode: f.mode, uid: f.uid, gid: f.gid };
    } else if (modal === 'Create ZFS Volume')
      body = { ...body, type: 'VOLUME', volsize: Number(f.size) * 1024 ** 3, compression: f.compression };
    else if (modal === 'Create Dataset')
      body = {
        ...body,
        type: 'FILESYSTEM',
        compression: f.compression,
        ...(f.quota ? { quota: Number(f.quota) * 1024 ** 3 } : {}),
      };
    else if (modal === 'Take Snapshot') {
      path = '/truenas/snapshot';
      body = { name: f.name, dataset: target.resourceId };
    } else if (modal === 'Clone Dataset') {
      path = '/truenas/dataset/clone';
      body = { name: f.name, snapshot: f.snapshot };
    }
    setBusy(true);
    setError('');
    try {
      const result = await confirmedApi(path, { method, body: JSON.stringify(body) });
      setMessage(
        result.result?.jobId != null
          ? `Job ${result.result.jobId} queued. View TrueNAS Jobs for completion.`
          : result.message || 'Operation accepted.',
      );
      if (result.result?.jobId != null) dialog.close();
      else dialog.succeed('Storage configuration saved successfully.');
      await refresh();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="storage-overview storage-datasets">
      <div className="page-header">
        <div>
          <h1>
            <PageIcon name="storage" className="page-title-icon" />
            Datasets / Volumes
          </h1>
          <p className="muted">TrueNAS datasets and ZFS volumes, plus Proxmox VM and container storage volumes.</p>
        </div>
        <div className="header-actions">
          <RefreshButton
            className="btn secondary"
            aria-busy={busy || live.loading}
            disabled={busy || live.loading}
            onClick={refresh}
          >
            <RefreshCw size={14} />
            Refresh
          </RefreshButton>
          {admin && (
            <button
              className="btn primary"
              aria-busy={!!busy}
              disabled={!d?.truenasEnabled || busy}
              onClick={() => open('Create Dataset')}
            >
              <Plus size={14} />
              Create Dataset
            </button>
          )}
        </div>
      </div>
      <div className="dataset-stat-grid metric-grid">
        {[
          [Database, 'Datasets / Volumes', d ? rows.length : '--', 'Reported resources'],
          [
            HardDrive,
            'Pool Capacity',
            bytes(summary.capacity ?? (summary.measured > 0 ? summary.measuredCapacity : null)),
            'Shared Proxmox pools counted once',
          ],
          [Database, 'Pool Used Space', bytes(summary.used ?? summary.measuredUsed), 'Measured online pools'],
          [
            HardDrive,
            'Pool Available',
            bytes(summary.available ?? summary.measuredAvailable),
            'Provider-reported free space',
          ],
          [Folder, 'Mount Points', mountPoints, 'Reported dataset paths'],
        ].map(([Icon, label, value, sub]: any) => (
          <Card key={label}>
            <div>
              <small className="muted">{label}</small>
              <strong>{cardValue(value, { ...live, error: live.error || refreshFailure })}</strong>
              <small className="muted">{sub}</small>
            </div>
            <span>
              <Icon size={23} />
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
        {tabs.map(t => (
          <button
            role="tab"
            tabIndex={t === 'Datasets / Volumes' ? 0 : -1}
            aria-selected={t === 'Datasets / Volumes'}
            className={t === 'Datasets / Volumes' ? 'active' : ''}
            onClick={() => onTab(t)}
            key={t}
          >
            {t}
          </button>
        ))}
      </div>
      {(live.error || error) && (
        <p role="alert" className="error">
          {live.error || error}
        </p>
      )}
      {message && (
        <p role="status" className="storage-feedback">
          {message}
          <button className="btn ghost small" onClick={() => setMessage('')}>
            Dismiss
          </button>
        </p>
      )}
      <div className="dataset-layout">
        <Card className="storage-pool-table">
          <div className="storage-overview-toolbar">
            <h3>Datasets / Volumes</h3>
            <PageFilter
              apply={value => {
                setSearch(value);
                setPage(0);
              }}
            >
              <label>
                <Search size={14} />
                <input
                  aria-label="Search datasets or volumes"
                  placeholder="Search name, host or mount point..."
                  value={search}
                  onChange={e => {
                    setSearch(e.target.value);
                    setPage(0);
                  }}
                />
              </label>
            </PageFilter>
            <select
              aria-label="Dataset pool"
              value={pool}
              onChange={e => {
                setPool(e.target.value);
                setPage(0);
              }}
            >
              <option value="all">All Pools</option>
              {[...new Set(rows.map(poolKey))].map((p: any) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <select
              aria-label="Resource type"
              value={type}
              onChange={e => {
                setType(e.target.value);
                setPage(0);
              }}
            >
              <option value="all">All Types</option>
              {[...new Set(rows.map((r: any) => r.type))].map((t: any) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {[
                    'Name / Host',
                    'Pool',
                    'Type',
                    'Size / Quota',
                    'Used',
                    'Available',
                    'Mount Point',
                    'Status',
                    'Actions',
                  ].map(t => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <SelectionBody>
                {shown.map((r: any) => (
                  <InspectableRow
                    inspectOnActivate
                    onInspect={() => choose(r)}
                    aria-label={`Select ${r.name}`}
                    key={r.id}
                    className={r.id === resource?.id ? 'selected' : ''}
                  >
                    <td>
                      <span className="resource-identity storage-resource-name">
                        <Folder size={14} /> {r.name}
                      </span>
                      <small className="docker-image">
                        {r.node || r.provider}
                        {r.disk && r.vmid != null ? ` · ${r.vmid} · ${r.disk}` : ''}
                        {r.shared ? ' / Shared' : ''}
                      </small>
                    </td>
                    <td>{r.pool || 'Host attachments'}</td>
                    <td>{r.type}</td>
                    <td>{bytes(r.size)}</td>
                    <td>
                      {bytes(r.guestUsage?.used ?? r.used)}
                      {r.guestUsage && <small className="storage-usage-scope">Guest total</small>}
                    </td>
                    <td>
                      {bytes(r.guestUsage?.available ?? r.available)}
                      {r.guestUsage && <small className="storage-usage-scope">Guest total</small>}
                    </td>
                    <td>{r.mountpoint || '--'}</td>
                    <td>
                      <Badge tone={r.status === 'Mounted' ? 'green' : r.status === 'Locked' ? 'yellow' : 'gray'}>
                        {r.status}
                      </Badge>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn secondary small"
                        aria-label={`Modify disk ${r.name}`}
                        disabled={!admin || busy || r.editable === false}
                        title={
                          r.editable === false
                            ? 'Only confirmed managed storage volumes can be resized here'
                            : !admin
                              ? 'Editing storage requires admin access'
                              : undefined
                        }
                        onClick={() => {
                          choose(r);
                          setEditing({ ...r });
                        }}
                      >
                        Modify disk
                      </button>
                    </td>
                  </InspectableRow>
                ))}
              </SelectionBody>
            </table>
          </div>
          {!shown.length && (
            <p className="muted">
              {live.loading ? (
                <ReportLoading />
              ) : (
                'No matching resources reported. Check the provider limitations below.'
              )}
            </p>
          )}
          <Pagination
            className="storage-overview-pagination"
            label="Datasets and volumes"
            total={filtered.length}
            page={active}
            pageSize={rowsPerPage}
            onPageChange={setPage}
            onPageSizeChange={setRowsPerPage}
          />
        </Card>
      </div>
      {editing && (
        <StorageResourceEditor
          key={editing.id}
          resource={editing}
          onClose={() => setEditing(null)}
          onSaved={() => void refresh()}
        />
      )}
      <div className="dataset-bottom">
        <Card>
          <h3>{showSizes ? 'Reported disk sizes' : 'Storage Usage by Resource'}</h3>
          <div className="dataset-usage-list">
            {chartRows.map(({ resource: r, value }, i) => (
              <button key={r.id} onClick={() => choose(r)}>
                <span>{r.name}</span>
                <i>
                  <b
                    style={{
                      background: colors[i % colors.length],
                      width: `${chartRows[0].value ? (value / chartRows[0].value) * 100 : 0}%`,
                    }}
                  />
                </i>
                <b>{bytes(value)}</b>
              </button>
            ))}
          </div>
          {!chartRows.length && (
            <p className="muted">{live.loading ? <ReportLoading /> : 'No measurements reported.'}</p>
          )}
          <small className="muted">
            {showSizes
              ? 'Proxmox reports disk capacity. Guest filesystem usage requires a guest reading.'
              : 'Dataset readings can include their children; these values are not added together.'}
          </small>
        </Card>
        <Card>
          <h3>Measured Usage Distribution</h3>
          <DistributionSummary
            items={distribution.map((r: any, i: number) => ({
              id: r.id,
              name: r.name,
              value: r.chartUsed,
              color: colors[i % colors.length],
              onClick: () => choose(r),
            }))}
            total={bytes(distribution.reduce((sum: number, r: any) => sum + r.chartUsed, 0))}
            label="Measured usage"
            format={bytes}
            footer="Uses dataset-owned usage where reported, otherwise leaf dataset usage. Allocated VM disk sizes are excluded."
          />
        </Card>
        <Card>
          <h3>Quick Actions</h3>
          <Link className="btn secondary" to="/monitoring?tab=Temperatures#truenas-jobs">
            View TrueNAS Jobs
          </Link>
          <div className="dataset-quick-actions">
            {operator && tn && (
              <button className="btn secondary" disabled={busy} onClick={() => open('Take Snapshot')}>
                <Camera size={18} />
                Snapshot
              </button>
            )}
            {admin && (
              <>
                <button
                  className="btn secondary"
                  aria-busy={!!busy}
                  disabled={!d?.truenasEnabled || busy}
                  onClick={() => open('Create Dataset')}
                >
                  <Plus size={18} />
                  Create Dataset
                </button>
                <button
                  className="btn secondary"
                  aria-busy={!!busy}
                  disabled={!d?.truenasEnabled || busy}
                  onClick={() => open('Create ZFS Volume')}
                >
                  <Database size={18} />
                  Create ZFS Volume
                </button>
                <button
                  className="btn secondary"
                  aria-busy={!!busy}
                  disabled={!tn || !snapshots.length || busy}
                  onClick={() => open('Clone Dataset')}
                >
                  <Copy size={18} />
                  Clone Snapshot
                </button>
              </>
            )}
            <button
              className="btn secondary"
              aria-busy={!!busy}
              disabled={!filesystem || !resource?.mountpoint || busy}
              onClick={() => read('Permissions')}
            >
              <Shield size={18} />
              View Permissions
            </button>
            <button
              className="btn secondary"
              aria-busy={!!busy}
              disabled={!filesystem || !resource?.mountpoint || busy}
              onClick={() => read('Browse')}
            >
              <Folder size={18} />
              Browse Dataset
            </button>
          </div>
          {!d?.truenasEnabled && (
            <p className="muted">
              Connect TrueNAS to create ZFS datasets and volumes. Use Modify disk on a Proxmox volume to increase its
              allocated size.
            </p>
          )}
        </Card>
      </div>
      {!!d?.errors?.length && (
        <Card>
          <details open>
            <summary>Provider limitations</summary>
            {d.errors.map((e: string) => (
              <p className="muted" key={e}>
                {e}
              </p>
            ))}
          </details>
        </Card>
      )}
      <small className="muted">
        Last measurement: {d?.sampledAt ? new Date(d.sampledAt).toLocaleString() : 'Not available'}
      </small>
      <Modal
        success={dialog.success}
        open={!!modal}
        title={modal}
        onClose={() => (!busy || !!dialog.success) && dialog.close()}
      >
        {['Browse', 'Permissions'].includes(modal) ? (
          <>
            <p className="muted">{target?.mountpoint}</p>
            {busy && (
              <p>
                <ReportLoading />
              </p>
            )}
            {modal === 'Browse' && extra && (
              <div className="table-wrap dataset-browse">
                <table>
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Type</th>
                      <th>Size</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(extra.entries || []).map((r: any) => (
                      <tr key={r.path}>
                        <td>{r.name}</td>
                        <td>{r.type}</td>
                        <td>{bytes(r.size)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!extra.entries?.length && <p className="muted">No entries reported.</p>}
              </div>
            )}
            {modal === 'Permissions' && extra && (
              <>
                <p>
                  Owner UID: {extra.permissions.uid ?? 'Not reported'} / Group GID:{' '}
                  {extra.permissions.gid ?? 'Not reported'}
                </p>
                <pre className="dataset-report">{JSON.stringify(extra.permissions, null, 2)}</pre>
                {admin && (
                  <button className="btn secondary" onClick={() => open('Set Permissions')}>
                    Set Permissions
                  </button>
                )}
              </>
            )}
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
          </>
        ) : (
          <form className="form-grid" onSubmit={submit}>
            {target && <p className="muted">Dataset: {target.resourceId}</p>}
            {modal === 'Set Permissions' ? (
              <>
                <label>
                  Unix mode (octal)
                  <input name="mode" required pattern="0?[0-7]{3}" placeholder="750" />
                </label>
                <label>
                  Owner UID (optional)
                  <input name="uid" type="number" min="0" />
                </label>
                <label>
                  Group GID (optional)
                  <input name="gid" type="number" min="0" />
                </label>
                <p className="muted">
                  Applies to the dataset root only. Existing extended ACLs are preserved; TrueNAS rejects mode changes
                  that conflict with them.
                </p>
              </>
            ) : (
              <label>
                {modal === 'Take Snapshot' ? 'Snapshot name' : 'New pool/dataset path'}
                <input
                  name="name"
                  required
                  placeholder={modal === 'Take Snapshot' ? 'snapshot-name' : 'tank/new-dataset'}
                />
              </label>
            )}
            {modal === 'Create ZFS Volume' && (
              <label>
                Volume size (GiB)
                <input name="size" type="number" min="1" step="1" required />
              </label>
            )}
            {modal === 'Create Dataset' && (
              <label>
                Quota (GiB, optional)
                <input name="quota" type="number" min="0" step="1" placeholder="No quota" />
              </label>
            )}
            {['Create Dataset', 'Create ZFS Volume'].includes(modal) && (
              <label>
                Compression
                <select name="compression" defaultValue="LZ4">
                  {['LZ4', 'ZSTD', 'OFF', 'INHERIT'].map(v => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
            )}
            {modal === 'Clone Dataset' && (
              <label>
                Source snapshot
                <select name="snapshot" required>
                  {snapshots.map((s: any) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {modal === 'Take Snapshot' && <p className="muted">Dataset: {target?.resourceId}</p>}
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <button className="btn primary" aria-busy={busy} disabled={busy}>
              {busy ? 'Working...' : 'Submit'}
            </button>
          </form>
        )}
      </Modal>
    </section>
  );
}
