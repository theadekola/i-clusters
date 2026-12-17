import { Translated } from '../i18n/render';
import { PageFilter } from '../components/WorkspaceSearch';
import { reportCluster } from '../cluster-context';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import RefreshButton from '../components/RefreshButton';
import { cardValue } from '../components/ReportLoading';
import DistributionSummary from '../components/DistributionSummary';
import ReportLoading from '../components/ReportLoading';
import { reportValue } from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import { archiveScopeComplete } from '../backup-selection';
import { archiveInventoryComplete } from '../proxmox-state';
import PageIcon from '../components/PageIcon';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Database,
  CheckCircle,
  XCircle,
  Clock,
  HardDrive,
  RefreshCw,
  Search,
  FileText,
  Calendar,
  Eye,
  Activity,
  Plus,
  ChevronLeft,
  ChevronRight,
  Info,
  ArrowUpRight,
} from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { useApi } from '../hooks';
import {
  backupActivity,
  backupDuration,
  backupOutcome,
  backupSummary,
  distinctReportTasks,
  reportArchives,
  reportTaskType,
} from '../backup-reports';
import { storageCapacity } from '../storage-presentation';
import { destinationReading } from '../destination-presentation';
import { Card, Badge, Modal } from '../components/UI';
const colors = [
  'var(--material-green)',
  'var(--material-red)',
  'var(--material-blue)',
  'var(--theme-muted)',
  'var(--material-purple)',
];
const bytes = (value: any) =>
  Number.isFinite(value) && value >= 0
    ? `${(value / (value >= 1024 ** 4 ? 1024 ** 4 : 1024 ** 3)).toFixed(1)} ${value >= 1024 ** 4 ? 'TiB' : 'GiB'}`
    : 'Unknown';
const duration = (value: any) => {
  if (!Number.isFinite(value) || value < 0) return 'Unknown';
  const seconds = Math.round(value);
  return seconds >= 3600
    ? `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`
    : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
};
const date = (value: any) =>
  Number.isFinite(value) && value > 0 ? new Date(value * 1000).toLocaleString() : 'Not reported';
const tone = (value: string) =>
  value === 'Successful' ? 'green' : value === 'Failed' ? 'red' : value === 'Running' ? 'blue' : 'gray';
