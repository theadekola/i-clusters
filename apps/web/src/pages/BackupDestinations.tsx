import { PageFilter } from '../components/WorkspaceSearch';
import { chartColors as colors } from '../chart-colors';
import { backupArchivesLocation } from '../backup-selection';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import { isActionCancelled } from '../action-cancellation';
import RefreshButton from '../components/RefreshButton';
import { cardValue } from '../components/ReportLoading';
import ReportLoading from '../components/ReportLoading';
import { reportValue } from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import '../backup-status.css';
import PageIcon from '../components/PageIcon';
import StorageRegistration from '../components/StorageRegistration';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Database,
  Server,
  CheckCircle,
  AlertTriangle,
  PieChart as PieIcon,
  Search,
  RefreshCw,
  Plus,
  Play,
  FileText,
  HardDrive,
  Network,
  Folder,
  Pencil,
  Eye,
  X,
  ChevronLeft,
  ChevronRight,
  Info,
  Clock,
  ArrowUpRight,
} from 'lucide-react';
import { useApi, refreshResources, useResourceRefresh } from '../hooks';
import { api, confirmedApi } from '../api';
import { storageCapacity } from '../storage-presentation';
import { distinctStorage, inventoryComplete } from '../proxmox-state';
import { destinationCategory as category, destinationReading, destinationEndpoint } from '../destination-presentation';
import { Card, Badge, Tabs, Modal } from '../components/UI';

const bytes = (v: any) =>
  Number.isFinite(v) && v >= 0
    ? `${(v / (v >= 1024 ** 4 ? 1024 ** 4 : 1024 ** 3)).toFixed(1)} ${v >= 1024 ** 4 ? 'TiB' : 'GiB'}`
    : 'Unknown';
const tone = (status: string) => (status === 'online' ? 'green' : status === 'offline' ? 'red' : 'gray');
const label = (status: string) =>
  ({ online: 'Online', offline: 'Offline', disabled: 'Disabled', unknown: 'Unknown' })[status] || 'Unknown';
