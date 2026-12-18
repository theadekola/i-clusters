import { PageFilter } from '../components/WorkspaceSearch';
import { chartColors as colors } from '../chart-colors';
import BackupScheduleForm from '../components/BackupScheduleForm';
import { nextTime, formatNextRun, jobNodes, backupPolicyIncludesNode, backupNodeLabel } from '../backup-selection';
import BackupNodeFilter from '../components/BackupNodeFilter';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import { isActionCancelled } from '../action-cancellation';
import RefreshButton from '../components/RefreshButton';
import { cardValue } from '../components/ReportLoading';
import ReportLoading from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import PageIcon from '../components/PageIcon';
import { backupOutcome, backupSummary } from '../backup-reports';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Calendar,
  Play,
  Pause,
  Clock,
  Database,
  Box,
  Search,
  RefreshCw,
  Plus,
  Upload,
  FileText,
  Trash2,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  CheckCircle,
  Info,
  LayoutTemplate,
} from 'lucide-react';
import { useApi, useResourceRefresh } from '../hooks';
import { confirmedApi } from '../api';
import { Card, Badge, Modal, usePopupSuccess } from '../components/UI';
import { inventoryComplete } from '../proxmox-state';
const enabled = (r: any) => ![false, 0, '0', 'false'].includes(r.enabled);
const name = (r: any) => r.comment || r.description || r.dataset || String(r.id);
const frequency = (r: any) =>
  typeof r.schedule === 'string'
    ? r.schedule
    : r.schedule
      ? Object.entries(r.schedule)
          .map(([k, v]) => `${k}: ${v}`)
          .join(' / ')
      : 'Not reported';
const target = (r: any) =>
  r.provider === 'truenas'
    ? r.dataset
    : r.vmid
      ? `Guest ${r.vmid}`
      : r.exclude
        ? `All guests except ${r.exclude}`
        : r.all
          ? 'All guests'
          : r.pool || 'Provider selection';
