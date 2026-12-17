import { PageFilter } from '../components/WorkspaceSearch';
import RestoreDestinationForm from '../components/RestoreDestinationForm';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import { isActionCancelled } from '../action-cancellation';
import RefreshButton from '../components/RefreshButton';
import { cardValue } from '../components/ReportLoading';
import ReportLoading from '../components/ReportLoading';
import { reportValue } from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import PageIcon from '../components/PageIcon';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { backupOutcome } from '../backup-reports';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Archive,
  Database,
  Calendar,
  RefreshCw,
  Search,
  Monitor,
  Box,
  ShieldCheck,
  RotateCcw,
  Plus,
  FileText,
  LayoutGrid,
  List,
  HardDrive,
  Clock,
  ArrowRight,
  X,
  Eye,
  Info,
} from 'lucide-react';
import { useApi } from '../hooks';
import { archiveScopeComplete, distinctBackupPoints } from '../backup-selection';
import { confirmedApi } from '../api';
import { inventoryComplete } from '../proxmox-state';
import { Card, Modal, Badge } from '../components/UI';
const bytes = (v: any) =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0
    ? `${(v / (v >= 1024 ** 4 ? 1024 ** 4 : 1024 ** 3)).toFixed(1)} ${v >= 1024 ** 4 ? 'TiB' : 'GiB'}`
    : 'Unknown';