function Usage({ row, color = '#00d598' }: { row: any; color?: string }) {
  const reading = destinationReading(row);
  return (
    <div className="destination-usage">
      <small>
        {bytes(reading.used)}
        {reading.percent === null ? '' : ` (${Math.round(reading.percent)}%)`}
      </small>
      <i
        role="img"
        aria-label={reading.percent === null ? 'Storage usage unavailable' : `${Math.round(reading.percent)}% used`}
      >
        <b style={{ width: `${reading.percent ?? 0}%`, background: color }} />
      </i>
    </div>
  );
}
export default function BackupDestinations({
  navigation,
  returnTo,
}: {
  navigation?: import('react').ReactNode;
  returnTo?: React.MutableRefObject<{ entry: string; id: string } | null>;
}) {
  const drills = useApi<any>('/recovery-tests/last-verified', null);
  const lastDrill = drills.data?.verifiedAt;
  const reports = useResourceRefresh(['/proxmox/storage', '/restore']);
  const archives = useApi<any>('/restore', null),
    location = useLocation(),
    navigate = useNavigate();
  const [params, setParams] = useSearchParams(),
    node = params.get('node') || '';
  const live = useApi<any>('/proxmox/storage', null),
    session = useApi<any>('/auth/me', null);
  const returning = returnTo?.current?.entry === location.key ? returnTo.current.id : '';
  const [search, setSearch] = useState(''),
    [type, setType] = useState('all'),
    [status, setStatus] = useState('all'),
    [selected, setSelected] = useState(returning),
    [closed, setClosed] = useState(!returning),
    [page, setPage] = useState(0),
    [limit, setLimit] = useState(6),
    [checked, setChecked] = useState<string[]>([]);
  const [modal, setModal] = useState<'add' | 'test' | 'summary' | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [checks, setChecks] = useState<any[]>([]);
  const run = useRef<AbortController | null>(null),
    writing = useRef(false);
  useEffect(() => () => run.current?.abort(), []);
  const raw = (Array.isArray(live.data?.resources) ? live.data.resources : []).filter(
    (r: any) =>
      String(r.content || '')
        .split(',')
        .map((s: string) => s.trim())
        .includes('backup') &&
      (!node || r.node === node),
  );
  const coverage = archives.error ? null : archives.data?.archiveInventory;
  const key = (row: any) => JSON.stringify([row.node, row.storage]);
  const counts = new Map<string, number>((coverage?.destinations || []).map((row: any) => [key(row), row.count]));
  const issues = new Map<string, any>((coverage?.issues || []).map((row: any) => [key(row), row]));
  function present(row: any) {
    const identity = key({ node: row.node, storage: row.name });
    const issue = issues.get(identity) || issues.get(key({ node: row.node }));
    const archiveIssue = issue?.message || archives.error;
    let archiveStatus: number | string = counts.get(identity) ?? 'Unknown';
    if (archiveIssue || ['offline', 'disabled'].includes(row.status)) archiveStatus = 'Unavailable';
    if (archiveIssue && /permission|privilege|denied|forbidden|\b403\b/i.test(archiveIssue))
      archiveStatus = 'Permissions';
    return {
      ...row,
      ...destinationReading(row),
      archiveStatus,
      archiveIssue,
      checkedAt: issue || counts.has(identity) ? coverage?.checkedAt : null,
    };
  }
  const missingIssues = (coverage?.issues || []).filter(
    (issue: any) =>
      (!node || issue.node === node) &&
      !raw.some((row: any) => row.node === issue.node && (!issue.storage || row.name === issue.storage)),
  );
  const pinned = raw.find((r: any) => r.id === selected);
  const rows = distinctStorage(raw).map(row =>
      present(!closed && pinned?.shared === true && row.shared === true && row.name === pinned.name ? pinned : row),
    ),
    capacity = storageCapacity(rows),
    complete = inventoryComplete(live.data, live.error) && live.data?.coverage?.complete !== false,
    admin = ['owner', 'admin'].includes(session.data?.user?.role);
  const known = !!live.data && !live.error && (capacity.measured.length > 0 || (complete && rows.length === 0)),
    partial = capacity.partial || !complete || rows.some(row => row.shared == null);
  const filtered = rows.filter(
    row =>
      (type === 'all' || (type.startsWith('category:') ? category(row) === type.slice(9) : row.type === type)) &&
      (status === 'all' ||
        (status === 'attention' ? ['offline', 'disabled'].includes(row.status) : row.status === status)) &&
      `${row.name} ${row.type} ${row.node} ${destinationEndpoint(row)}`
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  const pages = Math.max(1, Math.ceil(filtered.length / limit)),
    actual = Math.min(page, pages - 1),
    shown = filtered.slice(actual * limit, actual * limit + limit),
    current = filtered.find(row => row.id === selected) || filtered[0];
  const selectedRows = rows.filter(row => checked.includes(row.id));
  useEffect(() => {
    setPage(0);
    setChecked([]);
  }, [search, type, status, limit, node]);
  const select = (row: any) => {
    setSearch('');
    setType('all');
    setStatus('all');
    setSelected(row.id);
    setPage(Math.floor(rows.findIndex(r => r.id === row.id) / limit));
  };
  const inspect = (row: any) => {
    setSelected(row.id);
    setClosed(false);
  };
  const reset = () => {
    setSearch('');
    setType('all');
    setStatus('all');
    setChecked([]);
    setPage(0);
  };
  const refresh = reports.refresh;
  const stats = [
    [
      Server,
      'Total Destinations',
      complete ? rows.length : 'Unknown',
      complete ? 'Shared stores counted once' : `${rows.length} destinations returned`,
    ],
    [
      CheckCircle,
      'Online',
      complete ? rows.filter(row => row.status === 'online').length : 'Unknown',
      complete
        ? `${rows.length ? Math.round((rows.filter(row => row.status === 'online').length / rows.length) * 100) : 0}% reported online`
        : 'Inventory incomplete',
    ],
    [
      AlertTriangle,
      'Offline / Disabled',
      complete ? rows.filter(row => ['offline', 'disabled'].includes(row.status)).length : 'Unknown',
      'Reported provider state',
    ],
    [
      Database,
      'Total Storage Capacity',
      bytes(known ? capacity.capacity : null),
      partial ? 'Known capacity / partial inventory' : 'Across backup destinations',
    ],
    [
      PieIcon,
      'Used Storage',
      bytes(known ? capacity.used : null),
      known && capacity.usedCapacity && capacity.used != null
        ? `${Math.round((capacity.used / capacity.usedCapacity) * 100)}% of measured capacity`
        : 'Usage readings unavailable',
    ],
  ];
  const test = async (list: any[]) => {
    if (run.current || writing.current || !list.length || live.error) return;
    const controller = new AbortController();
    run.current = controller;
    setChecks([]);
    setError('');
    setModal('test');
    setBusy(true);
    try {
      for (let offset = 0; offset < list.length && !controller.signal.aborted; offset += 4) {
        const results = await Promise.all(
          list.slice(offset, offset + 4).map(async row => {
            try {
              const result = await api<any>(
                `/proxmox/storage/${encodeURIComponent(row.node)}/${encodeURIComponent(row.name)}?history=0`,
                { signal: controller.signal },
              );
              const issue = (result.errors || []).find((value: string) => value.startsWith('status:'));
              return {
                name: row.name,
                node: row.node,
                state: issue
                  ? 'Error'
                  : [0, false, '0'].includes(result.status?.enabled)
                    ? 'Disabled'
                    : [1, true, '1'].includes(result.status?.active)
                      ? 'Active'
                      : [0, false, '0'].includes(result.status?.active)
                        ? 'Inactive'
                        : 'Unknown',
                error: issue || '',
              };
            } catch (e: any) {
              if (isActionCancelled(e)) return;
              return { name: row.name, node: row.node, state: 'Error', error: e.message };
            }
          }),
        );
        if (!controller.signal.aborted) setChecks(old => [...old, ...results]);
      }
    } finally {
      if (run.current === controller) {
        run.current = null;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  };
  const testSelected = () =>
    test(
      raw.filter((row: any) =>
        selectedRows.some(selected =>
          selected.shared === true ? row.shared === true && row.name === selected.name : row.id === selected.id,
        ),
      ),
    );
  const grouped = ['Local', 'Network', 'Other']
    .map(name => ({ name, count: rows.filter(row => category(row) === name).length }))
    .filter(row => row.count);
  let cumulative = 0;
  const gradient = grouped
    .map((row, index) => {
      const before = cumulative;
      cumulative += rows.length ? (row.count / rows.length) * 100 : 0;
      return `${colors[index]} ${before}% ${cumulative}%`;
    })
    .join(',');
  return (
    <section className="destination-overview destination-unified">
      <div className="page-header">
        <div>
          <h1>
            <PageIcon name="backups" className="page-title-icon" />
            Destinations
          </h1>
          <p>Manage where your backups are stored. Monitor storage capacity, usage and availability.</p>
        </div>
        <div className="header-actions">
          <Link className="btn secondary" to="/proxmox?tab=Tasks%20%26%20Logs">
            <FileText size={14} /> View Logs
          </Link>
          <button
            className="btn secondary"
            aria-busy={!!busy}
            disabled={busy || !raw.length || !!live.error}
            onClick={() => test(raw)}
          >
            <Play size={14} /> Check availability
          </button>
          <button
            className="btn primary"
            aria-busy={!!busy}
            disabled={!admin || busy}
            onClick={() => {
              setError('');
              setModal('add');
            }}
          >
            <Plus size={15} /> Add Destination
          </button>
        </div>
      </div>
      <div className="destination-stats metric-grid">
        {stats.map(([Icon, title, value, sub]: any, index) => (
          <Card key={title}>
            <button
              aria-label={`Inspect ${title}`}
              onClick={() => {
                if (index < 3) {
                  reset();
                  setStatus(index === 1 ? 'online' : index === 2 ? 'attention' : 'all');
                } else setModal('summary');
              }}
            >
              <span className="destination-stat-icon">
                <Icon size={28} />
              </span>
              <span>
                <small>{title}</small>
                <strong>{cardValue(value, live)}</strong>
                <small className="muted">{sub}</small>
                {index === 4 && (
                  <i className="destination-stat-progress">
                    <b
                      style={{
                        width: `${known && capacity.usedCapacity && capacity.used != null ? (capacity.used / capacity.usedCapacity) * 100 : 0}%`,
                      }}
                    />
                  </i>
                )}
              </span>
            </button>
          </Card>
        ))}
      </div>
      {navigation}
      {location.state?.fromRestore && (
        <button className="btn secondary small" onClick={() => navigate(-1)}>
          <ChevronLeft size={14} /> Back
        </button>
      )}
      {node && (
        <p className="destination-node-filter" role="status">
          Backup destinations on <strong>{node}</strong>{' '}
          <button
            className="btn secondary small"
            onClick={() => {
              const next = new URLSearchParams(params);
              next.delete('node');
              setParams(next, { replace: true, state: location.state });
            }}
          >
            Show all nodes
          </button>
        </p>
      )}
      {missingIssues.map((issue: any) => (
        <p role="status" key={JSON.stringify([issue.node, issue.storage, issue.code])}>
          {issue.message}
        </p>
      ))}
      {(error || live.error) && (
        <div className="destination-error" role="alert">
          <span>{error || `Unable to load backup destinations: ${live.error}`}</span>
          <button
            className="btn secondary"
            aria-busy={live.loading}
            disabled={live.loading}
            onClick={() => {
              setError('');
              refresh();
            }}
          >
            Retry
          </button>
        </div>
      )}
      {message && (
        <p className="destination-message" role="status">
          {message}
        </p>
      )}
      <div className={`destination-workspace${closed ? ' details-closed' : ''}`}>
        <Card className="destination-list">
          <div className="destination-toolbar">
            <PageFilter apply={setSearch}>
              <label>
                <Search size={15} />
                <input
                  aria-label="Search backup destinations"
                  placeholder="Search destinations (name, type, location...)"
                  value={search}
                  onChange={event => setSearch(event.target.value)}
                />
              </label>
            </PageFilter>
            <select aria-label="Backup destination type" value={type} onChange={event => setType(event.target.value)}>
              <option value="all">All Types</option>
              <optgroup label="Category">
                {['Local', 'Network', 'Other'].map(name => (
                  <option key={name} value={`category:${name}`}>
                    {name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Storage type">
                {Array.from(new Set<string>(rows.map(row => row.type).filter(Boolean))).map(value => (
                  <option key={value}>{value}</option>
                ))}
              </optgroup>
            </select>
            <select aria-label="Destination status" value={status} onChange={event => setStatus(event.target.value)}>
              <option value="all">All Status</option>
              <option value="online">Online</option>
              <option value="attention">Offline / Disabled</option>
              <option value="offline">Offline</option>
              <option value="disabled">Disabled</option>
              <option value="unknown">Unknown</option>
            </select>
            <RefreshButton
              className="btn secondary"
              aria-busy={live.loading || reports.refreshing}
              disabled={live.loading || reports.refreshing}
              onClick={refresh}
            >
              <RefreshCw size={14} /> Refresh
            </RefreshButton>
          </div>
          <div className="destination-list-title">
            <div>
              <h3>Storage Destinations</h3>
              <small>Configure and manage your backup destinations.</small>
            </div>
            <div className="action-row">
              {(search || type !== 'all' || status !== 'all') && (
                <button className="destination-text-button" onClick={reset}>
                  Reset Filters
                </button>
              )}
              {closed && (
                <button className="btn secondary" disabled={!current} onClick={() => current && inspect(current)}>
                  <Eye size={13} /> Show Details
                </button>
              )}
            </div>
          </div>
          {!!selectedRows.length && (
            <div className="destination-selection">
              <span>{selectedRows.length} selected</span>
              <div className="action-row">
                <button
                  className="btn secondary"
                  aria-busy={!!busy}
                  disabled={busy || !!live.error}
                  onClick={testSelected}
                >
                  <Play size={12} /> Check Selected
                </button>
                <button className="destination-text-button" onClick={() => setChecked([])}>
                  Clear Selection
                </button>
              </div>
            </div>
          )}
          <div className="table-wrap">
            <table className="destination-table single-line-table">
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label="Select destinations on this page"
                      checked={shown.length > 0 && shown.every(row => checked.includes(row.id))}
                      onChange={event =>
                        setChecked(
                          event.target.checked
                            ? [...new Set([...checked, ...shown.map(row => row.id)])]
                            : checked.filter(id => !shown.some(row => row.id === id)),
                        )
                      }
                    />
                  </th>
                  {['Name', 'Type', 'Location / Endpoint', 'Capacity', 'Used', 'Status', 'Actions'].map(title => (
                    <th key={title}>{title}</th>
                  ))}
                </tr>
              </thead>
              <SelectionBody>
                {shown.map(row => (
                  <InspectableRow
                    key={row.id}
                    className={current?.id === row.id ? 'selected' : ''}
                    inspectOnActivate
                    onInspect={() => inspect(row)}
                    aria-label={`Backup destination ${row.name || row.id}`}
                  >
                    <td onClick={event => event.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`Select destination ${row.id}`}
                        checked={checked.includes(row.id)}
                        onChange={event =>
                          setChecked(event.target.checked ? [...checked, row.id] : checked.filter(id => id !== row.id))
                        }
                      />
                    </td>
                    <td>
                      <button
                        className="destination-name"
                        aria-label={`Inspect destination ${row.id}`}
                        onClick={() => inspect(row)}
                      >
                        <span className={`destination-point-icon ${category(row).toLowerCase()}`}>
                          {category(row) === 'Network' ? <Network size={19} /> : <HardDrive size={19} />}
                        </span>
                        <span>
                          <b>{row.name}</b>
                          <small>
                            {row.shared === true ? 'Shared' : row.shared === false ? 'Local' : 'Unknown'} · {row.node}
                          </small>
                        </span>
                      </button>
                    </td>
                    <td>
                      <Badge tone={category(row) === 'Network' ? 'green' : 'blue'}>{category(row)}</Badge>
                    </td>
                    <td>
                      <span className="destination-endpoint" title={destinationEndpoint(row)}>
                        {destinationEndpoint(row)}
                      </span>
                      <small>
                        {row.node} · {row.type || 'Unknown'}
                      </small>
                    </td>
                    <td>
                      {bytes(row.capacity)}
                      <small>Free · {bytes(row.available)}</small>
                    </td>
                    <td>
                      <Usage row={row} />
                    </td>
                    <td>
                      <Badge tone={tone(row.status)}>
                        <i className="destination-status-dot" />
                        {label(row.status)}
                      </Badge>
                      <small>Archives · {row.archiveStatus}</small>
                    </td>
                    <td>
                      <button
                        className="destination-icon-button"
                        aria-label={`Actions for destination ${row.id}`}
                        title="Destination details"
                        onClick={() => inspect(row)}
                      >
                        <Eye size={14} />
                      </button>
                    </td>
                  </InspectableRow>
                ))}
              </SelectionBody>
            </table>
          </div>
          {!filtered.length && (
            <div className="destination-empty">
              <Database size={30} />
              <b>
                {live.loading ? (
                  <ReportLoading inline />
                ) : live.error || !complete || missingIssues.length ? (
                  'Destination inventory unavailable'
                ) : (
                  'No matching backup destinations'
                )}
              </b>
              <small>
                {live.error
                  ? 'Retry to request storage readings again.'
                  : 'Backup-capable storage will appear when reported by Proxmox.'}
              </small>
              {(search || type !== 'all' || status !== 'all') && (
                <button className="btn secondary" onClick={reset}>
                  Reset Filters
                </button>
              )}
            </div>
          )}
          <Pagination
            className="destination-pagination"
            label="Destinations"
            total={filtered.length}
            page={actual}
            pageSize={limit}
            onPageChange={setPage}
            onPageSizeChange={setLimit}
            previousLabel="Previous destinations page"
            nextLabel="Next destinations page"
          />
        </Card>
        {current ? (
          <DestinationPanels
            key={current.id}
            current={current}
            backToRestore={location.state?.fromRestore ? () => navigate(-1) : undefined}
            onBrowse={() => {
              if (returnTo) returnTo.current = { entry: location.key, id: current.id };
            }}
            rows={rows}
            closed={closed || selected !== current.id}
            setClosed={setClosed}
            admin={admin}
            inventoryError={!!live.error}
            refresh={refresh}
            select={select}
            grouped={grouped}
            gradient={gradient}
            complete={complete}
            selectCategory={(name: string) => {
              setSearch('');
              setStatus('all');
              setType(`category:${name}`);
              setClosed(false);
            }}
          />
        ) : (
          <>
            {!closed && (
              <Card className="destination-details">
                <h3>Destination Details</h3>
                <div className="destination-empty">
                  <HardDrive size={30} />
                  <p>Select a destination to inspect its usage and storage content.</p>
                </div>
              </Card>
            )}
            <DestinationAnalytics
              rows={rows}
              detail={{ data: null, loading: live.loading }}
              select={select}
              grouped={grouped}
              gradient={gradient}
              complete={complete}
              selectCategory={(name: string) => setType(`category:${name}`)}
            />
          </>
        )}
      </div>
      {!!live.data?.errors?.length && (
        <Card className="destination-diagnostics">
          <details>
            <summary>Connection diagnostics · {live.data.errors.length}</summary>
            {live.data.errors.map((value: string, index: number) => (
              <p key={index}>{value}</p>
            ))}
          </details>
        </Card>
      )}
      <Modal
        open={!!modal}
        title={
          modal === 'add'
            ? 'Add Backup Destination'
            : modal === 'test'
              ? 'Destination Status Checks'
              : 'Backup Storage Summary'
        }
        onClose={() => !busy && setModal(null)}
      >
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {modal === 'add' ? (
          <StorageRegistration
            backup
            onBusy={setBusy}
            onSaved={() => {
              setModal(null);
              setMessage('Backup destination registered.');
              void refresh();
            }}
          />
        ) : modal === 'test' ? (
          <div className="destination-checks">
            <p>
              Last verified recovery drill in this cluster:{' '}
              {lastDrill
                ? new Date(lastDrill).toLocaleString()
                : drills.loading
                  ? 'Loading…'
                  : drills.error
                    ? 'Unavailable'
                    : 'None reported'}
            </p>
            {checks.map((row, index) => (
              <div key={`${row.node}/${row.name}/${index}`}>
                <span>
                  <b>{row.name}</b>
                  <small>
                    {row.node}
                    {row.error ? ` / ${row.error}` : ''}
                  </small>
                </span>
                <Badge tone={row.state === 'Active' ? 'green' : row.state === 'Error' ? 'red' : 'gray'}>
                  {row.state}
                </Badge>
              </div>
            ))}
            <p className="muted" role="status">
              {busy ? 'Checking provider storage status...' : `${checks.length} node destinations checked.`}
            </p>
            <small className="muted">Checks read provider availability. Backup integrity is not tested.</small>
          </div>
        ) : (
          <>
            <dl className="destination-facts">
              <div>
                <dt>Capacity</dt>
                <dd>{bytes(known ? capacity.capacity : null)}</dd>
              </div>
              <div>
                <dt>Used</dt>
                <dd>{bytes(known ? capacity.used : null)}</dd>
              </div>
              <div>
                <dt>Measured</dt>
                <dd>
                  {capacity.measured.length} of {rows.length} destinations
                </dd>
              </div>
            </dl>
            <p className="muted">
              Shared stores are counted once.{' '}
              {partial
                ? 'Some capacity or shared-storage readings are unavailable.'
                : 'All returned destination capacities are measured.'}{' '}
              Storage usage includes all content on the destination.
            </p>
          </>
        )}
      </Modal>
    </section>
  );
}

function DestinationPanels(props: any) {
  const { current, closed, setClosed, refresh } = props;
  const detail = useApi<any>(
    `/proxmox/storage/${encodeURIComponent(current.node)}/${encodeURIComponent(current.name)}?timeframe=week`,
    null,
  );
  return (
    <>
      <Modal open={!closed} title="Destination Details" onClose={() => setClosed(true)}>
        <DestinationDetails {...props} detail={detail} refresh={refresh} onClose={() => setClosed(true)} />
      </Modal>
      <DestinationAnalytics {...props} detail={detail} />
    </>
  );
}

function DestinationDetails({ current, detail, admin, inventoryError, refresh, onBrowse, backToRestore }: any) {
  const [tab, setTab] = useState('Overview'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [tested, setTested] = useState(false);
  const status = detail.data?.status || {},
    statusError = (detail.data?.errors || []).some((value: string) => value.startsWith('status:'));
  const reading = destinationReading(
    statusError
      ? {}
      : {
          capacity: status.total ?? current.capacity,
          used: status.used ?? current.used,
          available: status.avail ?? current.available,
        },
  );

  const reportedEnabled = [true, 1, '1'].includes(status.enabled)
    ? true
    : [false, 0, '0'].includes(status.enabled)
      ? false
      : current.status === 'disabled'
        ? false
        : null;
  const toggle = async () => {
    if (!admin || busy || inventoryError) return;
    setBusy(true);
    setError('');
    try {
      await confirmedApi(`/proxmox/storage/${encodeURIComponent(current.name)}/enabled`, {
        method: 'PUT',
        body: JSON.stringify({ enabled: reportedEnabled === false }),
      });
      setMessage('Storage configuration updated.');
      await refresh();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const check = async () => {
    setTested(true);
    await refresh();
  };
  return (
    <Card className="destination-details">
      <div className="widget-title">
        <button className="btn secondary" onClick={() => setTab('Settings')}>
          <Pencil size={13} /> Edit
        </button>
      </div>
      <div className="destination-identity">
        <span className="destination-point-icon">
          <Database size={28} />
        </span>
        <div>
          <b>
            {current.name} <Badge tone="blue">{category(current)}</Badge>
          </b>
          <small>
            {current.shared ? 'Shared backup storage' : 'Backup storage'} · {current.node}
          </small>
        </div>
        <Badge tone={tone(current.status)}>
          <i className="destination-status-dot" />
          {label(current.status)}
        </Badge>
      </div>
      <Tabs items={['Overview', 'Usage', 'Health', 'Settings']} active={tab} onChange={setTab} />
      <div className="destination-detail-body">
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {message && <p role="status">{message}</p>}
        {detail.error && (
          <p className="error" role="alert">
            Details unavailable: {detail.error}
          </p>
        )}
        {current.archiveIssue && (
          <p className="destination-archive-issue" role="status">
            {current.archiveIssue}
          </p>
        )}
        {tested && !detail.loading && !detail.error && (
          <p className="destination-check-result" role="status">
            {statusError
              ? 'Storage status unavailable.'
              : [true, 1, '1'].includes(status.active)
                ? 'Provider reports this storage active.'
                : [false, 0, '0'].includes(status.active)
                  ? 'Provider reports this storage inactive.'
                  : 'Provider did not report an active state.'}
          </p>
        )}
        {tab === 'Overview' && (
          <dl className="destination-facts">
            {Object.entries({
              Name: current.name,
              Type: `${category(current)} Storage (${current.type})`,
              Node: current.node,
              'Path / Endpoint': destinationEndpoint(current),
              Capacity: bytes(reading.capacity),
              Used: bytes(reading.used),
              Free: bytes(reading.available),
              Status: label(current.status),
              Archives: current.archiveStatus,
              'Last checked': current.checkedAt ? new Date(current.checkedAt).toLocaleString() : 'Not reported',
              Shared: current.shared === true ? 'Yes' : current.shared === false ? 'No' : 'Not reported',
              Content: current.content || 'Not reported',
            }).map(([key, value]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd>{String(value)}</dd>
              </div>
            ))}
          </dl>
        )}
        {tab === 'Usage' && (
          <div className="destination-detail-usage">
            <div
              className="destination-ring"
              style={{
                background:
                  reading.percent === null ? '#19364a' : `conic-gradient(#168dff ${reading.percent}%,#00d598 0)`,
              }}
            >
              <strong>
                {reading.percent === null ? 'N/A' : `${Math.round(reading.percent)}%`}
                <small>Used</small>
              </strong>
            </div>
            <dl className="destination-facts">
              <div>
                <dt>Used</dt>
                <dd>{bytes(reading.used)}</dd>
              </div>
              <div>
                <dt>Free</dt>
                <dd>{bytes(reading.available)}</dd>
              </div>
              <div>
                <dt>Capacity</dt>
                <dd>{bytes(reading.capacity)}</dd>
              </div>
            </dl>
            <small className="muted">Reported storage usage includes all content types.</small>
          </div>
        )}
        {tab === 'Health' && (
          <div className="destination-health">
            {[0, false, '0'].includes(status.active) ? <AlertTriangle size={28} /> : <Info size={28} />}
            <h4>Provider Storage Status</h4>
            <dl className="destination-facts">
              <div>
                <dt>Active</dt>
                <dd>
                  {statusError
                    ? 'Unavailable'
                    : [1, true, '1'].includes(status.active)
                      ? 'Yes'
                      : [0, false, '0'].includes(status.active)
                        ? 'No'
                        : 'Not reported'}
                </dd>
              </div>
              <div>
                <dt>Enabled</dt>
                <dd>{reportedEnabled === null ? 'Not reported' : reportedEnabled ? 'Yes' : 'No'}</dd>
              </div>
            </dl>
            <small className="muted">Availability does not establish disk or backup integrity.</small>
          </div>
        )}
        {tab === 'Settings' && (
          <div className="destination-settings">
            <dl className="destination-facts">
              <div>
                <dt>Storage Type</dt>
                <dd>{current.type}</dd>
              </div>
              <div>
                <dt>Content</dt>
                <dd>{current.content}</dd>
              </div>
              <div>
                <dt>Path / Endpoint</dt>
                <dd>{destinationEndpoint(current)}</dd>
              </div>
            </dl>
            <div className="action-row">
              <button
                className="btn secondary"
                aria-busy={!!busy}
                disabled={!admin || busy || inventoryError || !!detail.error || statusError || reportedEnabled === null}
                onClick={toggle}
              >
                {reportedEnabled === false ? 'Enable Destination' : 'Disable Destination'}
              </button>
              <Link className="btn secondary" to="/proxmox?tab=Storage">
                Manage Storage Configuration <ArrowUpRight size={13} />
              </Link>
            </div>
          </div>
        )}
        {!!detail.data?.errors?.length && (
          <details className="destination-detail-errors">
            <summary>Unavailable readings</summary>
            {detail.data.errors.map((value: string, index: number) => (
              <p key={index}>{value}</p>
            ))}
          </details>
        )}
      </div>
      <div className="destination-detail-actions">
        {backToRestore && (
          <button className="btn secondary" onClick={backToRestore}>
            Back
          </button>
        )}
        <RefreshButton
          local
          className="btn primary"
          aria-busy={detail.loading}
          disabled={detail.loading}
          onClick={check}
        >
          <RefreshCw size={14} /> {detail.loading ? 'Checking...' : 'Check availability'}
        </RefreshButton>
        <Link
          className="btn secondary"
          state={{ fromDestination: true }}
          onClick={onBrowse}
          to={backupArchivesLocation(current.name, current.node)}
        >
          <Folder size={14} /> Browse Archives
        </Link>
      </div>
    </Card>
  );
}

function DestinationAnalytics({ rows, current, detail, select, grouped, gradient, complete, selectCategory }: any) {
  return (
    <div className="destination-bottom">
      <Card>
        <h3>Storage Usage by Destination</h3>
        <div className="destination-usage-list">
          {rows.map((row: any, index: number) => (
            <button key={row.id} onClick={() => select(row)} title={`${row.name} / ${row.node}`}>
              <span>
                <HardDrive size={15} />
                <span>
                  {row.name}
                  <small>{row.shared ? 'Shared' : row.node}</small>
                </span>
              </span>
              <Usage row={row} color={colors[index % colors.length]} />
              <b>{bytes(row.capacity)}</b>
            </button>
          ))}
        </div>
        {!rows.length && (
          <div className="destination-empty">
            <HardDrive size={25} />
            <small>No storage readings available.</small>
          </div>
        )}
      </Card>
      <Card>
        <h3>Destination Types</h3>
        <div className="destination-distribution">
          <div
            className="destination-ring"
            role="img"
            aria-label={`${rows.length} returned destinations by type`}
            style={{ background: rows.length ? `conic-gradient(${gradient})` : '#19364a' }}
          >
            <strong>
              {complete ? rows.length : 'N/A'}
              <small>{complete ? 'Destinations' : 'Partial inventory'}</small>
            </strong>
          </div>
          <div className="destination-legend">
            {grouped.map((row: any, index: number) => (
              <button key={row.name} onClick={() => selectCategory(row.name)}>
                <i style={{ background: colors[index] }} />
                <span>{row.name}</span>
                <b>
                  {row.count} ({rows.length ? Math.round((row.count / rows.length) * 100) : 0}%)
                </b>
              </button>
            ))}
          </div>
        </div>
        {!rows.length && <small className="muted">No destination types reported.</small>}
      </Card>
      {current && (
        <Link
          className="btn secondary"
          to={
            '/monitoring?' +
            new URLSearchParams({
              tab: 'Performance Reports',
              source: 'node:' + current.node,
              pool: current.name,
              timeframe: 'week',
            })
          }
        >
          View capacity history
        </Link>
      )}
    </div>
  );
}
