import { PageFilter } from '../components/WorkspaceSearch';
import { useClusterProfiles } from '../cluster-profiles';
import RefreshButton from '../components/RefreshButton';
import { cardValue } from '../components/ReportLoading';
import NodeAvailability from '../components/NodeAvailability';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import ReportLoading from '../components/ReportLoading';
import OperationsHealth from '../components/OperationsHealth';
import { reportValue } from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import PageIcon from '../components/PageIcon';
import ProviderJobs from '../components/ProviderJobs';
import BackupReports from './BackupReports';
import PerformanceReports from './PerformanceReports';
import TemperatureReports from '../components/TemperatureReports';
import NetworkTraffic from './NetworkTraffic';
import { useState, useRef } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import {
  CheckCircle,
  ListChecks,
  Clock,
  Boxes,
  Bell,
  Server,
  RefreshCw,
  Settings,
  Search,
  ArrowRight,
  ArrowDown,
  ArrowUp,
  AlertTriangle,
  Cpu,
  MemoryStick,
  HardDrive,
  Network,
  Eye,
  Info,
} from 'lucide-react';
import { useApi, refreshResources } from '../hooks';
import { api } from '../api';
import { Card, Badge, Modal, usePopupSuccess } from '../components/UI';
import DockerMonitoring from '../components/DockerMonitoring';
const valid = (v: any) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const average = (rows: any[], key: string) => {
  const values = rows.map(r => r[key]).filter(valid);
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
};
const pct = (v: any) => (valid(v) ? `${v.toFixed(1)}%` : 'Unavailable');
const duration = (v: any) =>
  valid(v)
    ? `${Math.floor(v / 86400)}d ${Math.floor((v % 86400) / 3600)}h ${Math.floor((v % 3600) / 60)}m`
    : 'Not reported';
const date = (v: any) => (Number.isFinite(Date.parse(v)) ? new Date(v).toLocaleString() : 'Not reported');
const bytes = (v: any) => (valid(v) ? `${(v / 1024 ** 3).toFixed(1)} GiB` : 'Not reported');
const color = (s: string): 'green' | 'yellow' | 'red' | 'gray' =>
  ['online', 'reachable', 'running', 'success', 'healthy'].includes(s)
    ? 'green'
    : ['partial', 'warning', 'queued'].includes(s)
      ? 'yellow'
      : ['error', 'offline', 'failed', 'critical', 'stopped'].includes(s)
        ? 'red'
        : 'gray';