const created = (r: any) => {
  const value = r.created ?? r.properties?.creation?.rawvalue ?? r.properties?.creation?.value;
  const numeric = typeof value === 'number' || (typeof value === 'string' && /^\d+(\.\d+)?$/.test(value));
  const time = numeric ? Number(value) * 1000 : Date.parse(value);
  return Number.isFinite(time) ? time : null;
};
const date = (r: any) => (created(r) === null ? 'Not reported' : new Date(created(r)!).toLocaleString());
const kind = (r: any) => (r.type === 'qemu' ? 'VM' : r.type === 'lxc' ? 'LXC' : 'Snapshot');
const title = (r: any) => r.volid?.split('/').pop() || r.name || r.id;
function PointIcon({ point }: { point: any }) {
  const Icon = point.type === 'qemu' ? Monitor : point.type === 'lxc' ? Box : Database;
  return (
    <span className={`restore-point-icon ${point.type || 'snapshot'}`}>
      <Icon size={20} />
    </span>
  );
}
export type RestoreListState = {
  entry: string;
  search: string;
  type: string;
  protection: string;
  period: string;
  layout: string;
  selected: string;
  page: number;
  pageSize: number;
  scroll: number;
  tableScroll: number;
};
export default function Restore({
  navigation,
  returnList,
}: {
  navigation?: import('react').ReactNode;
  returnList?: React.MutableRefObject<RestoreListState | null>;
}) {
  const [params, setParams] = useSearchParams(),
    location = useLocation(),
    navigate = useNavigate();
  const [saved] = useState(() => (returnList?.current?.entry === location.key ? returnList.current : null));
  const table = useRef<HTMLDivElement>(null),
    pendingScroll = useRef(saved);
  const node = params.get('node') || 'all',
    archiveOnly = params.get('type') === 'archive';
  function setNode(value: string) {
    const next = new URLSearchParams(params);
    if (value === 'all') next.delete('node');
    else next.set('node', value);
    setParams(next, { replace: true, preventScrollReset: true });
  }
  const dashboard = useApi<any>('/dashboard', null);
  const guestNames = new Map(
    (dashboard.data?.guests || []).map((g: any) => [JSON.stringify([g.node, g.type, String(g.id)]), g.name]),
  );
  const live = useApi<any>('/restore', null),
    session = useApi<any>('/auth/me', null),
    tasks = useApi<any>('/proxmox/tasks?hours=720', null);
  const [search, setSearch] = useState(saved?.search ?? ''),
    [type, setType] = useState(saved?.type ?? (archiveOnly ? 'archive' : 'all')),
    [protection, setProtection] = useState(saved?.protection ?? 'all'),
    [period, setPeriod] = useState(saved?.period ?? 'all'),
    [layout, setLayout] = useState(saved?.layout ?? 'list'),
    [selected, setSelected] = useState(saved?.selected ?? (params.get('archive') || '')),
    [page, setPage] = useState(saved?.page ?? 0),
    [modal, setModal] = useState<any>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [closed, setClosed] = useState(true),
    [pageSize, setPageSize] = useState(saved?.pageSize ?? 10),
    [trendDays, setTrendDays] = useState('7'),
    [operation, setOperation] = useState<any>(null);
  const points = distinctBackupPoints(
      (live.data?.points || []).filter((r: any) => node === 'all' || r.node === node),
      params.get('inspect') || params.get('archive') || selected,
    ).filter((r: any) => !params.get('storage') || r.storage === params.get('storage')),
    snapshots = node !== 'all' || params.get('storage') ? [] : live.data?.snapshots || [],
    admin = ['admin', 'owner'].includes(session.data?.user?.role),
    rows = [
      ...points.map((r: any) => ({
        ...r,
        guestName: r.guestName || guestNames.get(JSON.stringify([r.node, r.type, String(r.vmid)])),
        __key: r.id,
        __snapshot: false,
      })),
      ...snapshots.map((r: any) => ({ ...r, __key: 'snapshot:' + r.id, __snapshot: true, type: 'snapshot' })),
    ],
    archiveComplete = !live.error && archiveScopeComplete(live.data, node === 'all' ? '' : node),
    complete = node !== 'all' || params.get('storage') ? archiveComplete : inventoryComplete(live.data, live.error);
  const summaryReading = complete && live.data ? { ...live, data: { ...live.data, errors: [] } } : live;
  const detailId = params.get('inspect') || params.get('archive');
  useEffect(() => {
    if (detailId) setSelected(detailId);
    setClosed(!detailId);
  }, [detailId]);
  const closeDetails = () => {
    if (location.state?.restoreList) {
      navigate(-1);
      return;
    }
    const next = new URLSearchParams(params);
    next.delete('inspect');
    next.delete('archive');
    setParams(next, { replace: true, preventScrollReset: true });
  };
  const listComplete = type === 'all' || type === 'snapshot' ? complete : archiveComplete;
  const filtered = rows
    .filter(
      (r: any) =>
        (!params.get('storage') || (!r.__snapshot && r.storage === params.get('storage'))) &&
        (type === 'all' || (type === 'archive' ? !r.__snapshot : r.type === type)) &&
        (node === 'all' || r.node === node) &&
        (protection === 'all' ||
          (r.__snapshot ? 'unknown' : r.protected ? 'protected' : 'unprotected') === protection) &&
        (period === 'all' || (created(r) !== null && created(r)! >= Date.now() - Number(period) * 86400000)) &&
        JSON.stringify(r).toLowerCase().includes(search.toLowerCase()),
    )
    .sort((a: any, b: any) => (created(b) || 0) - (created(a) || 0));
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize)),
    actual = Math.min(page, pages - 1),
    shown = filtered.slice(actual * pageSize, actual * pageSize + pageSize),
    current = filtered.find((r: any) => r.__key === selected) || filtered[0];
  const inspected = filtered.find((row: any) => row.__key === selected);
  useEffect(() => {
    if (!closed && live.data && !inspected) setClosed(true);
  }, [closed, selected, !!inspected, !!live.data]);
  const filterKey = JSON.stringify([search, type, node, protection, period, pageSize]),
    priorFilters = useRef(filterKey);
  useEffect(() => {
    if (priorFilters.current !== filterKey) setPage(0);
    priorFilters.current = filterKey;
  }, [filterKey]);
  // Restore after the departing dialog releases its scroll lock.
  useEffect(() => {
    const snapshot = pendingScroll.current;
    if (!snapshot || !live.data) return;
    if (table.current) table.current.scrollTop = snapshot.tableScroll;
    if (window.scrollY !== snapshot.scroll) window.scrollTo(0, snapshot.scroll);
    pendingScroll.current = null;
  }, [live.data]);
  const destinationsLink = (
    <Link
      to={'/backups?tab=Destinations' + (node === 'all' ? '' : '&node=' + encodeURIComponent(node))}
      state={{ fromRestore: true }}
      onClick={() => {
        if (returnList)
          returnList.current = {
            entry: location.key,
            search,
            type,
            protection,
            period,
            layout,
            selected,
            page: actual,
            pageSize,
            scroll: window.scrollY,
            tableScroll: table.current?.scrollTop || 0,
          };
      }}
    >
      Check backup destinations
    </Link>
  );
  const dates = rows
      .map(created)
      .filter((v): v is number => v !== null)
      .sort((a: number, b: number) => a - b),
    total =
      points.every((r: any) => typeof r.size === 'number' && Number.isFinite(r.size) && r.size >= 0) &&
      (points.length || archiveComplete)
        ? points.reduce((n: number, r: any) => n + r.size, 0)
        : null;
  const operations = (tasks.data?.tasks || [])
      .filter((r: any) => node === 'all' || r.node === node)
      .filter((r: any) => /restore/i.test(r.type || ''))
      .sort((a: any, b: any) => (b.starttime || 0) - (a.starttime || 0)),
    successful = operations.filter((r: any) => backupOutcome(r) === 'Successful').length;
  const resetFilters = (keepNode = false) => {
    setPage(0);
    setSearch('');
    setType('all');
    if (!keepNode) setNode('all');
    setProtection('all');
    setPeriod('all');
  };
  const stats = [
    [
      Archive,
      'Total Restore Points',
      complete ? points.length + snapshots.length : 'Unknown',
      'Archives and snapshots',
    ],
    [HardDrive, 'Archive Storage', bytes(total), 'Known Proxmox archive sizes'],
    [
      Calendar,
      'Oldest Restore Point',
      dates.length
        ? new Date(dates[0]).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
        : 'Not reported',
      'Oldest reported creation date',
    ],
    [
      Clock,
      'Latest Restore Point',
      dates.length
        ? new Date(dates[dates.length - 1]).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
        : 'Not reported',
      'Latest reported creation date',
    ],
    [
      RotateCcw,
      'Successful Restores',
      inventoryComplete(tasks.data, tasks.error) ? successful : 'Unknown',
      'Returned 30-day Proxmox tasks',
    ],
  ];
  const select = (r: any, inspect = false) => {
    setSelected(r.__key);
    setClosed(!inspect);
    if (inspect) {
      const next = new URLSearchParams(params);
      next.set('inspect', r.__key);
      setParams(next, { state: { restoreList: true }, preventScrollReset: true });
    }
  };
  const grouped = new Map<string, any>();
  for (const r of rows) {
    const t = created(r);
    if (t === null || t < Date.now() - Number(trendDays) * 86400000) continue;
    const d = new Date(t),
      day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
      item = grouped.get(day) || { day, VM: 0, LXC: 0, Snapshot: 0 };
    item[kind(r)]++;
    grouped.set(day, item);
  }
  const trend = [...grouped.values()].sort((a, b) => a.day.localeCompare(b.day));
  const storageTypes = ['VM', 'LXC', 'Snapshot'].map((name, i) => ({
      name,
      color: ['#168dff', '#00d5a0', '#ac56ef'][i],
      size: rows
        .filter((r: any) => kind(r) === name && typeof r.size === 'number' && Number.isFinite(r.size) && r.size >= 0)
        .reduce((n: number, r: any) => n + r.size, 0),
      unknown: rows.filter(
        (r: any) => kind(r) === name && !(typeof r.size === 'number' && Number.isFinite(r.size) && r.size >= 0),
      ).length,
    })),
    knownBytes = storageTypes.reduce((n, r) => n + r.size, 0);
  let angle = 0;
  const gradient = storageTypes
    .map(r => {
      const old = angle;
      angle += knownBytes ? (r.size / knownBytes) * 100 : 0;
      return `${r.color} ${old}% ${angle}%`;
    })
    .join(',');

  const run = async (e: any) => {
    e.preventDefault();
    if (busy || !admin || live.error || modal?.__snapshot) return;
    setBusy(true);
    setError('');
    try {
      const body = Object.fromEntries(new FormData(e.currentTarget));
      const r = await confirmedApi(`/restore/${encodeURIComponent(modal.id)}/run`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setMessage(`Restore submitted: ${r.result?.task || 'request accepted'}. Check task logs for completion.`);
      setModal(null);
      await tasks.refresh();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const rollback = async (r: any) => {
    if (busy || !admin || live.error) return;
    setBusy(true);
    setError('');
    try {
      await confirmedApi(`/truenas/snapshot/${encodeURIComponent(r.id)}/rollback`, { method: 'POST', body: '{}' });
      setMessage('Snapshot rollback submitted. Check provider jobs for completion.');
      setModal(null);
      await Promise.all([live.refresh(), tasks.refresh()]);
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const restore = (r: any) => {
    if (!admin || live.error || busy) return;
    setError('');
    setModal(r);
  };
  return (
    <section className="restore-overview restore-redesign">
      <div className="page-header">
        <div>
          <h1>
            <PageIcon name="backups" className="page-title-icon" />
            Restore Points
          </h1>
          <p>Browse backup archives and snapshots, inspect their details and restore your data.</p>
          {params.get('storage') && (
            <p role="status">
              Backup datasets · Storage: <strong>{params.get('storage')}</strong>{' '}
              <Link to="/backups?tab=Restore%20Points">Show all backups</Link>
            </p>
          )}
        </div>
        <div className="header-actions">
          <Link className="btn secondary" to="/users?tab=Audit%20Logs">
            <FileText size={14} /> View Audit Logs
          </Link>
          <RefreshButton
            className="btn secondary"
            aria-busy={live.loading || busy}
            disabled={live.loading || busy}
            onClick={() => Promise.all([live.refresh(), tasks.refresh()])}
          >
            <RefreshCw size={14} /> Refresh
          </RefreshButton>
          <Link className="btn primary" to="/backups?action=Run%20Backup">
            <Plus size={14} /> Create Restore Point
          </Link>
        </div>
      </div>
      <div className="restore-stats metric-grid">
        {stats.map(([Icon, label, value, sub]: any, i: number) => (
          <button
            className="card"
            key={label}
            disabled={!live.data || !!live.error || (i === 4 && successful === 0)}
            onClick={() => {
              if (i === 4) {
                setOperation(operations.find((r: any) => backupOutcome(r) === 'Successful'));
                return;
              }
              resetFilters(true);
              if (i === 1) setType('archive');
              if (i === 2 || i === 3) {
                const sorted = [...rows].filter(r => created(r) !== null).sort((a, b) => created(a)! - created(b)!);
                const r = i === 2 ? sorted[0] : sorted.at(-1);
                if (r) select(r);
              }
            }}
          >
            <span className="restore-stat-icon">
              <Icon size={24} />
            </span>
            <div>
              <small>{label}</small>
              <strong>{cardValue(value, label === 'Successful Restores' ? tasks : summaryReading)}</strong>
              <small className="muted">{sub}</small>
            </div>
          </button>
        ))}
      </div>
      {navigation}
      {(error || live.error) && (
        <div className="restore-error" role="alert">
          <span>{error || `Unable to load restore points: ${live.error}`}</span>
          <button
            className="btn secondary"
            aria-busy={live.loading}
            disabled={live.loading}
            onClick={() => {
              setError('');
              live.refresh();
            }}
          >
            Retry
          </button>
        </div>
      )}
      {!complete && live.data && !live.error && (
        <p className="restore-coverage">
          <Info size={14} /> Some providers could not report their complete inventory. Lists and charts contain only
          returned points. {!!filtered.length && destinationsLink}
        </p>
      )}
      {message && (
        <p role="status">
          {message} <Link to="/proxmox?tab=Tasks%20%26%20Logs">View task logs</Link>
        </p>
      )}

      <div className={`restore-workspace ${closed ? 'restore-detail-closed' : ''}`}>
        <div className="restore-main">
          <Card className="restore-list-card">
            <div className="restore-toolbar">
              <PageFilter apply={setSearch}>
                <label className="restore-search">
                  <Search size={14} />
                  <input
                    aria-label="Search restore points"
                    placeholder="Search archive, guest or dataset..."
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    onInput={e => setSearch(e.currentTarget.value)}
                  />
                </label>
              </PageFilter>
              <select aria-label="Restore point type" value={type} onChange={e => setType(e.target.value)}>
                <option value="all">All Types</option>
                <option value="archive">VM / LXC Archives</option>
                <option value="qemu">VM</option>
                <option value="lxc">LXC</option>
                <option value="snapshot">Snapshot</option>
              </select>
              <select aria-label="Restore point node" value={node} onChange={e => setNode(e.target.value)}>
                <option value="all">All Nodes</option>
                {Array.from(
                  new Set<string>(
                    [
                      ...(node === 'all' ? [] : [node]),
                      ...(live.data?.points || []).map((r: any) => r.node),
                      ...(live.data?.archiveInventory?.completeNodes || []),
                      ...(live.data?.archiveInventory?.issues || []).map((i: any) => i.node),
                    ].filter(Boolean),
                  ),
                ).map(n => (
                  <option key={n}>{n}</option>
                ))}
              </select>
              <select
                aria-label="Restore point protection"
                value={protection}
                onChange={e => setProtection(e.target.value)}
              >
                <option value="all">All Protection</option>
                <option value="protected">Protected</option>
                <option value="unprotected">Unprotected</option>
                <option value="unknown">Not reported</option>
              </select>
              <select aria-label="Restore point period" value={period} onChange={e => setPeriod(e.target.value)}>
                <option value="all">All Dates</option>
                <option value="7">Last 7 days</option>
                <option value="30">Last 30 days</option>
                <option value="90">Last 90 days</option>
              </select>
              <button
                className="restore-icon-button"
                aria-label="Reset restore filters"
                title="Reset filters"
                onClick={() => resetFilters()}
              >
                <RefreshCw size={15} />
              </button>
              <div className="restore-layout">
                <button
                  aria-label="List view"
                  aria-pressed={layout === 'list'}
                  onClick={() => setLayout('list')}
                  data-icon-control
                >
                  <List size={16} />
                </button>
                <button
                  aria-label="Grid view"
                  aria-pressed={layout === 'grid'}
                  onClick={() => setLayout('grid')}
                  data-icon-control
                >
                  <LayoutGrid size={16} />
                </button>
              </div>
            </div>
            {layout === 'list' ? (
              <div className="table-wrap" ref={table}>
                <table className="restore-table single-line-table">
                  <thead>
                    <tr>
                      {['Name', 'Type', 'Target / Source', 'Created', 'Size', 'Protection', 'Actions'].map(t => (
                        <th key={t}>{t}</th>
                      ))}
                    </tr>
                  </thead>
                  <SelectionBody>
                    {shown.map((r: any) => (
                      <InspectableRow
                        key={r.__key}
                        className={current?.__key === r.__key ? 'selected' : ''}
                        inspectOnActivate
                        onInspect={() => select(r, true)}
                        aria-label={`Restore point ${r.__key}`}
                      >
                        <td>
                          <button className="restore-row-name" onClick={() => select(r)}>
                            <PointIcon point={r} />
                            <span>
                              <b title={r.volid || r.name}>{title(r)}</b>
                              <small className="restore-mobile-guest">
                                {r.vmid ? [kind(r), r.vmid, r.guestName].filter(Boolean).join(' · ') : r.dataset}
                              </small>
                              <small>{r.storage || r.dataset || r.node || 'Source not reported'}</small>
                            </span>
                          </button>
                        </td>
                        <td>
                          <Badge tone={r.type === 'lxc' ? 'purple' : 'blue'}>{kind(r)}</Badge>
                        </td>
                        <td>
                          {r.vmid ? `Guest ${r.vmid}` : r.dataset || r.node || 'Not reported'}
                          <small>{r.vmid ? [r.guestName, r.node].filter(Boolean).join(' · ') : ''}</small>
                        </td>
                        <td>{date(r)}</td>
                        <td>{bytes(r.size)}</td>
                        <td>
                          {!r.__snapshot ? (
                            <Badge tone={r.protected ? 'green' : 'gray'}>
                              {r.protected ? 'Protected' : 'Unprotected'}
                            </Badge>
                          ) : (
                            'Not reported'
                          )}
                        </td>
                        <td>
                          <div className="backup-row-actions">
                            <button
                              className="restore-icon-button"
                              aria-label={`View restore point ${r.id}`}
                              title="View restore point"
                              onClick={() => select(r, true)}
                            >
                              <Eye size={15} />
                            </button>
                            <button
                              className="restore-icon-button"
                              aria-label={`Restore ${r.id}`}
                              title={!r.__snapshot ? 'Restore to a new guest' : 'Rollback snapshot'}
                              aria-busy={!!busy}
                              disabled={!admin || busy || !!live.error}
                              onClick={() => {
                                select(r);
                                restore(r);
                              }}
                            >
                              <RotateCcw size={15} />
                            </button>
                          </div>
                        </td>
                      </InspectableRow>
                    ))}
                  </SelectionBody>
                </table>
              </div>
            ) : (
              <div className="restore-point-grid">
                {shown.map((r: any) => (
                  <div className={`backup-grid-card ${current?.__key === r.__key ? 'selected' : ''}`} key={r.__key}>
                    <button className="backup-grid-select" onClick={() => select(r, true)}>
                      <PointIcon point={r} />
                      <b>{title(r)}</b>
                      <small>
                        {kind(r)} · {r.node || r.dataset}
                      </small>
                      <small>{date(r)}</small>
                      <strong>{bytes(r.size)}</strong>
                    </button>
                    <div className="backup-row-actions">
                      <button
                        className="restore-icon-button"
                        aria-label={`View restore point ${r.id}`}
                        onClick={() => select(r, true)}
                      >
                        <Eye size={15} />
                      </button>
                      <button
                        className="restore-icon-button"
                        aria-label={`Restore ${r.id}`}
                        disabled={!admin || busy || !!live.error}
                        onClick={() => {
                          select(r);
                          restore(r);
                        }}
                      >
                        <RotateCcw size={15} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {!filtered.length && (
              <div className="restore-empty">
                <Archive size={30} />
                <b>
                  {live.loading && !live.data ? (
                    <ReportLoading inline />
                  ) : !listComplete ? (
                    'Restore points unavailable'
                  ) : (
                    'No matching restore points'
                  )}
                </b>
                <small>
                  {live.error
                    ? 'Use Retry to request the inventory again.'
                    : !listComplete
                      ? 'Inventory incomplete or unavailable'
                      : 'Archives and snapshots will appear when reported by a connected provider.'}
                </small>
                {!listComplete && !live.loading && destinationsLink}
              </div>
            )}
            <Pagination
              className="restore-pagination"
              label="Restore points"
              total={filtered.length}
              page={actual}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
            />
          </Card>
        </div>
        <Modal open={!closed && !!inspected} title="Restore Point Details" onClose={closeDetails}>
          {' '}
          <Card className="restore-detail-card">
            {inspected ? (
              <>
                <div className="restore-detail-identity">
                  <PointIcon point={inspected} />
                  <div>
                    <b>{title(inspected)}</b>
                    <small>
                      {kind(inspected)} · {inspected.node || inspected.dataset || 'Source not reported'}
                    </small>
                    <small>
                      <Clock size={12} /> {date(inspected)}
                    </small>
                  </div>
                </div>
                <section>
                  <h4>{inspected.__snapshot ? 'Snapshot Overview' : 'Archive Overview'}</h4>
                  <dl className="restore-facts">
                    {Object.entries({
                      Name: inspected.volid || inspected.name,
                      Type: kind(inspected),
                      Node: inspected.node || 'Not reported',
                      Storage: inspected.storage || inspected.dataset,
                      Guest: [inspected.vmid, inspected.guestName].filter(Boolean).join(' · ') || 'Not reported',
                      Created: date(inspected),
                      Size: bytes(inspected.size),
                      Protection: !inspected.__snapshot
                        ? inspected.protected
                          ? 'Protected'
                          : 'Unprotected'
                        : 'Not reported',
                    }).map(([k, v]) => (
                      <div key={k}>
                        <dt>{k}</dt>
                        <dd>{String(v ?? 'Not reported')}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
                <section>
                  <h4>Restore Destination</h4>
                  <p>
                    {!inspected.__snapshot
                      ? 'Restore into a new VM or container. Existing guest IDs are not overwritten. Local archives stay on their source node; cross-node restores require verified shared storage.'
                      : 'Rollback returns this dataset to its snapshot contents. Review the selected snapshot before continuing.'}
                  </p>
                </section>
                <section className="restore-detail-actions">
                  <button
                    className="btn primary"
                    aria-busy={!!busy}
                    disabled={!admin || busy || !!live.error}
                    onClick={() => restore(inspected)}
                  >
                    <RotateCcw size={14} />
                    {!inspected.__snapshot ? 'Restore to New Guest' : 'Rollback Snapshot'}
                  </button>
                  <Link className="btn secondary" to="/backups?action=Run%20Backup">
                    <Plus size={14} /> Create Backup
                  </Link>
                  <Link className="btn secondary" to="/proxmox?tab=Tasks%20%26%20Logs">
                    <FileText size={14} /> View Tasks &amp; Logs
                  </Link>
                  {!admin && (
                    <small className="muted">An administrator can restore archives and roll back snapshots.</small>
                  )}
                </section>
              </>
            ) : (
              <div className="restore-empty">
                <Archive size={30} />
                <p>Select a restore point to inspect its details.</p>
              </div>
            )}
          </Card>
        </Modal>
      </div>
      <div className="restore-analytics">
        <Card className="restore-trend">
          <div className="restore-analytics-head">
            <h3>Restore Points by Creation Date</h3>
            <select
              aria-label="Restore creation chart period"
              value={trendDays}
              onChange={e => setTrendDays(e.target.value)}
            >
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
              <option value="90">Last 90 days</option>
            </select>
          </div>
          <div className="restore-chart-legend">
            {storageTypes.map(r => (
              <button
                key={r.name}
                onClick={() => setType(r.name === 'VM' ? 'qemu' : r.name === 'LXC' ? 'lxc' : 'snapshot')}
              >
                <i style={{ background: r.color }} />
                {r.name}
              </button>
            ))}
          </div>
          {trend.length ? (
            <ResponsiveContainer width="100%" height={155}>
              <BarChart data={trend}>
                <CartesianGrid vertical={false} stroke="#18354a" />
                <XAxis
                  dataKey="day"
                  tick={{ fontSize: 9 }}
                  tickFormatter={v =>
                    new Date(v + 'T00:00:00').toLocaleDateString([], { month: 'short', day: 'numeric' })
                  }
                />
                <YAxis allowDecimals={false} width={25} tick={{ fontSize: 9 }} />
                <Tooltip contentStyle={{ background: '#0d1e2d', border: '1px solid #294158', fontSize: 11 }} />
                {storageTypes.map(r => (
                  <Bar key={r.name} dataKey={r.name} stackId="points" fill={r.color} isAnimationActive={false} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <p className="restore-chart-empty">No dated restore points in this period.</p>
          )}
          <small className="muted">Creation dates of returned points; not historical inventory totals.</small>
        </Card>
        <Card className="restore-storage-chart">
          <h3>Storage Usage by Type</h3>
          <div className="restore-storage-summary">
            <div
              className="restore-storage-ring"
              style={{ background: knownBytes ? `conic-gradient(${gradient})` : '#294158' }}
            >
              <strong>
                {live.data && !live.error && (knownBytes > 0 || (complete && !storageTypes.some(r => r.unknown)))
                  ? bytes(knownBytes)
                  : 'Unknown'}
                <small>Known sizes</small>
              </strong>
            </div>
            <div className="restore-storage-legend">
              {storageTypes.map(r => (
                <button
                  key={r.name}
                  onClick={() => setType(r.name === 'VM' ? 'qemu' : r.name === 'LXC' ? 'lxc' : 'snapshot')}
                >
                  <i style={{ background: r.color }} />
                  <span>{r.name}</span>
                  <b>{knownBytes ? Math.round((r.size / knownBytes) * 100) + '%' : '—'}</b>
                </button>
              ))}
            </div>
          </div>
          <small className="muted">
            {storageTypes.reduce((n, r) => n + r.unknown, 0)} points have unreported sizes. Shared archives are counted
            once.
          </small>
        </Card>
        <Card className="restore-operations">
          <div className="restore-analytics-head">
            <h3>Recent Restore Operations</h3>
            <Link to="/proxmox?tab=Tasks%20%26%20Logs">View all →</Link>
          </div>
          {tasks.error ? (
            <p className="restore-chart-empty">Restore task history unavailable.</p>
          ) : operations.length ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Target / Node</th>
                    <th>Started</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <SelectionBody>
                  {operations.slice(0, 5).map((r: any) => (
                    <InspectableRow
                      key={r.upid}
                      onInspect={() => setOperation(r)}
                      aria-label={`Restore operation ${r.upid}`}
                    >
                      <td>
                        <button className="restore-operation-link" onClick={() => setOperation(r)}>
                          {r.id || r.type}
                          <small>{r.node}</small>
                        </button>
                      </td>
                      <td>
                        {Number.isFinite(r.starttime) ? new Date(r.starttime * 1000).toLocaleString() : 'Not reported'}
                      </td>
                      <td>
                        <Badge
                          tone={
                            backupOutcome(r) === 'Successful' ? 'green' : backupOutcome(r) === 'Failed' ? 'red' : 'blue'
                          }
                        >
                          {backupOutcome(r)}
                        </Badge>
                      </td>
                    </InspectableRow>
                  ))}
                </SelectionBody>
              </table>
            </div>
          ) : (
            <p className="restore-chart-empty">
              {tasks.loading ? <ReportLoading /> : 'No restore operations in the returned task history.'}
            </p>
          )}
          <small className="muted">
            Returned Proxmox tasks from the last 30 days; provider limits may truncate coverage.
          </small>
        </Card>
      </div>
      {!!live.data?.errors?.length && (
        <Card className="restore-diagnostics">
          <details>
            <summary>Connection diagnostics</summary>
            {live.data.errors.map((e: string, i: number) => (
              <p key={i}>{e}</p>
            ))}
          </details>
        </Card>
      )}
      <Modal open={!!operation} title="Restore Task Details" onClose={() => setOperation(null)}>
        {operation && (
          <>
            <dl className="restore-facts">
              {Object.entries({
                Task: operation.upid,
                Type: operation.type,
                Node: operation.node,
                Target: operation.id,
                Outcome: backupOutcome(operation),
                'Provider status': operation.exitstatus || operation.status,
              }).map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{String(v ?? 'Not reported')}</dd>
                </div>
              ))}
            </dl>
            <Link className="btn secondary" to="/proxmox?tab=Tasks%20%26%20Logs">
              View Tasks &amp; Logs
            </Link>
          </>
        )}
      </Modal>
      <Modal
        open={!!modal}
        title={modal?.__snapshot ? 'Rollback Snapshot' : 'Restore to New Guest'}
        onClose={() => !busy && setModal(null)}
      >
        {modal?.__snapshot ? (
          <div className="restore-rollback-review">
            <h3>{modal.name || modal.id}</h3>
            <p>
              Rollback returns this dataset to the selected snapshot contents. Review the dataset and creation date
              before continuing.
            </p>
            <p>
              {modal.dataset || 'Dataset not reported'} · {date(modal)}
            </p>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <button
              className="btn danger"
              aria-busy={!!busy}
              disabled={busy || !!live.error || !admin}
              onClick={() => rollback(modal)}
            >
              {busy ? 'Submitting...' : 'Confirm Snapshot Rollback'}
            </button>
          </div>
        ) : (
          modal && <RestoreDestinationForm key={modal.id} archive={modal} busy={busy} error={error} onSubmit={run} />
        )}
      </Modal>
    </section>
  );
}