const relative = (t: number, now: number) => {
  const m = Math.max(0, Math.floor((t - now) / 60000)),
    h = Math.floor(m / 60),
    d = Math.floor(h / 24);
  return d ? `in ${d}d ${h % 24}h` : h ? `in ${h}h ${m % 60}m` : m ? `in ${m}m` : 'in <1m';
};
export default function Schedules({ navigation }: { navigation?: import('react').ReactNode }) {
  const reports = useResourceRefresh(['/schedules', '/proxmox/storage', '/proxmox', '/proxmox/tasks']);
  const [params, setParams] = useSearchParams();
  const scope = params.get('node') || 'all';
  const tasks = useApi<any>(
      '/proxmox/tasks?hours=168' + (scope === 'all' ? '' : '&node=' + encodeURIComponent(scope)),
      null,
    ),
    live = useApi<any>('/schedules', null),
    session = useApi<any>('/auth/me', null),
    resources = useApi<any>('/proxmox/storage', null),
    guests = useApi<any>('/proxmox', null);
  const [scheduleType, setScheduleType] = useState('all'),
    [search, setSearch] = useState(''),
    [status, setStatus] = useState('all'),
    [destination, setDestination] = useState('all'),
    [page, setPage] = useState(0),
    [selected, setSelected] = useState(''),
    [now, setNow] = useState(Date.now()),
    [modal, setModal] = useState<'create' | 'import' | 'calendar' | 'delete' | 'templates' | 'results' | null>(null),
    [provider, setProvider] = useState('proxmox'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [deleteRow, setDeleteRow] = useState<any>(null),
    [draft, setDraft] = useState<any>({}),
    [importText, setImportText] = useState(''),
    [pageSize, setPageSize] = useState(10),
    [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1)),
    [calendarDay, setCalendarDay] = useState(''),
    [resultStatus, setResultStatus] = useState('all'),
    [detailsOpen, setDetailsOpen] = useState(false);
  const [success, setSuccess] = usePopupSuccess(!!modal);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  const admin = ['owner', 'admin'].includes(session.data?.user?.role),
    operator = admin || session.data?.user?.role === 'operator',
    complete = inventoryComplete(live.data, live.error);
  const inventory = [
    ...(live.data?.items || []).map((r: any) => ({ ...r, provider: 'proxmox', key: `proxmox:${r.id}` })),
    ...(live.data?.truenas || []).map((r: any) => ({ ...r, provider: 'truenas', key: `truenas:${r.id}` })),
  ];
  const rows = inventory.filter(row => backupPolicyIncludesNode(row, scope));
  const nodes = [...(guests.data?.nodes || []).map((r: any) => r.name), ...inventory.flatMap(jobNodes)];
  const reported = rows.filter(r => enabled(r) && nextTime(r) !== null),
    upcoming = reported.filter(r => nextTime(r)! >= now).sort((a, b) => nextTime(a)! - nextTime(b)!);
  const filtered = rows.filter(
    r =>
      (scheduleType === 'all' || r.provider === scheduleType) &&
      (status === 'all' || enabled(r) === (status === 'active')) &&
      (destination === 'all' || (r.storage || r.dataset || 'Not reported') === destination) &&
      JSON.stringify(r).toLowerCase().includes(search.toLowerCase()),
  );
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize)),
    actual = Math.min(page, pages - 1),
    shown = filtered.slice(actual * pageSize, actual * pageSize + pageSize),
    current = filtered.find(r => r.key === selected) || filtered[0],
    next = upcoming[0];
  useEffect(() => setPage(0), [scope, scheduleType, search, status, destination, pageSize]);
  const byType = [
    { name: 'Backup', count: rows.filter(r => r.provider === 'proxmox').length },
    { name: 'Snapshot', count: rows.filter(r => r.provider === 'truenas').length },
  ];
  const refresh = reports.refresh;
  const action = async (r: any, kind: string) => {
    if (
      busy ||
      live.error ||
      (kind === 'run' ? !operator || r.provider !== 'proxmox' || jobNodes(r).length !== 1 : !admin)
    )
      return;
    setBusy(true);
    setError('');
    try {
      const path =
        kind === 'run'
          ? `/backups/${encodeURIComponent(r.id)}/run`
          : r.provider === 'truenas'
            ? `/truenas/schedule/${encodeURIComponent(r.id)}/toggle`
            : `/schedules/${encodeURIComponent(r.id)}${kind === 'toggle' ? '/toggle' : ''}`;
      const result = await confirmedApi(path, { method: kind === 'delete' ? 'DELETE' : 'POST' });
      setMessage(
        kind === 'run'
          ? `Backup submitted: ${result?.result?.task || 'request accepted'}. Check task logs for completion.`
          : kind === 'delete'
            ? 'Schedule deleted.'
            : 'Schedule status updated.',
      );
      setModal(null);
      await Promise.all([live.refresh(), tasks.refresh()]);
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const openCreate = () => {
    setProvider('proxmox');
    setDraft({});
    setError('');
    setModal('create');
  };
  useEffect(() => {
    if (params.get('action') === 'create') {
      setProvider(params.get('provider') === 'truenas' ? 'truenas' : 'proxmox');
      setDraft({ dataset: params.get('dataset') || '' });
      setError('');
      setModal('create');
      const next = new URLSearchParams(params);
      next.delete('action');
      next.delete('provider');
      next.delete('dataset');
      setParams(next, { replace: true });
    }
  }, [params.get('action')]);
  const importSchedule = () => {
    try {
      const value = JSON.parse(importText);
      if (!value || Array.isArray(value) || typeof value !== 'object') throw Error('Import a single schedule object.');
      const source = value.provider || 'proxmox';
      if (!['proxmox', 'truenas'].includes(source)) throw Error('Provider must be proxmox or truenas.');
      const fields =
        source === 'proxmox'
          ? [
              'name',
              'node',
              'storage',
              'schedule',
              ...(value.selection === 'pool' ? ['pool'] : value.selection === 'all' ? [] : ['vmid']),
            ]
          : ['dataset', 'hour', 'minute', 'lifetime'];
      for (const key of fields)
        if (value[key] === undefined || value[key] === null || value[key] === '') throw Error(`Missing ${key}.`);
      setDraft(value);
      setProvider(source);
      setError('');
      setModal('create');
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    }
  };
  const submit = async (body: Record<string, any>) => {
    if (busy || !admin) return;
    setBusy(true);
    setError('');
    try {
      await confirmedApi(provider === 'proxmox' ? '/schedules' : '/truenas/schedule', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setMessage('Schedule saved. Its provider will execute it.');
      setSuccess('Schedule configured successfully.');
      await live.refresh();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const ring = (data: { name: string; count: number }[], label: string, choose: (v: string) => void) => {
    let start = 0;
    const total = data.reduce((n, r) => n + r.count, 0);
    const gradient = data
      .map((r, i) => {
        const before = start;
        start += total ? (r.count / total) * 100 : 0;
        return `${colors[i % colors.length]} ${before}% ${start}%`;
      })
      .join(',');
    return (
      <div className="schedule-distribution">
        <div className="schedule-ring" style={{ background: total ? `conic-gradient(${gradient})` : '#253d51' }}>
          <strong>
            {complete ? total : '?'}
            <small>{label}</small>
          </strong>
        </div>
        <div className="schedule-legend">
          {data.map((r, i) => (
            <button key={r.name} onClick={() => choose(r.name)}>
              <i style={{ background: colors[i % colors.length] }} />
              <span>{r.name}</span>
              <b>
                {r.count} <small>({total ? Math.round((r.count / total) * 100) : 0}%)</small>
              </b>
            </button>
          ))}
          {!data.length && <small className="muted">No distribution reported.</small>}
        </div>
      </div>
    );
  };
  const executions = (tasks.data?.tasks || []).filter(
      (r: any) => r.type === 'vzdump' && (scope === 'all' || r.node === scope),
    ),
    summary = backupSummary(executions),
    results = executions.filter((r: any) => resultStatus === 'all' || backupOutcome(r) === resultStatus),
    resultAvailable = Array.isArray(tasks.data?.tasks) && !tasks.error;
  const dayKey = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const runsByDate = new Map<string, any[]>();
  for (const r of reported) {
    const k = dayKey(new Date(nextTime(r)!));
    runsByDate.set(k, [...(runsByDate.get(k) || []), r]);
  }
  const first = (month.getDay() + 6) % 7,
    days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate(),
    cells = Array.from({ length: Math.ceil((first + days) / 7) * 7 }, (_, i) => i - first + 1),
    dayRuns = (day: number) => runsByDate.get(dayKey(new Date(month.getFullYear(), month.getMonth(), day))) || [],
    calendarRows = calendarDay ? reported.filter(r => dayKey(new Date(nextTime(r)!)) === calendarDay) : upcoming;
  const reset = () => {
    setPage(0);
    setScheduleType('all');
    setSearch('');
    setStatus('all');
    setDestination('all');
  };
  const calendar = () => {
    setCalendarDay('');
    setModal('calendar');
  };
  const template = (provider: string, value: any) => {
    setProvider(provider);
    setDraft(value);
    setError('');
    setModal('create');
  };
  return (
    <section className="schedule-overview schedule-v2">
      <div className="page-header">
        <div>
          <h1>
            <PageIcon name="backups" className="page-title-icon" />
            Schedules
          </h1>
          <p>Manage automated backups and snapshot schedules across your connected providers.</p>
        </div>
        <div className="header-actions">
          <Link className="btn secondary" to="/proxmox?tab=Tasks%20%26%20Logs">
            <FileText size={14} /> View Logs
          </Link>
          <RefreshButton
            className="btn secondary"
            aria-busy={live.loading || busy || reports.refreshing}
            disabled={live.loading || busy || reports.refreshing}
            onClick={refresh}
          >
            <RefreshCw size={14} /> Refresh
          </RefreshButton>
          <button
            className="btn secondary"
            disabled={!admin}
            onClick={() => {
              setError('');
              setImportText('');
              setModal('import');
            }}
          >
            <Upload size={14} /> Import Schedule
          </button>
          <button className="btn primary" disabled={!admin} onClick={openCreate}>
            <Plus size={14} /> Create Schedule
          </button>
        </div>
      </div>
      <div className="schedule-stats metric-grid">
        {[
          [
            Calendar,
            'Total Schedules',
            complete ? rows.length : 'Unknown',
            scope === 'all' ? 'Across connected providers' : scope,
          ],
          [
            Play,
            'Active Schedules',
            complete ? rows.filter(enabled).length : 'Unknown',
            rows.length
              ? `${Math.round((rows.filter(enabled).length / rows.length) * 100)}% enabled`
              : 'No schedules reported',
          ],
          [
            Clock,
            'Next Run',
            next ? formatNextRun(nextTime(next)!) : 'Not reported',
            next ? name(next) : 'No future provider next-run reading',
          ],
          [
            CheckCircle,
            'Finished Backup Tasks (7 Days)',
            inventoryComplete(tasks.data, tasks.error) ? summary.success + summary.failed : 'Unknown',
            'Successful and failed backup tasks',
          ],
        ].map(([Icon, label, value, sub]: any, i: number) => (
          <button
            className="card"
            key={label}
            disabled={i === 3 ? !resultAvailable : !live.data || !!live.error}
            onClick={() => {
              if (i === 0) reset();
              if (i === 1) {
                reset();
                setStatus('active');
              }
              if (i === 2) calendar();
              if (i === 3) {
                setResultStatus('all');
                setModal('results');
              }
            }}
          >
            <span className="schedule-stat-icon">
              <Icon size={24} />
            </span>
            <div>
              <small>{label}</small>
              <strong>{cardValue(value, label === 'Finished Backup Tasks (7 Days)' ? tasks : live)}</strong>
              <small className="muted">{sub}</small>
            </div>
          </button>
        ))}
      </div>

      {navigation}
      {(error || live.error) && (
        <div className="schedule-error" role="alert">
          <span>{error || `Unable to load schedules: ${live.error}`}</span>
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
      {message && (
        <p className="schedule-message" role="status">
          {message} <Link to="/backups?tab=Reports">View Reports</Link>
        </p>
      )}
      <div className="schedule-workspace">
        <div className="schedule-main">
          <Card className="schedule-list">
            <div className="schedule-list-heading">
              <h3>Scheduled Tasks</h3>
              <p>Manage backup and snapshot schedules from your connected providers.</p>
            </div>
            <div className="schedule-toolbar">
              <BackupNodeFilter nodes={nodes} />
              <PageFilter apply={setSearch}>
                <label>
                  <Search size={14} />
                  <input
                    aria-label="Search schedules"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    onInput={e => setSearch(e.currentTarget.value)}
                    placeholder="Search schedules..."
                  />
                </label>
              </PageFilter>
              <select aria-label="Schedule type" value={scheduleType} onChange={e => setScheduleType(e.target.value)}>
                <option value="all">All Types</option>
                <option value="proxmox">Backup</option>
                <option value="truenas">Snapshot</option>
              </select>
              <select aria-label="Schedule status" value={status} onChange={e => setStatus(e.target.value)}>
                <option value="all">All Status</option>
                <option value="active">Active</option>
                <option value="disabled">Disabled</option>
              </select>
              <select
                aria-label="Schedule destination"
                value={destination}
                onChange={e => setDestination(e.target.value)}
              >
                <option value="all">All Destinations</option>
                {Array.from(new Set<string>(rows.map(r => r.storage || r.dataset || 'Not reported'))).map(s => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              <RefreshButton
                className="schedule-icon-button"
                aria-label="Refresh schedules"
                aria-busy={live.loading || tasks.loading || resources.loading || guests.loading}
                disabled={live.loading || tasks.loading || resources.loading || guests.loading}
                onClick={refresh}
              >
                <RefreshCw size={15} />
              </RefreshButton>
            </div>
            <div className="table-wrap">
              <table className="schedule-table single-line-table">
                <thead>
                  <tr>
                    {['Schedule Name', 'Type', 'Target', 'Frequency', 'Next Run', 'Status', 'Actions'].map(t => (
                      <th key={t}>{t}</th>
                    ))}
                  </tr>
                </thead>
                <SelectionBody>
                  {shown.map(r => (
                    <InspectableRow
                      key={r.key}
                      className={current?.key === r.key ? 'selected' : ''}
                      onInspect={() => {
                        setSelected(r.key);
                        setDetailsOpen(true);
                      }}
                      aria-label={`Schedule ${r.key}`}
                    >
                      <td>
                        <button
                          className="schedule-name"
                          onClick={() => {
                            setSelected(r.key);
                            setDetailsOpen(true);
                          }}
                        >
                          <span className={`schedule-point-icon ${r.provider}`}>
                            {r.provider === 'proxmox' ? <Box size={19} /> : <Database size={19} />}
                          </span>
                          <span>
                            <b>{name(r)}</b>
                            <small>{r.provider === 'proxmox' ? 'Proxmox backup' : 'TrueNAS snapshot'}</small>
                          </span>
                        </button>
                      </td>
                      <td>
                        <Badge tone={r.provider === 'proxmox' ? 'blue' : 'purple'}>
                          {r.provider === 'proxmox' ? 'Backup' : 'Snapshot'}
                        </Badge>
                      </td>
                      <td>
                        {target(r)}
                        <small>{backupNodeLabel(r)}</small>
                      </td>
                      <td>{frequency(r)}</td>
                      <td>{enabled(r) ? (nextTime(r) ? formatNextRun(nextTime(r)!) : 'Not reported') : 'Disabled'}</td>
                      <td>
                        <Badge tone={enabled(r) ? 'green' : 'gray'}>{enabled(r) ? 'Active' : 'Disabled'}</Badge>
                      </td>
                      <td>
                        <div className="schedule-row-actions">
                          {r.provider === 'proxmox' && (
                            <button
                              className="schedule-icon-button"
                              aria-label={`Run ${r.key}`}
                              title={
                                jobNodes(r).length !== 1
                                  ? 'Cluster-wide jobs run through the provider scheduler'
                                  : 'Run backup now'
                              }
                              aria-busy={!!busy}
                              disabled={!operator || busy || jobNodes(r).length !== 1 || !!live.error}
                              onClick={() => action(r, 'run')}
                            >
                              <Play size={14} />
                            </button>
                          )}
                          <button
                            className="schedule-icon-button"
                            aria-label={`Toggle ${r.key}`}
                            title={enabled(r) ? 'Disable schedule' : 'Enable schedule'}
                            aria-busy={!!busy}
                            disabled={!admin || busy || !!live.error}
                            onClick={() => action(r, 'toggle')}
                          >
                            {enabled(r) ? <Pause size={14} /> : <Play size={14} />}
                          </button>
                          <button
                            className="schedule-icon-button"
                            aria-label={`Details ${r.key}`}
                            title="Schedule details"
                            onClick={() => {
                              setSelected(r.key);
                              setDetailsOpen(true);
                            }}
                          >
                            <FileText size={14} />
                          </button>
                        </div>
                      </td>
                    </InspectableRow>
                  ))}
                </SelectionBody>
              </table>
            </div>
            {!filtered.length && (
              <div className="schedule-empty">
                <Calendar size={30} />
                <b>
                  {live.loading ? (
                    <ReportLoading inline />
                  ) : live.error ? (
                    'Schedule inventory unavailable'
                  ) : (
                    'No matching schedules'
                  )}
                </b>
                <small>
                  {live.error
                    ? 'Retry to request the schedule inventory again.'
                    : 'Create a schedule or adjust the filters.'}
                </small>
              </div>
            )}
            <Pagination
              className="schedule-pagination"
              label="Schedules"
              total={filtered.length}
              page={actual}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
            />
          </Card>
          <details
            className="schedule-details schedule-inline-details"
            open={detailsOpen}
            onToggle={e => setDetailsOpen(e.currentTarget.open)}
          >
            <summary>Selected Schedule Details</summary>
            {current ? (
              <>
                <h3>{name(current)}</h3>
                <dl className="schedule-facts">
                  {Object.entries({
                    Provider: current.provider === 'proxmox' ? 'Proxmox' : 'TrueNAS',
                    Target: target(current),
                    Node: backupNodeLabel(current),
                    Destination: current.storage || current.dataset || 'Not reported',
                    Frequency: frequency(current),
                    Retention:
                      current['prune-backups'] ||
                      (current.lifetime_value && `${current.lifetime_value} ${current.lifetime_unit}`) ||
                      'Not reported',
                  }).map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{typeof v === 'object' ? JSON.stringify(v) : String(v)}</dd>
                    </div>
                  ))}
                </dl>
                {current.provider === 'proxmox' && (
                  <button
                    className="btn danger"
                    aria-busy={!!busy}
                    disabled={!admin || busy || !!live.error}
                    onClick={() => {
                      setDeleteRow(current);
                      setError('');
                      setModal('delete');
                    }}
                  >
                    <Trash2 size={14} /> Delete Schedule
                  </button>
                )}
              </>
            ) : (
              <p>Select a schedule to inspect its configuration.</p>
            )}
          </details>
          <div className="schedule-charts">
            <Card>
              <h3>Schedule Types</h3>
              {ring(byType, 'Schedules', v => setScheduleType(v === 'Backup' ? 'proxmox' : 'truenas'))}
            </Card>
            <Card className="schedule-results">
              <div className="schedule-results-heading">
                <h3>Backup Execution Results (7 Days)</h3>
                <button
                  className="schedule-link-button"
                  onClick={() => {
                    setResultStatus('all');
                    setModal('results');
                  }}
                >
                  Details →
                </button>
              </div>
              <div className="schedule-results-legend">
                {[
                  ['Successful', '#1dd59c'],
                  ['Failed', '#ff5575'],
                  ['Running', '#3985ff'],
                  ['Unknown', '#99a9bd'],
                  ['Skipped', '#a84bf7'],
                ].map(([label, color]) => (
                  <button
                    key={label}
                    onClick={() => {
                      setResultStatus(label);
                      setModal('results');
                    }}
                  >
                    <i style={{ background: color }} />
                    {label}
                  </button>
                ))}
              </div>
              {tasks.error ? (
                <p className="schedule-chart-empty">Backup task history unavailable.</p>
              ) : (
                <Link
                  className="schedule-link-button"
                  to={'/monitoring?' + new URLSearchParams({ tab: 'Backup Trends', hours: '168', node: scope })}
                >
                  View backup trends
                </Link>
              )}
              <small className="muted">
                Returned Proxmox backup tasks include manual runs. Snapshot execution history is not included.
              </small>
            </Card>
          </div>
        </div>

        <aside className="schedule-side">
          <Card className="schedule-upcoming">
            <div className="widget-title">
              <h3>Next Scheduled Tasks</h3>
              <button onClick={calendar}>
                View all <ArrowRight size={12} />
              </button>
            </div>
            {upcoming.slice(0, 5).map(r => (
              <button
                className="schedule-next"
                key={r.key}
                onClick={() => {
                  reset();
                  setSelected(r.key);
                  setDetailsOpen(true);
                }}
              >
                <span className={`schedule-point-icon ${r.provider}`}>
                  <Calendar size={16} />
                </span>
                <span>
                  <b>{name(r)}</b>
                  <small>{formatNextRun(nextTime(r)!)}</small>
                </span>
                <small className="schedule-run-relative">{relative(nextTime(r)!, now)}</small>
              </button>
            ))}
            {!upcoming.length && <p className="muted">No future next-run times reported by the providers.</p>}
          </Card>
          <Card className="schedule-month">
            <h3>Schedule Calendar</h3>
            <div className="schedule-month-nav">
              <button
                aria-label="Previous schedule month"
                onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}
                data-icon-control
              >
                <ChevronLeft size={16} />
              </button>
              <strong>{month.toLocaleDateString([], { month: 'long', year: 'numeric' })}</strong>
              <button
                aria-label="Next schedule month"
                onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}
                data-icon-control
              >
                <ChevronRight size={16} />
              </button>
            </div>
            <div className="schedule-month-grid">
              {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => (
                <small key={d}>{d}</small>
              ))}
              {cells.map((day, i) =>
                day < 1 || day > days ? (
                  <span key={i} />
                ) : (
                  <button
                    key={i}
                    className={`${dayKey(new Date(month.getFullYear(), month.getMonth(), day)) === dayKey(new Date(now)) ? 'today' : ''} ${dayRuns(day).length ? 'has-runs' : ''}`}
                    aria-label={`${day} ${month.toLocaleDateString([], { month: 'long', year: 'numeric' })}: ${dayRuns(day).length} reported runs`}
                    onClick={() => {
                      setCalendarDay(dayKey(new Date(month.getFullYear(), month.getMonth(), day)));
                      setModal('calendar');
                    }}
                  >
                    <span>{day}</span>
                    <i>
                      {dayRuns(day).some(r => r.provider === 'proxmox') && <b className="proxmox" />}
                      {dayRuns(day).some(r => r.provider === 'truenas') && <b className="truenas" />}
                    </i>
                  </button>
                ),
              )}
            </div>
            <div className="schedule-calendar-legend">
              <span>
                <i /> Backup
              </span>
              <span>
                <i /> Snapshot
              </span>
            </div>
            <small className="muted">Dots mark reported next-run dates. Recurrences are not estimated.</small>
            <button className="schedule-link-button" onClick={calendar}>
              View Calendar <ArrowRight size={12} />
            </button>
          </Card>
          <Card>
            <h3>Quick Actions</h3>
            <div className="schedule-quick">
              <button className="btn secondary" disabled={!admin} onClick={openCreate}>
                <Calendar size={18} /> Create Schedule
              </button>
              <button
                className="btn secondary"
                disabled={!admin}
                onClick={() => {
                  setError('');
                  setImportText('');
                  setModal('import');
                }}
              >
                <Upload size={18} /> Import Schedule
              </button>
              <button
                className="btn secondary"
                aria-busy={!!busy}
                disabled={
                  !current ||
                  current.provider !== 'proxmox' ||
                  jobNodes(current).length !== 1 ||
                  !operator ||
                  busy ||
                  !!live.error
                }
                title="Run the selected node-specific Proxmox backup"
                onClick={() => current && action(current, 'run')}
              >
                <Play size={18} /> Run Now
              </button>
              <button
                className="btn secondary"
                disabled={!admin}
                onClick={() => {
                  setError('');
                  setModal('templates');
                }}
              >
                <LayoutTemplate size={18} /> Schedule Templates
              </button>
            </div>
          </Card>
        </aside>
      </div>

      {!!live.data?.errors?.length && (
        <Card className="schedule-diagnostics">
          <details>
            <summary>Connection diagnostics</summary>
            {live.data.errors.map((e: string, i: number) => (
              <p key={i}>{e}</p>
            ))}
          </details>
        </Card>
      )}
      <Modal
        success={success}
        open={!!modal}
        title={
          modal === 'templates'
            ? 'Schedule Templates'
            : modal === 'results'
              ? 'Backup Execution Results'
              : modal === 'calendar'
                ? 'Reported Schedule Calendar'
                : modal === 'delete'
                  ? 'Delete Schedule'
                  : modal === 'import'
                    ? 'Import Schedule'
                    : 'Create Schedule'
        }
        onClose={() => (!busy || !!success) && setModal(null)}
      >
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {modal === 'create' && (
          <>
            <label>
              Provider
              <select
                aria-label="Schedule provider"
                disabled={busy}
                value={provider}
                onChange={e => {
                  setProvider(e.target.value);
                  setDraft({});
                  setError('');
                }}
              >
                <option value="proxmox">Proxmox backup</option>
                <option value="truenas">TrueNAS snapshot</option>
              </select>
            </label>
            {provider === 'proxmox' ? (
              <BackupScheduleForm
                draft={draft}
                scope={scope}
                nodes={guests.data?.nodes || []}
                guests={[
                  ...(guests.data?.vms || []).map((guest: any) => ({ ...guest, backupType: 'Virtual machine' })),
                  ...(guests.data?.lxc || []).map((guest: any) => ({ ...guest, backupType: 'Container' })),
                ]}
                resources={resources.data?.resources || []}
                targetError={resources.error || guests.error}
                retry={() => {
                  void Promise.all([resources.refresh(), guests.refresh()]);
                }}
                pending={busy || !admin}
                onCancel={() => setModal(null)}
                onSave={submit}
              />
            ) : (
              <form
                onSubmit={e => {
                  e.preventDefault();
                  void submit(Object.fromEntries(new FormData(e.currentTarget)));
                }}
              >
                <div className="form-grid">
                  <label>
                    Dataset
                    <input name="dataset" defaultValue={draft.dataset || ''} required placeholder="tank/data" />
                  </label>
                  <label>
                    Hour
                    <input name="hour" type="number" min="0" max="23" defaultValue={draft.hour ?? 2} required />
                  </label>
                  <label>
                    Minute
                    <input name="minute" type="number" min="0" max="59" defaultValue={draft.minute ?? 0} required />
                  </label>
                  <label>
                    Retention days
                    <input
                      name="lifetime"
                      type="number"
                      min="1"
                      max="3650"
                      defaultValue={draft.lifetime ?? 7}
                      required
                    />
                  </label>
                </div>
                <button className="btn primary" aria-busy={busy} disabled={busy || !admin}>
                  {busy ? 'Saving...' : 'Save Schedule'}
                </button>
              </form>
            )}
          </>
        )}
        {modal === 'import' && (
          <div className="schedule-import">
            <p>Import one JSON schedule, then review its fields before saving.</p>
            <input
              aria-label="Schedule JSON file"
              type="file"
              accept=".json,application/json"
              onChange={async e => {
                try {
                  const file = e.target.files?.[0];
                  if (file) {
                    if (file.size > 65536) throw Error('Schedule file must be smaller than 64 KiB.');
                    setImportText(await file.text());
                  }
                } catch (e: any) {
                  if (isActionCancelled(e)) return;
                  setError(e.message);
                }
              }}
            />
            <textarea
              aria-label="Schedule JSON"
              value={importText}
              onChange={e => setImportText(e.target.value)}
              placeholder={
                '{"provider":"proxmox","name":"Daily backup","node":"pve1","vmid":"101","storage":"backup","schedule":"02:00"}'
              }
            />
            <button className="btn primary" onClick={importSchedule}>
              Review Schedule
            </button>
          </div>
        )}
        {modal === 'calendar' && (
          <div className="schedule-calendar">
            {calendarDay && <h3>{new Date(calendarDay + 'T12:00:00').toLocaleDateString()}</h3>}
            {calendarRows.map(r => (
              <div key={r.key}>
                <Calendar size={18} />
                <span>
                  <b>{formatNextRun(nextTime(r)!)}</b>
                  <small>
                    {name(r)} / {target(r)}
                  </small>
                </span>
              </div>
            ))}
            {!calendarRows.length && <p>No next-run dates reported for this selection.</p>}
            <p className="muted">
              Dates come from provider next-run readings. Cron expressions without a reported next run are not
              estimated.
            </p>
          </div>
        )}
        {modal === 'templates' && (
          <div className="schedule-template-grid">
            <p>Choose a template, then review its node, targets and destination before saving.</p>
            <button
              className="btn secondary"
              onClick={() => template('proxmox', { name: 'Daily backup', schedule: 'daily' })}
            >
              <Calendar size={18} /> Daily Proxmox Backup
            </button>
            <button
              className="btn secondary"
              onClick={() => template('proxmox', { name: 'Weekly backup', schedule: 'sun 03:00' })}
            >
              <Calendar size={18} /> Weekly Proxmox Backup
            </button>
            <button className="btn secondary" onClick={() => template('truenas', { hour: 2, minute: 0, lifetime: 7 })}>
              <Database size={18} /> Daily Dataset Snapshot
            </button>
          </div>
        )}
        {modal === 'results' && (
          <div className="schedule-execution-list">
            <p>Returned Proxmox backup task outcomes from the last seven days. These include manual backup runs.</p>
            {tasks.error ? (
              <p className="error">{tasks.error}</p>
            ) : results.length ? (
              results.map((r: any) => (
                <div key={r.upid}>
                  <span>
                    <b>{r.id || r.node || 'Backup task'}</b>
                    <small>
                      {r.node} ·{' '}
                      {Number.isFinite(r.starttime)
                        ? new Date(r.starttime * 1000).toLocaleString()
                        : 'Time not reported'}
                    </small>
                  </span>
                  <Badge
                    tone={backupOutcome(r) === 'Successful' ? 'green' : backupOutcome(r) === 'Failed' ? 'red' : 'blue'}
                  >
                    {backupOutcome(r)}
                  </Badge>
                </div>
              ))
            ) : (
              <p>No matching task outcomes.</p>
            )}
            <Link className="btn secondary" to="/backups?tab=Reports">
              View Backup Reports
            </Link>
          </div>
        )}

        {modal === 'delete' && deleteRow && (
          <>
            <p>Delete {name(deleteRow)}? This removes the schedule from Proxmox.</p>
            <button
              className="btn danger"
              aria-busy={!!busy}
              disabled={busy || !admin}
              onClick={() => action(deleteRow, 'delete')}
            >
              {busy ? 'Deleting...' : 'Delete Schedule'}
            </button>
          </>
        )}
      </Modal>
    </section>
  );
}
