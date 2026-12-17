import { chartColors as colors } from '../chart-colors';
import { summaryValue } from '../report-value';
import { proxmoxDocumentation } from '../documentation';
import { LayoutSwitch, ProxmoxResourceCard, storagePercent } from '../components/ProxmoxResourceCard';
import { tabKeys } from '../components/UI';
import { useClusterProfiles } from '../cluster-profiles';
import { ProxmoxHeaderContext } from '../components/ProxmoxSectionHeader';
import RefreshButton from '../components/RefreshButton';
import { cardValue } from '../components/ReportLoading';
import DistributionSummary from '../components/DistributionSummary';
import { proxmoxAvailability } from '../proxmox-availability';
import ReportLoading from '../components/ReportLoading';
import { reportValue } from '../components/ReportLoading';
import BrandIcon from '../components/BrandIcon';

import ProxmoxTasks from './ProxmoxTasks';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Server,
  Monitor,
  Box,
  Cpu,
  MemoryStick,
  HardDrive,
  ShieldCheck,
  ShieldX,
  RefreshCw,
  Plus,
  Terminal,
  Archive,
  ListChecks,
  ExternalLink,
} from 'lucide-react';
import { useApi, refreshResources } from '../hooks';
import { taskState, inventoryComplete } from '../proxmox-state';
import { api } from '../api';

import { Card, Badge } from '../components/UI';
import { DataTable } from '../components/DataTable';
import ClusterNodes, { NodeDetailsDialog } from './ClusterNodes';
import VirtualMachines from './VirtualMachines';
import LxcContainers from './LxcContainers';
import ProxmoxStorage from './ProxmoxStorage';
import ProxmoxNetworks from './ProxmoxNetworks';
const tabs = ['Overview', 'Nodes', 'Virtual Machines', 'LXC Containers', 'Storage', 'Networks', 'Tasks & Logs'];
const bytes = (v: any) =>
  v == null
    ? 'Unknown'
    : Number(v) >= 1024 ** 4
      ? `${(v / 1024 ** 4).toFixed(1)} TiB`
      : `${(v / 1024 ** 3).toFixed(1)} GiB`;
const pct = (v: any) => (v == null ? 'Unknown' : `${v}%`);
const duration = (v: any) =>
  v == null
    ? 'Unknown'
    : `${Math.floor(v / 86400)}d ${Math.floor((v % 86400) / 3600)}h ${Math.floor((v % 3600) / 60)}m`;
const sum = (rows: any[], key: string) =>
  rows.length && rows.every(r => typeof r[key] === 'number') ? rows.reduce((n, r) => n + r[key], 0) : null;