function Gauge({ label, value, sub, onClick }: { label: string; value: any; sub: string; onClick: () => void }) {
  const c =
    label === 'CPU' ? 'var(--material-blue)' : label === 'Memory' ? 'var(--material-purple)' : 'var(--material-green)';
  return (
    <button className="monitor-resource" onClick={onClick}>
      <span
        className="monitor-arc"
        style={{
          background: `conic-gradient(from 225deg,${c} ${valid(value) ? Math.min(100, value) * 2.7 : 0}deg,var(--material-track) 0deg 270deg,transparent 0deg)`,
        }}
      >
        <b>{pct(value)}</b>
      </span>
      <strong>{label}</strong>
      <small>{sub}</small>
    </button>
  );
}
function AuditEvents() {
  const live = useApi<any>('/audit', null);
  return (
    <>
      {live.error ? (
        <p className="muted small">Audit history unavailable.</p>
      ) : (
        (live.data?.logs || []).slice(0, 4).map((r: any) => (
          <Link className="monitor-event" to="/users?tab=Audit%20Logs" key={r.id}>
            <span className={`monitor-event-icon ${color(r.status)}`}>
              <CheckCircle size={13} />
            </span>
            <span>
              <b>{r.action}</b>
              <small>
                {r.user} · {date(r.time)}
              </small>
            </span>
          </Link>
        ))
      )}
      {!live.loading && !live.error && !live.data?.logs?.length && (
        <p className="muted small">No recent audit events reported.</p>
      )}
    </>
  );
}
export default function Monitoring() {
  const [params] = useSearchParams();
  const session = useApi<any>('/auth/me', null);
  const role = session.data?.user?.role;
  const [backupHours, setBackupHours] = useState(
    ['24', '168', '720'].includes(params.get('hours') || '') ? params.get('hours')! : '168',
  );
  const sections = ['Monitoring Overview', 'Performance Reports', 'Network Traffic', 'Backup Trends', 'Temperatures'];
  const active = sections.find(section => section === params.get('tab')) || sections[0];
  const navigation = (
    <nav className="tabs" aria-label="Monitoring">
      {sections.map(section => (
        <Link
          key={section}
          to={section === sections[0] ? '/monitoring' : '/monitoring?tab=' + encodeURIComponent(section)}
          aria-current={active === section ? 'page' : undefined}
        >
          {section}
        </Link>
      ))}
    </nav>
  );
  if (active === 'Performance Reports') return <PerformanceReports navigation={navigation} />;
  if (active === 'Backup Trends')
    return <BackupReports trends hours={backupHours} setHours={setBackupHours} navigation={navigation} />;
  if (active === 'Network Traffic') return <NetworkTraffic navigation={navigation} />;
  const legacy = params.get('tab');
  if (legacy === 'Provider Jobs' || legacy === 'Hardware & Diagnostics')
    return (
      <Navigate
        replace
        to={'/monitoring?tab=Temperatures' + (legacy === 'Provider Jobs' ? '#truenas-jobs' : '&panel=hardware')}
      />
    );
  if (active === 'Temperatures') return <TemperaturePage role={role} navigation={navigation} />;
  return <MonitoringOverview role={role} navigation={navigation} />;
}
function TemperaturePage({ role, navigation }: { role?: string; navigation: React.ReactNode }) {
  const [params, setParams] = useSearchParams();
  const panel = params.get('panel');
  const hardware = ['owner', 'admin'].includes(role || '');
  function show(name?: string) {
    const next = new URLSearchParams(params);
    if (name) next.set('panel', name);
    else next.delete('panel');
    setParams(next, { replace: true, preventScrollReset: true });
  }
  return (
    <section className="temperature-page">
      <header className="temperature-heading">
        <h1>Temperature Reports</h1>
        <div className="temperature-actions">
          {role === 'owner' && (
            <button
              className="btn primary"
              title="Temperature alerts"
              aria-haspopup="dialog"
              onClick={() => show('alerts')}
            >
              <Bell size={16} />
              <span>Temperature alerts</span>
            </button>
          )}
          {hardware && (
            <button
              className="btn primary"
              title="Hardware & Diagnostics"
              aria-haspopup="dialog"
              onClick={() => show('hardware')}
            >
              <Cpu size={16} />
              <span>Hardware & Diagnostics</span>
            </button>
          )}
          <button className="btn primary" title="Proxmox Tasks" aria-haspopup="dialog" onClick={() => show('tasks')}>
            <ListChecks size={16} />
            <span>Proxmox Tasks</span>
          </button>
        </div>
      </header>
      {navigation}
      <TemperatureReports role={role} onCloseAlerts={panel === 'alerts' ? () => show() : undefined} />
      <ProviderJobs tasksOpen={panel === 'tasks'} closeTasks={() => show()} />
      {hardware && <TemperatureReports power />}
      {hardware && panel === 'hardware' && (
        <Modal open portal title="Hardware & Diagnostics" onClose={() => show()}>
          <OperationsHealth />
        </Modal>
      )}
    </section>
  );
}
function MonitoringOverview({ role, navigation }: { role?: string; navigation: React.ReactNode }) {
  const [rowsPerPage, setRowsPerPage] = useState(6);
  const live = useApi<any>('/dashboard', null),
    fleet = useApi<any>('/monitoring', null),
    [search, setSearch] = useState(''),
    [serviceStatus, setServiceStatus] = useState('all'),
    [customize, setCustomize] = useState(false),
    [charts, setCharts] = useState(true),
    [servicesVisible, setServicesVisible] = useState(true),
    [sidebar, setSidebar] = useState(true),
    [busy, setBusy] = useState(false),
    [refreshError, setRefreshError] = useState(''),
    [selected, setSelected] = useState<any>(null),
    [servicePage, setServicePage] = useState(0);
  const [success, setSuccess] = usePopupSuccess(customize);
  const servicesRef = useRef<HTMLDivElement>(null),
    data = live.data,
    available = !!data && !live.error,
    nodes = (data?.nodes || []).filter((n: any) => n.status === 'online'),
    services = data?.services || [],
    hosts = data?.hosts || [],
    alerts = (data?.alerts || []).filter((a: any) => ['active', 'acknowledged'].includes(a.status)),
    resources = data?.resources || [],
    cpu = average(nodes, 'cpu'),
    memory = average(nodes, 'memoryPercent'),
    storage = average(data?.storage || [], 'usage');
  const dockerRows = (fleet.data?.dockerFleet?.hosts || [])
      .filter((h: any) => !fleet.error && ['reachable', 'partial'].includes(h.status))
      .flatMap((h: any) =>
        (h.inventory?.containers || []).map((c: any) => ({
          ...c,
          id: `docker:${h.id}:${c.id}`,
          host: `${h.node} / ${h.name}`,
          source: 'Docker',
        })),
      ),
    top = [
      ...(data?.guests || []).map((g: any) => ({
        ...g,
        id: `guest:${g.type}:${g.node}:${g.id}`,
        host: g.node,
        source: 'Proxmox',
      })),
      ...dockerRows,
    ]
      .filter((r: any) => valid(r.cpu) && ['running', 'online'].includes(r.status))
      .sort((a: any, b: any) => b.cpu - a.cpu)
      .slice(0, 5);
  const { current: profile, error: profileError } = useClusterProfiles();
  const allNodes = data?.nodes || [],
    clusterOffline =
      (!profileError && profile?.status === 'offline') ||
      (allNodes.length > 0 && allNodes.every((n: any) => n.status === 'offline'));
  const reachable = services.filter((s: any) => s.status === 'reachable').length,
    critical = alerts.filter((a: any) => a.severity === 'critical').length,
    warning = alerts.filter((a: any) => a.severity === 'warning').length,
    info = alerts.filter((a: any) => a.severity === 'info').length,
    health = !available
      ? 'Unknown'
      : clusterOffline
        ? 'Needs attention'
        : !services.length
          ? 'Not configured'
          : services.some((s: any) => s.status === 'error') || critical
            ? 'Needs attention'
            : services.some((s: any) => s.status === 'partial') ||
                (services.some((s: any) => s.provider === 'proxmox') &&
                  allNodes.some((n: any) => n.status === 'offline')) ||
                warning
              ? 'Degraded'
              : services.some((s: any) => s.status === 'pending')
                ? 'Refreshing'
                : reachable === services.length
                  ? 'Healthy'
                  : 'Unknown',
    uptimes = nodes.map((n: any) => n.uptime).filter(valid),
    uptime = uptimes.length ? Math.max(...uptimes) : null;
  const filtered = services.filter(
      (s: any) =>
        (serviceStatus === 'all' || s.status === serviceStatus) &&
        `${s.name} ${s.provider}`.toLowerCase().includes(search.toLowerCase()),
    ),
    pages = Math.max(1, Math.ceil(filtered.length / rowsPerPage)),
    page = Math.min(servicePage, pages - 1),
    shown = filtered.slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage),
    canAudit = ['owner', 'admin', 'operator', 'auditor'].includes(role || '');
  const refresh = async () => {
    if (busy) return;
    setBusy(true);
    setRefreshError('');
    try {
      const outcomes = await Promise.allSettled([
        api('/monitoring?refresh=1'),
        live.refresh(),
        fleet.refresh(),
        refreshResources(['/proxmox/network', '/audit', '/operations/health', '/operations/performance']),
      ]);
      const failed = outcomes.find(r => r.status === 'rejected');
      if (failed?.status === 'rejected') throw failed.reason;
    } catch (e: any) {
      setRefreshError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const inspect = (kind: string) => {
    if (available) setSelected({ kind });
  };
  const stats = [
    [
      CheckCircle,
      'Overall Status',
      health,
      `${reachable}/${services.length} endpoints responding`,
      health === 'Healthy' ? 'green' : health === 'Needs attention' ? 'red' : 'yellow',
      () => inspect('Provider health'),
    ],
    [
      Clock,
      'Host Uptime',
      duration(uptime),
      'Longest reported online-node uptime',
      'blue',
      () => inspect('Host uptime'),
    ],
    [
      Boxes,
      'Total Services',
      services.length,
      `${resources.length} discovered resources`,
      'purple',
      () => {
        setServicesVisible(true);
        servicesRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      },
    ],
    [
      Bell,
      'Active Alerts',
      alerts.length,
      `${warning} warning / ${critical} critical / ${info} info`,
      'yellow',
      () => inspect('Active alerts'),
    ],
    [
      Server,
      'Monitored Hosts',
      hosts.length,
      `${hosts.filter((h: any) => ['online', 'reachable'].includes(h.status)).length} online / reachable`,
      'blue',
      () => inspect('Monitored hosts'),
    ],
  ];
  return (
    <section className="monitoring-overview monitor-redesign">
      <header className="monitoring-actions">
        <div className="page-header">
          <div>
            <h1>
              <PageIcon name="monitoring" className="page-title-icon" />
              Monitoring
            </h1>
            <p>Live overview of your homelab environment.</p>
          </div>
          <div className="header-actions">
            <button className="btn secondary" onClick={() => setCustomize(true)}>
              <Settings size={14} /> Customize
            </button>
            <RefreshButton
              className="monitor-icon"
              aria-busy={busy || live.loading}
              aria-label="Refresh monitoring"
              title="Refresh monitoring"
              disabled={busy || live.loading}
              onClick={refresh}
            >
              <RefreshCw size={16} />
            </RefreshButton>
          </div>
        </div>
      </header>
      <div className="monitor-stats metric-grid">
        {stats.map(([Icon, label, value, sub, tone, onClick]: any) => (
          <button className={`card monitor-stat ${tone}`} key={label} onClick={onClick} disabled={!available}>
            <span className="monitor-stat-icon">
              <Icon size={24} />
            </span>
            <span>
              <small>{label}</small>
              <strong>{cardValue(available ? value : 'Unknown', live)}</strong>
              <small>{available ? sub : 'Waiting for measurements'}</small>
            </span>
          </button>
        ))}
      </div>
      {navigation}
      {(data?.refreshing || fleet.data?.refreshing) && (
        <p className="muted" role="status">
          Refreshing provider measurements. Previous completed checks remain visible with their original measurement
          times.
        </p>
      )}
      {(live.error || refreshError) && (
        <div className="monitor-error" role="alert">
          {refreshError || live.error}
          <button className="btn secondary" aria-busy={busy} disabled={busy} onClick={refresh}>
            Retry
          </button>
        </div>
      )}
      <div className={`monitor-layout ${sidebar ? '' : 'without-sidebar'}`}>
        <div className="monitor-main">
          {charts && (
            <Card>
              <div className="monitor-panel-head">
                <h3>Resource Usage</h3>
                <button className="monitor-text-button" onClick={() => inspect('Resource measurements')}>
                  Details
                </button>
              </div>
              <div className="monitor-resource-gauges">
                <Gauge
                  label="CPU"
                  value={available ? cpu : null}
                  sub="Reported node average"
                  onClick={() => inspect('CPU measurements')}
                />
                <Gauge
                  label="Memory"
                  value={available ? memory : null}
                  sub="Reported node average"
                  onClick={() => inspect('Memory measurements')}
                />
                <Gauge
                  label="Disk"
                  value={available ? storage : null}
                  sub="Reported storage average"
                  onClick={() => inspect('Storage measurements')}
                />
              </div>
            </Card>
          )}
          <NodeAvailability data={data} />
          {servicesVisible && (
            <div ref={servicesRef}>
              <Card className="monitor-services">
                <div className="monitor-panel-head">
                  <h3>Monitored Services</h3>
                  <PageFilter
                    apply={value => {
                      setSearch(value);
                      setServicePage(0);
                    }}
                  >
                    <label className="monitor-search">
                      <Search size={13} />
                      <input
                        aria-label="Search monitored services"
                        placeholder="Search services..."
                        value={search}
                        onChange={e => {
                          setSearch(e.target.value);
                          setServicePage(0);
                        }}
                        onInput={e => {
                          setSearch(e.currentTarget.value);
                          setServicePage(0);
                        }}
                      />
                    </label>
                  </PageFilter>
                  <select
                    aria-label="Monitoring service status"
                    value={serviceStatus}
                    onChange={e => {
                      setServiceStatus(e.target.value);
                      setServicePage(0);
                    }}
                  >
                    <option value="all">All Status</option>
                    {['reachable', 'partial', 'error', 'offline'].map(s => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </div>
                <div className="monitor-table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Service</th>
                        <th>Status</th>
                        <th>Response Time</th>
                        <th>Provider</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <SelectionBody>
                      {available &&
                        shown.map((s: any, i: number) => (
                          <InspectableRow
                            onInspect={() => setSelected({ kind: 'Service details', service: s })}
                            aria-label={`Inspect ${s.name}`}
                            key={s.id || `${s.name}:${i}`}
                          >
                            <td>
                              <span className="resource-identity monitor-service-name">
                                <Server size={15} />
                                {s.name}
                              </span>
                            </td>
                            <td>
                              <Badge tone={color(s.status)}>{s.status || 'Unknown'}</Badge>
                              {s.refreshing && (
                                <small className="monitor-source">Refreshing · last checked {date(s.sampledAt)}</small>
                              )}
                            </td>
                            <td>{valid(s.response) ? `${s.response.toLocaleString()} ms` : 'Unavailable'}</td>
                            <td>{s.provider || 'Not reported'}</td>
                            <td>
                              <button
                                className="monitor-icon"
                                aria-label={`Inspect service ${s.name}`}
                                onClick={() => setSelected({ kind: 'Service details', service: s })}
                              >
                                <Eye size={15} />
                              </button>
                            </td>
                          </InspectableRow>
                        ))}
                    </SelectionBody>
                  </table>
                </div>
                {(!available || !shown.length) && (
                  <p className="monitor-empty">
                    {live.loading ? (
                      <ReportLoading />
                    ) : available ? (
                      'No matching services reported.'
                    ) : (
                      'Service information is unavailable.'
                    )}
                  </p>
                )}
                <Pagination
                  className="monitor-pagination"
                  label="Services"
                  total={filtered.length}
                  page={page}
                  pageSize={rowsPerPage}
                  onPageChange={setServicePage}
                  onPageSizeChange={setRowsPerPage}
                >
                  <button className="monitor-text-button" onClick={() => inspect('Docker host monitoring')}>
                    Docker host monitoring →
                  </button>
                </Pagination>
              </Card>
            </div>
          )}
        </div>
        {sidebar && (
          <aside className="monitor-sidebar">
            <Card className="monitor-alerts-panel">
              <div className="monitor-panel-head">
                <h3>System Alerts</h3>
                <Link to="/alerts">View all →</Link>
              </div>
              {available ? (
                alerts.slice(0, 3).map((a: any) => (
                  <button
                    className="monitor-alert"
                    key={a.id}
                    onClick={() => setSelected({ kind: 'Alert details', alert: a })}
                  >
                    <span className={`monitor-alert-icon ${a.severity}`}>
                      <AlertTriangle size={19} />
                    </span>
                    <span>
                      <b>{a.title}</b>
                      <small>{a.source}</small>
                      <p>{a.details}</p>
                    </span>
                    <Badge tone={a.severity === 'critical' ? 'red' : 'yellow'}>{a.severity}</Badge>
                  </button>
                ))
              ) : (
                <p className="monitor-empty">Alerts unavailable.</p>
              )}
              {available && !alerts.length && <p className="monitor-empty">No active alerts reported.</p>}
            </Card>
            <Card>
              <div className="monitor-panel-head">
                <h3>System Status</h3>
                <button className="monitor-text-button" onClick={() => inspect('Monitored hosts')}>
                  View all →
                </button>
              </div>
              {available &&
                hosts.slice(0, 6).map((h: any, i: number) => (
                  <button
                    className="monitor-host-row"
                    key={h.id || h.name + i}
                    onClick={() => setSelected({ kind: 'Host details', host: h })}
                  >
                    <i
                      className={
                        ['online', 'reachable'].includes(h.status)
                          ? 'online'
                          : h.status === 'partial'
                            ? 'partial'
                            : 'offline'
                      }
                    />
                    <span>{h.name}</span>
                    <small>{h.status || 'Unknown'}</small>
                  </button>
                ))}
              {(!available || !hosts.length) && <p className="monitor-empty">No current host status available.</p>}
            </Card>
            <Card>
              <div className="monitor-panel-head">
                <h3>Top Resources (by CPU)</h3>
                <button className="monitor-text-button" onClick={() => inspect('Top measured resources')}>
                  View all →
                </button>
              </div>
              <div className="monitor-top-head">
                <span>Resource</span>
                <span>CPU</span>
                <span>Memory</span>
              </div>
              {available &&
                top.map((r: any) => (
                  <button
                    className="monitor-top-row"
                    key={r.id}
                    onClick={() => setSelected({ kind: 'Resource details', resource: r })}
                  >
                    <span>
                      <Cpu size={12} />
                      {r.name}
                    </span>
                    <b>{pct(r.cpu)}</b>
                    <small>{bytes(r.memory)}</small>
                  </button>
                ))}
              {(!available || !top.length) && (
                <p className="monitor-empty">No running-resource CPU measurements reported.</p>
              )}
              <small className="monitor-source">
                Measured guests and containers; CPU may exceed 100% for multicore containers.
              </small>
            </Card>
            <Card>
              <div className="monitor-panel-head">
                <h3>Recent Events</h3>
                <Link to={canAudit ? '/users?tab=Audit%20Logs' : '/alerts?tab=Alert%20History'}>View all →</Link>
              </div>
              {canAudit ? (
                <AuditEvents />
              ) : (
                [...(data?.alerts || [])]
                  .sort(
                    (a: any, b: any) =>
                      Date.parse(b.resolvedAt || b.triggered) - Date.parse(a.resolvedAt || a.triggered),
                  )
                  .slice(0, 4)
                  .map((a: any) => (
                    <Link className="monitor-event" to="/alerts?tab=Alert%20History" key={a.id}>
                      <Info size={15} />
                      <span>
                        <b>{a.title}</b>
                        <small>
                          {a.status} · {date(a.resolvedAt || a.triggered)}
                        </small>
                      </span>
                    </Link>
                  ))
              )}
              {!canAudit && !data?.alerts?.length && <p className="monitor-empty">No alert events reported.</p>}
            </Card>
          </aside>
        )}
      </div>
      <p className="monitor-footnote">
        <Info size={13} /> Last sample: {date(data?.sampledAt)}.{' '}
      </p>
      <Modal success={success} open={customize} title="Customize Monitoring" onClose={() => setCustomize(false)}>
        <div className="monitor-customize">
          {[
            [charts, setCharts, 'Resource gauges'],
            [servicesVisible, setServicesVisible, 'Monitored services'],
            [sidebar, setSidebar, 'Status sidebar'],
          ].map(([value, set, label]: any) => (
            <label key={label}>
              <input type="checkbox" checked={value} onChange={e => set(e.target.checked)} />
              {label}
            </label>
          ))}
        </div>
        <button className="btn primary" onClick={() => setSuccess('Monitoring preferences applied successfully.')}>
          Done
        </button>
      </Modal>
      <Modal open={!!selected} title={selected?.kind || 'Details'} onClose={() => setSelected(null)}>
        {selected?.kind === 'Docker host monitoring' ? (
          <>
            {fleet.error && <p className="error">{fleet.error}</p>}
            <DockerMonitoring data={fleet.data || {}} hours={24} />
          </>
        ) : selected?.service ? (
          <>
            <dl className="monitor-detail-list">
              {[
                ['Service', selected.service.name],
                ['Provider', selected.service.provider],
                ['Status', selected.service.status],
                ['Response time', valid(selected.service.response) ? selected.service.response + ' ms' : 'Unavailable'],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v || 'Not reported'}</dd>
                </div>
              ))}
            </dl>
            <h3>Diagnostics</h3>
            <p className="monitor-detail-text">{selected.service.error || 'No diagnostic errors reported.'}</p>
            <Link className="btn secondary" to="/settings">
              Connection Settings <ArrowRight size={14} />
            </Link>
          </>
        ) : selected?.alert ? (
          <>
            <Badge tone={selected.alert.severity === 'critical' ? 'red' : 'yellow'}>{selected.alert.severity}</Badge>
            <h3>{selected.alert.title}</h3>
            <p>{selected.alert.source}</p>
            <p className="monitor-detail-text">{selected.alert.details}</p>
            <Link className="btn primary" to="/alerts">
              Manage Alerts
            </Link>
          </>
        ) : selected?.host || selected?.resource ? (
          <dl className="monitor-detail-list">
            {Object.entries(selected.host || selected.resource)
              .filter(([k]) =>
                ['name', 'host', 'source', 'status', 'cpu', 'memory', 'memoryPercent', 'cores', 'uptime'].includes(k),
              )
              .map(([k, v]: any) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>
                    {k === 'uptime'
                      ? duration(v)
                      : k === 'cpu' || k === 'memoryPercent'
                        ? pct(v)
                        : k === 'memory'
                          ? bytes(v)
                          : String(v ?? 'Not reported')}
                  </dd>
                </div>
              ))}
          </dl>
        ) : (
          <div className="monitor-detail-rows">
            {(selected?.kind === 'Active alerts'
              ? alerts
              : selected?.kind === 'Provider health'
                ? services
                : selected?.kind === 'Monitored hosts' || selected?.kind === 'Host uptime'
                  ? hosts
                  : selected?.kind === 'Top measured resources'
                    ? top
                    : selected?.kind === 'Storage measurements'
                      ? data?.storage || []
                      : nodes
            ).map((r: any, i: number) => (
              <div key={r.id || r.name + i}>
                <strong>{r.name || r.title}</strong>
                <span>
                  {selected?.kind === 'Host uptime'
                    ? duration(r.uptime)
                    : selected?.kind === 'CPU measurements' || selected?.kind === 'Top measured resources'
                      ? pct(r.cpu)
                      : selected?.kind === 'Memory measurements'
                        ? pct(r.memoryPercent)
                        : selected?.kind === 'Storage measurements'
                          ? pct(r.usage)
                          : r.status || `${pct(r.cpu)} CPU · ${pct(r.memoryPercent)} memory`}
                </span>
              </div>
            ))}
            <p className="muted small">Only returned measurements are listed. Missing data is unavailable.</p>
          </div>
        )}
      </Modal>
    </section>
  );
}