function Ring({
  data,
  label,
  value,
  choose,
}: {
  data: { name: string; count: number; color: string }[];
  label: string;
  value: string | number;
  choose: (value: string) => void;
}) {
  return (
    <DistributionSummary
      items={data.map(row => ({
        id: row.name,
        name: row.name,
        value: row.count,
        color: row.color,
        onClick: () => choose(row.name),
      }))}
      total={String(value)}
      label={label}
    />
  );
}
export default function BackupReports({
  navigation,
  hours,
  setHours,
  trends = false,
}: {
  trends?: boolean;
  navigation?: import('react').ReactNode;
  hours: string;
  setHours: (value: string) => void;
}) {
  const [params, setParams] = useSearchParams(),
    node = params.get('node') || 'all';
  const live = useApi<any>(
      `/proxmox/tasks?hours=${hours}${node === 'all' ? '' : '&node=' + encodeURIComponent(node)}`,
      null,
    ),
    storage = useApi<any>('/proxmox/storage', null),
    archives = useApi<any>('/restore', null);
  const setNode = (value: string) => {
    const next = new URLSearchParams(params);
    if (value === 'all') next.delete('node');
    else next.set('node', value);
    setParams(next, { replace: true, preventScrollReset: true });
  };
  const [status, setStatus] = useState('all'),
    [search, setSearch] = useState(''),
    [taskType, setTaskType] = useState('all'),
    [page, setPage] = useState(0),
    [limit, setLimit] = useState(6),
    [selected, setSelected] = useState(''),
    [logTask, setLogTask] = useState<any>(null),
    [modal, setModal] = useState<'build' | 'preview' | 'details' | 'coverage' | null>(null),
    [reportKind, setReportKind] = useState('complete'),
    [reportName, setReportName] = useState('Backup Report');
  const [preview, setPreview] = useState<ReturnType<typeof createReport> | null>(null);
  const all = distinctReportTasks(
    (Array.isArray(live.data?.tasks) ? live.data.tasks : []).filter((row: any) => row.type === 'vzdump'),
  );
  const points = Array.isArray(archives.data?.points) ? archives.data.points : [];
  const rows = all
    .filter(
      (row: any) =>
        (node === 'all' || row.node === node) &&
        (status === 'all' || backupOutcome(row) === status) &&
        (taskType === 'all' || reportTaskType(row, points) === taskType) &&
        `${row.node} ${row.id} ${row.upid} ${row.exitstatus} ${row.status}`
          .toLowerCase()
          .includes(search.trim().toLowerCase()),
    )
    .sort((a: any, b: any) => (b.starttime || 0) - (a.starttime || 0));
  const summary = backupSummary(rows),
    activity = backupActivity(rows),
    available = Array.isArray(live.data?.tasks) && !live.error,
    partial = !!live.data?.errors?.length || !!live.data?.truncated?.length || live.data?.coverage?.complete === false;
  const pages = Math.max(1, Math.ceil(rows.length / limit)),
    actual = Math.min(page, pages - 1),
    shown = rows.slice(actual * limit, actual * limit + limit),
    current = rows.find((row: any) => row.upid === selected) || rows[0];
  useEffect(() => setPage(0), [node, status, search, hours, taskType, limit]);
  const stores = (Array.isArray(storage.data?.resources) ? storage.data.resources : [])
      .filter(
        (row: any) =>
          String(row.content || '')
            .split(',')
            .map((value: string) => value.trim())
            .includes('backup') &&
          (node === 'all' || row.node === node),
      )
      .map((row: any) => ({ ...row, ...destinationReading(row) })),
    capacity = storageCapacity(stores),
    measured = capacity.measured;
  const archiveData = reportArchives(points, Number(hours), node),
    archiveAvailable = Array.isArray(archives.data?.points) && !archives.error;
  const inventory = archives.data?.archiveInventory;
  const archiveComplete =
    node === 'all'
      ? archiveInventoryComplete(archives.data, archives.error)
      : archiveScopeComplete(archives.data, node);
  const archivePartial = !archiveComplete || archiveData.unknownDate > 0 || archiveData.unknownSize > 0;
  const archiveBytes =
    archiveAvailable && (archiveData.measured.length > 0 || !archivePartial) ? archiveData.bytes : null;
  const outcomes = ['Successful', 'Failed', 'Running', 'Unknown', 'Skipped'].map((name, index) => ({
    name,
    count: rows.filter((row: any) => backupOutcome(row) === name).length,
    color: colors[index],
  }));
  const types = ['VM', 'LXC', 'Unreported'].map((name, index) => ({
    name,
    count: rows.filter((row: any) => reportTaskType(row, points) === name).length,
    color: [colors[2], colors[0], colors[3]][index],
  }));
  const nodes = Array.from(
    new Set<string>(
      [
        ...(node === 'all' ? [] : [node]),
        ...(live.data?.nodes || []).map((row: any) => row.node),
        ...(storage.data?.nodes || []),
        ...all.map((row: any) => row.node),
        ...(Array.isArray(storage.data?.resources) ? storage.data.resources : []).map((row: any) => row.node),
        ...points.map((row: any) => row.node),
      ].filter(Boolean),
    ),
  ).sort();
  const refresh = () => Promise.all([live.refresh(), storage.refresh(), archives.refresh()]);
  const reset = () => {
    setNode('all');
    setStatus('all');
    setSearch('');
    setTaskType('all');
    setPage(0);
  };
  const inspect = (task: any) => {
    setSelected(task.upid);
    setModal('details');
  };
  const coverage = {
    errors: live.data?.errors || [],
    truncatedNodes: live.data?.truncated || [],
    sampledAt: live.data?.sampledAt || null,
    scope: 'Returned Proxmox backup tasks',
    partial: partial || !available,
  };
  const storageNodes: string[] = storage.data?.coverage?.expectedNodes || storage.data?.nodes || [];
  const storageErrors = (storage.data?.errors || []).filter(
    (error: string) =>
      node === 'all' || !storageNodes.some(other => other !== node && error.startsWith(other + ' storage:')),
  );
  const storageComplete =
    node === 'all' || !storage.data?.coverage?.readNodes
      ? storage.data?.coverage?.complete !== false
      : storage.data.coverage.readNodes.includes(node);
  const storageCoverage = {
    errors: storageErrors,
    partial: capacity.partial || !!storage.error || !!storageErrors.length || !storageComplete,
  };
  const issues = inventory?.issues || [];
  const archiveErrors = (archives.data?.errors || []).filter(
    (error: string) => node === 'all' || !issues.some((issue: any) => issue.node !== node && issue.message === error),
  );
  const scopedInventory =
    node === 'all'
      ? inventory
      : inventory && {
          node,
          configured: inventory.configured,
          complete: archiveComplete,
          checkedAt: inventory.checkedAt,
          destinations: inventory.destinations?.filter((row: any) => row.node === node),
          issues: issues.filter((row: any) => row.node === node),
        };
  const archiveCoverage = {
    inventory: scopedInventory,
    errors: archiveErrors,
    partial: archivePartial || !archiveAvailable,
    unknownSizes: archiveData.unknownSize,
    unknownDates: archiveData.unknownDate,
    scope: 'Returned archives created in the selected period; node and period filters only',
  };
  const createReport = () => {
    const kind = reportKind,
      name = reportName;
    const metadata = {
      sourceCluster: reportCluster(),
      generatedAt: new Date().toISOString(),
      title: name,
      kind,
      hours: Number(hours),
      filters: { node, status, search, taskType },
      coverage,
      summary,
    };
    const performance = rows.map((row: any) => ({
      node: row.node,
      id: row.id,
      upid: row.upid,
      outcome: backupOutcome(row),
      durationSeconds: backupDuration(row),
    }));
    return {
      ...metadata,
      ...(['complete', 'activity'].includes(kind) ? { tasks: rows } : {}),
      ...(['complete', 'storage'].includes(kind)
        ? {
            destinations: measured,
            storageCoverage,
            archiveCoverage,
            archives: archiveData.items,
            knownArchiveBytes: archiveBytes,
          }
        : {}),
      ...(['complete', 'performance'].includes(kind) ? { performance } : {}),
      ...(kind === 'coverage' ? { storageCoverage, archiveCoverage } : {}),
    };
  };
  const build = (kind: string, title: string) => {
    setReportKind(kind);
    setReportName(title);
    setModal('build');
  };
  const canBuild =
    reportKind === 'storage'
      ? !!storage.data && !storage.error
      : reportKind === 'coverage'
        ? !!(live.data || storage.data || archives.data)
        : available;
  const chartDate = (value: any) =>
      new Date(String(value) + 'T00:00:00').toLocaleDateString([], { month: 'short', day: 'numeric' }),
    tooltip = {
      background: 'var(--theme-surface)',
      border: '1px solid #1c445b',
      borderRadius: 'var(--material-radius)',
      fontSize: 11,
    };
  const stats = [
    [
      Database,
      'Total Backups',
      available ? summary.total : 'Unknown',
      partial ? 'Returned tasks / partial coverage' : 'Returned backup task history',
    ],
    [
      CheckCircle,
      'Successful',
      available ? summary.success : 'Unknown',
      summary.rate == null ? 'No completed outcomes' : `${summary.rate.toFixed(1)}% success rate`,
    ],
    [XCircle, 'Failed', available ? summary.failed : 'Unknown', 'Explicit provider failures'],
    [Clock, 'Average Duration', available ? duration(summary.average) : 'Unknown', 'Valid finished-task durations'],
    [
      HardDrive,
      'Known Archive Data',
      bytes(archiveBytes),
      archivePartial ? 'Measured archive sizes / partial' : 'Archives created in selected period',
    ],
  ];
  return (
    <section className="backup-reports report-unified">
      <div className="page-header">
        <div>
          <h1>
            <PageIcon name="backups" className="page-title-icon" />
            {trends ? 'Backup trends' : 'Reports'}
          </h1>
          <p>
            {trends ? 'Backup activity, success rates and archive sizes.' : 'Review backup tasks and create reports.'}
          </p>
        </div>
        <div className="header-actions">
          <label className="report-period">
            <Calendar size={14} />
            <select aria-label="Report period" value={hours} onChange={event => setHours(event.target.value)}>
              <option value="24">Last 24 hours</option>
              <option value="168">Last 7 days</option>
              <option value="720">Last 30 days</option>
            </select>
          </label>
          <select aria-label="Report node" value={node} onChange={event => setNode(event.target.value)}>
            <option value="all">All Nodes</option>
            {nodes.map(value => (
              <option key={value}>{value}</option>
            ))}
          </select>
          <RefreshButton
            className="report-icon-button"
            title="Refresh reports"
            aria-label="Refresh reports"
            aria-busy={live.loading || storage.loading || archives.loading}
            disabled={live.loading || storage.loading || archives.loading}
            onClick={refresh}
          >
            <RefreshCw size={15} />
          </RefreshButton>
        </div>
      </div>
      <div className="report-stats metric-grid">
        {stats.map(([Icon, title, value, sub]: any, index) => (
          <Card key={title}>
            <button
              aria-label={`Inspect ${title}`}
              onClick={() => {
                if (index < 3) {
                  setStatus(index === 1 ? 'Successful' : index === 2 ? 'Failed' : 'all');
                  setPage(0);
                } else if (index === 3) build('performance', 'Performance Report');
                else build('storage', 'Storage Report');
              }}
            >
              <span className="report-stat-icon">
                <Icon size={28} />
              </span>
              <span>
                <small>{title}</small>
                <strong>{cardValue(value, index === 4 ? archives : live)}</strong>
                <small className="muted">{sub}</small>
              </span>
            </button>
          </Card>
        ))}
      </div>
      {navigation}
      {archives.error && (
        <p className="report-inline-error" role="alert">
          Archive readings unavailable: {archives.error}
        </p>
      )}
      {live.error && (
        <div className="report-error" role="alert">
          <span>Unable to load backup reports: {live.error}</span>
          <button
            className="btn secondary"
            aria-busy={live.loading}
            disabled={live.loading}
            onClick={() => live.refresh()}
          >
            Retry
          </button>
        </div>
      )}
      <div className="report-filters">
        <PageFilter apply={setSearch}>
          <label>
            <Search size={14} />
            <input
              aria-label="Search backup reports"
              placeholder="Search reports (node, guest, result...)"
              value={search}
              onChange={event => setSearch(event.target.value)}
              onInput={event => setSearch(event.currentTarget.value)}
            />
          </label>
        </PageFilter>
        <select aria-label="Report outcome" value={status} onChange={event => setStatus(event.target.value)}>
          <option value="all">All Outcomes</option>
          {outcomes.map(row => (
            <option key={row.name}>{row.name}</option>
          ))}
        </select>
        <select aria-label="Report backup type" value={taskType} onChange={event => setTaskType(event.target.value)}>
          <option value="all">All Backup Types</option>
          {types.map(row => (
            <option key={row.name}>{row.name}</option>
          ))}
        </select>
        <div className="action-row">
          {(node !== 'all' || status !== 'all' || search || taskType !== 'all') && (
            <button className="report-text-button" onClick={reset}>
              Clear Filters
            </button>
          )}
          <button className="report-text-button report-coverage-button" onClick={() => setModal('coverage')}>
            <Info size={12} /> Report Coverage
          </button>
        </div>
      </div>
      {trends ? (
        <>
          <div className="report-charts">
            <Card>
              <div className="widget-title">
                <h3>Backup Activity</h3>
                <div className="report-chart-key">
                  {outcomes.map(row => (
                    <button
                      key={row.name}
                      onClick={() => setStatus(status === row.name ? 'all' : row.name)}
                      aria-pressed={status === row.name}
                    >
                      <i style={{ background: row.color }} />
                      {row.name}
                    </button>
                  ))}
                </div>
              </div>
              {available && activity.length ? (
                <ResponsiveContainer width="100%" height={190}>
                  <BarChart data={activity} maxBarSize={24}>
                    <CartesianGrid stroke="var(--material-divider)" vertical={false} />
                    <XAxis dataKey="day" tickFormatter={chartDate} tick={{ fontSize: 9 }} minTickGap={28} />
                    <YAxis allowDecimals={false} width={27} tick={{ fontSize: 9 }} />
                    <Tooltip labelFormatter={chartDate} contentStyle={tooltip} />
                    {outcomes.map(row => (
                      <Bar
                        key={row.name}
                        dataKey={row.name}
                        stackId="outcome"
                        fill={row.color}
                        isAnimationActive={false}
                        onClick={(value: any) => {
                          if (value?.[row.name] > 0) setStatus(row.name);
                        }}
                      />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <Empty loading={live.loading} error={!!live.error} text="No backup activity reported." />
              )}
              <small className="report-source-note">
                Returned tasks · last {Number(hours) / 24} {Number(hours) === 24 ? 'day' : 'days'}
                {partial ? ' · partial history' : ''}
              </small>
            </Card>
            <Card>
              <div className="widget-title">
                <h3>Backup Archive Data</h3>
                <strong>{bytes(archiveBytes)}</strong>
              </div>
              {archiveAvailable && archiveData.activity.length ? (
                <ResponsiveContainer width="100%" height={190}>
                  <AreaChart data={archiveData.activity}>
                    <defs>
                      <linearGradient id="report-archive-fill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--material-blue)" stopOpacity={0.5} />
                        <stop offset="100%" stopColor="var(--material-blue)" stopOpacity={0.03} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="var(--material-divider)" vertical={false} />
                    <XAxis dataKey="day" tickFormatter={chartDate} minTickGap={28} tick={{ fontSize: 9 }} />
                    <YAxis
                      width={46}
                      tick={{ fontSize: 9 }}
                      tickFormatter={value => `${(value / 1024 ** 3).toFixed(0)}`}
                    />
                    <Tooltip
                      contentStyle={tooltip}
                      labelFormatter={chartDate}
                      formatter={(value: any) => bytes(value)}
                    />
                    <Area
                      type="monotone"
                      dataKey="bytes"
                      name="Known archive data"
                      stroke="var(--material-blue)"
                      strokeWidth={2}
                      fill="url(#report-archive-fill)"
                      dot={{ r: 2 }}
                      isAnimationActive={false}
                      connectNulls={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              ) : (
                <Empty
                  loading={archives.loading}
                  error={!!archives.error}
                  text="No dated archive sizes reported in this period."
                />
              )}
              <small className="report-source-note">
                GiB by creation date · returned archives · node and period filters
              </small>
            </Card>
          </div>
          <div className="report-middle report-trends-pair">
            <Card>
              <h3>Backup Success Rate</h3>
              <Ring
                data={outcomes.slice(0, 2)}
                label="Completed outcomes"
                value={available && summary.rate !== null ? `${summary.rate.toFixed(1)}%` : 'N/A'}
                choose={setStatus}
              />
              <div className="report-pending-counts">
                {outcomes.slice(2).map(row => (
                  <button key={row.name} onClick={() => setStatus(row.name)}>
                    <i style={{ background: row.color }} />
                    {row.name}: {available ? row.count : 'Unknown'}
                  </button>
                ))}
              </div>
            </Card>
            <Card>
              <h3>Backup Types</h3>
              <Ring
                data={types}
                label="Returned backups"
                value={available ? rows.length : 'N/A'}
                choose={setTaskType}
              />
              <small className="report-source-note">Archive-matched types · group jobs unreported.</small>
            </Card>
          </div>
        </>
      ) : (
        <>
          <Link
            className="report-text-button"
            to={'/monitoring?' + new URLSearchParams({ tab: 'Backup Trends', node, hours })}
          >
            View backup trends
          </Link>
          <div className="report-workspace">
            <Card className="report-list">
              <div className="widget-title">
                <h3>Recent Backup Reports</h3>
                <button
                  className="report-text-button"
                  disabled={!available}
                  onClick={() => {
                    setLimit(20);
                    setPage(0);
                  }}
                >
                  View all <ArrowUpRight size={12} />
                </button>
              </div>
              <div className="table-wrap">
                <table className="backup-report-table single-line-table">
                  <thead>
                    <tr>
                      {['Date & Time', 'Job / Guest', 'Type', 'Node', 'Status', 'Duration', 'Actions'].map(title => (
                        <th key={title}>{title}</th>
                      ))}
                    </tr>
                  </thead>
                  <SelectionBody>
                    {shown.map((row: any, index: number) => (
                      <InspectableRow
                        key={`${row.node}:${row.upid || index}`}
                        className={current?.upid === row.upid ? 'selected' : ''}
                        onInspect={() => inspect(row)}
                        aria-label={`Backup report ${row.upid || index}`}
                      >
                        <td>{date(row.starttime)}</td>
                        <td>
                          <button className="report-row-name" onClick={() => inspect(row)}>
                            {row.id ? `Guest ${row.id}` : 'Provider selection'}
                            <small title={row.exitstatus || row.status}>
                              {row.exitstatus || row.status || 'Result not reported'}
                            </small>
                          </button>
                        </td>
                        <td>
                          <Badge
                            tone={
                              reportTaskType(row, points) === 'LXC'
                                ? 'purple'
                                : reportTaskType(row, points) === 'VM'
                                  ? 'blue'
                                  : 'gray'
                            }
                          >
                            {reportTaskType(row, points)}
                          </Badge>
                        </td>
                        <td>{row.node || 'Not reported'}</td>
                        <td>
                          <Badge tone={tone(backupOutcome(row))}>
                            <i className="report-status-dot" />
                            {backupOutcome(row)}
                          </Badge>
                        </td>
                        <td>{duration(backupDuration(row))}</td>
                        <td>
                          <div className="table-actions">
                            {['Failed', 'Skipped'].includes(backupOutcome(row)) && row.node && row.upid && (
                              <button
                                className="report-icon-button"
                                title="Open Task Logs"
                                aria-label="Open Task Logs"
                                onClick={() => setLogTask(row)}
                              >
                                <FileText size={14} />
                              </button>
                            )}
                            <button
                              className="report-icon-button"
                              aria-label={`Inspect report ${row.upid}`}
                              title="Report details"
                              onClick={event => {
                                event.stopPropagation();
                                setSelected(row.upid);
                                setModal('details');
                              }}
                            >
                              <Eye size={14} />
                            </button>
                          </div>
                        </td>
                      </InspectableRow>
                    ))}
                  </SelectionBody>
                </table>
              </div>
              {!rows.length && (
                <Empty loading={live.loading} error={!!live.error} text="No backup tasks match these filters." />
              )}
              <Pagination
                className="report-pagination"
                label="Reports"
                total={rows.length}
                page={actual}
                pageSize={limit}
                onPageChange={setPage}
                onPageSizeChange={setLimit}
                previousLabel="Previous reports page"
                nextLabel="Next reports page"
              />
            </Card>
            <Card className="report-details report-actions-card">
              <div className="widget-title">
                <h3>Report Tools</h3>
                <button className="report-text-button" onClick={() => setModal('coverage')}>
                  Coverage <ArrowUpRight size={12} />
                </button>
              </div>
              <div className="report-builder-list">
                {[
                  [FileText, 'Backup Report', 'Activity and outcomes for matching backup tasks.', 'activity'],
                  [HardDrive, 'Storage Report', 'Current destination usage and known archive sizes.', 'storage'],
                  [Clock, 'Performance Report', 'Measured backup task durations and results.', 'performance'],
                  [Info, 'Coverage Report', 'Source availability and provider history limits.', 'coverage'],
                ].map(([Icon, title, description, kind]: any, index) => (
                  <button key={kind} onClick={() => build(kind, title)}>
                    <span className={`report-tool-icon color-${index}`}>
                      <Icon size={18} />
                    </span>
                    <span>
                      <b>{title}</b>
                      <small>{description}</small>
                    </span>
                    <ChevronRight size={13} />
                  </button>
                ))}
              </div>
              <button className="btn secondary report-create" onClick={() => build('complete', 'Backup Report')}>
                <Plus size={15} /> Create Report
              </button>
              <div className="report-selected">
                <h4>Selected Backup</h4>
                {current ? (
                  <>
                    <div className="report-selected-title">
                      <b>
                        {current.node} / {current.id ? `Guest ${current.id}` : 'Provider selection'}
                      </b>
                      <Badge tone={tone(backupOutcome(current))}>{backupOutcome(current)}</Badge>
                    </div>
                    <details>
                      <summary>Task reference</summary>
                      <code>{current.upid}</code>
                    </details>
                    <div className="report-selected-actions">
                      <button className="btn secondary" onClick={() => inspect(current)}>
                        <Eye size={13} /> Report Details
                      </button>
                      <button className="btn secondary" onClick={() => setLogTask(current)}>
                        <FileText size={13} /> Inspect Task Logs
                      </button>
                    </div>
                  </>
                ) : (
                  <small>No matching backup selected.</small>
                )}
              </div>
            </Card>
          </div>
        </>
      )}
      {(partial || !!live.error) && (
        <Card className="report-coverage-note">
          <b>Partial report coverage</b>
          <p>
            {live.error || 'Some provider task history is unavailable or truncated. Counts describe returned tasks.'}
          </p>
          {live.data?.errors?.map((value: string, index: number) => (
            <p key={index}>{value}</p>
          ))}
          {!!live.data?.truncated?.length && <p>Provider limit reached: {live.data.truncated.join(', ')}</p>}
        </Card>
      )}
      <Modal
        open={!!modal}
        title={
          modal === 'details'
            ? 'Backup Report Details'
            : modal === 'coverage'
              ? 'Report Coverage'
              : modal === 'preview'
                ? preview?.title || reportName
                : 'Create Report'
        }
        onClose={() => setModal(null)}
      >
        {modal === 'details' && current && (
          <>
            <dl className="report-detail-facts">
              {Object.entries({
                Node: current.node,
                Guest: current.id || 'Provider selection',
                Type: reportTaskType(current, points),
                Outcome: backupOutcome(current),
                Started: date(current.starttime),
                Finished: date(current.endtime),
                Duration: duration(backupDuration(current)),
                Result: current.exitstatus || current.status || 'Not reported',
                'Task ID': current.upid,
              }).map(([key, value]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{String(value ?? 'Not reported')}</dd>
                </div>
              ))}
            </dl>
            <button
              className="btn primary"
              onClick={() => {
                setLogTask(current);
                setModal(null);
              }}
            >
              <FileText size={14} /> Open Task Logs
            </button>
          </>
        )}
        {modal === 'coverage' && (
          <div className="report-coverage">
            <dl>
              {Object.entries({
                Period: `Last ${hours} hours`,
                Scope: 'Returned Proxmox vzdump tasks',
                Sampled: live.data?.sampledAt ? new Date(live.data.sampledAt).toLocaleString() : 'Not reported',
                'Returned Tasks': available
                  ? all.filter((r: any) => node === 'all' || r.node === node).length
                  : 'Unknown',
                'Nodes at Provider Limit': live.data?.truncated?.join(', ') || 'None reported',
                'Task Errors': coverage.errors.join('; ') || live.error || 'None reported',
                'Archive Errors': archiveCoverage.errors.join('; ') || archives.error || 'None reported',
                'Archive Sizes Missing': archiveData.unknownSize,
                'Archive Dates Missing': archiveData.unknownDate,
                'Storage Errors': storageCoverage.errors.join('; ') || storage.error || 'None reported',
              }).map(([key, value]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{String(value)}</dd>
                </div>
              ))}
            </dl>
            <p className="muted">
              Provider history returns up to 500 tasks per node. Missing nodes or a provider limit can make period
              totals incomplete. Archive data describes returned archives created in the period. Storage usage is
              current and can include other content.
            </p>
            <Link className="btn secondary" to="/proxmox?tab=Tasks%20%26%20Logs">
              View Provider Tasks
            </Link>
          </div>
        )}
        {modal === 'build' && (
          <form
            className="report-build-form"
            onSubmit={event => {
              event.preventDefault();
              if (canBuild) {
                setPreview(createReport());
                setModal('preview');
              }
            }}
          >
            <label>
              Report name
              <input
                aria-label="Report name"
                value={reportName}
                maxLength={100}
                required
                onChange={event => setReportName(event.target.value)}
              />
            </label>
            <label>
              Report contents
              <select
                aria-label="Report contents"
                value={reportKind}
                onChange={event => setReportKind(event.target.value)}
              >
                <option value="complete">Complete Backup Report</option>
                <option value="activity">Backup Activity</option>
                <option value="storage">Storage and Archive Data</option>
                <option value="performance">Backup Performance</option>
                <option value="coverage">Source Coverage</option>
              </select>
            </label>
            <p className="muted">
              Last {Number(hours) / 24} {Number(hours) === 24 ? 'day' : 'days'} · {node === 'all' ? 'all nodes' : node}{' '}
              · {rows.length} matching tasks.
            </p>
            <div className="header-actions">
              <button type="button" className="btn secondary" onClick={() => setModal(null)}>
                Cancel
              </button>
              <button className="btn primary" disabled={!canBuild || !reportName.trim()}>
                View Report
              </button>
            </div>
          </form>
        )}
        {modal === 'preview' && preview && (
          <>
            <h3>{preview.title}</h3>
            <p>
              {preview.sourceCluster.name || preview.sourceCluster.id} · {preview.filters.node} · Last {preview.hours}{' '}
              hours
            </p>
            <p>
              {preview.summary.total} tasks · {preview.summary.success} successful · {preview.summary.failed} failed
            </p>
            <p>
              Coverage:{' '}
              {[preview.coverage, preview.archiveCoverage, preview.storageCoverage].some(c => c?.partial)
                ? 'Partial provider readings'
                : 'Complete for the returned sources'}
            </p>
            {preview.tasks && preview.tasks.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Node</th>
                      <th>Guest</th>
                      <th>Outcome</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.tasks.map((row: any) => (
                      <tr key={row.upid}>
                        <td>{row.node}</td>
                        <td>{row.id || 'Unknown'}</td>
                        <td>{backupOutcome(row)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {preview.archives && <p>{preview.archives.length} reported archives</p>}
            <details>
              <summary>Technical details</summary>
              <pre>{JSON.stringify(preview, null, 2)}</pre>
            </details>
          </>
        )}
      </Modal>
      <Modal open={!!logTask} title="Backup Task Logs" onClose={() => setLogTask(null)}>
        {logTask && <ReportLog key={`${logTask.node}:${logTask.upid}`} task={logTask} />}
      </Modal>
    </section>
  );
}
function Empty({ loading, error, text }: { loading: boolean; error: boolean; text: string }) {
  return (
    <div className="report-empty">
      <Activity size={25} />
      <small>{loading ? <ReportLoading /> : error ? 'Readings unavailable. Use Refresh to retry.' : text}</small>
    </div>
  );
}
function ReportLog({ task }: { task: any }) {
  const [offset, setOffset] = useState(0),
    live = useApi<any>(
      `/tasks/${encodeURIComponent(task.node)}/${encodeURIComponent(task.upid)}/log?start=${offset}`,
      null,
    );
  const lines = Array.isArray(live.data?.logs) ? live.data.logs : [];
  return (
    <div className="report-task-log">
      <small>
        {task.node} / {task.upid}
      </small>
      {live.error && (
        <p className="error" role="alert">
          {live.error}
        </p>
      )}
      <pre>
        {lines.map((line: any) => `${line.n}: ${line.t}`).join('\n') ||
          (live.loading ? <ReportLoading /> : <Translated text="No log lines reported." />)}
      </pre>
      <div className="header-actions">
        <button
          className="btn secondary"
          aria-busy={!!live.loading}
          disabled={!offset || live.loading}
          onClick={() => setOffset(Math.max(0, offset - 500))}
        >
          Previous Lines
        </button>
        <button
          className="btn secondary"
          aria-busy={!!live.loading}
          disabled={lines.length < 500 || live.loading}
          onClick={() => setOffset(offset + 500)}
        >
          Next Lines
        </button>
        <RefreshButton
          indicator
          className="btn secondary"
          aria-busy={live.loading}
          disabled={live.loading}
          onClick={() => live.refresh()}
        >
          Refresh Logs
        </RefreshButton>
        <Link className="btn secondary" to="/proxmox?tab=Tasks%20%26%20Logs">
          Open Tasks
        </Link>
      </div>
    </div>
  );
}
