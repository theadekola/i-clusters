import { Translated } from '../i18n/render';
import { PageFilter } from '../components/WorkspaceSearch';
import { Link } from 'react-router-dom';
import { LayoutSwitch, ProxmoxResourceCard, storagePercent } from '../components/ProxmoxResourceCard';
import { isActionCancelled } from '../action-cancellation';
import ProxmoxSectionHeader from '../components/ProxmoxSectionHeader';
import RefreshButton from '../components/RefreshButton';
import { storageCapacity } from '../storage-presentation';
import { proxmoxAvailability } from '../proxmox-availability';
import { cardValue } from '../components/ReportLoading';
import ReportLoading from '../components/ReportLoading';
import BrandIcon from '../components/BrandIcon';
import { Terminal as ShellIcon } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { inventoryComplete } from '../proxmox-state';
import { useState } from 'react';
import {
  Server,
  Cpu,
  MemoryStick,
  HardDrive,
  Clock,
  Search,
  Terminal,
  Power,
  RefreshCw,
  Plus,
  Monitor,
  Box,
} from 'lucide-react';
import { api, confirmedApi } from '../api';
import { useApi } from '../hooks';
import { Card, Badge, Modal } from '../components/UI';
import { DataTable } from '../components/DataTable';
const bytes = (v: any) => (v == null ? 'Unknown' : `${(v / 1024 ** 3).toFixed(1)} GiB`);
const pct = (v: any) => (v == null ? 'Unknown' : `${v}%`);
const age = (v: any) => (v == null ? 'Unknown' : `${Math.floor(v / 86400)}d ${Math.floor((v % 86400) / 3600)}h`);
const sum = (rows: any[], key: string) =>
  rows.length && rows.every(r => typeof r[key] === 'number') ? rows.reduce((n, r) => n + r[key], 0) : null;
