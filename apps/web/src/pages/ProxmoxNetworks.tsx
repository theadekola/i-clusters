import { PageFilter } from '../components/WorkspaceSearch';
import { documentation } from '../documentation';
import { Link } from 'react-router-dom';
import { confirmChoice } from '../confirm-choice';
import { isActionCancelled } from '../action-cancellation';
import ProxmoxSectionHeader from '../components/ProxmoxSectionHeader';
import RefreshButton from '../components/RefreshButton';
import DistributionSummary from '../components/DistributionSummary';
import { cardValue } from '../components/ReportLoading';
import ReportLoading from '../components/ReportLoading';
import PageIcon from '../components/PageIcon';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import { networkAddress, networkMetric } from '../network-readings';
import { networkConfig, sameNetworkConfig } from '../network-config';
import { inventoryComplete } from '../proxmox-state';
import { useEffect, useMemo, useState } from 'react';
import {
  Network,
  Layers,
  ArrowDownUp,
  Globe,
  Search,
  RefreshCw,
  Plus,
  ExternalLink,
  Shield,
  Settings,
  Wrench,
  Server,
  ArrowDown,
  ArrowUp,
  Eye,
  Pencil,
  CheckCircle2,
} from 'lucide-react';
import { useApi, useResourceRefresh } from '../hooks';
import { api, confirmedApi } from '../api';
import { Card, Badge, Modal, usePopupSuccess } from '../components/UI';
const bridge = (r: any) => ['bridge', 'OVSBridge'].includes(r.type);
const vlan = (r: any) => r.type === 'vlan';
export default function ProxmoxNetworks({
  navigation,
  role,
  clusterUrl,
  interfaceView = false,
}: {
  navigation?: import('react').ReactNode;
  role?: string;
  clusterUrl?: string;
  interfaceView?: boolean;
}) {
  const reports = useResourceRefresh(['/proxmox/network']);
  const live = useApi<any>('/proxmox/network', null),
    rows = live.data?.interfaces || [],
    nodes = live.data?.nodes || [],
    admin = ['admin', 'owner'].includes(role || '');
  const [search, setSearch] = useState(''),
    [node, setNode] = useState('all'),
    [type, setType] = useState('all'),
    [statusFilter, setStatusFilter] = useState('all'),
    [detailTab, setDetailTab] = useState('Overview'),
    [selectedNode, setSelectedNode] = useState(''),
    [period, setPeriod] = useState('day'),
    [modal, setModal] = useState<'add' | 'edit' | 'details' | 'dns' | 'diagnostics' | 'firewall' | null>(null),
    [current, setCurrent] = useState<any>(null),
    [addType, setAddType] = useState('bridge'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [editRevision, setEditRevision] = useState(0);
  const [success, setSuccess] = usePopupSuccess(!!modal);
  useEffect(() => {
    if (!nodes.some((n: any) => n.node === selectedNode)) setSelectedNode(nodes[0]?.node || '');
  }, [nodes, selectedNode]);
  const latestInterface = rows.find((r: any) => r.id === current?.id);
  const staleEdit =
    modal === 'edit' && !!live.data && (!latestInterface || !sameNetworkConfig(current, latestInterface));
  useEffect(() => {
    if (!current || modal === 'edit' || !live.data || live.loading || live.error) return;
    const latest = rows.find((r: any) => r.id === current.id);
    if (!latest) {
      setCurrent(null);
      setModal(null);
    } else if (latest !== current) setCurrent(latest);
  }, [live.data, live.loading, live.error, current, modal]);
  const reloadEdit = async () => {
    if (!current || busy) return;
    if (!(await confirmChoice('Reload the interface configuration and discard unsaved edits?'))) return;
    setBusy(true);
    setError('');
    try {
      const result = await api('/proxmox/network'),
        latest = result.interfaces.find((r: any) => r.id === current.id);
      live.setData(result);
      if (!latest) throw Error('This interface is no longer reported. Close the editor and refresh.');
      setCurrent(latest);
      setAddType(latest.type);
      setEditRevision(v => v + 1);
      await live.refresh();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const traffic = useApi<any>(
    selectedNode ? `/proxmox/network/${encodeURIComponent(selectedNode)}?timeframe=${period}` : '/auth/me',
    null,
  );
  const trafficPoints = (
    traffic.data?.node === selectedNode && Array.isArray(traffic.data?.history) ? traffic.data.history : []
  )
    .filter((p: any) => Number.isFinite(p.time))
    .map((p: any) => ({
      time: p.time * 1000,
      rx: Number.isFinite(p.netin) && p.netin >= 0 ? p.netin / 125000 : null,
      tx: Number.isFinite(p.netout) && p.netout >= 0 ? p.netout / 125000 : null,
    }));
  const latest = [...trafficPoints].sort((a, b) => a.time - b.time).at(-1);
  const filtered = useMemo(
    () =>
      rows.filter(
        (r: any) =>
          (node === 'all' || r.node === node) &&
          (type === 'all' || r.type === type) &&
          (statusFilter === 'all' || r.status === statusFilter) &&
          `${r.name} ${r.node} ${networkAddress(r)}`.toLowerCase().includes(search.toLowerCase()),
      ),
    [rows, node, type, statusFilter, search],
  );
  useEffect(() => {
    if (!interfaceView || modal === 'edit' || live.loading || live.error) return;
    const visible = filtered.find((r: any) => r.id === current?.id) || filtered[0];
    if (visible?.id !== current?.id) {
      setCurrent(visible || null);
      setDetailTab('Overview');
      if (visible) setSelectedNode(visible.node);
    }
  }, [interfaceView, filtered, current?.id, modal, live.loading, live.error]);
  const inspect = (r: any, edit = false) => {
    setCurrent(r);
    setSelectedNode(r.node);
    setAddType(r.type);
    setError('');
    setModal(edit ? 'edit' : 'details');
  };
  const openNode = (section = 'network') => {
    if (!clusterUrl || !selectedNode) return;
    const url = new URL(clusterUrl);
    url.hash = `v1:0:=node%2F${encodeURIComponent(selectedNode)}:4:=${section}`;
    window.open(url.toString(), '_blank', 'noopener,noreferrer');
  };
  const save = async (e: any) => {
    e.preventDefault();
    if (busy) return;
    if (modal === 'edit' && (staleEdit || live.error)) {
      setError('Interface configuration is stale or unavailable. Reload it before saving.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const values = Object.fromEntries(new FormData(e.currentTarget)),
        editing = modal === 'edit';
      await confirmedApi(
        `/proxmox/network/${encodeURIComponent(String(values.node))}${editing ? `/${encodeURIComponent(current.name)}` : ''}`,
        {
          method: editing ? 'PUT' : 'POST',
          body: JSON.stringify({
            ...values,
            type: addType,
            ...(editing
              ? {
                  expectedConfig: networkConfig(current),
                  clear: Object.keys(values).filter(
                    key =>
                      ['cidr', 'gateway', 'bridge_ports', 'comments'].includes(key) &&
                      String(values[key]).trim() === '' &&
                      !!current[key],
                  ),
                }
              : {}),
          }),
        },
      );
      setMessage('Configuration staged in Proxmox. Review it before applying on the node.');
      setSelectedNode(String(values.node));
      setSuccess('Network configuration saved. Review and apply the staged changes in Proxmox.');
      await live.refresh();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const countsKnown =
    !!live.data &&
    !live.error &&
    (rows.length > 0 || !!live.data.coverage?.readNodes?.length || inventoryComplete(live.data, live.error));
  const bridges = rows.filter(bridge),
    vlans = rows.filter(vlan),
    up = rows.filter((r: any) => r.status === 'up').length;
  return (
    <section className={`vm-manager pve-network ${interfaceView ? 'interface-focused' : ''}`}>
      <ProxmoxSectionHeader
        title={
          <>
            <PageIcon name="network" className="page-title-icon" />
            {interfaceView ? 'Network Interfaces' : 'Networks'}
          </>
        }
        description="Monitor and manage interfaces, bridges and VLANs reported by your cluster."
        actions={
          <>
            <RefreshButton
              className="btn secondary"
              aria-busy={live.loading || reports.refreshing}
              disabled={live.loading || reports.refreshing}
              onClick={reports.refresh}
            >
              <RefreshCw size={14} />
              Refresh
            </RefreshButton>
            {admin && (
              <button
                className="btn primary"
                onClick={() => {
                  setCurrent(null);
                  setAddType('bridge');
                  setError('');
                  setModal('add');
                }}
              >
                <Plus size={14} />
                {interfaceView ? 'Add Interface' : 'Add Network'}
              </button>
            )}
          </>
        }
      />
      {(live.error || error) && (
        <p className="login-error" role="alert">
          {error || live.error}
        </p>
      )}
      {message && (
        <p role="status" className="vm-message">
          {message}
        </p>
      )}
      <div className="network-stats metric-grid">
        <Summary
          reading={live}
          icon={Network}
          title={live.data?.errors?.length && rows.length ? 'Reported Interfaces' : 'Total Interfaces'}
          value={countsKnown ? rows.length : 'Unknown'}
          sub={
            countsKnown ? `${up} active · ${rows.filter((r: any) => r.status === 'down').length} down` : 'Not reported'
          }
        />
        <Summary
          reading={live}
          icon={Layers}
          title={live.data?.errors?.length && rows.length ? 'Reported Bridges' : 'Network Bridges'}
          value={countsKnown ? bridges.length : 'Unknown'}
          sub={countsKnown ? `${bridges.filter((r: any) => r.status === 'up').length} active` : 'Not reported'}
        />
        <Summary
          reading={live}
          icon={Network}
          title={live.data?.errors?.length && rows.length ? 'Reported VLANs' : 'VLAN Networks'}
          value={countsKnown ? vlans.length : 'Unknown'}
          sub={countsKnown ? `${vlans.filter((r: any) => r.status === 'up').length} active` : 'Not reported'}
        />
        <Summary
          reading={traffic}
          icon={ArrowDownUp}
          title="Network Traffic"
          value={
            latest?.rx != null && latest?.tx != null
              ? `${(latest.rx + latest.tx).toFixed(2)} Mbps`
              : traffic.loading
                ? 'Loading...'
                : 'Unavailable'
          }
          sub={`${selectedNode || 'Select a node'} / RX ${latest?.rx?.toFixed(2) ?? '--'} / TX ${latest?.tx?.toFixed(2) ?? '--'} Mbps`}
        />
        <Summary
          reading={live}
          icon={Globe}
          title="External Connectivity"
          value="Unknown"
          sub="Proxmox does not report Internet reachability"
        />
      </div>
      {navigation}
      {(live.data?.telemetry || [])
        .filter((t: any) => t.status !== 'ok' && (node === 'all' || t.node === node))
        .map((t: any) => (
          <p className="muted" key={t.node}>
            {t.node}: {t.message}
          </p>
        ))}
      {(live.data?.telemetry || []).some((t: any) => ['unpaired', 'update-required'].includes(t.status)) && (
        <a className="muted" href={documentation.networkTelemetry} rel="noreferrer">
          Connector setup and update instructions
        </a>
      )}
      <div className={interfaceView ? 'network-workspace' : 'network-workspace network-interfaces-only'}>
        <Card className="vm-list-card">
          <div className="widget-title">
            <h3>Network Interfaces</h3>
          </div>
          <div className="vm-filters">
            <PageFilter apply={setSearch}>
              <label className="vm-search">
                <Search size={14} />
                <input
                  aria-label="Search interfaces"
                  placeholder="Search interfaces…"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
              </label>
            </PageFilter>
            <select
              aria-label="Network node"
              value={node}
              onChange={e => {
                setNode(e.target.value);
                if (e.target.value !== 'all') setSelectedNode(e.target.value);
              }}
            >
              <option value="all">All Nodes</option>
              {nodes.map((n: any) => (
                <option key={n.node}>{n.node}</option>
              ))}
            </select>
            <select aria-label="Interface type" value={type} onChange={e => setType(e.target.value)}>
              <option value="all">All Types</option>
              {Array.from(new Set(rows.map((r: any) => r.type))).map((t: any) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <select aria-label="Interface status" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
              <option value="all">All Status</option>
              <option value="up">Up</option>
              <option value="down">Down</option>
              <option value="unknown">Unknown</option>
            </select>
          </div>
          <div className="table-wrap">
            <table className="network-table">
              <thead>
                <tr>
                  {['Name', 'Node', 'Type', 'Status', 'IP Address', 'Speed', 'RX', 'TX', 'Actions'].map(k => (
                    <th key={k}>{k}</th>
                  ))}
                </tr>
              </thead>
              <SelectionBody>
                {filtered.map((r: any) => (
                  <InspectableRow
                    key={r.id}
                    className={current?.id === r.id ? 'selected' : ''}
                    aria-label={`Inspect ${r.name} on ${r.node}`}
                    onInspect={() =>
                      interfaceView ? (setCurrent(r), setSelectedNode(r.node), setDetailTab('Overview')) : inspect(r)
                    }
                  >
                    <td>
                      <span className={`pve-net-name ${bridge(r) ? 'bridge' : vlan(r) ? 'vlan' : 'physical'}`}>
                        <Network size={16} />
                        <b>{r.name}</b>
                      </span>
                    </td>
                    <td>{r.node}</td>
                    <td>{r.type}</td>
                    <td>
                      <Badge tone={r.status === 'up' ? 'green' : r.status === 'down' ? 'red' : 'gray'}>
                        {r.status}
                      </Badge>
                    </td>
                    <td
                      title={`Configured: ${(r.configuredAddresses || []).join(', ') || 'None'}; Live: ${r.liveAddressesReported ? (r.liveAddresses || []).join(', ') || 'None' : r.telemetryMessage || 'Unavailable'}`}
                    >
                      {networkAddress(r)}
                    </td>
                    {(['speed', 'rxMbps', 'txMbps'] as const).map(field => (
                      <td
                        key={field}
                        title={
                          r[field === 'speed' ? 'speedReason' : field === 'rxMbps' ? 'rxReason' : 'txReason'] ||
                          `Read at ${r.networkSampledAt || 'unknown time'}`
                        }
                      >
                        {networkMetric(r, field)}
                      </td>
                    ))}
                    <td>
                      <div className="table-actions">
                        <button
                          title={`Inspect ${r.name} on ${r.node}`}
                          className="btn ghost table-action"
                          aria-label={`View ${r.name} on ${r.node}`}
                          onClick={event => {
                            event.stopPropagation();
                            interfaceView
                              ? (setCurrent(r), setSelectedNode(r.node), setDetailTab('Overview'))
                              : inspect(r);
                          }}
                        >
                          <Eye size={13} />
                        </button>
                        {admin && ['bridge', 'bond', 'vlan', 'eth'].includes(r.type) && (
                          <button
                            title={`Edit ${r.name} on ${r.node}`}
                            className="btn ghost table-action"
                            aria-label={`Edit ${r.name} on ${r.node}`}
                            onClick={event => {
                              event.stopPropagation();
                              inspect(r, true);
                            }}
                          >
                            <Pencil size={13} />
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
            <p className="vm-empty">{live.loading ? <ReportLoading /> : 'No interfaces match these filters.'}</p>
          )}
          {!!live.data?.errors?.length && (
            <details>
              <summary>{live.data.errors.length} node inventories unavailable</summary>
              {live.data.errors.map((e: string) => (
                <p key={e}>{e}</p>
              ))}
            </details>
          )}
        </Card>
        {interfaceView ? (
          <Card className="interface-detail">
            <h3>Interface Details</h3>
            {current ? (
              <>
                <div className="widget-title">
                  <b>
                    {current.name} · {current.node}
                  </b>
                  <Badge tone={current.status === 'up' ? 'green' : current.status === 'down' ? 'red' : 'gray'}>
                    {current.status}
                  </Badge>
                </div>
                <div className="tabs">
                  {['Overview', 'Statistics', 'Configuration'].map(t => (
                    <button key={t} className={detailTab === t ? 'tab active' : 'tab'} onClick={() => setDetailTab(t)}>
                      {t}
                    </button>
                  ))}
                </div>
                {detailTab === 'Statistics' ? (
                  <>
                    <div className="vm-kv">
                      {(['speed', 'rxMbps', 'txMbps'] as const).map(field => (
                        <p key={field}>
                          <span>
                            {field === 'speed' ? 'Link speed' : field === 'rxMbps' ? 'Interface RX' : 'Interface TX'}
                          </span>
                          <b>{networkMetric(current, field)}</b>
                        </p>
                      ))}
                    </div>
                    <p className="muted small">
                      {current.telemetryMessage || 'Interface rates use consecutive connector samples.'}
                    </p>
                    <Link
                      className="btn secondary"
                      to={'/monitoring?' + new URLSearchParams({ tab: 'Network Traffic', node: selectedNode || '' })}
                    >
                      View traffic history
                    </Link>
                  </>
                ) : (
                  <div className="vm-kv">
                    {(detailTab === 'Configuration'
                      ? Object.entries(current)
                      : Object.entries({
                          Name: current.name,
                          Node: current.node,
                          Type: current.type,
                          Address: networkAddress(current),
                          'Link speed': networkMetric(current, 'speed'),
                          'Interface RX': networkMetric(current, 'rxMbps'),
                          'Interface TX': networkMetric(current, 'txMbps'),
                          'Last interface sample': current.networkSampledAt || 'Unavailable',
                          'Reading details':
                            current.telemetryMessage ||
                            current.speedReason ||
                            current.rxReason ||
                            current.txReason ||
                            'Read-only connector sample',
                          MTU: current.mtu ?? 'Unknown',
                          Status: current.status,
                          Gateway: current.gateway || 'Not assigned',
                          Members:
                            current.bridge_ports || current.slaves || current['vlan-raw-device'] || 'Not reported',
                        })
                    ).map(([k, v]) => (
                      <p key={k}>
                        <span>{k}</span>
                        <b>{typeof v === 'object' ? JSON.stringify(v) : String(v)}</b>
                      </p>
                    ))}
                  </div>
                )}
                {detailTab === 'Overview' && (
                  <div className="interface-node-traffic">
                    <Link
                      className="btn secondary"
                      to={'/monitoring?' + new URLSearchParams({ tab: 'Network Traffic', node: selectedNode || '' })}
                    >
                      View traffic history
                    </Link>
                  </div>
                )}
                {admin && ['bridge', 'bond', 'vlan', 'eth'].includes(current.type) && (
                  <button className="btn secondary" onClick={() => inspect(current, true)}>
                    Edit Configuration
                  </button>
                )}
              </>
            ) : (
              <p className="muted">Select View on an interface to inspect its details.</p>
            )}
          </Card>
        ) : null}
      </div>
      <div className="network-lower">
        {interfaceView && (
          <Card className="interface-types">
            <h3>Interface Types</h3>
            <DistributionSummary
              items={Array.from(new Set<string>(rows.map((r: any) => r.type))).map((t, i) => ({
                id: t,
                name: t,
                value: rows.filter((r: any) => r.type === t).length,
                color: ['#3985ff', '#1dd59c', '#a855f7', '#ffac32'][i % 4],
                onClick: () => setType(type === t ? 'all' : t),
              }))}
              total={countsKnown ? String(rows.length) : 'Unknown'}
              label="Interfaces"
            />
          </Card>
        )}
        <NetworkTable
          title={live.data?.errors?.length && rows.length ? 'Reported Bridges' : 'Network Bridges'}
          rows={filtered.filter(bridge)}
          columns={['name', 'node', 'bridge_ports', 'bridge_vlan_aware']}
          inspect={inspect}
        />
        <NetworkTable
          title={live.data?.errors?.length && rows.length ? 'Reported VLANs' : 'VLAN Networks'}
          rows={filtered.filter(vlan)}
          columns={['name', 'node', 'vlan-id', 'vlan-raw-device', 'address']}
          inspect={inspect}
        />
        {!interfaceView && (
          <Link
            className="btn secondary"
            to={'/monitoring?' + new URLSearchParams({ tab: 'Network Traffic', node: selectedNode || '' })}
          >
            View traffic history
          </Link>
        )}
      </div>
      <Modal
        success={success}
        open={!!modal}
        title={
          modal === 'add'
            ? 'Add Network'
            : modal === 'edit'
              ? 'Edit Network'
              : modal === 'details'
                ? `${current?.name} · ${current?.node}`
                : modal === 'dns'
                  ? 'DNS & Routing'
                  : modal === 'firewall'
                    ? 'Proxmox Firewall'
                    : 'Network Diagnostics'
        }
        onClose={() => (!busy || !!success) && setModal(null)}
      >
        {modal === 'add' || modal === 'edit' ? (
          <form
            key={modal === 'edit' ? current?.id + JSON.stringify(networkConfig(current)) + editRevision : 'add'}
            className="form-grid vm-form"
            onSubmit={save}
          >
            <label>
              Node
              <select name="node" defaultValue={current?.node || selectedNode} disabled={modal === 'edit'}>
                {nodes.map((n: any) => (
                  <option key={n.node}>{n.node}</option>
                ))}
              </select>
              {modal === 'edit' && <input name="node" type="hidden" value={current.node} />}
            </label>
            <label>
              Type
              <select value={addType} disabled={modal === 'edit'} onChange={e => setAddType(e.target.value)}>
                <option value="bridge">Linux Bridge</option>
                <option value="vlan">VLAN</option>
                <option value="bond">Linux Bond</option>
                {modal === 'edit' && addType === 'eth' && <option value="eth">Physical</option>}
              </select>
            </label>
            <label>
              Interface name
              <input
                name="iface"
                defaultValue={current?.name}
                readOnly={modal === 'edit'}
                required
                pattern="[A-Za-z][A-Za-z0-9_.:-]{0,14}"
                placeholder={addType === 'bridge' ? 'vmbr1' : addType === 'bond' ? 'bond0' : 'vmbr0.20'}
              />
            </label>
            <label>
              IPv4 CIDR (optional)
              <input name="cidr" defaultValue={current?.cidr || ''} placeholder="192.168.20.10/24" />
            </label>
            <label>
              Gateway (optional)
              <input name="gateway" defaultValue={current?.gateway} />
            </label>
            <label>
              MTU (optional)
              <input name="mtu" type="number" min="1280" max="65520" defaultValue={current?.mtu} />
            </label>
            {addType === 'bridge' && (
              <>
                <label>
                  Bridge ports
                  <input name="bridge_ports" defaultValue={current?.bridge_ports} placeholder="eno1" />
                </label>
                <label>
                  VLAN aware
                  <select name="bridge_vlan_aware" defaultValue={Number(current?.bridge_vlan_aware) === 1 ? '1' : '0'}>
                    <option value="0">No</option>
                    <option value="1">Yes</option>
                  </select>
                </label>
              </>
            )}
            {addType === 'bond' && (
              <>
                <label>
                  Member interfaces
                  <input name="slaves" defaultValue={current?.slaves} required />
                </label>
                <label>
                  Bond mode
                  <select name="bond_mode" defaultValue={current?.bond_mode || 'active-backup'}>
                    {[
                      'active-backup',
                      '802.3ad',
                      'balance-rr',
                      'balance-xor',
                      'broadcast',
                      'balance-tlb',
                      'balance-alb',
                    ].map(m => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                </label>
              </>
            )}
            {addType === 'vlan' && (
              <>
                <label>
                  Parent device
                  <input name="vlan-raw-device" defaultValue={current?.['vlan-raw-device']} required />
                </label>
                <label>
                  VLAN ID
                  <input name="vlan-id" type="number" min="1" max="4094" defaultValue={current?.['vlan-id']} required />
                </label>
              </>
            )}
            <label>
              Autostart
              <select
                name="autostart"
                defaultValue={current?.autostart != null && Number(current.autostart) === 0 ? '0' : '1'}
              >
                <option value="1">Yes</option>
                <option value="0">No</option>
              </select>
            </label>
            <label>
              Comment
              <input name="comments" defaultValue={current?.comments} />
            </label>
            <p className="muted cluster-wide">
              Saves staged configuration. Review and apply pending changes in the Proxmox node interface. Clearing an
              existing address, gateway, bridge ports or comment removes that setting. Other blank optional fields
              preserve existing settings.
            </p>
            {staleEdit && (
              <p className="login-error cluster-wide" role="alert">
                This interface changed after the editor opened. Reload its configuration before saving.
              </p>
            )}
            {error && (
              <p className="login-error cluster-wide" role="alert">
                {error}
              </p>
            )}
            {modal === 'edit' && (
              <button
                type="button"
                className="btn secondary cluster-wide"
                aria-busy={busy}
                disabled={busy}
                onClick={reloadEdit}
              >
                Reload Configuration
              </button>
            )}
            <div className="modal-actions">
              <button
                className="btn secondary"
                type="button"
                aria-busy={busy}
                disabled={busy}
                onClick={() => setModal(null)}
              >
                Cancel
              </button>
              <button
                className="btn primary"
                aria-busy={!!busy}
                disabled={busy || (modal === 'edit' && (staleEdit || !!live.error))}
              >
                {busy ? 'Saving…' : 'Save Configuration'}
              </button>
            </div>
          </form>
        ) : modal === 'details' ? (
          <div className="pve-interface-modal">
            <div className="pve-interface-modal-head">
              <Network size={30} />
              <span>
                <b>{current?.name}</b>
                <small>
                  {current?.node} / {current?.type}
                </small>
              </span>
              <Badge tone={current?.status === 'up' ? 'green' : current?.status === 'down' ? 'red' : 'gray'}>
                {current?.status}
              </Badge>
            </div>
            <div className="pve-interface-facts">
              {[
                ['IP Address', networkAddress(current)],
                ['Link Speed', networkMetric(current, 'speed')],
                ['Interface RX', networkMetric(current, 'rxMbps')],
                ['Interface TX', networkMetric(current, 'txMbps')],
                [
                  'Reading details',
                  current?.telemetryMessage ||
                    current?.speedReason ||
                    current?.rxReason ||
                    current?.txReason ||
                    'Live connector sample',
                ],
                ['MTU', current?.mtu ?? 'Not reported'],
                [
                  'Members / Parent',
                  current?.bridge_ports || current?.slaves || current?.['vlan-raw-device'] || 'Not reported',
                ],
              ].map(([label, value]) => (
                <div key={label}>
                  <small>{label}</small>
                  <b>{value}</b>
                </div>
              ))}
            </div>
            <details>
              <summary>Reported configuration</summary>
              <div className="vm-kv">
                {Object.entries(current || {}).map(([key, value]) => (
                  <p key={key}>
                    <span>{key}</span>
                    <b>{typeof value === 'object' ? JSON.stringify(value) : String(value)}</b>
                  </p>
                ))}
              </div>
            </details>
            {admin && ['bridge', 'bond', 'vlan', 'eth'].includes(current?.type) && (
              <button className="btn primary" onClick={() => inspect(current, true)}>
                <Pencil size={14} /> Edit Configuration
              </button>
            )}
          </div>
        ) : modal === 'firewall' ? (
          <div className="vm-tab-content">
            <p>Manage the node’s firewall rules through its authenticated Proxmox interface.</p>
            <select aria-label="Firewall node" value={selectedNode} onChange={e => setSelectedNode(e.target.value)}>
              {nodes.map((n: any) => (
                <option key={n.node}>{n.node}</option>
              ))}
            </select>
            <button
              className="btn primary"
              disabled={!clusterUrl || !selectedNode}
              onClick={() => openNode('firewall')}
            >
              <ExternalLink size={14} />
              Open Firewall
            </button>
          </div>
        ) : (
          <NodeInspection
            node={selectedNode}
            nodes={nodes}
            setNode={setSelectedNode}
            rows={rows}
            diagnostics={modal === 'diagnostics'}
          />
        )}
      </Modal>
    </section>
  );
}
function Summary({
  icon: Icon,
  title,
  value,
  sub,
  reading,
}: {
  icon: any;
  title: string;
  value: any;
  sub: string;
  reading: any;
}) {
  return (
    <div className="vm-stat">
      <Icon size={23} />
      <div>
        <small>{title}</small>
        <strong>{cardValue(value, reading)}</strong>
        <span>{sub}</span>
      </div>
    </div>
  );
}
function NetworkTable({
  title,
  rows,
  columns,
  inspect,
}: {
  title: string;
  rows: any[];
  columns: string[];
  inspect: (r: any) => void;
}) {
  const labels: Record<string, string> = {
    name: 'Name',
    node: 'Node',
    bridge_ports: 'Ports',
    bridge_vlan_aware: 'VLAN Aware',
    'vlan-id': 'VLAN ID',
    'vlan-raw-device': 'Parent',
    address: 'IP address / CIDR',
  };
  return (
    <Card className="pve-network-subtable">
      <h3>{title}</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {columns.map(c => (
                <th key={c}>{labels[c] || c}</th>
              ))}
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.id} onClick={() => inspect(r)}>
                {columns.map(c => (
                  <td key={c}>
                    {c === 'name' ? (
                      <span className="pve-net-name">
                        <Network size={14} />
                        {r[c]}
                      </span>
                    ) : c === 'bridge_vlan_aware' ? (
                      r[c] == null ? (
                        'Unknown'
                      ) : Number(r[c]) === 1 ? (
                        'Yes'
                      ) : (
                        'No'
                      )
                    ) : (
                      (r[c] ?? 'Not reported')
                    )}
                  </td>
                ))}
                <td>
                  <Badge tone={r.status === 'up' ? 'green' : r.status === 'down' ? 'red' : 'gray'}>
                    {r.status || 'unknown'}
                  </Badge>
                </td>
                <td>
                  <button
                    className="icon-btn"
                    aria-label={`Inspect ${r.name} on ${r.node}`}
                    onClick={event => {
                      event.stopPropagation();
                      inspect(r);
                    }}
                  >
                    <Eye size={13} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && <p className="muted">None reported for these filters.</p>}
    </Card>
  );
}

function NodeInspection({ node, nodes, setNode, rows, diagnostics }: any) {
  return node ? (
    <NodeReading key={node} node={node} nodes={nodes} setNode={setNode} rows={rows} diagnostics={diagnostics} />
  ) : (
    <p>No connected node reported.</p>
  );
}
function NodeReading({ node, nodes, setNode, rows, diagnostics }: any) {
  const details = useApi<any>(`/proxmox/network/${encodeURIComponent(node)}`, null);
  return (
    <div className="network-inspection">
      <select aria-label="Inspection node" value={node} onChange={e => setNode(e.target.value)}>
        {nodes.map((n: any) => (
          <option key={n.node}>{n.node}</option>
        ))}
      </select>
      <RefreshButton indicator className="btn secondary" onClick={details.refresh}>
        Refresh Readings
      </RefreshButton>
      {diagnostics ? (
        <>
          <p>
            Checks Proxmox API readings for this node. Ping and traceroute inside the node are not available through
            this API.
          </p>
          <p>DNS response: {details.data?.dns ? 'Received' : 'Unavailable'}</p>
          <p>History response: {details.data?.history ? 'Received' : 'Unavailable'}</p>
        </>
      ) : (
        <>
          <h4>DNS</h4>
          <div className="vm-kv">
            {Object.entries(details.data?.dns || {}).map(([key, value]) => (
              <p key={key}>
                <span>{key}</span>
                <b>{String(value)}</b>
              </p>
            ))}
          </div>
          <h4>Configured Gateways</h4>
          {rows
            .filter((r: any) => r.node === node && (r.gateway || r.gateway6))
            .map((r: any) => (
              <p key={r.id}>
                {r.name}: {[r.gateway, r.gateway6].filter(Boolean).join(', ')}
              </p>
            ))}
        </>
      )}
      {details.error && <p className="login-error">{details.error}</p>}
      {details.data?.errors?.map((e: string) => (
        <p key={e} className="login-error">
          {e}
        </p>
      ))}
    </div>
  );
}
