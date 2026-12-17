import { PageFilter } from '../components/WorkspaceSearch';
import PageIcon from '../components/PageIcon';
import RefreshButton from '../components/RefreshButton';
import ClearAlertHistory from '../components/ClearAlertHistory';
import ReportLoading from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import { useEffect, useState } from 'react';
import { ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import {
  AlertTriangle,
  XCircle,
  Info,
  CheckCircle,
  RefreshCw,
  Search,
  Eye,
  ArrowDownUp,
  Calendar,
  ArrowRight,
} from 'lucide-react';
import { Card, Badge, Modal } from '../components/UI';
import { alertTime, alertDuration, historyBounds, historyTimeline } from '../alert-history';
const colors = ['#ff536b', '#ffad24', '#398dff', '#9c79e8'];
const sourceName = (r: any) => r.source || r.provider || 'Unknown';
const date = (value: any) =>
  alertTime(value) !== null ? new Date(alertTime(value)!).toLocaleString() : 'Not reported';
const duration = (r: any) => {
  const ms = alertDuration(r);
  if (ms === null) return r.status === 'resolved' || r.resolvedAt ? 'Not reported' : 'Unresolved';
  const seconds = Math.floor(ms / 1000);
  return seconds >= 3600
    ? `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`
    : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
};
export default function AlertHistory({
  alerts,
  onDetails,
  navigation,
  loading = false,
  unavailable = false,
  refresh = () => {},
  admin = false,
}: {
  alerts: any[];
  onDetails: (r: any) => void;
  navigation?: import('react').ReactNode;
  loading?: boolean;
  unavailable?: boolean;
  refresh?: () => void;
  admin?: boolean;
}) {
  const [search, setSearch] = useState(''),
    [severity, setSeverity] = useState('all'),
    [source, setSource] = useState('all'),
    [provider, setProvider] = useState('all'),
    [status, setStatus] = useState('all'),
    [days, setDays] = useState('30'),
    [draftFrom, setDraftFrom] = useState(''),
    [draftTo, setDraftTo] = useState(''),
    [range, setRange] = useState({ from: '', to: '' }),
    [error, setError] = useState(''),
    [page, setPage] = useState(0),
    [size, setSize] = useState(12),
    [ascending, setAscending] = useState(false),
    [help, setHelp] = useState(false);
  const [clearing, setClearing] = useState(false);
  const bounds = historyBounds(days, range.from, range.to),
    rows = alerts
      .filter(r => {
        const t = alertTime(r.triggered);
        return (
          (bounds.start === null || (t !== null && t >= bounds.start)) &&
          (bounds.end === null || (t !== null && t <= bounds.end)) &&
          (severity === 'all' || r.severity === severity) &&
          (source === 'all' || sourceName(r) === source) &&
          (provider === 'all' || r.provider === provider) &&
          (status === 'all' || r.status === status) &&
          JSON.stringify(r).toLowerCase().includes(search.toLowerCase())
        );
      })
      .sort((a, b) => {
        const x = alertTime(a.triggered),
          y = alertTime(b.triggered);
        if (x === null) return y === null ? 0 : 1;
        if (y === null) return -1;
        return ascending ? x - y : y - x;
      });
  const pages = Math.max(1, Math.ceil(rows.length / size)),
    actual = Math.min(page, pages - 1),
    shown = rows.slice(actual * size, actual * size + size),
    resolved = rows.filter(r => r.status === 'resolved'),
    timeline = historyTimeline(rows, bounds);
  useEffect(
    () => setPage(0),
    [search, severity, source, provider, status, days, range.from, range.to, size, ascending],
  );
  const hosts = Object.entries(
    rows.reduce((out: any, r: any) => {
      const key = sourceName(r);
      out[key] = (out[key] || 0) + 1;
      return out;
    }, {}),
  )
    .sort((a: any, b: any) => b[1] - a[1])
    .slice(0, 5);
  const distribution = ['critical', 'warning', 'info', 'other'].map((name, i) => ({
    name,
    label: name[0].toUpperCase() + name.slice(1),
    count: rows.filter(r =>
      name === 'other' ? !['critical', 'warning', 'info'].includes(r.severity) : r.severity === name,
    ).length,
    color: colors[i],
  }));
  let cumulative = 0;
  const gradient = distribution
    .map(r => {
      const before = cumulative;
      cumulative += rows.length ? (r.count / rows.length) * 100 : 0;
      return `${r.color} ${before}% ${cumulative}%`;
    })
    .join(',');
  const apply = () => {
    try {
      historyBounds(days, draftFrom, draftTo);
      setRange({ from: draftFrom, to: draftTo });
      setError('');
    } catch (e: any) {
      setError(e.message);
    }
  };
  const stats = [
    [AlertTriangle, 'Total Alerts', rows.length, 'Stored records in this view'],
    [XCircle, 'Critical', rows.filter(r => r.severity === 'critical').length, 'Critical-severity records'],
    [AlertTriangle, 'Warning', rows.filter(r => r.severity === 'warning').length, 'Warning-severity records'],
    [Info, 'Info', rows.filter(r => r.severity === 'info').length, 'Informational records'],
    [
      CheckCircle,
      'Resolved',
      resolved.length,
      rows.length
        ? `${((resolved.length / rows.length) * 100).toFixed(1)}% of matching records`
        : 'No matching records',
    ],
  ];
  return (
    <section className="alert-history history-redesign">
      <div className="page-header">
        <div>
          <h1>
            <PageIcon name="alerts" className="page-title-icon" />
            Alert History
          </h1>
          <p>Explore stored alert events, acknowledgements and resolutions across your homelab.</p>
        </div>
        <div className="header-actions">
          <RefreshButton className="btn secondary" aria-busy={loading} disabled={loading} onClick={refresh}>
            <RefreshCw size={14} /> Refresh History
          </RefreshButton>
          <label className="history-period">
            <Calendar size={14} />
            <select
              aria-label="History period"
              value={days}
              onChange={e => {
                setDays(e.target.value);
                setRange({ from: '', to: '' });
                setDraftFrom('');
                setDraftTo('');
                setError('');
              }}
            >
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
              <option value="90">Last 90 days</option>
              <option value="all">All Stored</option>
            </select>
          </label>
        </div>
      </div>
      <div className="history-stats metric-grid">
        {stats.map(([Icon, label, value, sub]: any) => (
          <Card key={label}>
            <span className="history-stat-icon">
              <Icon size={24} />
            </span>
            <div>
              <small>{label}</small>
              <strong>{loading ? <ReportLoading inline /> : unavailable ? 'Unknown' : value}</strong>
              <small className="muted">{sub}</small>
            </div>
          </Card>
        ))}
      </div>
      {navigation}
      {error && (
        <p className="history-date-error" role="alert">
          {error}
        </p>
      )}
      <div className="history-workspace">
        <div className="history-main">
          <Card className="history-list">
            <div className="history-toolbar">
              <PageFilter apply={setSearch}>
                <label className="history-search">
                  <Search size={14} />
                  <input
                    aria-label="Search alert history"
                    placeholder="Search alerts, message or source..."
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                  />
                </label>
              </PageFilter>
              <select aria-label="History severity" value={severity} onChange={e => setSeverity(e.target.value)}>
                <option value="all">All Severities</option>
                {['critical', 'warning', 'info'].map(s => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              <select aria-label="History source" value={source} onChange={e => setSource(e.target.value)}>
                <option value="all">All Sources</option>
                {Array.from(new Set(alerts.map(sourceName))).map(s => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              <select aria-label="History provider" value={provider} onChange={e => setProvider(e.target.value)}>
                <option value="all">All Providers</option>
                {Array.from(new Set<string>(alerts.map(r => r.provider).filter(Boolean))).map(p => (
                  <option key={p}>{p}</option>
                ))}
              </select>
              <select aria-label="History status" value={status} onChange={e => setStatus(e.target.value)}>
                <option value="all">All Status</option>
                <option value="active">Active</option>
                <option value="acknowledged">Acknowledged</option>
                <option value="resolved">Resolved</option>
              </select>
              <div className="history-date-controls">
                <label>
                  From
                  <input
                    aria-label="History start date"
                    type="date"
                    value={draftFrom}
                    onInput={e => setDraftFrom(e.currentTarget.value)}
                    onChange={e => setDraftFrom(e.target.value)}
                  />
                </label>
                <label>
                  To
                  <input
                    aria-label="History end date"
                    type="date"
                    value={draftTo}
                    onInput={e => setDraftTo(e.currentTarget.value)}
                    onChange={e => setDraftTo(e.target.value)}
                  />
                </label>
                <div className="action-row">
                  <button
                    className="btn secondary"
                    aria-label="Reset history filters"
                    onClick={() => {
                      setSearch('');
                      setSeverity('all');
                      setSource('all');
                      setProvider('all');
                      setStatus('all');
                      setRange({ from: '', to: '' });
                      setDraftFrom('');
                      setDraftTo('');
                      setError('');
                    }}
                    data-icon-control
                  >
                    <RefreshCw size={14} />
                  </button>
                  <button className="btn primary" onClick={apply}>
                    Apply
                  </button>
                  {admin && (
                    <button
                      className="btn danger"
                      aria-busy={!!loading}
                      disabled={loading || unavailable}
                      onClick={() => setClearing(true)}
                    >
                      Clear History
                    </button>
                  )}
                </div>
              </div>
            </div>
            <div
              className="table-wrap"
              tabIndex={0}
              role="region"
              aria-label="AlertHistory table, scroll horizontally for all columns"
            >
              <table className="history-table">
                <thead>
                  <tr>
                    <th>
                      <button
                        className="history-sort"
                        aria-label="Sort history by date"
                        onClick={() => setAscending(!ascending)}
                      >
                        Date &amp; Time <ArrowDownUp size={11} />
                      </button>
                    </th>
                    {['Alert', 'Severity', 'Host / Service', 'Message', 'Duration', 'Status', 'Actions'].map(t => (
                      <th key={t}>{t}</th>
                    ))}
                  </tr>
                </thead>
                <SelectionBody>
                  {shown.map(r => (
                    <InspectableRow
                      onInspect={() => onDetails(r)}
                      aria-label={`Inspect alert history ${r.title || r.id}`}
                      key={r.id}
                    >
                      <td>{date(r.triggered)}</td>
                      <td>
                        <button className="history-alert-name" onClick={() => onDetails(r)}>
                          {r.title || 'Alert'}
                        </button>
                      </td>
                      <td>
                        <Badge tone={r.severity === 'critical' ? 'red' : r.severity === 'warning' ? 'yellow' : 'blue'}>
                          {r.severity || 'Unknown'}
                        </Badge>
                      </td>
                      <td>
                        {sourceName(r)}
                        <small>{r.provider || ''}</small>
                      </td>
                      <td>
                        <button className="history-message" title={r.details} onClick={() => onDetails(r)}>
                          {r.details || 'No details reported.'}
                        </button>
                      </td>
                      <td>{duration(r)}</td>
                      <td>
                        <Badge tone={r.status === 'resolved' ? 'green' : r.status === 'active' ? 'red' : 'gray'}>
                          {r.status || 'Unknown'}
                        </Badge>
                      </td>
                      <td>
                        <button
                          className="history-icon-button"
                          aria-label={`History details ${r.id}`}
                          title="Full alert details"
                          onClick={() => onDetails(r)}
                        >
                          <Eye size={14} />
                        </button>
                      </td>
                    </InspectableRow>
                  ))}
                </SelectionBody>
              </table>
            </div>
            {!rows.length && (
              <div className="history-empty">
                <Info size={28} />
                <b>
                  {loading ? (
                    <ReportLoading inline />
                  ) : unavailable ? (
                    'Alert history unavailable'
                  ) : (
                    'No matching alert history'
                  )}
                </b>
                <small>
                  {unavailable
                    ? 'Use Refresh History to request the inventory again.'
                    : 'Adjust the period or filters to find other stored events.'}
                </small>
              </div>
            )}
            <Pagination
              className="history-pagination"
              label="History"
              total={rows.length}
              page={actual}
              pageSize={size}
              onPageChange={setPage}
              onPageSizeChange={setSize}
              pageSizeLabel="History page size"
            />
          </Card>
          <Card className="history-help">
            <Info size={25} />
            <div>
              <b>Alert History</b>
              <p>Use filters to explore stored events.</p>
              {help && (
                <p>
                  Severity counts include every status. The timeline stacks newly triggered alerts by severity; its
                  green line shows known resolution events. Stored records may be limited by retention.
                </p>
              )}
            </div>
            <button className="btn secondary" onClick={() => setHelp(!help)}>
              {help ? 'Show Less' : 'Learn More'} <ArrowRight size={12} />
            </button>
          </Card>
        </div>
        <aside className="history-side">
          <Card className="history-timeline">
            <div className="widget-title">
              <h3>Alerts Timeline</h3>
              <small>
                {range.from || range.to ? 'Custom range' : days === 'all' ? 'All Stored' : `Last ${days} days`}
              </small>
            </div>
            <div className="history-chart-key">
              <span>
                <i style={{ background: colors[0] }} />
                Critical
              </span>
              <span>
                <i style={{ background: colors[1] }} />
                Warning
              </span>
              <span>
                <i style={{ background: colors[2] }} />
                Info
              </span>
              <span>
                <i style={{ background: '#1dd59c' }} />
                Resolved
              </span>
            </div>
            {timeline.length ? (
              <ResponsiveContainer width="100%" height={145}>
                <ComposedChart data={timeline}>
                  <CartesianGrid stroke="#21384c" vertical={false} />
                  <XAxis
                    dataKey="time"
                    tickFormatter={t => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                    minTickGap={25}
                    tick={{ fontSize: 8 }}
                  />
                  <YAxis width={25} tick={{ fontSize: 9 }} allowDecimals={false} />
                  <Tooltip
                    labelFormatter={v => new Date(Number(v)).toLocaleDateString()}
                    contentStyle={{ background: '#0e1c2b', border: '1px solid #294158' }}
                  />
                  {distribution.map(r => (
                    <Bar key={r.name} dataKey={r.name} stackId="severity" fill={r.color} isAnimationActive={false} />
                  ))}
                  <Line
                    dataKey="resolved"
                    name="Resolved events"
                    stroke="#1dd59c"
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            ) : (
              <div className="history-empty">
                <small>No timeline readings for this view.</small>
              </div>
            )}
          </Card>
          <Card>
            <h3>Alerts by Severity</h3>
            <div className="history-distribution">
              <div
                className="history-ring"
                style={{ background: rows.length ? `conic-gradient(${gradient})` : '#284055' }}
              >
                <strong>
                  {unavailable ? '?' : rows.length}
                  <small>Total</small>
                </strong>
              </div>
              <div className="history-legend">
                {distribution
                  .filter(r => r.count || r.name !== 'other')
                  .map(r => (
                    <button
                      key={r.name}
                      onClick={() => {
                        if (r.name !== 'other') setSeverity(r.name);
                      }}
                    >
                      <i style={{ background: r.color }} />
                      <span>{r.label}</span>
                      <b>
                        {r.count} ({rows.length ? Math.round((r.count / rows.length) * 100) : 0}%)
                      </b>
                    </button>
                  ))}
              </div>
            </div>
          </Card>
          <Card>
            <div className="widget-title">
              <h3>Top Alerting Sources</h3>
              <small>Current filters</small>
            </div>
            <div className="history-source-bars">
              {hosts.map(([name, count]: any, i) => (
                <button key={name} onClick={() => setSource(name)}>
                  <span>{name}</span>
                  <i>
                    <b
                      style={{
                        width: `${(Number(count) / Math.max(1, ...hosts.map((r: any) => Number(r[1])))) * 100}%`,
                        background: colors[i % colors.length],
                      }}
                    />
                  </i>
                  <strong>{count}</strong>
                </button>
              ))}
            </div>
            {!hosts.length && <p className="muted">No source counts available.</p>}
          </Card>
          <Card>
            <div className="widget-title">
              <h3>Recent Alert Resolutions</h3>
              <button
                onClick={() => {
                  setStatus('resolved');
                  setAscending(false);
                }}
              >
                View All <ArrowRight size={12} />
              </button>
            </div>
            {[...resolved]
              .sort((a, b) => (alertTime(b.resolvedAt) || 0) - (alertTime(a.resolvedAt) || 0))
              .slice(0, 5)
              .map(r => (
                <button className="history-resolution-item" key={r.id} onClick={() => onDetails(r)}>
                  <CheckCircle size={20} />
                  <span>
                    <b>{r.title}</b>
                    <small>{sourceName(r)}</small>
                  </span>
                  <small>{date(r.resolvedAt)}</small>
                </button>
              ))}
            {!resolved.length && <p className="muted">No resolved records in this view.</p>}
          </Card>
        </aside>
      </div>
      <Modal open={clearing} title="Clear Alert History" onClose={() => setClearing(false)}>
        {clearing && <ClearAlertHistory onCleared={refresh} />}
      </Modal>
    </section>
  );
}
