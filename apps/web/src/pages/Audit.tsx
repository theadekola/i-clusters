import { PageFilter } from '../components/WorkspaceSearch';
import { reportCluster } from '../cluster-context';
import RefreshButton from '../components/RefreshButton';
import { cardValue } from '../components/ReportLoading';
import ReportLoading from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import PageIcon from '../components/PageIcon';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import { useEffect, useState } from 'react';
import {
  FileText,
  ChartNoAxesColumn,
  CheckCircle,
  AlertTriangle,
  Users,
  Search,
  RefreshCw,
  Plus,
  Eye,
  X,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Info,
  ArrowRight,
  Activity,
} from 'lucide-react';
import { useApi } from '../hooks';
import { Card, Badge, Modal } from '../components/UI';
const timestamp = (v: any) => {
  const n = Date.parse(v);
  return Number.isFinite(n) ? n : null;
};
const date = (v: any) => {
  const t = timestamp(v);
  return t === null ? 'Not reported' : new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'medium' });
};
const text = (v: any): string => (v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v));
const statusOf = (r: any) => String(r.status || 'unknown').toLowerCase();
const tone = (s: string): 'green' | 'red' | 'yellow' | 'blue' | 'gray' =>
  s === 'success'
    ? 'green'
    : ['failed', 'error'].includes(s)
      ? 'red'
      : s === 'warning'
        ? 'yellow'
        : s === 'queued'
          ? 'blue'
          : 'gray';