export default function ClusterNodes({
  navigation,
  data,
  tasks,
  network,
  hours,
  role,
  refresh,
}: {
  navigation?: import('react').ReactNode;
  data: any;
  tasks: any[];
  network: any;
  hours: string;
  role?: string;
  refresh: () => Promise<void>;
}) {
  const nodes = data?.nodes || [],
    storage = data?.storage || [],
    services = data?.nodeServices || [];
  const navigate = useNavigate(),
    [params, setParams] = useSearchParams();
  const [query, setQuery] = useState(''),
    [status, setStatus] = useState('all'),
    [sort, setSort] = useState('name'),
    [membership, setMembership] = useState('all'),
    [grid, setGrid] = useState(true),
    [joining, setJoining] = useState(false);
  const selected = params.get('node') || '';
  const chooseNode = (name: string, section = 'Overview') => {
    const next = new URLSearchParams(params);
    next.delete('service');
    next.set('tab', 'Nodes');
    next.set('node', name);
    next.set('nodeTab', section);
    next.delete('action');
    setParams(next);
  };
  const closeDetails = () => {
    const next = new URLSearchParams(params);
    for (const key of ['node', 'nodeTab', 'service']) next.delete(key);
    setParams(next, { replace: true, preventScrollReset: true });
  };
  const clusterRows = Array.isArray(data?.clusterStatus) ? data.clusterStatus : [];
  const reportedCluster = clusterRows.find((r: any) => r?.type === 'cluster');
  const membershipOf = (name: string) => nodeMembership(reportedCluster, clusterRows, name);
  const localName = clusterRows.find((r: any) => r?.type === 'node' && [true, 1, '1'].includes(r.local))?.name;
  const filtered = nodes
    .filter((n: any) => !params.get('inventoryNode') || n.name === params.get('inventoryNode'))
    .filter(
      (n: any) =>
        `${n.name} ${n.ip || ''}`.toLowerCase().includes(query.toLowerCase()) &&
        (status === 'all' || n.status === status) &&
        (membership === 'all' || (membership === 'endpoint' ? n.name === localName : n.name !== localName)),
    )
    .sort((a: any, b: any) => (sort === 'name' ? a.name.localeCompare(b.name) : (b[sort] ?? -1) - (a[sort] ?? -1)));
  const node = nodes.find((n: any) => n.name === selected);
  const available = proxmoxAvailability(data),
    online = available.online.length,
    cores = available.cores,
    mem = available.usedMemory,
    maxMem = available.totalMemory,
    disk = available.usedStorage,
    maxDisk = available.totalStorage,
    usedCores = available.cpuUsed;
  const earliest =
    available.online.length && available.online.every((n: any) => n.uptime != null)
      ? Math.min(...available.online.map((n: any) => n.uptime))
      : null;
  const admin = ['admin', 'owner'].includes(role || '');
  const servicePills = (name: string) => (
    <div className="node-service-pills">
      {services
        .filter((s: any) => s.node === name)
        .slice(0, 3)
        .map((s: any) => (
          <button
            key={s.id}
            onClick={() => {
              chooseNode(name, 'Services');
            }}
          >
            <i className={s.status === 'running' ? 'online' : ''} />
            {s.name}
          </button>
        ))}
    </div>
  );
  const nodeColumns = [
    {
      key: 'name',
      label: 'Node',
      render: (n: any) => (
        <button
          type="button"
          className="pve-node-name resource-name-action"
          aria-label={`Open node ${n.name}`}
          onClick={() => chooseNode(n.name)}
        >
          <BrandIcon brand="proxmox" size={24} />
          <span>
            <b>{n.name}</b>
            <small>{n.ip || 'IP not reported'}</small>
            <small className="node-guest-counts">
              <Monitor size={12} />
              {(data?.vms || []).filter((g: any) => g.node === n.name).length} VMs <Box size={12} />
              {(data?.lxc || []).filter((g: any) => g.node === n.name).length} CTs
            </small>
          </span>
        </button>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (n: any) => <Badge tone={n.status === 'online' ? 'green' : 'gray'}>{n.status || 'Unknown'}</Badge>,
    },
    { key: 'membership', label: 'Membership', render: (n: any) => membershipOf(n.name) },
    { key: 'cpu', label: 'CPU', render: (n: any) => <span>{pct(n.cpu)}</span> },
    { key: 'memory', label: 'Memory', render: (n: any) => <span>{pct(n.memoryPercent)}</span> },
    {
      key: 'storage',
      label: 'Storage',
      render: (n: any) => <span>{pct(storagePercent(storage.filter((s: any) => s.node === n.name)))}</span>,
    },
    { key: 'uptime', label: 'Uptime', render: (n: any) => age(n.uptime) },
    { key: 'services', label: 'Services', render: (n: any) => servicePills(n.name) },
    {
      key: 'actions',
      label: 'Actions',
      render: (n: any) => (
        <button
          type="button"
          className="btn secondary"
          aria-label={`Details for ${n.name}`}
          onClick={() => chooseNode(n.name)}
        >
          Details
        </button>
      ),
    },
  ];
  return (
    <section className="cluster-nodes">
      <ProxmoxSectionHeader
        title={
          <>
            <BrandIcon brand="proxmox" size={24} />
            Cluster Nodes
          </>
        }
        description="Monitor performance, services and status across your connected cluster."
        actions={
          <>
            <button className="btn primary" disabled={!data?.cluster?.url} onClick={() => setJoining(true)}>
              <Plus size={14} /> Add Node
            </button>
          </>
        }
      />
      {!navigation && (
        <p className="muted" role="status">
          {available.coverage}. Offline or missing readings are excluded from available totals.
        </p>
      )}
      <div className="nodes-stats metric-grid">
        {[
          [
            'Total Nodes',
            data?.resourceInventoryComplete === true || inventoryComplete(data) ? nodes.length : 'Unknown',
            `${online}/${nodes.length} Online`,
            Server,
          ],
          ['CPU in use', usedCores == null ? 'Unknown' : `${usedCores.toFixed(1)} / ${cores}`, 'Cores in use', Cpu],
          ['Memory used', bytes(mem), `of ${bytes(maxMem)}`, MemoryStick],
          ['Storage used', bytes(disk), `of ${bytes(maxDisk)} · per-node entries`, HardDrive],
          ['Shortest available uptime', age(earliest), 'Shortest online node uptime', Clock],
        ].map(([label, value, sub, Icon]: any) => (
          <div className="nodes-stat" key={label}>
            <Icon size={25} />
            <div>
              <small>{label}</small>
              <strong>{cardValue(value, { data })}</strong>
              <span>{sub}</span>
            </div>
          </div>
        ))}
      </div>
      {navigation}
      <Card>
        <div className="nodes-toolbar">
          <div>
            <h3>Nodes</h3>
            <small>
              {filtered.length} of {nodes.length} nodes
            </small>
          </div>
          <select
            aria-label="Select node"
            value={params.get('inventoryNode') || ''}
            onChange={e => {
              const next = new URLSearchParams(params);
              if (e.target.value) next.set('inventoryNode', e.target.value);
              else next.delete('inventoryNode');
              next.delete('node');
              setParams(next, { replace: true });
            }}
          >
            <option value="">All Nodes</option>
            {nodes.map((n: any) => (
              <option key={n.name}>{n.name}</option>
            ))}
          </select>
          <PageFilter apply={setQuery}>
            <label className="nodes-search">
              <Search size={14} />
              <input
                aria-label="Search nodes"
                placeholder="Search nodes or IP…"
                value={query}
                onChange={e => setQuery(e.target.value)}
              />
            </label>
          </PageFilter>
          <select aria-label="Filter node status" value={status} onChange={e => setStatus(e.target.value)}>
            <option value="all">All Status</option>
            <option value="online">Online</option>
            <option value="offline">Offline</option>
          </select>
          <select aria-label="Filter node membership" value={membership} onChange={e => setMembership(e.target.value)}>
            <option value="all">All Nodes</option>
            {localName && (
              <>
                <option value="endpoint">Connected endpoint</option>
                <option value="other">Other nodes</option>
              </>
            )}
          </select>
          <select aria-label="Sort nodes" value={sort} onChange={e => setSort(e.target.value)}>
            <option value="name">Sort by Name</option>
            <option value="cpu">Highest CPU</option>
            <option value="memoryPercent">Highest Memory</option>
            <option value="uptime">Longest Uptime</option>
          </select>
          <LayoutSwitch grid={grid} onChange={setGrid} />
        </div>
        {grid ? (
          <div className="pve-resource-grid">
            {filtered.map((n: any) => (
              <ProxmoxResourceCard
                key={n.name}
                kind="node"
                resource={n}
                disk={storagePercent(storage.filter((pool: any) => pool.node === n.name))}
                onDetails={() => chooseNode(n.name)}
                onShell={() => navigate('/tools/shell?target=' + encodeURIComponent('node:' + n.name))}
                shellEnabled={admin}
              />
            ))}
          </div>
        ) : (
          <DataTable
            rows={filtered}
            columns={nodeColumns}
            onInspect={n => chooseNode(n.name)}
            rowLabel={n => `Inspect node ${n.name}`}
          />
        )}
        {!filtered.length && <p className="muted">No nodes match these filters.</p>}
      </Card>
      {node && (
        <NodeDetailsDialog
          key={JSON.stringify([node.name, params.get('nodeTab'), params.get('service')])}
          node={node}
          data={data}
          tasks={tasks}
          network={network}
          hours={hours}
          role={role}
          refresh={refresh}
          initialTab={params.get('nodeTab')}
          service={params.get('service')}
          onClose={closeDetails}
        />
      )}
      <p className="nodes-note">
        Proxmox cluster nodes are peers; master/worker roles are not inferred. Shared storage may appear on several
        nodes. Shell and configuration editing use the Proxmox web console.
      </p>
      <Modal open={joining} title="Add a node to your Proxmox cluster" onClose={() => setJoining(false)}>
        <p>
          In Proxmox, open Datacenter → Cluster → Join Information. On the new Proxmox node, open Datacenter → Cluster →
          Join Cluster and use that information. Proxmox validates the join and credentials.
        </p>
        <p>
          When the node joins, i-Clusters detects it on the next refresh. You do not need another i-Clusters connection.
        </p>
        <div className="modal-actions">
          <button
            className="btn secondary"
            onClick={() => window.open(data.cluster.url, '_blank', 'noopener,noreferrer')}
          >
            Open Proxmox
          </button>
          <RefreshButton
            indicator
            className="btn primary"
            onClick={async () => {
              await refresh();
              setJoining(false);
            }}
          >
            Refresh Cluster
          </RefreshButton>
        </div>
      </Modal>
    </section>
  );
}
function nodeMembership(cluster: any, rows: any[], name: string) {
  return cluster && rows.some((r: any) => r?.type === 'node' && r.name === name) ? 'Cluster member' : 'Not reported';
}
const nodeSections = ['Overview', 'Services', 'Storage', 'Network', 'Tasks', 'Logs', 'Configuration'];

export function NodeDetailsDialog({
  node,
  data,
  tasks,
  network,
  hours,
  role,
  refresh,
  initialTab,
  service,
  onClose,
}: {
  node: any;
  data: any;
  tasks: any[];
  network: any;
  hours: string;
  role?: string;
  refresh: () => Promise<void>;
  initialTab?: string | null;
  service?: string | null;
  onClose: () => void;
}) {
  const selected = node.name,
    navigate = useNavigate(),
    admin = ['admin', 'owner'].includes(role || '');
  const [tab, setTab] = useState(initialTab && nodeSections.includes(initialTab) ? initialTab : 'Overview');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [taskResult, setTaskResult] = useState<any>(null);
  const clusterRows = data?.clusterStatus || [],
    reportedCluster = clusterRows.find((r: any) => r.type === 'cluster');
  const nodeStorage = (data?.storage || []).filter((s: any) => s.node === selected);
  const nodeServices = (data?.nodeServices || []).filter(
    (s: any) => s.node === selected && (!service || s.name === service),
  );
  const nodeTasks = tasks.filter(t => t.node === selected);
  const detail = useApi<any>(`/proxmox/node/${encodeURIComponent(selected)}/details`, null);
  const details = detail.data?.node === selected ? detail.data : null;
  const perform = async (path: string) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response: any = await confirmedApi(path, { method: 'POST', body: '{}' });
      setMessage(response.result?.message || response.message);
      await refresh();
      await detail.refresh();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const openConsole = () => {
    if (!node || !data?.cluster?.url) return;
    const url = new URL(data.cluster.url);
    url.hash = `v1:0:=node%2F${encodeURIComponent(node.name)}:4:=config`;
    window.open(url.toString(), '_blank', 'noopener,noreferrer');
  };
  const inspect = async (t: any, logs = false) => {
    setError('');
    try {
      setTaskResult(
        await api(`/tasks/${encodeURIComponent(t.node)}/${encodeURIComponent(t.upid)}${logs ? '/log' : ''}`),
      );
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    }
  };
  return (
    <Modal open title={`Node details for ${selected}`} onClose={onClose} closeDisabled={busy}>
      <Card className="node-details">
        <div className="nodes-detail-head">
          <div className="pve-node-name">
            <BrandIcon brand="proxmox" size={27} />
            <span>
              <b>
                {node.name} <Badge tone={node.status === 'online' ? 'green' : 'gray'}>{node.status}</Badge>
              </b>
              <small>
                {nodeMembership(reportedCluster, clusterRows, selected)} · {node.ip || 'IP not reported'}
              </small>
            </span>
          </div>
          <div>
            <div className="action-row">
              {admin && (
                <button
                  className="btn secondary"
                  aria-busy={busy}
                  disabled={busy}
                  onClick={() => navigate(`/tools/shell?target=${encodeURIComponent(`node:${selected}`)}`)}
                >
                  <ShellIcon size={14} /> Shell
                </button>
              )}
              {admin && (
                <>
                  <button
                    className="btn secondary"
                    aria-busy={!!busy}
                    disabled={busy || node.status !== 'online'}
                    onClick={() => perform(`/proxmox/node/${encodeURIComponent(selected)}/power/reboot`)}
                  >
                    <RefreshCw size={14} /> Reboot
                  </button>
                  <button
                    className="btn danger"
                    aria-busy={!!busy}
                    disabled={busy || node.status !== 'online'}
                    onClick={() => perform(`/proxmox/node/${encodeURIComponent(selected)}/power/shutdown`)}
                  >
                    <Power size={14} /> Shutdown
                  </button>
                </>
              )}
            </div>
            <select aria-label="More node actions" value="" onChange={e => setTab(e.target.value)}>
              <option value="" disabled>
                More Actions
              </option>
              {['Services', 'Storage', 'Network', 'Tasks', 'Logs', 'Configuration'].map(t => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="nodes-detail-tabs">
          {nodeSections.map(t => (
            <button key={t} className={t === tab ? 'active' : ''} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </div>
        {(error || detail.error) && (
          <p role="alert" className="login-error">
            {error || detail.error}
          </p>
        )}
        {message && <p role="status">{message}</p>}
        {tab === 'Overview' ? (
          <>
            <div className="node-resource-grid">
              {[
                ['CPU Usage', pct(node.cpu), `${node.cores ?? 'Unknown'} cores`, 'cpu', '#3b82f6', Cpu],
                [
                  'Memory Usage',
                  pct(node.memoryPercent),
                  `${bytes(node.memoryBytes)} / ${bytes(node.memoryTotal)}`,
                  'memory',
                  '#a855f7',
                  MemoryStick,
                ],
                [
                  'Storage Usage',
                  pct(storagePercent(nodeStorage)),
                  `${bytes(storageCapacity(nodeStorage).used)} / ${bytes(storageCapacity(nodeStorage).capacity)}`,
                  'storage',
                  '#f59e0b',
                  HardDrive,
                ],
              ].map(([title, value, sub, key, color, Icon]: any) => (
                <div key={title}>
                  <Icon size={24} />
                  <small>{title}</small>
                  <strong>{cardValue(value, { data })}</strong>
                  <span>{sub}</span>
                </div>
              ))}
              <div className="node-information">
                <h3>Node Information</h3>
                <Link to={'/monitoring?tab=Performance%20Reports&source=' + encodeURIComponent('node:' + selected)}>
                  Performance Reports
                </Link>
                {[
                  ['Node Name', node.name],
                  ['IP Address', node.ip],
                  ['Membership', nodeMembership(reportedCluster, clusterRows, selected)],
                  ['Cluster name', reportedCluster?.name],
                  ['Kernel Version', details?.status?.['current-kernel']?.release || details?.status?.kversion],
                  ['PVE Version', details?.version?.version],
                  ['Uptime', age(node.uptime)],
                  ['Load Average', details?.status?.loadavg?.join(', ')],
                ].map(([key, value]) => (
                  <p key={key}>
                    <span>{key}</span>
                    <b>{value ?? 'Unknown'}</b>
                  </p>
                ))}
                <button className="btn secondary" onClick={() => setTab('Configuration')}>
                  View Configuration
                </button>
              </div>
            </div>
            <div className="widget-title">
              <h3>Reported Services</h3>
              <button className="pve-text-button" onClick={() => setTab('Services')}>
                View All Services →
              </button>
            </div>
            <div className="node-services-grid">
              {nodeServices.slice(0, 8).map((s: any) => (
                <button key={s.id} onClick={() => setTab('Services')}>
                  <Server size={16} />
                  <span>
                    {s.name}
                    <small>{s.status}</small>
                  </span>
                </button>
              ))}
            </div>
            {!nodeServices.length && <p className="muted">No service readings available for this node.</p>}
          </>
        ) : tab === 'Services' ? (
          <DataTable
            rows={nodeServices}
            columns={[
              { key: 'name', label: 'Service' },
              { key: 'status', label: 'Status' },
              ...(admin
                ? [
                    {
                      key: 'action',
                      label: 'Actions',
                      render: (s: any) => (
                        <div className="row-actions">
                          {['start', 'stop', 'restart'].map(operation => (
                            <button
                              key={operation}
                              className="btn secondary"
                              aria-busy={busy}
                              disabled={busy}
                              onClick={() =>
                                perform(
                                  `/proxmox/node/${encodeURIComponent(selected)}/service/${encodeURIComponent(s.service)}/${operation}`,
                                )
                              }
                            >
                              {operation}
                            </button>
                          ))}
                        </div>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        ) : tab === 'Storage' ? (
          <DataTable
            rows={nodeStorage}
            columns={[
              { key: 'name', label: 'Storage' },
              { key: 'status', label: 'Status' },
              ...['capacity', 'used', 'available'].map(key => ({ key, label: key, render: (s: any) => bytes(s[key]) })),
              { key: 'usage', label: 'Usage', render: (s: any) => pct(s.usage) },
            ]}
          />
        ) : tab === 'Network' ? (
          <>
            <DataTable
              rows={(network?.interfaces || []).filter((n: any) => n.provider === 'proxmox' && n.node === selected)}
              columns={['name', 'address', 'type', 'active'].map(key => ({ key, label: key }))}
            />
            {network?.errors
              ?.filter((e: string) => e.startsWith(selected))
              .map((e: string) => (
                <p key={e} role="alert">
                  {e}
                </p>
              ))}
          </>
        ) : tab === 'Tasks' ? (
          <>
            <DataTable
              rows={nodeTasks}
              columns={[
                { key: 'upid', label: 'Task' },
                { key: 'type', label: 'Type' },
                { key: 'status', label: 'Status', render: (t: any) => t.status || (t.endtime ? 'Unknown' : 'Running') },
                {
                  key: 'starttime',
                  label: 'Started',
                  render: (t: any) => new Date(t.starttime * 1000).toLocaleString(),
                },
                {
                  key: 'actions',
                  label: 'Actions',
                  render: (t: any) => (
                    <>
                      <button className="btn secondary" onClick={() => inspect(t)}>
                        Status
                      </button>
                      <button className="btn secondary" onClick={() => inspect(t, true)}>
                        Logs
                      </button>
                    </>
                  ),
                },
              ]}
            />
            {taskResult && <pre className="live-output">{JSON.stringify(taskResult, null, 2)}</pre>}
          </>
        ) : tab === 'Logs' ? (
          <NodeLogs key={selected} node={selected} />
        ) : (
          <>
            <p className="muted">
              Live node configuration. Edit settings in the Proxmox console; the next refresh reads the changes.
            </p>
            <pre className="live-output">{JSON.stringify(details?.config || {}, null, 2)}</pre>
            {data?.cluster?.url && (
              <button className="btn secondary" onClick={openConsole}>
                Edit in Proxmox
              </button>
            )}
          </>
        )}
        {!!details?.errors?.length && (
          <details className="pve-errors">
            <summary>Some node details are unavailable</summary>
            <ul>
              {details.errors.map((e: string) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </details>
        )}
      </Card>
    </Modal>
  );
}
function NodeLogs({ node }: { node: string }) {
  const { data, error, loading, refresh } = useApi<any>(`/proxmox/node/${encodeURIComponent(node)}/logs`, null);
  return (
    <>
      <RefreshButton indicator className="btn secondary" onClick={refresh}>
        Refresh Logs
      </RefreshButton>
      {error ? (
        <p role="alert" className="login-error">
          {error}. Proxmox requires Sys.Syslog permission to read system logs.
        </p>
      ) : (
        <pre className="live-output">
          {loading && !data ? (
            <ReportLoading />
          ) : (
            (data?.logs || []).map((l: any) => l.t).join('\n') || <Translated text="No log lines returned." />
          )}
        </pre>
      )}
    </>
  );
}
