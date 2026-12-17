import { PageFilter } from '../components/WorkspaceSearch';
import { chartColors as colors } from '../chart-colors';
import { tabKeys } from '../components/UI';
import { isActionCancelled } from '../action-cancellation';
import RefreshButton from '../components/RefreshButton';
import { cardValue } from '../components/ReportLoading';
import DistributionSummary from '../components/DistributionSummary';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import ReportLoading from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import { storageTabs } from '../storage-navigation';
import PageIcon from '../components/PageIcon';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Camera, Database, HardDrive, Clock, Calendar, RefreshCw, Plus } from 'lucide-react';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip } from 'recharts';
import { useApi } from '../hooks';
import { api, confirmedApi } from '../api';
import { Card, Badge, Modal } from '../components/UI';
const bytes = (v: any) =>
  v == null
    ? 'Not reported'
    : v >= 1024 ** 4
      ? `${(v / 1024 ** 4).toFixed(1)} TiB`
      : v >= 1024 ** 3
        ? `${(v / 1024 ** 3).toFixed(1)} GiB`
        : v >= 1024 ** 2
          ? `${(v / 1024 ** 2).toFixed(1)} MiB`
          : v >= 1024
            ? `${(v / 1024).toFixed(1)} KiB`
            : `${v} B`;