const summary = (r: any) => {
  const d = r.details;
  if (!d) return 'No additional details';
  if (typeof d === 'string') return d;
  return (
    d.error ||
    d.message ||
    d.result?.message ||
    d.result?.error ||
    (Object.keys(d).length ? text(d) : 'No additional details')
  );
};
const actionType = (s: string) => {
  const a = (s || '').toLowerCase();
  return /delete|remove|destroy|revoke/.test(a)
    ? 'Delete'
    : /create|add|pair|install/.test(a)
      ? 'Create'
      : /update|save|toggle|edit/.test(a)
        ? 'Update'
        : /start|run|backup/.test(a)
          ? 'Start'
          : /fail|error/.test(a)
            ? 'Error'
            : 'Event';
};
function Avatar({ name }: { name: string }) {
  return (
    <span className="audit-avatar" aria-hidden="true">
      {name === 'system' ? (
        <Activity size={16} />
      ) : (
        name
          .split('@')[0]
          .split(/[.\s_-]/)
          .slice(0, 2)
          .map(s => s[0])
          .join('')
          .toUpperCase() || '?'
      )}
    </span>
  );
}
export default function Audit({ navigation }: { navigation?: import('react').ReactNode }) {
  const [search, setSearch] = useState(''),
    [action, setAction] = useState('all'),
    [resource, setResource] = useState('all'),
    [user, setUser] = useState('all'),
    [status, setStatus] = useState('all'),
    [period, setPeriod] = useState('all'),
    [from, setFrom] = useState(''),
    [to, setTo] = useState(''),
    [advanced, setAdvanced] = useState(false),
    [ascending, setAscending] = useState(false),
    [page, setPage] = useState(0),
    [size, setSize] = useState(10),
    [selectedId, setSelectedId] = useState<string | null>(null),
    [closed, setClosed] = useState(false),
    [report, setReport] = useState<ReturnType<typeof createReport> | null>(null);
  const [snapshot, setSnapshot] = useState('');
  const query = new URLSearchParams({
    size: String(size),
    page: String(page),
    order: ascending ? 'asc' : 'desc',
    period,
    action,
    resource,
    user,
    status,
    search,
  });
  if (snapshot && page) query.set('snapshot', snapshot);
  if (from) query.set('from', new Date(from + 'T00:00:00').toISOString());
  if (to) query.set('to', new Date(to + 'T23:59:59.999').toISOString());
  const live = useApi<any>('/audit?' + query, null),
    remote = live.data?.total !== undefined;
  useEffect(() => {
    if (!page && live.data?.snapshot) setSnapshot(live.data.snapshot);
  }, [page, live.data]);
  const logs = Array.isArray(live.data?.logs) ? live.data.logs : [],
    available = !!live.data && !live.error;
  const start = from ? new Date(from + 'T00:00:00').getTime() : null,
    end = to ? new Date(to + 'T23:59:59.999').getTime() : null,
    invalidRange = start !== null && end !== null && start > end;
  const scoped = logs.filter((r: any) => {
    const t = timestamp(r.time);
    return (
      !invalidRange &&
      (period === 'all' || (t !== null && t >= Date.now() - Number(period) * 86400000)) &&
      (start === null || (t !== null && t >= start)) &&
      (end === null || (t !== null && t <= end))
    );
  });
  const rows = scoped
    .filter(
      (r: any) =>
        (action === 'all' || r.action === action) &&
        (resource === 'all' || r.resource === resource) &&
        (user === 'all' || r.user === user) &&
        (status === 'all' ||
          (status === 'failure' ? ['failed', 'error'].includes(statusOf(r)) : statusOf(r) === status)) &&
        [r.user, r.action, r.resource, r.ip, text(r.details), r.id]
          .join(' ')
          .toLowerCase()
          .includes(search.toLowerCase()),
    )
    .sort((a: any, b: any) => (ascending ? 1 : -1) * ((timestamp(a.time) ?? 0) - (timestamp(b.time) ?? 0)));
  const total = remote ? live.data.total : rows.length,
    pages = Math.max(1, Math.ceil(total / size)),
    current = Math.min(page, pages - 1),
    shown = remote ? logs : rows.slice(current * size, current * size + size),
    selected = logs.find((r: any) => r.id === selectedId) || rows[0];
  useEffect(() => setPage(0), [search, action, resource, user, status, period, from, to, size, ascending]);
  const unique = (key: string): string[] =>
    live.data?.facets?.[key] ||
    ([...new Set(logs.map((r: any) => String(r[key] || '')).filter(Boolean))].sort() as string[]);
  const success = live.data?.stats?.success ?? scoped.filter((r: any) => statusOf(r) === 'success').length,
    failed = live.data?.stats?.failed ?? scoped.filter((r: any) => ['failed', 'error'].includes(statusOf(r))).length,
    recent =
      live.data?.stats?.recent ??
      scoped.filter((r: any) => {
        const t = timestamp(r.time);
        return t !== null && t >= Date.now() - 86400000 && t <= Date.now();
      }).length,
    people =
      live.data?.stats?.people ?? new Set(scoped.map((r: any) => r.user).filter((v: any) => v && v !== 'system')).size;
  const reset = () => {
    setSearch('');
    setAction('all');
    setResource('all');
    setUser('all');
    setStatus('all');
    setPeriod('all');
    setFrom('');
    setTo('');
  };
  const choose = (r: any) => {
    setSelectedId(r.id);
    setClosed(false);
  };
  const createReport = () => {
    const byStatus: Record<string, number> = Object.create(null);
    const byAction: Record<string, number> = Object.create(null);
    const byUser: Record<string, number> = Object.create(null);
    for (const row of rows) {
      const status = statusOf(row),
        action = row.action || 'unknown',
        user = row.user || 'system';
      byStatus[status] = (byStatus[status] || 0) + 1;
      byAction[action] = (byAction[action] || 0) + 1;
      byUser[user] = (byUser[user] || 0) + 1;
    }
    const times = rows
      .map((row: any) => row.time)
      .filter((time: any) => timestamp(time) !== null)
      .sort((a: string, b: string) => timestamp(a)! - timestamp(b)!);
    if (remote)
      return {
        sourceCluster: reportCluster(),
        generatedAt: new Date().toISOString(),
        scope: 'Retained audit records in this cluster',
        filters: { search, action, resource, user, status, period, from, to },
        ...live.data.period,
        byStatus: live.data.byStatus,
        byAction: live.data.byAction,
        byUser: live.data.byUser,
        examples: shown,
      };
    return {
      examples: shown,
      sourceCluster: reportCluster(),
      generatedAt: new Date().toISOString(),
      scope: 'Filtered records from the latest 500 application audit events',
      filters: { search, action, resource, user, status, period, from, to },
      events: rows.length,
      byStatus,
      byAction,
      byUser,
      firstEvent: times[0] || null,
      lastEvent: times.at(-1) || null,
    };
  };
  const stats = [
    [FileText, 'Total Events', live.data?.stats?.total ?? scoped.length, 'In returned date scope', 'purple', 'all'],
    [ChartNoAxesColumn, 'Events (24h)', recent, 'Within the selected date scope', 'blue', 'recent'],
    [
      CheckCircle,
      'Successful Events',
      success,
      (live.data?.stats?.total ?? scoped.length)
        ? `${((success / (live.data?.stats?.total ?? scoped.length)) * 100).toFixed(1)}% of returned events`
        : 'No events',
      'green',
      'success',
    ],
    [
      AlertTriangle,
      'Failed Events',
      failed,
      (live.data?.stats?.total ?? scoped.length)
        ? `${((failed / (live.data?.stats?.total ?? scoped.length)) * 100).toFixed(1)}% of returned events`
        : 'No events',
      'yellow',
      'failed',
    ],
    [Users, 'Users Involved', people, 'Distinct recorded accounts', 'purple', 'users'],
  ];
  return (
    <section className="audit-redesign">
      <div className="page-header">
        <div>
          <h1>
            <PageIcon name="users" className="page-title-icon" />
            Audit Logs
          </h1>
          <p>Track and review system activities and changes.</p>
        </div>
        <div className="header-actions">
          <button
            className="btn primary"
            disabled={!available || !rows.length || invalidRange}
            onClick={() => setReport(createReport())}
          >
            <Plus size={15} /> Create Audit Report
          </button>
        </div>
      </div>
      <div className="audit-stats metric-grid">
        {stats.map(([Icon, label, value, sub, color, filter]: any) => (
          <button
            className={`card audit-stat ${color}`}
            key={label}
            disabled={!available || invalidRange}
            onClick={() => {
              setStatus(filter === 'success' ? 'success' : filter === 'failed' ? 'failure' : 'all');
              if (filter === 'recent') setPeriod('1');
              if (filter === 'all') reset();
              if (filter === 'users') setAdvanced(true);
            }}
          >
            <span className="audit-stat-icon">
              <Icon size={25} />
            </span>
            <span>
              <small>{label}</small>
              <strong>{available && !invalidRange ? value : 'Unknown'}</strong>
              <small>{available ? sub : 'Audit information unavailable'}</small>
            </span>
          </button>
        ))}
      </div>
      {navigation}
      {live.error && (
        <div className="audit-error" role="alert">
          <span>Unable to load audit events: {live.error}</span>
          <button className="btn secondary" onClick={() => live.refresh()}>
            Retry
          </button>
        </div>
      )}
      {invalidRange && (
        <div className="audit-error" role="alert">
          The start date must be on or before the end date.
        </div>
      )}
      <div className={`audit-workspace ${closed ? 'details-closed' : ''}`}>
        <Card className="audit-list">
          <div className="audit-toolbar">
            <PageFilter apply={setSearch}>
              <label className="audit-search">
                <Search size={14} />
                <input
                  aria-label="Search logs"
                  placeholder="Search logs..."
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  onInput={e => setSearch(e.currentTarget.value)}
                />
              </label>
            </PageFilter>
            <select aria-label="Audit action" value={action} onChange={e => setAction(e.target.value)}>
              <option value="all">All Actions</option>
              {unique('action').map(v => (
                <option key={v}>{v}</option>
              ))}
            </select>
            <select aria-label="Audit resource" value={resource} onChange={e => setResource(e.target.value)}>
              <option value="all">All Resources</option>
              {unique('resource').map(v => (
                <option key={v}>{v}</option>
              ))}
            </select>
            <select aria-label="Audit user" value={user} onChange={e => setUser(e.target.value)}>
              <option value="all">All Users</option>
              {unique('user').map(v => (
                <option key={v}>{v}</option>
              ))}
            </select>
            <select aria-label="Audit period" value={period} onChange={e => setPeriod(e.target.value)}>
              <option value="all">All Returned Dates</option>
              <option value="1">Last 24 hours</option>
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
            </select>
            <div className="action-row">
              <button
                className={`audit-icon ${advanced ? 'active' : ''}`}
                aria-label="More audit filters"
                aria-expanded={advanced}
                onClick={() => setAdvanced(!advanced)}
              >
                <ListFilterIcon />
              </button>
              <button className="audit-icon" title="Reset filters" aria-label="Reset audit filters" onClick={reset}>
                <RefreshCw size={15} />
              </button>
              <RefreshButton
                indicator
                className="audit-icon"
                title="Refresh audit logs"
                aria-label="Refresh audit logs"
                aria-busy={live.loading}
                disabled={live.loading}
                onClick={() => live.refresh()}
              >
                <Activity size={15} />
              </RefreshButton>
            </div>
          </div>
          {advanced && (
            <div className="audit-advanced">
              <label>
                Status
                <select aria-label="Audit status" value={status} onChange={e => setStatus(e.target.value)}>
                  <option value="all">All Status</option>
                  <option value="failure">All Failures</option>
                  {unique('status').map(v => (
                    <option key={v} value={v.toLowerCase()}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                From
                <input
                  type="date"
                  aria-label="Audit from date"
                  value={from}
                  onChange={e => setFrom(e.target.value)}
                  onInput={e => setFrom(e.currentTarget.value)}
                />
              </label>
              <label>
                To
                <input
                  type="date"
                  aria-label="Audit to date"
                  value={to}
                  onChange={e => setTo(e.target.value)}
                  onInput={e => setTo(e.currentTarget.value)}
                />
              </label>
              <button className="btn secondary" onClick={reset}>
                Clear Filters
              </button>
            </div>
          )}
          <div className="audit-table-scroll">
            <table className="audit-table">
              <thead>
                <tr>
                  <th>
                    <button className="audit-sort" onClick={() => setAscending(!ascending)}>
                      Time {ascending ? '↑' : '↓'}
                    </button>
                  </th>
                  {['User', 'Action', 'Resource', 'Details', 'Status', 'IP Address', 'Actions'].map(h => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <SelectionBody>
                {shown.map((r: any) => (
                  <InspectableRow
                    onInspect={() => choose(r)}
                    aria-label={`Inspect audit event ${r.id}`}
                    key={r.id}
                    className={!closed && selected?.id === r.id ? 'selected' : ''}
                  >
                    <td>
                      <span className="resource-identity audit-time">{date(r.time)}</span>
                    </td>
                    <td>
                      <span className="audit-identity">
                        <Avatar name={r.user || 'system'} />
                        <span>{r.user || 'system'}</span>
                      </span>
                    </td>
                    <td>
                      <span className="audit-action">
                        <Badge
                          tone={
                            actionType(r.action) === 'Delete'
                              ? 'red'
                              : actionType(r.action) === 'Update'
                                ? 'purple'
                                : 'blue'
                          }
                        >
                          {actionType(r.action)}
                        </Badge>
                        <span>{r.action || 'Not reported'}</span>
                      </span>
                    </td>
                    <td>{r.resource || 'Not reported'}</td>
                    <td>
                      <span className="audit-summary">{text(summary(r))}</span>
                    </td>
                    <td>
                      <Badge tone={tone(statusOf(r))}>{statusOf(r)}</Badge>
                    </td>
                    <td className="audit-ip">{r.ip || 'Not reported'}</td>
                    <td>
                      <button
                        className="audit-icon"
                        aria-label={`View audit event ${r.id}`}
                        title="View event"
                        onClick={() => choose(r)}
                      >
                        <Eye size={15} />
                      </button>
                    </td>
                  </InspectableRow>
                ))}
              </SelectionBody>
            </table>
            {!shown.length && (
              <p className="audit-empty">
                {live.loading ? (
                  <ReportLoading />
                ) : !available ? (
                  'Audit events are unavailable.'
                ) : invalidRange ? (
                  'Choose a valid date range.'
                ) : (
                  'No matching audit events.'
                )}
              </p>
            )}
          </div>
          <Pagination
            className="audit-pagination"
            label="Audit logs"
            total={total}
            page={current}
            pageSize={size}
            onPageChange={setPage}
            onPageSizeChange={setSize}
            previousLabel="Previous audit page"
            nextLabel="Next audit page"
          />
        </Card>
        {!closed && (
          <Card className="audit-details">
            <div className="audit-detail-title">
              <h2>Log Details</h2>
              <button className="audit-icon" aria-label="Close log details" onClick={() => setClosed(true)}>
                <X size={17} />
              </button>
            </div>
            {selected && available ? (
              <>
                <div className="audit-detail-event">
                  <FileText size={25} />
                  <div>
                    <Badge tone="blue">{actionType(selected.action)}</Badge>
                    <strong>{selected.action}</strong>
                    <small>
                      <Calendar size={13} /> {date(selected.time)}
                    </small>
                  </div>
                </div>
                <div className="audit-detail-section">
                  <h3>Overview</h3>
                  <dl>
                    <dt>User</dt>
                    <dd>{selected.user || 'system'}</dd>
                    <dt>IP Address</dt>
                    <dd>{selected.ip || 'Not reported'}</dd>
                    <dt>Status</dt>
                    <dd>
                      <Badge tone={tone(statusOf(selected))}>{statusOf(selected)}</Badge>
                    </dd>
                    <dt>Event ID</dt>
                    <dd>{selected.id}</dd>
                  </dl>
                </div>
                <div className="audit-detail-section">
                  <h3>Resource</h3>
                  <p>{selected.resource || 'Not reported'}</p>
                </div>
                <div className="audit-detail-section">
                  <h3>Details</h3>
                  <pre>
                    {typeof selected.details === 'string'
                      ? selected.details
                      : JSON.stringify(selected.details ?? {}, null, 2)}
                  </pre>
                  {statusOf(selected) === 'queued' && (
                    <p className="muted small">
                      Queued means the provider accepted the task. Check provider task history for its outcome.
                    </p>
                  )}
                </div>
                <div className="audit-detail-section">
                  <h3>Related Actions</h3>
                  <div className="action-row">
                    <button
                      className="btn secondary"
                      onClick={() => {
                        setUser(selected.user || 'system');
                        setClosed(false);
                      }}
                    >
                      View All Logs for this User <ArrowRight size={14} />
                    </button>
                    <button className="btn secondary" onClick={() => setResource(selected.resource || '')}>
                      Filter by this Resource <ArrowRight size={14} />
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <p className="audit-empty">
                {available ? 'Select an event to view its details.' : 'Event details are unavailable.'}
              </p>
            )}
          </Card>
        )}
      </div>
      <div className="audit-note">
        <Info size={20} />
        <div>
          <strong>Audit history</strong>
          <p>
            Filters and totals cover retained events for this cluster. Queued tasks are separate from completed
            outcomes.
          </p>
        </div>
      </div>
      <Modal open={!!report} title="Audit Report" onClose={() => setReport(null)}>
        {report && (
          <>
            <p>{report.events} matching events</p>
            <p>
              {report.sourceCluster.name || report.sourceCluster.id} · {date(report.firstEvent)} to{' '}
              {date(report.lastEvent)}
            </p>
            <h3>Outcomes</h3>
            <dl>
              {Object.entries(report.byStatus).map(([label, count]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{String(count)}</dd>
                </div>
              ))}
            </dl>
            <h3>Events on this page</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>User</th>
                    <th>Action</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {report.examples.map((row: any) => (
                    <tr key={row.id}>
                      <td>{date(row.time)}</td>
                      <td>{row.user}</td>
                      <td>{row.action}</td>
                      <td>{row.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <details>
              <summary>Technical details</summary>
              <pre>{JSON.stringify(report, null, 2)}</pre>
            </details>
          </>
        )}
      </Modal>
    </section>
  );
}
function ListFilterIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <path d="M4 5h16l-6 7v7l-4 2v-9z" />
    </svg>
  );
}
