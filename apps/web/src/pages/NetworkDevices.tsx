import { PageFilter } from '../components/WorkspaceSearch';
import RefreshButton from '../components/RefreshButton';
import NodeAvailability from '../components/NodeAvailability';
import ReportLoading from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import PageIcon from '../components/PageIcon';
import { InspectableRow, TableAction, SelectionBody } from '../components/TableActions';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Server, Monitor, RefreshCw, Container, Eye, Search, ExternalLink } from 'lucide-react';
import { setDockerHost } from '../api';
import { useApi } from '../hooks';
import { Card, Badge, Stat, Tabs } from '../components/UI';
const percent = (v: any) => (typeof v === 'number' ? `${v.toFixed(1)}%` : 'Unknown');
export default function NetworkDevices({ navigation }: { navigation?: import('react').ReactNode }) {
  const [rowsPerPage, setRowsPerPage] = useState(15);
  const live = useApi<any>('/dashboard', null),
    agents = useApi<any>('/docker/hosts', { hosts: [] });
  const [search, setSearch] = useState(''),
    [type, setType] = useState('all'),
    [status, setStatus] = useState('all'),
    [selected, setSelected] = useState(''),
    [detail, setDetail] = useState('Overview'),
    [metric, setMetric] = useState('cpu'),
    [page, setPage] = useState(0);
  const data = live.data,
    rows = [
      ...(data?.nodes || []).map((r: any) => ({
        ...r,
        id: `node:${r.name}`,
        kind: 'Proxmox Node',
        path: '/proxmox?tab=Nodes',
      })),
      ...(data?.guests || []).map((r: any) => ({
        ...r,
        id: `guest:${r.node}:${r.type}:${r.id}`,
        status: r.nodeAvailable === false ? 'unknown' : r.powerStatus || r.status,
        kind: r.type === 'lxc' ? 'Container' : 'Virtual Machine',
        path: `/proxmox?tab=${r.type === 'lxc' ? 'LXC%20Containers' : 'Virtual%20Machines'}`,
      })),
      ...(agents.data.hosts || []).map((r: any) => ({
        ...r,
        id: `docker:${r.id}`,
        dockerHostId: r.id,
        kind: 'Docker Host',
        status: r.online === true ? 'online' : r.online === false ? 'offline' : 'unknown',
        path: '/docker',
      })),
    ];
  const provider = live.data?.services?.find((s: any) => s.provider === 'proxmox'),
    proxmoxKnown =
      !!data &&
      !live.error &&
      (data.resourceInventoryComplete === true ||
        (data.resourceInventoryComplete == null && provider?.status === 'reachable')),
    dockerKnown = !agents.loading && !agents.error,
    complete = proxmoxKnown && dockerKnown;
  const diagnostics = [
    ...(live.error ? [live.error] : []),
    ...(!proxmoxKnown && provider ? [`Proxmox: ${provider.error || 'Inventory is incomplete or unavailable.'}`] : []),
    ...(agents.error ? [`Docker hosts: ${agents.error}`] : []),
  ];
  const online = (r: any) => ['online', 'running', 'reachable'].includes(r.status),
    types = Array.from(new Set<string>(rows.map(r => r.kind)));
  const filtered = rows.filter(
    r =>
      (type === 'all' || r.kind === type) &&
      (status === 'all' || (status === 'online' ? online(r) : !online(r))) &&
      `${r.name} ${r.node || ''} ${r.address || r.ip || ''} ${(r.addresses || []).join(' ')} ${r.kind}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const current = filtered.find(r => r.id === selected) || filtered[0],
    pages = Math.max(1, Math.ceil(filtered.length / rowsPerPage)),
    safePage = Math.min(page, pages - 1);
  const top = rows
    .filter(r => typeof r[metric] === 'number')
    .sort((a, b) => b[metric] - a[metric])
    .slice(0, 5);
  return (
    <section className="network-devices">
      <div className="network-panel-head">
        <div>
          <h2>
            <PageIcon name="network" className="page-title-icon" />
            Devices
          </h2>
          <p className="muted small">Detected nodes, virtual machines, containers and Docker hosts.</p>
        </div>
        <div className="header-actions">
          <RefreshButton
            className="btn secondary"
            aria-busy={live.loading || agents.loading}
            disabled={live.loading || agents.loading}
            onClick={() => Promise.all([live.refresh(), agents.refresh()])}
          >
            <RefreshCw size={15} /> Refresh Devices
          </RefreshButton>
          <Link className="btn primary" to="/settings?tab=Connections&setup=choose">
            Add Connection
          </Link>
        </div>
      </div>
      <NodeAvailability data={data} />
      <div className="network-stats metric-grid">
        <Stat
          reading={live}
          label={complete ? 'Total Devices' : 'Reported Devices'}
          value={complete || rows.length > 0 ? rows.length : 'Unknown'}
          icon={<Monitor />}
        />
        <Stat
          reading={live}
          label="Proxmox Nodes"
          value={proxmoxKnown ? (data?.nodes?.length ?? 0) : 'Unknown'}
          icon={<Server />}
        />
        <Stat
          reading={agents}
          label="Docker Hosts"
          value={dockerKnown ? agents.data.hosts.length : 'Unknown'}
          icon={<Server />}
        />
        <Stat
          reading={live}
          label="Online"
          value={complete ? rows.filter(online).length : 'Unknown'}
          icon={<Monitor />}
        />
        <Stat
          reading={live}
          label="Offline / Unknown"
          value={complete ? rows.filter(r => !online(r)).length : 'Unknown'}
          icon={<Monitor />}
        />
      </div>
      {diagnostics.map((message, i) => (
        <p key={i} role="alert" className="error">
          {message}
        </p>
      ))}
      {!complete && !live.loading && !agents.loading && (
        <p role="status" className="muted">
          Device inventory is incomplete. Reported rows remain visible; full totals are unavailable; entries below are
          reported devices only.
        </p>
      )}
      {navigation}
      <div className="device-workspace">
        <Card>
          <div className="network-panel-head">
            <h3>Device Inventory</h3>
            <PageFilter
              apply={value => {
                setSearch(value);
                setPage(0);
              }}
            >
              <label className="device-search">
                <Search size={14} />
                <input
                  aria-label="Search devices"
                  placeholder="Search name, type or node…"
                  value={search}
                  onChange={e => {
                    setSearch(e.target.value);
                    setPage(0);
                  }}
                />
              </label>
            </PageFilter>
          </div>
          <div className="header-actions">
            <select
              aria-label="Device type"
              value={type}
              onChange={e => {
                setType(e.target.value);
                setPage(0);
              }}
            >
              <option value="all">All Types</option>
              {types.map(t => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <select
              aria-label="Device status"
              value={status}
              onChange={e => {
                setStatus(e.target.value);
                setPage(0);
              }}
            >
              <option value="all">All Status</option>
              <option value="online">Online</option>
              <option value="other">Offline / Unknown</option>
            </select>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {['Name', 'Type', 'Node', 'Status', 'CPU', 'Memory', 'Uptime', 'Actions'].map(t => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <SelectionBody>
                {filtered.slice(safePage * rowsPerPage, safePage * rowsPerPage + rowsPerPage).map(r => (
                  <InspectableRow
                    onInspect={() => {
                      setSelected(r.id);
                      setDetail('Overview');
                    }}
                    aria-label={`Inspect ${r.name || r.vmid}`}
                    key={r.id}
                    className={current?.id === r.id ? 'device-selected' : ''}
                  >
                    <td>
                      <span className="device-name">
                        <DeviceIcon kind={r.kind} />
                        <b>{r.name || r.vmid}</b>
                      </span>
                    </td>
                    <td>{r.kind}</td>
                    <td>{r.node || '—'}</td>
                    <td>
                      <Badge tone={online(r) ? 'green' : 'gray'}>{r.status || 'unknown'}</Badge>
                    </td>
                    <td>{percent(r.cpu)}</td>
                    <td>{percent(r.memoryPercent)}</td>
                    <td>
                      {typeof r.uptime === 'number'
                        ? `${Math.floor(r.uptime / 86400)}d ${Math.floor((r.uptime % 86400) / 3600)}h`
                        : 'Unknown'}
                    </td>
                    <td>
                      <TableAction
                        label={`Inspect ${r.name || r.vmid}`}
                        onClick={() => {
                          setSelected(r.id);
                          setDetail('Overview');
                        }}
                      >
                        <Eye size={16} />
                      </TableAction>
                    </td>
                  </InspectableRow>
                ))}
              </SelectionBody>
            </table>
          </div>
          {!filtered.length && (
            <p className="muted">
              {live.loading || agents.loading ? (
                <ReportLoading />
              ) : !complete ? (
                'Device inventory unavailable or incomplete. Check the connection diagnostics.'
              ) : (
                'No matching devices reported.'
              )}
            </p>
          )}
          <Pagination
            className="device-pagination"
            label="Devices"
            total={filtered.length}
            page={safePage}
            pageSize={rowsPerPage}
            onPageChange={setPage}
            onPageSizeChange={setRowsPerPage}
          />
        </Card>
        <Card className="device-details-card">
          <h3>Device Details</h3>
          {current ? (
            <>
              <div className="network-panel-head">
                <span className="device-selected-title">
                  <DeviceIcon kind={current.kind} />
                  <b>{current.name}</b>
                </span>
                <Badge tone={online(current) ? 'green' : 'gray'}>{current.status || 'unknown'}</Badge>
              </div>
              <Tabs items={['Overview', 'Reported Data']} active={detail} onChange={setDetail} />
              {detail === 'Overview' ? (
                <dl className="task-details">
                  {Object.entries({
                    Name: current.name,
                    Type: current.kind,
                    Node: current.node || 'Not reported',
                    Address: current.address || current.ip || current.addresses?.join(', ') || 'Not reported',
                    CPU: percent(current.cpu),
                    Memory: percent(current.memoryPercent),
                    Cores: current.cores ?? 'Not reported',
                    Status: current.status || 'Unknown',
                  }).map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{String(v)}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <pre className="live-output">{JSON.stringify(current, null, 2)}</pre>
              )}
              <Link
                className="btn primary"
                to={current.path}
                onClick={() => {
                  if (current.kind === 'Docker Host') setDockerHost(current.dockerHostId);
                }}
              >
                <ExternalLink size={13} />
                Manage Device
              </Link>
              <p className="muted small">
                Management opens the device’s provider page. Hardware and addresses appear only when reported.
              </p>
            </>
          ) : (
            <p className="muted">No device selected.</p>
          )}
        </Card>
      </div>
      <div className="device-summary">
        <Card>
          <h3>Reported Device Types</h3>
          <DeviceRing
            total={rows.length}
            items={types.map((t, i) => ({
              name: t,
              count: rows.filter(r => r.kind === t).length,
              color: ['#3985ff', '#1dd59c', '#ffac32', '#a855f7'][i % 4],
            }))}
            choose={name => {
              setType(type === name ? 'all' : name);
              setPage(0);
            }}
          />
        </Card>
        <Card>
          <h3>Reported Device Status</h3>
          <DeviceRing
            total={rows.length}
            items={[
              { name: 'Online', count: rows.filter(online).length, color: '#1dd59c' },
              { name: 'Offline / Unknown', count: rows.filter(r => !online(r)).length, color: '#ff5575' },
            ]}
            choose={name => {
              setStatus(name === 'Online' ? 'online' : 'other');
              setPage(0);
            }}
          />
        </Card>
        <Card>
          <h3>Top Devices by Resource Usage</h3>
          <Tabs
            items={['CPU', 'Memory']}
            active={metric === 'cpu' ? 'CPU' : 'Memory'}
            onChange={value => setMetric(value === 'CPU' ? 'cpu' : 'memoryPercent')}
          />
          {top.map(r => (
            <div className="device-resource" key={r.id}>
              <span>{r.name}</span>
              <div className="progress">
                <div
                  style={{
                    width: `${Math.min(100, Math.max(0, r[metric]))}%`,
                    background: metric === 'cpu' ? '#3985ff' : '#a855f7',
                  }}
                />
              </div>
              <b>{percent(r[metric])}</b>
            </div>
          ))}
          {!top.length && <p className="muted small">No measurements reported.</p>}
        </Card>
      </div>
      <small className="muted">
        Last measurement: {data?.sampledAt ? new Date(data.sampledAt).toLocaleString() : 'Pending'}. This inventory does
        not scan unmanaged LAN devices.
      </small>
    </section>
  );
}

function DeviceIcon({ kind }: { kind: string }) {
  const Icon = kind === 'Proxmox Node' || kind === 'Docker Host' ? Server : kind === 'Container' ? Container : Monitor;
  return <Icon size={17} />;
}
function DeviceRing({
  total,
  items,
  choose,
}: {
  total: number;
  items: { name: string; count: number; color: string }[];
  choose: (name: string) => void;
}) {
  let offset = 0;
  const stops = items
    .map(item => {
      const start = offset;
      offset += total ? (item.count / total) * 100 : 0;
      return `${item.color} ${start}% ${offset}%`;
    })
    .join(',');
  return (
    <div className="device-ring-summary">
      <div className="device-ring" style={{ background: total ? `conic-gradient(${stops})` : '#294158' }}>
        <strong>
          {total}
          <small>Reported devices</small>
        </strong>
      </div>
      <div className="device-ring-legend">
        {items.map(item => (
          <button key={item.name} onClick={() => choose(item.name)}>
            <i style={{ background: item.color }} />
            <span>{item.name}</span>
            <b>
              {item.count} ({total ? Math.round((item.count / total) * 100) : 0}%)
            </b>
          </button>
        ))}
      </div>
    </div>
  );
}