const date = (v: any) => (v ? new Date(v).toLocaleString() : 'Not reported');
export default function StorageSnapshots({ onTab }: { onTab: (t: string) => void }) {
  const [refreshFailure, setRefreshFailure] = useState('');
  const [rowsPerPage, setRowsPerPage] = useState(8);
  const navigate = useNavigate();
  const live = useApi<any>('/storage/snapshots', null),
    session = useApi<any>('/auth/me', null),
    d = live.data,
    rows = d?.resources || [],
    targets = d?.targets || [],
    schedules = d?.schedules || [];
  const admin = ['owner', 'admin'].includes(session.data?.user?.role),
    operator = admin || session.data?.user?.role === 'operator';
  const [search, setSearch] = useState(''),
    [target, setTarget] = useState('all'),
    [type, setType] = useState('all'),
    [selected, setSelected] = useState(''),
    [page, setPage] = useState(0),
    [modal, setModal] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const filtered = rows.filter(
    (r: any) =>
      (target === 'all' || r.targetId === target) &&
      (type === 'all' || r.type === type) &&
      `${r.name} ${r.dataset} ${r.created || ''}`.toLowerCase().includes(search.toLowerCase()),
  );
  const pages = Math.max(1, Math.ceil(filtered.length / rowsPerPage)),
    active = Math.min(page, pages - 1),
    shown = filtered.slice(active * rowsPerPage, active * rowsPerPage + rowsPerPage),
    current = filtered.find((r: any) => r.id === selected) || filtered[0];
  const measured = rows.filter((r: any) => r.size != null),
    total = measured.reduce((n: number, r: any) => n + r.size, 0),
    oldest = rows.filter((r: any) => r.created).sort((a: any, b: any) => a.created.localeCompare(b.created))[0];
  const groups: any[] = Object.values(
    rows.reduce((a: any, r: any) => {
      const g = a[r.targetId] || (a[r.targetId] = { name: r.dataset, count: 0, size: 0 });
      g.count++;
      g.size += r.size || 0;
      return a;
    }, {}),
  );
  const [browse, setBrowse] = useState<any>(null);
  const [cloneTarget, setCloneTarget] = useState<any>(null);
  const cloneValid =
    !!cloneTarget &&
    rows.some(
      (r: any) =>
        r.id === cloneTarget.id &&
        r.resourceId === cloneTarget.resourceId &&
        r.provider === cloneTarget.provider &&
        (r.guid ?? null) === (cloneTarget.guid ?? null) &&
        (r.created ?? null) === (cloneTarget.created ?? null),
    );
  useEffect(() => {
    if (modal === 'Clone' && !cloneValid) {
      setModal('');
      setCloneTarget(null);
      setError('The selected snapshot changed or disappeared. Select it again before cloning.');
    }
  }, [modal, cloneValid]);
  const browseFiles = async () => {
    setModal('Browse Files');
    setBrowse(null);
    setBusy(true);
    try {
      setBrowse(await api('/storage/snapshots/browse?id=' + encodeURIComponent(current.resourceId)));
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => setRefreshFailure(''), [live.data]);
  const refresh = async () => {
    setBusy(true);
    try {
      live.setData(await api('/storage/snapshots?refresh=1'));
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
  const run = async (path: string, method: string, body: any) => {
    setBusy(true);
    setError('');
    try {
      const result = await confirmedApi(path, { method, body: JSON.stringify(body) });
      setMessage(result.message || 'Operation completed.');
      setModal('');
      await refresh();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const operation = (op: string) =>
    current.provider === 'proxmox'
      ? run(`/storage/snapshots/guest/${op}`, 'POST', {
          node: current.node,
          kind: current.kind,
          vmid: current.vmid,
          name: current.name,
        })
      : run(
          `/truenas/snapshot/${encodeURIComponent(current.resourceId)}${op === 'rollback' ? '/rollback' : ''}`,
          op === 'delete' ? 'DELETE' : 'POST',
          {},
        );
  const submit = (e: any) => {
    e.preventDefault();
    const f: any = Object.fromEntries(new FormData(e.currentTarget));
    if (modal === 'Clone') {
      if (!cloneValid) {
        setError('The selected snapshot changed or disappeared. Select it again before cloning.');
        return;
      }
      return run('/truenas/dataset/clone', 'POST', { snapshot: cloneTarget.resourceId, name: f.name });
    }
    const t = targets.find((r: any) => r.id === f.target);
    if (!t) return;
    return t.provider === 'truenas'
      ? run('/truenas/snapshot', 'POST', { dataset: t.resourceId, name: f.name })
      : run('/storage/snapshots/guest/create', 'POST', { ...t, name: f.name });
  };
  return (
    <section className="storage-overview storage-datasets storage-snapshots">
      <div className="page-header">
        <div>
          <h1>
            <PageIcon name="storage" className="page-title-icon" />
            Snapshots
          </h1>
          <p className="muted">Manage TrueNAS dataset snapshots and Proxmox VM and container snapshots.</p>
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
              className="btn secondary"
              aria-busy={!!busy}
              disabled={!targets.some((t: any) => t.provider === 'truenas') || busy}
              onClick={() => {
                const chosen = targets.find((t: any) => t.id === target && t.provider === 'truenas');
                navigate(
                  '/backups?tab=Schedules&action=create&provider=truenas' +
                    (chosen ? '&dataset=' + encodeURIComponent(chosen.resourceId) : ''),
                );
              }}
            >
              <Calendar size={14} />
              Schedule Snapshot
            </button>
          )}
          {operator && (
            <button
              className="btn primary"
              aria-busy={!!busy}
              disabled={!targets.length || busy}
              onClick={() => setModal('Create Snapshot')}
            >
              <Plus size={14} />
              Create Snapshot
            </button>
          )}
        </div>
      </div>
      <div className="dataset-stat-grid metric-grid">
        {[
          [
            Camera,
            d?.errors?.length ? 'Reported Snapshots' : 'Total Snapshots',
            d ? rows.length : '--',
            'Reported snapshots',
          ],
          [
            HardDrive,
            'Measured Used Space',
            measured.length ? bytes(total) : 'Not reported',
            `${measured.length} of ${rows.length} measured`,
          ],
          [Database, 'Sources with Snapshots', groups.length, 'Datasets, VMs and CTs'],
          [
            Clock,
            'Oldest Snapshot',
            oldest ? new Date(oldest.created).toLocaleDateString() : 'Not reported',
            'Reported creation date',
          ],
          [Calendar, 'Enabled Schedules', schedules.filter((s: any) => s.enabled).length, 'TrueNAS periodic tasks'],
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
      <div className="tabs" role="tablist" onKeyDown={tabKeys}>
        {storageTabs.map(t => (
          <button
            role="tab"
            tabIndex={t === 'Snapshots' ? 0 : -1}
            aria-selected={t === 'Snapshots'}
            className={t === 'Snapshots' ? 'active' : ''}
            key={t}
            onClick={() => onTab(t)}
          >
            {t}
          </button>
        ))}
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
      <div className="dataset-layout">
        <Card className="storage-pool-table">
          <div className="storage-overview-toolbar">
            <h3>Snapshots</h3>
            <PageFilter
              apply={value => {
                setSearch(value);
                setPage(0);
              }}
            >
              <input
                aria-label="Search snapshots"
                placeholder="Search name, source or date..."
                value={search}
                onChange={e => {
                  setSearch(e.target.value);
                  setPage(0);
                }}
              />
            </PageFilter>
            <select
              aria-label="Snapshot source"
              value={target}
              onChange={e => {
                setTarget(e.target.value);
                setPage(0);
              }}
            >
              <option value="all">All Sources</option>
              {targets.map((t: any) => (
                <option value={t.id} key={t.id}>
                  {t.node ? `${t.node} / ` : ''}
                  {t.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Snapshot type"
              value={type}
              onChange={e => {
                setType(e.target.value);
                setPage(0);
              }}
            >
              <option value="all">All Types</option>
              {['VM', 'CT', 'ZFS'].map(t => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {['Name', 'Dataset / Guest', 'Type', 'Created', 'Used Space', 'Status', 'Actions'].map(t => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <SelectionBody>
                {shown.map((r: any) => (
                  <InspectableRow
                    onInspect={() => setSelected(r.id)}
                    aria-label={`Inspect ${r.name}`}
                    key={r.id}
                    className={r.id === current?.id ? 'selected' : ''}
                  >
                    <td>
                      <span className="resource-identity storage-resource-name">
                        <Camera size={14} />
                        {r.name}
                      </span>
                    </td>
                    <td>{r.dataset}</td>
                    <td>{r.type}</td>
                    <td>{date(r.created)}</td>
                    <td>{bytes(r.size)}</td>
                    <td>
                      <Badge tone="blue">{r.status}</Badge>
                    </td>
                    <td>
                      <button className="btn secondary small" onClick={() => setSelected(r.id)}>
                        Inspect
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
                'No matching snapshots reported. Create a snapshot or check provider limitations below.'
              )}
            </p>
          )}
          <Pagination
            className="storage-overview-pagination"
            label="Snapshots"
            total={filtered.length}
            page={active}
            pageSize={rowsPerPage}
            onPageChange={setPage}
            onPageSizeChange={setRowsPerPage}
          />
        </Card>
        <Card>
          <h3>Snapshot Details</h3>
          {current ? (
            <>
              <div className="dataset-title">
                <Camera size={30} />
                <h3>{current.name}</h3>
              </div>
              <dl className="dataset-details">
                {[
                  ['Source', current.dataset],
                  ['Provider', current.provider],
                  ['Type', current.type],
                  ['Created', date(current.created)],
                  ['Used Space', bytes(current.size)],
                  ['Referenced Space', bytes(current.referenced)],
                  ['Status', current.status],
                  ['Parent', current.parent],
                  ['Description', current.description],
                  ['GUID', current.guid],
                ].map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v ?? 'Not reported'}</dd>
                  </div>
                ))}
              </dl>
              {admin && (
                <div className="header-actions">
                  <button
                    className="btn primary small"
                    aria-busy={busy}
                    disabled={busy}
                    onClick={() => operation('rollback')}
                  >
                    Restore
                  </button>
                  {current.provider === 'truenas' && (
                    <button
                      className="btn secondary small"
                      aria-busy={busy}
                      disabled={busy}
                      onClick={() => {
                        setError('');
                        setCloneTarget({ ...current });
                        setModal('Clone');
                      }}
                    >
                      Clone
                    </button>
                  )}
                  <button
                    className="btn danger small"
                    aria-busy={busy}
                    disabled={busy}
                    onClick={() => operation('delete')}
                  >
                    Delete
                  </button>
                </div>
              )}
              <p className="muted">
                Restore rolls back the source contents. Provider restrictions apply; deletion does not force removal of
                dependent clones.
              </p>
              {current.provider === 'truenas' && (
                <button className="btn secondary small" aria-busy={busy} disabled={busy} onClick={browseFiles}>
                  Browse Files
                </button>
              )}
              <Link className="btn secondary small" to="/audit">
                View Action History
              </Link>
            </>
          ) : (
            <p className="muted">Select a snapshot to inspect it.</p>
          )}
        </Card>
      </div>
      <div className="dataset-bottom">
        <Card>
          <h3>Snapshots by Source</h3>
          <div className="dataset-usage-list">
            {groups
              .sort((a, b) => b.count - a.count)
              .slice(0, 8)
              .map(g => (
                <div className="snapshot-source" key={g.name}>
                  <span>{g.name}</span>
                  <meter min="0" max={Math.max(...groups.map(x => x.count))} value={g.count} />
                  <b>{g.count}</b>
                </div>
              ))}
          </div>
          {!groups.length && <p className="muted">No snapshot counts reported.</p>}
        </Card>
        <Card>
          <h3>Measured Snapshot Usage</h3>
          <DistributionSummary
            items={groups
              .filter(g => g.size > 0)
              .map((g, i) => ({ id: g.name, name: g.name, value: g.size, color: colors[i % colors.length] }))}
            total={bytes(total)}
            label="Measured space"
            format={bytes}
            footer="Proxmox snapshot disk usage is not supplied by its snapshot list."
          />
        </Card>
        <Card>
          <div className="widget-title">
            <h3>Snapshot Schedules</h3>
            <Link to="/schedules">View All</Link>
          </div>
          {schedules.slice(0, 4).map((s: any) => (
            <div className="storage-task-item" key={s.id}>
              <b>{s.dataset}</b>
              <small>
                {s.schedule?.hour}:{s.schedule?.minute} / {s.lifetime_value} {s.lifetime_unit}
              </small>
              <Badge tone={s.enabled ? 'green' : 'gray'}>{s.enabled ? 'Enabled' : 'Disabled'}</Badge>
              {admin && (
                <button
                  className="btn secondary small"
                  aria-busy={busy}
                  disabled={busy}
                  onClick={() => run(`/truenas/schedule/${s.id}/toggle`, 'POST', {})}
                >
                  {s.enabled ? 'Disable' : 'Enable'}
                </button>
              )}
            </div>
          ))}
          {!schedules.length && <p className="muted">No TrueNAS periodic snapshot tasks reported.</p>}
          <Link to="/proxmox">View Proxmox tasks</Link>
        </Card>
      </div>
      {!!d?.errors?.length && (
        <Card>
          <details>
            <summary>Provider limitations ({d.errors.length})</summary>
            {d.errors.map((e: string) => (
              <p className="muted" key={e}>
                {e}
              </p>
            ))}
          </details>
        </Card>
      )}
      <small className="muted">Last measurement: {date(d?.sampledAt)}</small>
      <Modal open={!!modal} title={modal} onClose={() => !busy && setModal('')}>
        {modal === 'Browse Files' ? (
          <>
            <p className="muted">{browse?.path}</p>
            {busy && (
              <p>
                <ReportLoading />
              </p>
            )}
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
                  {browse?.entries?.map((r: any) => (
                    <tr key={r.path}>
                      <td>{r.name}</td>
                      <td>{r.type}</td>
                      <td>{bytes(r.size)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <small className="muted">
              Read-only snapshot root listing, up to 200 entries. ZFS volumes have no browsable filesystem.
            </small>
          </>
        ) : (
          <form className="form-grid" onSubmit={submit}>
            {modal === 'Clone' && <p className="muted">Clone snapshot: {cloneTarget?.resourceId}</p>}
            {modal !== 'Clone' && (
              <label>
                Source
                <select name="target" required>
                  {targets.map((t: any) => (
                    <option value={t.id} key={t.id}>
                      {t.node ? `${t.node} / ` : ''}
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {
              <label>
                {modal === 'Clone' ? 'New pool/dataset path' : 'Snapshot name'}
                <input name="name" required placeholder={modal === 'Clone' ? 'tank/restored-data' : 'before-update'} />
              </label>
            }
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