export default function ProxmoxOverview() {
  const [grid, setGrid] = useState(true);
  const [hours, setHours] = useState('24');
  const [headerTarget, setHeaderTarget] = useState<HTMLSpanElement | null>(null);
  const live = useApi<any>('/proxmox', null),
    tasks = useApi<any>(`/proxmox/tasks?hours=${hours}`, null),
    network = useApi<any>('/network', null),
    session = useApi<any>('/auth/me', null);
  const [busy, setBusy] = useState(false),
    [failure, setFailure] = useState(''),
    [refreshFailure, setRefreshFailure] = useState(''),
    [taskResult, setTaskResult] = useState<any>(null);
  const [params, setParams] = useSearchParams(),
    navigate = useNavigate();
  const requested = params.get('tab') || '',
    action = params.get('action');
  const view =
    action === 'Create VM'
      ? 'Virtual Machines'
      : action === 'Create CT'
        ? 'LXC Containers'
        : tabs.includes(requested)
          ? requested
          : 'Overview';
  const setView = (tab: string) => {
    if (!tabs.includes(tab)) return;
    const next = new URLSearchParams(params);
    next.set('tab', tab);
    for (const key of ['action', 'search', 'status', 'page', 'guest', 'restart', 'task', 'service', 'layout'])
      next.delete(key);
    next.delete('node');
    next.delete('nodeTab');
    setParams(next);
  };
  const openNode = (name: string) => {
    const next = new URLSearchParams(params);
    next.set('tab', 'Overview');
    next.set('node', name);
    next.set('nodeTab', 'Overview');
    next.delete('action');
    setParams(next);
  };
  const openNodeServices = (name: string) => {
    const next = new URLSearchParams(params);
    next.set('tab', 'Nodes');
    next.set('node', name);
    next.set('nodeTab', 'Services');
    next.delete('action');
    setParams(next);
  };
  const data = live.error ? null : live.data,
    nodes = data?.nodes || [],
    vms = data?.vms || [],
    lxc = data?.lxc || [],
    storage = data?.storage || [],
    errors = data?.errors || [],
    services = data?.nodeServices || [];
  const cluster = data?.clusterStatus?.find((r: any) => r.type === 'cluster'),
    online = nodes.filter((n: any) => n.status === 'online').length;
  const available = proxmoxAvailability(data),
    totalCores = available.cores,
    usedMemory = available.usedMemory,
    totalMemory = available.totalMemory,
    totalStorage = available.totalStorage,
    usedStorage = available.usedStorage,
    cpuUsed = available.cpuUsed;
  const currentReading = !refreshFailure && summaryValue('current', live) === 'current';
  const counted = !live.error && (data?.resourceInventoryComplete === true || inventoryComplete(data, live.error));
  const { current: profile, error: profileError } = useClusterProfiles();
  const health =
    !profileError && profile?.status === 'offline'
      ? 'Offline'
      : live.error || refreshFailure || !data || !nodes.length
        ? 'Unknown'
        : errors.length
          ? 'Limited access'
          : nodes.some((n: any) => n.status !== 'online') || cluster?.quorate === 0 || cluster?.quorate === false
            ? 'Needs attention'
            : 'Online';
  const recent = (tasks.data?.tasks || [])
    .filter((t: any) => t.starttime >= Date.now() / 1000 - Number(hours) * 3600)
    .sort((a: any, b: any) => b.starttime - a.starttime);
  const permissionErrors = errors.some((e: string) => e.includes('403'));
  const create = (kind: string) => {
    const next = new URLSearchParams(params);
    next.set('tab', kind === 'Create VM' ? 'Virtual Machines' : 'LXC Containers');
    next.set('action', kind);
    next.delete('node');
    next.delete('nodeTab');
    setParams(next);
  };
  const operator =
    data?.cluster?.accessMode !== 'monitoring' && ['operator', 'admin', 'owner'].includes(session.data?.user?.role);
  const refresh = async () => {
    setBusy(true);
    setFailure('');
    setRefreshFailure('');
    try {
      live.setData(await api('/proxmox?refresh=1'));
    } catch (e: any) {
      setFailure(e.message);
      setRefreshFailure(e.message);
    } finally {
      await refreshResources(['/cluster-profiles', '/proxmox', '/dashboard', '/network', '/backups', '/settings']);
      setBusy(false);
    }
  };
  const inspectTask = async (t: any, log = false) => {
    setFailure('');
    try {
      setTaskResult(
        await api(`/tasks/${encodeURIComponent(t.node)}/${encodeURIComponent(t.upid)}${log ? '/log' : ''}`),
      );
    } catch (e: any) {
      setFailure(e.message);
    }
  };
  const overviewNode = nodes.find((node: any) => node.name === params.get('node'));
  const closeNode = () => {
    const next = new URLSearchParams(params);
    next.delete('node');
    next.delete('nodeTab');
    setParams(next, { replace: true, preventScrollReset: true });
  };
  const resourceRole = data?.cluster?.accessMode === 'monitoring' ? 'viewer' : session.data?.user?.role;
  const nodeTable = (rows: any[]) => (
    <DataTable
      regionLabel="Cluster Nodes"
      rows={rows}
      onInspect={r => openNode(r.name)}
      rowLabel={r => `Inspect node ${r.name}`}
      columns={[
        {
          key: 'name',
          label: 'Node name',
          render: (r: any) => (
            <button
              type="button"
              className="pve-node-name resource-name-action"
              aria-label={`Open node ${r.name}`}
              onClick={() => openNode(r.name)}
            >
              <Server size={21} />
              <span>
                <b>{r.name}</b>
                <small>{r.ip || 'IP not reported'}</small>
              </span>
            </button>
          ),
        },
        {
          key: 'status',
          label: 'Status',
          render: (r: any) => <Badge tone={r.status === 'online' ? 'green' : 'red'}>{r.status || 'Unknown'}</Badge>,
        },
        {
          key: 'cpu',
          label: 'CPU usage',
          render: (r: any) => (
            <div className="pve-measure">
              <span>{pct(r.cpu)}</span>
            </div>
          ),
        },
        {
          key: 'memoryPercent',
          label: 'Memory usage',
          render: (r: any) => (
            <div className="pve-measure">
              <span>{pct(r.memoryPercent)}</span>
            </div>
          ),
        },
        { key: 'uptime', label: 'Uptime', render: (r: any) => duration(r.uptime) },
        {
          key: 'actions',
          label: 'Actions',
          render: (r: any) => (
            <div className="row-actions">
              <button type="button" className="btn secondary table-action" onClick={() => openNode(r.name)}>
                Details
              </button>
              <button className="btn ghost" onClick={() => openNodeServices(r.name)}>
                Services
              </button>
            </div>
          ),
        },
      ]}
    />
  );
  const taskTable = (rows: any[]) => (
    <DataTable
      regionLabel="Recent Tasks"
      rows={rows}
      columns={[
        {
          key: 'upid',
          label: 'Task ID',
          render: (r: any) => (
            <button title={r.upid} className="pve-text-button" onClick={() => inspectTask(r)}>
              {r.upid}
            </button>
          ),
        },
        { key: 'node', label: 'Node' },
        { key: 'type', label: 'Type' },
        { key: 'id', label: 'Guest ID' },
        {
          key: 'status',
          label: 'Status',
          render: (r: any) => (
            <Badge
              tone={
                taskState(r) === 'Completed'
                  ? 'green'
                  : taskState(r) === 'Failed'
                    ? 'red'
                    : taskState(r) === 'Running'
                      ? 'blue'
                      : 'gray'
              }
            >
              {taskState(r)}
            </Badge>
          ),
        },
        { key: 'starttime', label: 'Start time', render: (r: any) => new Date(r.starttime * 1000).toLocaleString() },
        {
          key: 'duration',
          label: 'Duration',
          render: (r: any) => (r.endtime ? `${r.endtime - r.starttime}s` : 'In progress'),
        },
        {
          key: 'logs',
          label: 'Logs',
          render: (r: any) => (
            <button className="btn ghost" onClick={() => inspectTask(r, true)}>
              View log
            </button>
          ),
        },
      ]}
    />
  );
  const navigation = (
    <div className="pve-tabbar">
      <div role="tablist" onKeyDown={tabKeys} aria-label="Proxmox sections">
        {tabs.map(t => (
          <button
            key={t}
            id={'proxmox-tab-' + tabs.indexOf(t)}
            aria-controls="proxmox-section"
            role="tab"
            tabIndex={view === t ? 0 : -1}
            aria-selected={view === t}
            onClick={() => setView(t)}
          >
            {t}
          </button>
        ))}
      </div>
      <select aria-label="Task history period" value={hours} onChange={e => setHours(e.target.value)}>
        <option value="1">Last hour</option>
        <option value="24">Last 24 hours</option>
        <option value="168">Last 7 days</option>
      </select>
    </div>
  );
  return (
    <ProxmoxHeaderContext.Provider value={headerTarget}>
      <div className="pve-page">
        <div className="pve-heading">
          <div>
            <h1>
              <BrandIcon brand="proxmox" size={28} />
              <span className="provider-title">Proxmox Cluster</span>
            </h1>
            <p>Manage virtual machines and LXC containers on your Proxmox VE servers.</p>
          </div>
          <div className="pve-heading-actions">
            <RefreshButton
              aria-label="Refresh Proxmox"
              className="btn secondary"
              aria-busy={busy}
              disabled={busy}
              onClick={refresh}
              data-icon-control
            >
              <RefreshCw size={15} />
            </RefreshButton>
            <span className="pve-context-actions" ref={setHeaderTarget} />
            <a className="btn secondary" href={proxmoxDocumentation(view)} target="_blank" rel="noreferrer">
              Documentation <ExternalLink size={13} />
            </a>
            {session.data?.user?.role === 'owner' && (
              <Link className="btn secondary" to="/settings?tab=Connections">
                Manage Connections
              </Link>
            )}
            {operator && view === 'Overview' && (
              <>
                <button className="btn secondary" onClick={() => create('Create VM')}>
                  <Plus size={15} /> Create VM
                </button>
                <button className="btn secondary" onClick={() => create('Create CT')}>
                  <Box size={15} /> Create CT
                </button>
              </>
            )}
          </div>
        </div>

        {(live.error || failure) && (
          <p className="login-error" role="alert">
            {failure || live.error}
          </p>
        )}
        {!!errors.length && (
          <details className="pve-errors">
            <summary>
              {errors.length} unavailable API readings{permissionErrors ? ' — Proxmox permissions need attention' : ''}
            </summary>
            {permissionErrors && (
              <p>
                In Proxmox → Datacenter → Permissions, grant PVEAuditor at / with Propagate enabled to both the user and
                its privilege-separated API token. This provides read access. Management actions require their own
                additional privileges.
              </p>
            )}
            <ul>
              {errors.map((e: string) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </details>
        )}
        <section id="proxmox-section" role="tabpanel" aria-labelledby={'proxmox-tab-' + tabs.indexOf(view)}>
          {view === 'Overview' ? (
            <>
              <div className="pve-stats metric-grid">
                {[
                  ['Total Nodes', counted ? nodes.length : 'Unknown', online, Server, 'Nodes'],
                  [
                    'Total VMs',
                    counted ? vms.length : 'Unknown',
                    vms.filter((v: any) => (v.powerStatus || v.status) === 'running').length,
                    Monitor,
                    'Virtual Machines',
                  ],
                  [
                    'Total LXC',
                    counted ? lxc.length : 'Unknown',
                    lxc.filter((v: any) => v.status === 'running').length,
                    Box,
                    'LXC Containers',
                  ],
                  [
                    'CPU in use',
                    cpuUsed == null ? 'Unknown' : cpuUsed.toFixed(1),
                    totalCores == null ? 'Core capacity unknown' : `of ${totalCores} cores in use`,
                    Cpu,
                    'Nodes',
                    cpuUsed,
                    totalCores,
                  ],
                  [
                    'Memory used',
                    bytes(usedMemory),
                    totalMemory == null ? 'Capacity unknown' : `of ${bytes(totalMemory)}`,
                    MemoryStick,
                    'Nodes',
                    usedMemory,
                    totalMemory,
                  ],
                  [
                    'Storage used',
                    bytes(usedStorage),
                    totalStorage == null ? 'Capacity unknown' : `of ${bytes(totalStorage)} unique capacity`,
                    HardDrive,
                    'Storage',
                    usedStorage,
                    totalStorage,
                  ],
                ].map(([label, value, sub, Icon, target, used, total]: any) => {
                  const count = typeof sub === 'number';
                  const detail = count
                    ? counted && currentReading
                      ? label === 'Total Nodes'
                        ? `${sub} Online`
                        : `${sub} Running`
                      : null
                    : currentReading
                      ? sub
                      : null;
                  const measured =
                    currentReading && Number.isFinite(used) && Number.isFinite(total) && total > 0 && used >= 0;
                  return (
                    <button
                      className="pve-stat"
                      data-reading={count ? undefined : Icon === HardDrive ? 'storage' : 'compute'}
                      key={label}
                      onClick={() => setView(target)}
                    >
                      <i>
                        <Icon size={25} />
                      </i>
                      <div>
                        <small>{label}</small>
                        <strong>{cardValue(value, live)}</strong>
                        {detail && (
                          <span className={count ? (sub ? 'metric-live' : 'metric-inactive') : undefined}>
                            {detail}
                          </span>
                        )}
                        {measured && <progress aria-label={label} value={Math.min(used, total)} max={total} />}
                      </div>
                    </button>
                  );
                })}
              </div>
              {navigation}
              <p className="muted" role="status">
                {available.coverage}.{' '}
                {available.partial
                  ? 'Available totals exclude missing or offline readings. Nodes are checked again automatically.'
                  : 'Current readings from all nodes.'}
              </p>
              <div className="pve-grid">
                <Card className="pve-wide">
                  <div className="widget-title">
                    <h3>Cluster Nodes</h3>
                    <LayoutSwitch grid={grid} onChange={setGrid} />
                    <button className="pve-text-button" onClick={() => setView('Nodes')}>
                      View All Nodes →
                    </button>
                  </div>
                  {nodes.length ? (
                    grid ? (
                      <div className="pve-resource-grid">
                        {nodes.slice(0, 5).map((node: any) => (
                          <ProxmoxResourceCard
                            key={node.name}
                            resource={node}
                            kind="node"
                            disk={storagePercent(storage.filter((pool: any) => pool.node === node.name))}
                            onDetails={() => openNode(node.name)}
                          />
                        ))}
                      </div>
                    ) : (
                      nodeTable(nodes.slice(0, 5))
                    )
                  ) : (
                    <p className="muted">
                      {live.loading ? (
                        <ReportLoading />
                      ) : (
                        'Connect a cluster through Cluster Settings to load its nodes.'
                      )}
                    </p>
                  )}
                </Card>
                <Card>
                  <WidgetHeader title="Cluster Health" />
                  <div className="pve-health">
                    {health === 'Offline' ? <ShieldX className="pve-offline" size={39} /> : <ShieldCheck size={39} />}
                    <div>
                      <b>{health}</b>
                      <small>Based on available API readings</small>
                    </div>
                  </div>
                  <div className="pve-health-row">
                    <span>Quorum status</span>
                    <b>{cluster?.quorate == null ? 'Not reported' : cluster.quorate ? 'Quorate' : 'Not quorate'}</b>
                  </div>
                  <div className="pve-health-row">
                    <span>Online nodes</span>
                    <b>{data ? `${online}/${nodes.length}` : 'Unknown'}</b>
                  </div>
                  {services.slice(0, 4).map((s: any) => (
                    <div key={s.id} className="pve-health-row">
                      <span>
                        {s.node}: {s.name}
                      </span>
                      <b>{s.status}</b>
                    </div>
                  ))}
                  <button className="pve-text-button" onClick={() => setView('Nodes')}>
                    View Full Health →
                  </button>
                </Card>
                <Card className="pve-wide">
                  <WidgetHeader title="Recent Tasks" action="View All Tasks" onClick={() => setView('Tasks & Logs')} />
                  {recent.length ? (
                    taskTable(recent.slice(0, 5))
                  ) : (
                    <p className="muted">
                      {tasks.error || tasks.data?.errors?.join('; ') || 'No tasks reported during this period.'}
                    </p>
                  )}
                </Card>
                <Card className="pve-resource-summary">
                  <WidgetHeader title="Resource Summary" />
                  <DistributionSummary
                    items={available.storage.map((s: any, i: number) => ({
                      id: s.id,
                      name: `${s.node}/${s.name}`,
                      value: s.used,
                      color: colors[i % colors.length],
                      display: `${bytes(s.used)} (${pct(s.usage)})`,
                      onClick: () => setView('Storage'),
                    }))}
                    total={bytes(usedStorage)}
                    label="Measured usage"
                    format={bytes}
                    footer="Usage on measured storage pools, counting shared pools once."
                  />
                </Card>
              </div>
              {overviewNode && (
                <NodeDetailsDialog
                  key={overviewNode.name}
                  node={overviewNode}
                  data={data}
                  tasks={recent}
                  network={network.data}
                  hours={hours}
                  role={resourceRole}
                  refresh={refresh}
                  onClose={closeNode}
                />
              )}
              <Card className="pve-quick">
                <WidgetHeader title="Quick Actions" />
                <div>
                  {[
                    [
                      'Create VM',
                      'Create an installation-ready virtual machine',
                      Monitor,
                      () => create('Create VM'),
                      !operator,
                    ],
                    ['Create CT', 'Create an unprivileged container', Box, () => create('Create CT'), !operator],
                    [
                      'Backup Guest',
                      'Run a VM or container backup',
                      Archive,
                      () => navigate('/backups?action=Run%20Backup'),
                      !operator,
                    ],
                    ['Cluster Backup', 'Manage real backup schedules', HardDrive, () => navigate('/backups'), false],
                    [
                      'Shell Access',
                      'Choose a node for SSH access',
                      Terminal,
                      () => navigate('/tools/shell'),
                      !['admin', 'owner'].includes(session.data?.user?.role),
                    ],
                    ['Task Viewer', 'Inspect task status and logs', ListChecks, () => setView('Tasks & Logs'), false],
                  ].map(([label, sub, Icon, click, disabled]: any) => (
                    <button key={label} disabled={disabled} onClick={click}>
                      <Icon size={24} />
                      <span>
                        <b>{label}</b>
                        <small>{sub}</small>
                      </span>
                    </button>
                  ))}
                </div>
              </Card>
            </>
          ) : view === 'Nodes' ? (
            <ClusterNodes
              navigation={navigation}
              data={data}
              tasks={recent}
              network={network.data}
              hours={hours}
              role={data?.cluster?.accessMode === 'monitoring' ? 'viewer' : session.data?.user?.role}
              refresh={refresh}
            />
          ) : view === 'Virtual Machines' ? (
            <VirtualMachines
              loading={live.loading && !live.error}
              navigation={navigation}
              data={data}
              role={data?.cluster?.accessMode === 'monitoring' ? 'viewer' : session.data?.user?.role}
              clusterUrl={data?.cluster?.url}
              refresh={refresh}
            />
          ) : view === 'LXC Containers' ? (
            <LxcContainers
              loading={live.loading && !live.error}
              navigation={navigation}
              data={data}
              role={data?.cluster?.accessMode === 'monitoring' ? 'viewer' : session.data?.user?.role}
              clusterUrl={data?.cluster?.url}
              refresh={refresh}
            />
          ) : view === 'Storage' ? (
            <ProxmoxStorage
              navigation={navigation}
              role={data?.cluster?.accessMode === 'monitoring' ? 'viewer' : session.data?.user?.role}
              clusterUrl={data?.cluster?.url}
            />
          ) : view === 'Tasks & Logs' ? (
            <ProxmoxTasks
              key={JSON.stringify([params.get('restart'), params.get('task')])}
              requestedTask={params.get('task') || ''}
              restartId={params.get('restart') || ''}
              navigation={navigation}
              data={data}
              role={data?.cluster?.accessMode === 'monitoring' ? 'viewer' : session.data?.user?.role}
              clusterUrl={data?.cluster?.url}
              hours={hours}
            />
          ) : view === 'Networks' ? (
            <ProxmoxNetworks
              navigation={navigation}
              role={data?.cluster?.accessMode === 'monitoring' ? 'viewer' : session.data?.user?.role}
              clusterUrl={data?.cluster?.url}
            />
          ) : null}
        </section>
        {taskResult && (
          <Card>
            <div className="widget-title">
              <h3>Task Result</h3>
              <button className="btn ghost" onClick={() => setTaskResult(null)}>
                Close
              </button>
            </div>
            <pre className="live-output">{JSON.stringify(taskResult, null, 2)}</pre>
          </Card>
        )}
        <footer className="pve-footer">
          <span>
            {data?.sampledAt
              ? `Last measurement: ${new Date(data.sampledAt).toLocaleString()}`
              : 'Waiting for cluster measurements'}
          </span>
          <Link className="btn secondary small" to="/settings?tab=Connections">
            Manage Connections
          </Link>
        </footer>
      </div>
    </ProxmoxHeaderContext.Provider>
  );
}
function WidgetHeader({ title, action, onClick }: { title: string; action?: string; onClick?: () => void }) {
  return (
    <div className="widget-title">
      <h3>{title}</h3>
      {action && (
        <button className="pve-text-button" onClick={onClick}>
          {action} →
        </button>
      )}
    </div>
  );
}
