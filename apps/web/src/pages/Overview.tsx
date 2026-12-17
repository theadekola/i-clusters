import { guestLocation, nodeLocation, serviceLocation } from '../resource-links';
import { PageFilter } from '../components/WorkspaceSearch';
import { translate, useLocale } from '../i18n/locale';
import { useClusterProfiles } from '../cluster-profiles';
import './overview-workspace.css';
import RefreshButton from '../components/RefreshButton';
import { summaryValue } from '../report-value';
import { cardValue } from '../components/ReportLoading';
import NodeAvailability from '../components/NodeAvailability';
import ReportLoading from '../components/ReportLoading';
import '../backup-status.css';

import { proxmoxAvailability } from '../proxmox-availability';
import OverviewTraffic from './OverviewTraffic';
import './overview-design.css';
import { Layers, ChartColumn, ArrowUpRight, List, CheckCircle2, Lock, User } from 'lucide-react';
import { dashboardWidgets, loadDashboardWidgets } from '../dashboard-preferences';
import { serviceGuidance } from '../service-guidance';
import { overviewData } from '../overview-data';
import { createPortal } from 'react-dom';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Server,
  Monitor,
  Container,
  Bell,
  Archive,
  Plus,
  Activity,
  ShieldCheck,
  Network,
  RefreshCw,
  Box,
  Database,
  Globe,
  ChevronRight,
} from 'lucide-react';
import { useApi } from '../hooks';
import { api } from '../api';
import { Card, Modal, usePopupSuccess } from '../components/UI';
const percent = (value: any) => (typeof value === 'number' ? `${Math.round(value)}%` : 'Unknown');
const widgets = dashboardWidgets;
export default function Overview() {
  const locale = useLocale();
  const session = useApi<any>('/auth/me', null);
  const operator = ['operator', 'admin', 'owner'].includes(session.data?.user?.role);
  const { data: dashboard, error, loading, refresh, lastSuccess } = useApi<any>('/dashboard', null);
  const { current: profile, error: profileError } = useClusterProfiles();
  const data = dashboard ?? {};
  const {
    data: backup,
    error: backupError,
    loading: backupLoading,
    refresh: refreshBackups,
  } = useApi<any>('/backups', null);
  const attention = useApi<any>('/header-notifications', null, 10000);
  const navigate = useNavigate();
  const [overviewQuery, setOverviewQuery] = useSearchParams();
  const node = overviewQuery.get('node') || '';
  const setNode = (name: string) => {
    const next = new URLSearchParams(overviewQuery);
    if (name) next.set('node', name);
    else next.delete('node');
    setOverviewQuery(next, { replace: true, preventScrollReset: true });
  };
  const [search, setSearch] = useState(''),
    [customize, setCustomize] = useState(() => overviewQuery.get('customize') === '1'),
    [failure, setFailure] = useState(''),
    [refreshFailure, setRefreshFailure] = useState(''),
    [refreshing, setRefreshing] = useState(false);

  const [kind, setKind] = useState(''),
    [all, setAll] = useState(false);
  useEffect(() => {
    setKind('');
    setAll(false);
  }, [node]);
  const [success, setSuccess] = usePopupSuccess(customize);
  const [visible, setVisible] = useState<string[]>(loadDashboardWidgets);
  useEffect(() => {
    localStorage.setItem('iclusters-widgets', JSON.stringify(visible));
  }, [visible]);
  useEffect(() => {
    const update = () => setVisible(loadDashboardWidgets());
    window.addEventListener('iclusters-widgets', update);
    return () => window.removeEventListener('iclusters-widgets', update);
  }, []);
  useEffect(() => setRefreshFailure(''), [dashboard]);
  const forceRefresh = async () => {
    setRefreshFailure('');
    setFailure('');
    setRefreshing(true);
    try {
      await Promise.all([
        (async () => {
          try {
            await api('/dashboard?refresh=1');
            await refresh();
          } catch (e: any) {
            setRefreshFailure(e.message);
            throw e;
          }
        })(),
        refreshBackups(),
        attention.refresh(),
      ]);
    } catch (e: any) {
      setFailure(e.message);
    } finally {
      setRefreshing(false);
    }
  };
  if (!dashboard && error)
    return (
      <Card>
        <p role="alert">{error}</p>
        <button className="btn secondary" aria-busy={loading} disabled={loading} onClick={forceRefresh}>
          Retry overview
        </button>
      </Card>
    );
  const {
    nodes,
    guests,
    storage,
    inventory,
    resources,
    alerts,
    cpu,
    memory,
    disk,
    inventoryKnown,
    dockerKnown,
    dockerCount,
    dockerRunning,
    dockerHost,
    points,
    jobs,
    backupErrors,
    backupKnown,
    backupDetail,
    backupCount,
    backupIssue,
    backupProblems,
    backupOtherErrors,
    jobsKnown,
  } = overviewData(data, backup, node, search);
  const restorePointsPath =
    '/backups?tab=Restore%20Points&type=archive' + (node ? '&node=' + encodeURIComponent(node) : '');
  const pendingProvider = (provider: string) =>
    !error && (data.services || []).some((s: any) => s.provider === provider && s.status === 'pending');
  const inventoryLoading = !dashboard || pendingProvider('proxmox'),
    containerLoading = !dashboard || pendingProvider('docker'),
    archiveLoading = !backupError && ((backupLoading && !backup) || backup?.refreshing);
  const missingInventory = inventoryLoading ? <ReportLoading inline /> : 'Unknown',
    missingContainers = containerLoading ? <ReportLoading inline /> : 'Unknown',
    missingBackup = archiveLoading ? <ReportLoading inline /> : 'Unknown';
  const attentionKnown = Number.isSafeInteger(attention.data?.attentionCount),
    updateRows = (attention.data?.attention || []).filter((row: any) => row.kind === 'update'),
    updateCount = !node && attentionKnown ? (attention.data.updateCount ?? updateRows.length) : 0;
  const attentionCount = !node && attentionKnown ? attention.data.attentionCount : alerts.length,
    criticalCount =
      !node && attentionKnown
        ? (attention.data.criticalCount ?? alerts.filter((a: any) => a.severity === 'critical').length)
        : alerts.filter((a: any) => a.severity === 'critical').length;
  const online = nodes.filter((n: any) => n.status === 'online').length;
  const configured = data.services?.length || 0,
    reachable = data.services?.filter((s: any) => s.status === 'reachable').length || 0;
  const resourceReading = { data: dashboard, error: error || refreshFailure, loading },
    resourcesFresh = summaryValue('current', resourceReading) === 'current';
  const providerOffline =
    (!profileError && profile?.status === 'offline') ||
    (nodes.length > 0 && nodes.every((n: any) => n.status === 'offline'));
  const offlineNodes = nodes.some((n: any) => n.status === 'offline');

  const inventoryLink = (tab: string) => {
    const query = new URLSearchParams({ tab });
    if (node) query.set('inventoryNode', node);
    return '/proxmox?' + query.toString();
  };
  const has = (name: string) => visible.includes(name);
  const capacity = proxmoxAvailability({ nodes, storage });
  const bytes = (n: number | null) =>
    n == null ? 'Unknown' : n >= 2 ** 40 ? (n / 2 ** 40).toFixed(1) + ' TiB' : (n / 2 ** 30).toFixed(1) + ' GiB';
  const activity = attention.data?.activity || [];
  const activityTypes = Array.from(new Set<string>(activity.map((r: any) => r.kind || r.title)));
  const filter = activityTypes.includes(kind) ? kind : '';
  const healthy =
    resourcesFresh &&
    !providerOffline &&
    !profileError &&
    inventoryKnown &&
    online > 0 &&
    online === nodes.length &&
    !data.nodeCoverage?.some((n: any) => n.status === 'partial');
  const timestamps = points
    .map((p: any) => (Number(p.created) > 0 ? Number(p.created) * 1000 : Date.parse(p.created)))
    .filter(Number.isFinite);
  const latest = timestamps.length
    ? new Date(timestamps.reduce((a: number, b: number) => Math.max(a, b))).toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';
  const hour = new Date().getHours();
  const first = session.data?.user?.name?.trim().split(/\s+/)[0];
  const services = inventory.filter((r: any) => r.status !== 'stale');
  const sidebar = document.getElementById('overview-cluster');
  const stats = [
    {
      label: 'Total Servers',
      value: inventoryKnown ? nodes.length : missingInventory,
      detail: inventoryKnown ? `${online} Online` : inventoryLoading ? '' : 'Inventory incomplete or unavailable',
      icon: Server,
      path: inventoryLink('Nodes'),
    },
    {
      label: 'Virtual Machines',
      value: inventoryKnown ? guests.filter((g: any) => g.type === 'qemu').length : missingInventory,
      detail: inventoryKnown
        ? `${guests.filter((g: any) => g.type === 'qemu' && (g.powerStatus || g.status) === 'running').length} Running`
        : inventoryLoading
          ? ''
          : 'Inventory incomplete or unavailable',
      icon: Monitor,
      path: inventoryLink('Virtual Machines'),
    },
    {
      label: 'LXC Containers',
      value: inventoryKnown ? guests.filter((g: any) => g.type === 'lxc').length : missingInventory,
      detail: inventoryKnown
        ? `${guests.filter((g: any) => g.type === 'lxc' && g.status === 'running').length} Running`
        : inventoryLoading
          ? ''
          : 'Inventory incomplete or unavailable',
      icon: Box,
      path: inventoryLink('LXC Containers'),
    },
    {
      label: 'Docker Containers',
      value: dockerKnown ? dockerCount : missingContainers,
      detail: dockerKnown ? `${dockerRunning} Running` : containerLoading ? '' : 'Inventory incomplete or unavailable',
      icon: Container,
      path: '/docker?tab=Containers' + (dockerHost ? '&host=' + encodeURIComponent(dockerHost) : ''),
    },
    {
      label: 'Alerts',
      value: attention.error ? 'Unknown' : attentionCount,
      detail: attention.error
        ? 'Notification status unavailable'
        : `${criticalCount} Critical${updateCount ? ` · ${updateCount} Update${updateCount === 1 ? '' : 's'}` : ''}`,
      icon: Bell,
      path:
        !node && attentionKnown && updateCount === attentionCount && updateRows.length ? updateRows[0].link : '/alerts',
    },
    {
      label: 'Backups',
      value: backupCount !== null ? backupCount : missingBackup,
      detail: backupError
        ? backupCount !== null
          ? 'Last known archives; refresh failed'
          : backupError
        : archiveLoading
          ? ''
          : backupDetail,
      icon: Archive,
      path: restorePointsPath,
    },
    {
      label: 'Storage',
      value: bytes(capacity.usedStorage),
      detail: capacity.totalStorage ? bytes(capacity.totalStorage) + ' · ' + percent(disk) : 'Unknown',
      icon: Database,
      path: '/storage',
    },
  ];
  const tile = (i: number) => {
    const s = stats[i];
    const good =
      resourcesFresh &&
      (i === 0
        ? healthy
        : i === 1 || i === 2
          ? inventoryKnown && s.value > 0 && s.detail === s.value + ' Running'
          : i === 5
            ? backupKnown && !backupError && !!backupCount
            : i === 3
              ? dockerKnown && dockerCount > 0 && dockerCount === dockerRunning
              : false);
    return (
      <Link
        key={s.label}
        className={
          'overview-stat dash-stat' +
          ((i === 5 && (backupError || (!archiveLoading && !backupKnown))) ||
          (i === 4 && (attention.error || attentionCount))
            ? ' needs-attention'
            : '')
        }
        to={s.path}
      >
        <i className={i >= 5 ? 'sand' : ''}>
          <s.icon size={24} />
        </i>
        <div>
          <span>{s.label}</span>
          <strong>
            {cardValue(
              s.value,
              i === 5
                ? { data: backupKnown ? { ...backup, errors: [] } : backup, error: backupError, loading: backupLoading }
                : i === 4 && !node
                  ? attention
                  : resourceReading,
            )}
          </strong>
          <small>
            {i !== 6 && <i className={'dash-dot ' + (good ? 'ok' : i === 4 && criticalCount ? 'bad' : '')} />}
            {i === 5 && latest && good ? latest : i === 4 && !node && !attentionKnown && !dashboard ? '' : s.detail}
          </small>
          {i === 6 && resourcesFresh && disk != null && <progress value={disk} max="100" />}
        </div>
      </Link>
    );
  };
  return (
    <div className="overview-v2 dash">
      {sidebar &&
        createPortal(
          <Link to="/network">
            <Server size={23} />
            <div>
              <b>Cluster Status</b>
              <div>
                <i className={'dash-dot ' + (healthy ? 'ok' : providerOffline ? 'bad' : '')} />
                {healthy ? 'Healthy' : providerOffline ? 'Offline' : 'Unknown'}
              </div>
            </div>
            {resourcesFresh && inventoryKnown && (
              <small>
                {nodes.length} Nodes · {stats[1].value} VMs · {stats[2].value} CTs
              </small>
            )}
          </Link>,
          sidebar,
        )}

      <div className="overview-toolbar">
        <div>
          <div className="dash-hello">
            {hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}
            {first && ', ' + first} 👋
          </div>
          <h1>
            i-Clusters <em>Dashboard</em>
          </h1>
          <p>
            {!dashboard ? (
              <ReportLoading message="Loading infrastructure" />
            ) : (
              <>
                <span
                  className={`status-dot ${!resourcesFresh || providerOffline || offlineNodes || attention.error || attentionCount || backupError || backupErrors.length || configured !== reachable ? 'warning' : ''}`}
                />
                {providerOffline ? (
                  <>
                    {'Proxmox Cluster'} · {'Offline'}
                  </>
                ) : !resourcesFresh ? (
                  'Unknown'
                ) : attention.error ? (
                  'Alert status unavailable'
                ) : attentionCount ? (
                  `${attentionCount} item(s) need attention`
                ) : backupError || backupErrors.length ? (
                  'Backup inventory needs attention'
                ) : configured === 0 ? (
                  'Connect a cluster to discover infrastructure'
                ) : offlineNodes ? (
                  'Needs attention'
                ) : configured === reachable ? (
                  'Manage your infrastructure, applications and digital services in one platform.'
                ) : data.services.some((s: any) => s.status === 'error') ? (
                  'Connection failed'
                ) : data.services.some((s: any) => s.status === 'pending') ? (
                  'Refreshing'
                ) : (
                  'Limited access'
                )}
              </>
            )}
          </p>
        </div>
        <div className="dash-pills">
          {[
            [healthy, 'Cluster Operational'],
            [resourcesFresh && configured > 0 && configured === reachable, 'All Services Healthy'],
            [backupKnown && !backupError && !!backupCount, 'Backups available'],
          ].map(([ok, label]) =>
            ok === true ? (
              <span key={String(label)}>
                <CheckCircle2 />
                {label}
              </span>
            ) : null,
          )}
        </div>
        <div className="overview-controls">
          <select disabled={!dashboard} aria-label="Select node" value={node} onChange={e => setNode(e.target.value)}>
            <option value="">All Nodes</option>
            {(data.nodes || []).map((n: any) => (
              <option key={n.name}>{n.name}</option>
            ))}
          </select>
          <div className="action-row">
            <button className="btn primary" onClick={() => setCustomize(true)}>
              <Plus size={15} />
              Add Widget
            </button>
            <RefreshButton
              className="icon-btn"
              aria-label="Refresh live measurements"
              aria-busy={loading || refreshing}
              disabled={loading || refreshing}
              onClick={forceRefresh}
            >
              <RefreshCw size={16} />
            </RefreshButton>
          </div>
        </div>
      </div>
      {(error || failure || attention.error) && (
        <p className="login-error" role="alert">
          {error && dashboard && lastSuccess && (
            <>Showing last known data from {new Date(lastSuccess).toLocaleTimeString()}. </>
          )}
          {error || failure || attention.error}
        </p>
      )}
      {session.data?.user?.role === 'owner' && data.services?.length === 0 && (
        <Card className="overview-connect-prompt">
          <h3>Connect your infrastructure</h3>
          <p>Add a Proxmox node or Docker host to start discovering resources.</p>
          <Link className="btn primary" to="/settings?tab=Connections&setup=choose">
            Add Your First Connection
          </Link>
        </Card>
      )}
      <div className="dash-stats">{[0, 1, 2, 6, 5].map(tile)}</div>
      {dashboard && (
        <>
          <NodeAvailability data={data} />
          <div className="dash-main">
            {has('map') && (
              <section className="dash-panel dash-topology">
                <header>
                  <h2>
                    <ChartColumn />
                    Infrastructure Topology
                  </h2>
                  <Link to="/network" aria-label={translate('Network Map', locale)}>
                    <ArrowUpRight size={19} />
                  </Link>
                </header>
                <div className="dash-diagram">
                  <div>
                    <Link className="dash-hub" to="/proxmox">
                      <Layers />
                      <div>
                        <b>{profile?.name || 'Proxmox Cluster'}</b>
                        <small>{providerOffline ? 'Offline' : healthy ? 'Healthy' : 'Unknown'}</small>
                      </div>
                    </Link>
                    <div className="dash-nodes">
                      {nodes.slice(0, 2).map((n: any) => (
                        <Link key={n.name} to={nodeLocation(n.name)}>
                          <Server />
                          <b>{n.name}</b>
                          <small>{n.ip || n.address}</small>
                          <small>
                            <i
                              className={
                                'dash-dot ' +
                                (resourcesFresh && n.status === 'online' ? 'ok' : n.status === 'offline' ? 'bad' : '')
                              }
                            />
                            {resourcesFresh ? n.status : 'Unknown'}
                          </small>
                          {resourcesFresh && n.status === 'online' && (
                            <small>
                              CPU {percent(n.cpu)} · RAM {percent(n.memoryPercent)}
                            </small>
                          )}
                        </Link>
                      ))}
                      {!nodes.length && <small>No nodes discovered.</small>}
                    </div>
                    {nodes.length > 2 && <Link to="/network">View All ({nodes.length})</Link>}
                  </div>
                  <div
                    className="dash-list"
                    style={{ '--rows': Math.max(1, Math.min(5, services.length)) } as React.CSSProperties}
                  >
                    {services.slice(0, 5).map((r: any) => (
                      <Link key={r.id} to={serviceLocation(r)}>
                        {r.containerId ? <Box /> : <Monitor />}
                        <b title={r.name}>{r.name}</b>
                        <small>
                          <i
                            className={
                              'dash-dot ' +
                              (resourcesFresh && ['running', 'online', 'reachable'].includes(r.status)
                                ? 'ok'
                                : r.status === 'offline'
                                  ? 'bad'
                                  : '')
                            }
                          />
                          {resourcesFresh ? r.status : 'Unknown'}
                        </small>
                      </Link>
                    ))}
                    {!services.length && <small>No services visible yet.</small>}
                  </div>
                </div>
              </section>
            )}
            {has('resources') && (
              <div className="dash-right">
                <section className="dash-panel">
                  <header>
                    <h2>
                      <ChartColumn />
                      Resource Usage ({node || 'Cluster'})
                    </h2>
                    <Link
                      aria-label={translate('Performance Reports', locale)}
                      to={
                        '/monitoring?tab=Performance%20Reports&source=' +
                        encodeURIComponent(node ? 'node:' + node : 'cluster')
                      }
                    >
                      <ArrowUpRight size={18} />
                    </Link>
                  </header>
                  <div className="dash-rings">
                    {[
                      ['CPU Usage', cpu, capacity.cores ? capacity.cores + ' cores' : ''],
                      ['Memory Usage', memory, bytes(capacity.totalMemory)],
                      ['Storage Usage', disk, bytes(capacity.totalStorage)],
                    ].map(([label, value, total], i) => {
                      const pct = resourcesFresh && typeof value === 'number' ? Math.min(100, Math.max(0, value)) : 0;
                      return (
                        <div
                          key={label}
                          data-missing={!resourcesFresh || typeof value !== 'number'}
                          className="resource-tile dash-gauge"
                        >
                          <span>{label}</span>
                          <div>
                            <svg viewBox="0 0 100 100" aria-hidden="true">
                              <circle cx="50" cy="50" r="45" />
                              <circle cx="50" cy="50" r="45" pathLength="100" strokeDasharray={pct + ' 100'} />
                            </svg>
                            <strong>{cardValue(percent(value), resourceReading)}</strong>
                            <small>{resourcesFresh && total !== 'Unknown' && total}</small>
                          </div>
                          <progress value={pct} max="100" />
                        </div>
                      );
                    })}
                  </div>
                </section>
                <OverviewTraffic
                  names={resourcesFresh ? nodes.filter((n: any) => n.status === 'online').map((n: any) => n.name) : []}
                />
              </div>
            )}
          </div>
          <div className="dash-bottom">
            {has('assistant') && (
              <section className="dash-panel dash-activity">
                <header>
                  <h2>
                    <List />
                    Recent Activities
                  </h2>
                  <select aria-label="Filter activities" value={filter} onChange={e => setKind(e.target.value)}>
                    <option value="">All Activities</option>
                    {activityTypes.map(k => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                  <button onClick={() => setAll(!all)}>{all ? 'Show less' : 'View All'}</button>
                </header>
                {attention.error && <p role="alert">{attention.error}</p>}
                {activity
                  .filter((r: any) => !filter || (r.kind || r.title) === filter)
                  .slice(0, all ? activity.length : 5)
                  .map((r: any) => (
                    <Link key={r.id} to={r.link || '/monitoring'}>
                      <Activity />
                      <div>
                        <b>{r.title}</b> {r.message}
                      </div>
                      <time title={new Date(r.time).toLocaleString()}>
                        {new Date(r.time).toLocaleString([], {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </time>
                    </Link>
                  ))}
                {!activity.length && !attention.error && (
                  <p>{attention.loading ? 'Loading…' : 'No recent activities.'}</p>
                )}
              </section>
            )}
            {has('health') && (
              <section className="dash-panel">
                <header>
                  <h2>
                    <ShieldCheck />
                    System Health &amp; Security
                  </h2>
                  <Link to="/monitoring" aria-label={translate('View Details', locale)}>
                    <ArrowUpRight size={18} />
                  </Link>
                </header>
                <div className="dash-health">
                  <Link to="/monitoring">
                    <Layers />
                    <div>
                      Services
                      <div className="actual-health">
                        <strong>
                          {cardValue(configured ? Math.round((100 * reachable) / configured) : null, resourceReading)}
                        </strong>
                        {resourcesFresh && !!configured && '%'}
                      </div>
                    </div>
                  </Link>
                  <Link to="/account?section=Security">
                    <User />
                    <div>
                      Access role<b>{session.data?.user?.role || 'Unknown'}</b>
                    </div>
                  </Link>
                  <Link to="/alerts">
                    <RefreshCw />
                    <div>
                      Update notices<b>{!node && attentionKnown && !attention.error ? updateCount : 'Unknown'}</b>
                    </div>
                  </Link>
                  <div>
                    <Lock />
                    <div>
                      Connection<b>{window.location.protocol === 'https:' ? 'HTTPS' : 'HTTP'}</b>
                    </div>
                  </div>
                  <Link to="/proxmox">
                    <Server />
                    <div>
                      Nodes online<b>{resourcesFresh && inventoryKnown ? online + ' / ' + nodes.length : 'Unknown'}</b>
                    </div>
                  </Link>
                  <Link to={restorePointsPath}>
                    <Archive />
                    <div>
                      Backup jobs<b>{jobsKnown && !backupError ? jobs.length : 'Unknown'}</b>
                    </div>
                  </Link>
                </div>
              </section>
            )}
          </div>
        </>
      )}
      <div className="dash-extra">
        {tile(3)}
        {tile(4)}
      </div>
      {dashboard && (
        <div className="overview-grid">
          {has('guests') && (
            <Card>
              <div className="widget-heading">
                <h3>Top VMs & CTs by Resource Usage</h3>
                <Link to="/proxmox">View All</Link>
              </div>
              {guests
                .filter((g: any) => ['qemu', 'lxc'].includes(g.type))
                .sort((a: any, b: any) => (b.cpu ?? -1) - (a.cpu ?? -1))
                .slice(0, 5)
                .map((g: any) => (
                  <Link className="guest-preview" to={guestLocation(g.type, g.node, g.id)} key={g.id}>
                    <span
                      className={`guest-kind-icon ${g.type}`}
                      aria-label={g.type === 'lxc' ? 'LXC container' : 'Virtual machine'}
                    >
                      {g.type === 'lxc' ? <Box size={20} /> : <Monitor size={20} />}
                    </span>
                    <div>
                      <b>{g.name}</b>
                      <small>
                        {g.type === 'lxc' ? 'CT' : 'VM'} {g.id} · {g.node}
                      </small>
                    </div>
                    <div className="mini-meter">
                      <span style={{ width: `${Math.min(g.cpu ?? 0, 100)}%` }} />
                    </div>
                    <b>{percent(g.cpu)}</b>
                  </Link>
                ))}
              {!guests.length && <p className="muted">No guests visible to the connected token.</p>}
            </Card>
          )}
          {has('actions') && (
            <Card>
              <div className="widget-heading">
                <h3>Quick Actions</h3>
              </div>
              <div className="quick-grid">
                {[
                  ['Create VM', '/proxmox?action=Create%20VM', Monitor],
                  ['Create CT', '/proxmox?action=Create%20CT', Box],
                  ['Docker Containers', '/docker', Container],
                  ['Run Backup', '/backups?action=Run%20Backup', Archive],
                  ['Network Map', '/network', Network],
                ].map(([name, path, Icon]: any) => (
                  <button
                    className="btn secondary"
                    key={name}
                    disabled={['Create VM', 'Create CT', 'Run Backup'].includes(name) && !operator}
                    onClick={() => navigate(path)}
                  >
                    <Icon size={18} />
                    <span>{name}</span>
                    <ChevronRight size={13} />
                  </button>
                ))}
              </div>
            </Card>
          )}
          {has('backups') && (
            <Card className="backup-status-widget">
              <div className="widget-heading">
                <h3>Backup Status</h3>
                <Link to={restorePointsPath}>View All</Link>
              </div>
              <div className="backup-number">
                <Archive size={34} />
                <strong>{backupCount !== null ? backupCount : missingBackup}</strong>
                <span>
                  {backupError
                    ? 'Last known backup archives'
                    : backupKnown
                      ? 'Available backup archives'
                      : 'Verified backup archives'}
                </span>
              </div>
              <p>
                {jobsKnown ? jobs.length : archiveLoading ? <ReportLoading /> : 'Unknown'} configured jobs ·{' '}
                {jobsKnown ? (
                  jobs.filter((j: any) => ![0, false, '0'].includes(j.enabled)).length
                ) : archiveLoading ? (
                  <ReportLoading />
                ) : (
                  'Unknown'
                )}{' '}
                enabled
              </p>
              {!backupKnown && !archiveLoading && (
                <p className="muted">
                  {backupCount === null
                    ? 'Available backups could not be confirmed.'
                    : 'Available backups are shown. Some destinations could not be checked.'}
                </p>
              )}
              <div className="backup-node-actions">
                {backupProblems.map(problem => (
                  <div key={problem.node}>
                    <strong>{problem.node}</strong>
                    <small>
                      {Array.from(
                        new Set(problem.issues.map((issue: any) => issue.storage || 'Backup inventory unavailable')),
                      ).join(', ')}
                    </small>
                    <Link
                      className="btn secondary small"
                      to={`/backups?tab=Destinations&node=${encodeURIComponent(problem.node)}`}
                    >
                      Check {problem.node} backups
                    </Link>
                    <details>
                      <summary>Problem details</summary>
                      {problem.issues.map((issue: any, index: number) => (
                        <p key={index}>
                          {issue.message}
                          {issue.help && <small>{issue.help}</small>}
                        </p>
                      ))}
                    </details>
                  </div>
                ))}
              </div>
              {(backupError || backupOtherErrors.length > 0) && (
                <details className="backup-other-issues">
                  <summary>Backup inventory details</summary>
                  <p role="alert">{backupError || backupOtherErrors.join('; ')}</p>
                  <Link className="btn secondary small" to="/backups?tab=Destinations">
                    Check backup destinations
                  </Link>
                </details>
              )}
              <small className="muted">
                Stored archives on connected Proxmox backup destinations. Shared archives are counted once.
              </small>
            </Card>
          )}
          {has('services') && (
            <Card className="overview-inventory">
              <div className="widget-heading">
                <h3>Automatically Discovered Services</h3>
                <PageFilter apply={setSearch}>
                  <input
                    aria-label="Search services"
                    placeholder="Search services or host…"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                  />
                </PageFilter>
              </div>
              <div className="compact-services">
                {resources.slice(0, 60).map((r: any) => (
                  <Link to={serviceLocation(r)} key={r.id}>
                    <Activity size={15} />
                    <div>
                      <b>{r.name}</b>
                      <small>
                        {r.host} · {r.kind}
                      </small>
                    </div>
                    <span className={`badge ${['running', 'online'].includes(r.status) ? 'green' : 'gray'}`}>
                      {r.status}
                    </span>
                  </Link>
                ))}
                {!resources.length && (
                  <p className="muted">No services visible yet. Saving a cluster starts automatic API discovery.</p>
                )}
              </div>
              {resources.length > 60 && (
                <p className="muted">Showing 60 matches. Narrow your search to see more matches.</p>
              )}
              {data.services
                ?.filter((s: any) => ['error', 'partial', 'offline'].includes(s.status))
                .map((s: any) => (
                  <details className="permission-help" key={s.name}>
                    <summary>
                      {s.name}: {s.status} — connection details
                    </summary>
                    <p>{s.error}</p>
                    <p>{serviceGuidance(s)}</p>
                    <Link className="btn secondary small" to="/settings?tab=Connections#connection-health">
                      Fix Setup
                    </Link>
                  </details>
                ))}

              {!!data.discoveryNotes?.length && (
                <details className="discovery-notes">
                  <summary>About LXC application discovery</summary>
                  {data.discoveryNotes.map((message: string) => (
                    <p className="muted" key={message}>
                      {message}
                    </p>
                  ))}
                  <Link className="btn secondary small" to="/settings?tab=Connections&section=setup">
                    Manage guest setup
                  </Link>
                </details>
              )}
              {!!data.discoveryLimitations?.length && (
                <details className="permission-help">
                  <summary>Guest discovery needs attention ({data.discoveryLimitations.length})</summary>
                  {data.discoveryLimitations.map((message: string) => (
                    <p key={message}>{message}</p>
                  ))}
                  <Link className="btn primary" to="/settings?tab=Connections&section=setup">
                    Manage Guest Connections
                  </Link>
                </details>
              )}
            </Card>
          )}
        </div>
      )}
      {dashboard && (
        <p className="overview-sample">
          Last sample: {new Date(data.sampledAt).toLocaleString()} · Counts include only resources visible to your
          credentials.
        </p>
      )}
      <Modal
        open={!!overviewQuery.get('service')}
        title="Service Details"
        onClose={() => navigate('/', { replace: true })}
      >
        {(() => {
          const item = data.resources?.find((r: any) => r.id === overviewQuery.get('service'));
          return item ? (
            <dl className="task-details">
              {[
                ['Name', item.name],
                ['Host', item.host],
                ['Node', item.node],
                ['Type', item.kind],
                ['Status', item.status],
                ['Source', item.source],
              ]
                .filter(([, value]) => value)
                .map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
            </dl>
          ) : (
            <p>{dashboard ? 'Not reported' : 'Loading…'}</p>
          );
        })()}
      </Modal>
      <Modal success={success} open={customize} title="Choose overview widgets" onClose={() => setCustomize(false)}>
        <div className="widget-options">
          {widgets.map(w => (
            <label key={w}>
              <input
                type="checkbox"
                checked={has(w)}
                onChange={() => setVisible(v => (has(w) ? v.filter(x => x !== w) : [...v, w]))}
              />
              {w === 'assistant' ? 'Recent Activities' : w.charAt(0).toUpperCase() + w.slice(1)}
            </label>
          ))}
        </div>
        <button className="btn primary" onClick={() => setSuccess('Overview preferences saved successfully.')}>
          Done
        </button>
      </Modal>
    </div>
  );
}
