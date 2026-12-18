import { PageFilter } from '../components/WorkspaceSearch';
import ReportLoading from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Info,
  CheckCircle,
  Search,
  Eye,
  CheckCheck,
  Bell,
  Mail,
  ArrowRight,
  SlidersHorizontal,
} from 'lucide-react';
import { useApi } from '../hooks';
import { Card, Badge } from '../components/UI';
const severityColor = (value: string) =>
  value === 'critical' ? '#ff536b' : value === 'warning' ? '#ffad24' : '#398dff';
const time = (value: any) => {
  const result = Date.parse(value);
  return Number.isFinite(result) ? result : null;
};
const date = (value: any) => (time(value) !== null ? new Date(time(value)!).toLocaleString() : 'Not reported');
const sourceName = (r: any) => r.source || r.provider || 'Unknown';
function AlertIcon({ alert }: { alert: any }) {
  const Icon = alert.status === 'resolved' ? CheckCircle : alert.severity === 'info' ? Info : AlertTriangle;
  return (
    <span className={`active-alert-icon ${alert.status === 'resolved' ? 'resolved' : alert.severity || 'info'}`}>
      <Icon size={20} />
    </span>
  );
}
export default function ActiveAlerts({
  alerts,
  loading,
  unavailable,
  operator,
  owner,
  admin,
  busy,
  onDetails,
  acknowledge,
  resolve,
  onCreate,
  onNotifications,
}: any) {
  const [rowsPerPage, setRowsPerPage] = useState(8);
  const [search, setSearch] = useState(''),
    [severity, setSeverity] = useState('all'),
    [source, setSource] = useState('all'),
    [provider, setProvider] = useState('all'),
    [status, setStatus] = useState('active'),
    [period, setPeriod] = useState('all'),
    [overview, setOverview] = useState('active'),
    [page, setPage] = useState(0),
    [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, []);
  const filtered = alerts
    .filter(
      (r: any) =>
        (status === 'all' ||
          (status === 'active' ? ['active', 'acknowledged'].includes(r.status) : r.status === status)) &&
        (severity === 'all' || r.severity === severity) &&
        (source === 'all' || sourceName(r) === source) &&
        (provider === 'all' || r.provider === provider) &&
        (period === 'all' || (time(r.triggered) !== null && time(r.triggered)! >= now - Number(period) * 3600000)) &&
        JSON.stringify(r).toLowerCase().includes(search.toLowerCase()),
    )
    .sort((a: any, b: any) => (time(b.triggered) || 0) - (time(a.triggered) || 0));
  useEffect(() => setPage(0), [search, severity, source, provider, status, period]);
  const pages = Math.max(1, Math.ceil(filtered.length / rowsPerPage)),
    actual = Math.min(page, pages - 1),
    shown = filtered.slice(actual * rowsPerPage, actual * rowsPerPage + rowsPerPage);
  const overviewAlerts = alerts.filter((r: any) =>
    overview === 'active'
      ? ['active', 'acknowledged'].includes(r.status)
      : overview === 'stored'
        ? true
        : time(r.triggered) !== null && time(r.triggered)! >= now - Number(overview) * 3600000,
  );
  const distribution = [
    ...['critical', 'warning', 'info'].map(name => ({
      name,
      label: name[0].toUpperCase() + name.slice(1),
      count: overviewAlerts.filter((r: any) => ['active', 'acknowledged'].includes(r.status) && r.severity === name)
        .length,
      color: severityColor(name),
    })),
    {
      name: 'resolved',
      label: 'Resolved',
      count: overviewAlerts.filter((r: any) => r.status === 'resolved').length,
      color: '#57cf59',
    },
  ];
  const total = distribution.reduce((n, r) => n + r.count, 0);
  let offset = 0;
  const gradient = distribution
    .map(r => {
      const previous = offset;
      offset += total ? (r.count / total) * 100 : 0;
      return `${r.color} ${previous}% ${offset}%`;
    })
    .join(',');
  const counts = Object.entries(
    alerts
      .filter((r: any) => ['active', 'acknowledged'].includes(r.status))
      .reduce((out: any, r: any) => {
        const key = sourceName(r);
        out[key] = (out[key] || 0) + 1;
        return out;
      }, {}),
  )
    .sort((a: any, b: any) => b[1] - a[1])
    .slice(0, 5);
  const choose = (value: string) => {
    setStatus(['resolved', 'acknowledged'].includes(value) ? value : 'active');
    setSeverity(['resolved', 'acknowledged'].includes(value) ? 'all' : value);
    setSource('all');
    setProvider('all');
    setPeriod('all');
    setSearch('');
  };
  const elapsed = (r: any) => {
    const value = time(r.triggered);
    if (value === null) return '';
    const minutes = Math.floor(Math.max(0, now - value) / 60000);
    return minutes < 60
      ? `${minutes}m ago`
      : minutes < 1440
        ? `${Math.floor(minutes / 60)}h ${minutes % 60}m ago`
        : `${Math.floor(minutes / 1440)}d ago`;
  };
  return (
    <>
      <div className="active-alert-workspace">
        <Card className="active-alert-list">
          <div className="active-alert-toolbar">
            <PageFilter apply={setSearch}>
              <label>
                <Search size={14} />
                <input
                  aria-label="Search alerts"
                  placeholder="Search alerts..."
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
              </label>
            </PageFilter>
            <select aria-label="Alert status" value={status} onChange={e => setStatus(e.target.value)}>
              <option value="active">Active</option>
              <option value="all">All Status</option>
              <option value="acknowledged">Acknowledged</option>
              <option value="resolved">Resolved</option>
            </select>
            <select aria-label="Alert severity" value={severity} onChange={e => setSeverity(e.target.value)}>
              <option value="all">All Severity</option>
              {['critical', 'warning', 'info'].map(s => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <select aria-label="Alert source" value={source} onChange={e => setSource(e.target.value)}>
              <option value="all">All Sources</option>
              {Array.from(new Set<string>(alerts.map(sourceName))).map(s => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <select aria-label="Alert provider" value={provider} onChange={e => setProvider(e.target.value)}>
              <option value="all">All Providers</option>
              {Array.from(new Set<string>(alerts.map((r: any) => r.provider).filter(Boolean))).map(s => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <select aria-label="Alert period" value={period} onChange={e => setPeriod(e.target.value)}>
              <option value="all">All Dates</option>
              <option value="24">Last 24 hours</option>
              <option value="168">Last 7 days</option>
              <option value="720">Last 30 days</option>
            </select>
            <button
              className="active-alert-icon-button"
              aria-label="Reset alert filters"
              title="Reset alert filters"
              onClick={() => {
                setSearch('');
                setStatus('active');
                setSeverity('all');
                setSource('all');
                setProvider('all');
                setPeriod('all');
              }}
            >
              <SlidersHorizontal size={15} />
            </button>
          </div>
          <div
            className="table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Alerts table, scroll horizontally for all columns"
          >
            <table className="active-alert-table">
              <thead>
                <tr>
                  {['Alert', 'Severity', 'Source', 'Host / Service', 'Triggered', 'Status', 'Actions'].map(t => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <SelectionBody>
                {shown.map((r: any) => (
                  <InspectableRow
                    onInspect={() => onDetails(r)}
                    aria-label={`Inspect alert ${r.title || r.id}`}
                    key={r.id}
                  >
                    <td>
                      <span className="resource-identity active-alert-title">
                        <AlertIcon alert={r} />
                        <span>
                          <b>{r.title || 'Alert'}</b>
                          <small title={r.details}>{r.details || 'No details reported.'}</small>
                        </span>
                      </span>
                    </td>
                    <td>
                      <Badge tone={r.severity === 'critical' ? 'red' : r.severity === 'warning' ? 'yellow' : 'blue'}>
                        {r.severity || 'Unknown'}
                      </Badge>
                    </td>
                    <td>{r.provider || 'Unknown'}</td>
                    <td>{sourceName(r)}</td>
                    <td>
                      {date(r.triggered)}
                      <small className={`active-alert-age ${r.severity}`}>{elapsed(r)}</small>
                    </td>
                    <td>
                      <Badge tone={r.status === 'active' ? 'red' : r.status === 'resolved' ? 'green' : 'gray'}>
                        {r.status || 'Unknown'}
                      </Badge>
                    </td>
                    <td>
                      <div className="active-alert-row-actions">
                        <button
                          className="active-alert-icon-button"
                          aria-label={`Details for alert ${r.id}`}
                          title="Alert details"
                          onClick={() => onDetails(r)}
                        >
                          <Eye size={15} />
                        </button>
                        {r.status === 'active' && (
                          <button
                            className="active-alert-icon-button"
                            aria-label={`Acknowledge alert ${r.id}`}
                            title="Acknowledge alert"
                            aria-busy={!!busy}
                            disabled={!operator || busy || unavailable}
                            onClick={() => acknowledge(r)}
                          >
                            <CheckCheck size={15} />
                          </button>
                        )}
                        {r.status !== 'resolved' && (
                          <button
                            className="active-alert-icon-button"
                            title="Resolve alert"
                            aria-label={`Resolve alert ${r.id}`}
                            aria-busy={!!busy}
                            disabled={!operator || busy || unavailable || r.status !== 'acknowledged'}
                            onClick={() => resolve(r)}
                          >
                            <CheckCircle size={15} />
                          </button>
                        )}
                      </div>
                    </td>
                  </InspectableRow>
                ))}
              </SelectionBody>
            </table>
          </div>
          {!filtered.length && (
            <div className="active-alert-empty">
              <Bell size={30} />
              <b>
                {loading ? (
                  <ReportLoading inline />
                ) : unavailable ? (
                  'Alert inventory unavailable'
                ) : (
                  'No matching alerts'
                )}
              </b>
              <small>
                {unavailable
                  ? 'Use Refresh to request the alert inventory again.'
                  : 'Change filters to view other stored alerts.'}
              </small>
            </div>
          )}
          <Pagination
            className="active-alert-pagination"
            label="Alerts"
            total={filtered.length}
            page={actual}
            pageSize={rowsPerPage}
            onPageChange={setPage}
            onPageSizeChange={setRowsPerPage}
          />
        </Card>
        <aside className="active-alert-side">
          <Card>
            <div className="widget-title">
              <h3>Alerts Overview</h3>
              <select aria-label="Alert overview period" value={overview} onChange={e => setOverview(e.target.value)}>
                <option value="active">Active Alerts</option>
                <option value="stored">All Stored</option>
                <option value="24">Last 24 hours</option>
                <option value="168">Last 7 days</option>
              </select>
            </div>
            <div className="active-alert-distribution">
              <div
                className="active-alert-ring"
                style={{ background: total ? `conic-gradient(${gradient})` : '#284055' }}
              >
                <strong>
                  {unavailable ? '?' : total}
                  <small>{overview === 'active' ? 'Active' : 'Stored'}</small>
                </strong>
              </div>
              <div className="active-alert-legend">
                {distribution
                  .filter(r => r.count || ['critical', 'warning', 'info'].includes(r.name))
                  .map(r => (
                    <button key={r.name} onClick={() => choose(r.name)}>
                      <i style={{ background: r.color }} />
                      <span>{r.label}</span>
                      <b>
                        {r.count} <small>({total ? Math.round((r.count / total) * 100) : 0}%)</small>
                      </b>
                    </button>
                  ))}
              </div>
            </div>
          </Card>
          <Card>
            <div className="widget-title">
              <h3>Top Active Alert Sources</h3>
              <small>{counts.length} sources</small>
            </div>
            <div className="active-alert-source-bars">
              {counts.map(([name, count]: any, i: number) => (
                <button
                  key={name}
                  onClick={() => {
                    setStatus('active');
                    setSource(name);
                    setSeverity('all');
                    setProvider('all');
                    setPeriod('all');
                    setSearch('');
                  }}
                >
                  <span>{name}</span>
                  <i>
                    <b
                      style={{
                        width: `${(Number(count) / Math.max(1, ...counts.map((x: any) => Number(x[1])))) * 100}%`,
                        background: ['#ff536b', '#ffad24', '#e1bd37', '#6eb14f', '#398dff'][i],
                      }}
                    />
                  </i>
                  <strong>{count}</strong>
                </button>
              ))}
            </div>
            {!counts.length && (
              <p className="muted">{unavailable ? 'Source counts unavailable.' : 'No active alert sources.'}</p>
            )}
          </Card>
          {owner ? (
            <RecentNotifications onView={onNotifications} />
          ) : (
            <Card>
              <div className="widget-title">
                <h3>Notifications</h3>
                <button onClick={onNotifications}>
                  View Channels <ArrowRight size={12} />
                </button>
              </div>
              <p className="muted">The owner can inspect channel configuration and recorded notification deliveries.</p>
            </Card>
          )}
          <Card className="active-alert-handling">
            <h3>Alert Handling</h3>
            <p>
              Acknowledgement records that an alert was seen. After acknowledgement, use Resolve to close the issue
              manually. Monitoring also resolves measured recoveries and can raise a new alert if the condition returns.
            </p>
            <Link className="btn secondary" to="/monitoring">
              View Monitoring
            </Link>
          </Card>
        </aside>
      </div>
      <Card className="active-alert-footer">
        <Info size={26} />
        <div>
          <b>Stay informed</b>
          <p>Use alert rules and notification channels to track important conditions across your homelab.</p>
        </div>
        {admin ? (
          <button className="btn secondary" onClick={onCreate}>
            Create Alert Rule <ArrowRight size={13} />
          </button>
        ) : (
          <button className="btn secondary" onClick={onNotifications}>
            View Notifications <ArrowRight size={13} />
          </button>
        )}
      </Card>
    </>
  );
}
function RecentNotifications({ onView }: { onView: () => void }) {
  const live = useApi<any>('/notifications', null),
    rows = [...(live.data?.history || [])].reverse().slice(0, 4);
  return (
    <Card className="active-alert-notifications">
      <div className="widget-title">
        <h3>Recent Notifications</h3>
        <button onClick={onView}>
          View All <ArrowRight size={12} />
        </button>
      </div>
      {live.error && (
        <p className="error" role="alert">
          Delivery readings unavailable: {live.error}
        </p>
      )}
      {rows.map((r: any, i: number) => (
        <button key={r.id || i} onClick={onView}>
          <span className="active-alert-notification-icon">
            <Mail size={18} />
          </span>
          <span>
            <b>{r.channel || 'Notification'}</b>
            <small>{r.event || 'Alert event'}</small>
            {r.error && <small className="error">{r.error}</small>}
          </span>
          <span>
            <Badge tone={r.sentAt ? 'green' : r.error ? 'red' : 'yellow'}>
              {r.sentAt ? 'Sent' : r.error ? 'Failed' : 'Pending'}
            </Badge>
            <small>{r.sentAt ? date(r.sentAt) : ''}</small>
          </span>
        </button>
      ))}
      {!rows.length && (
        <p className="muted">
          {live.loading ? (
            <ReportLoading />
          ) : live.error ? (
            'Delivery records unavailable.'
          ) : (
            'No delivery records reported.'
          )}
        </p>
      )}
    </Card>
  );
}
