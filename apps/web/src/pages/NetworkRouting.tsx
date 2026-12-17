import { PageFilter } from '../components/WorkspaceSearch';
import { isActionCancelled } from '../action-cancellation';
import RefreshButton from '../components/RefreshButton';
import ReportLoading from '../components/ReportLoading';
import PageIcon from '../components/PageIcon';
import { InspectableRow, TableAction, SelectionBody } from '../components/TableActions';
import { nodeNetworkUrl } from '../network-navigation';
import { networkConfig } from '../network-config';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Route, Globe, Layers, RefreshCw, Eye, Pencil, Search, Settings, Network, FileText } from 'lucide-react';
import { useApi, useResourceRefresh } from '../hooks';
import { confirmedApi } from '../api';
import { Card, Stat, Badge, Modal, usePopupSuccess } from '../components/UI';
export default function NetworkRouting({
  navigation,
  onMap,
}: {
  navigation?: import('react').ReactNode;
  onMap: () => void;
}) {
  const cluster = useApi<any>('/proxmox', null);
  const reports = useResourceRefresh(['/proxmox/network', '/proxmox']);
  const live = useApi<any>('/proxmox/network', null),
    session = useApi<any>('/auth/me', null);
  const [search, setSearch] = useState(''),
    [family, setFamily] = useState('all'),
    [node, setNode] = useState('all'),
    [selected, setSelected] = useState(''),
    [edit, setEdit] = useState<any>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [reviewNode, setReviewNode] = useState('');
  const [success, setSuccess] = usePopupSuccess(!!edit);
  const interfaces = live.data?.interfaces || [],
    nodes = live.data?.nodes || [],
    admin = ['owner', 'admin'].includes(session.data?.user?.role);
  const rows = interfaces.flatMap((r: any) =>
    [
      ['IPv4', 'gateway', '0.0.0.0/0'],
      ['IPv6', 'gateway6', '::/0'],
    ]
      .filter(([, key]) => r[key])
      .map(([family, key, destination]) => ({
        id: `${r.id}:${key}`,
        name: r.name,
        node: r.node,
        family,
        key,
        destination,
        gateway: r[key],
        status: r.status,
        source: r,
      })),
  );
  const missingNodes = new Set<string>(live.data?.coverage?.missingNodes || []);
  const routesKnown =
    !!live.data &&
    !live.error &&
    (interfaces.length > 0 || live.data.coverage?.readNodes?.length > 0 || !live.data.errors?.length);
  const filtered = rows.filter(
    (r: any) =>
      (family === 'all' || r.family === family) &&
      (node === 'all' || r.node === node) &&
      `${r.gateway} ${r.node} ${r.name} ${r.destination}`.toLowerCase().includes(search.toLowerCase()),
  );
  const current = filtered.find((r: any) => r.id === selected) || filtered[0];
  const save = async (e: any) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      await confirmedApi(`/proxmox/network/${encodeURIComponent(edit.node)}/${encodeURIComponent(edit.name)}`, {
        method: 'PUT',
        body: JSON.stringify({
          iface: edit.name,
          type: edit.source.type,
          expectedConfig: networkConfig(edit.source),
          [edit.key]: form.get('gateway'),
        }),
      });
      setReviewNode(edit.node);
      setSuccess('Gateway configuration saved. Review and apply the staged changes in Proxmox.');
      setMessage(
        'Gateway configuration staged. Review pending changes and apply them in the Proxmox node network panel.',
      );
      await live.refresh();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="network-routing">
      <div className="network-panel-head">
        <div>
          <h2>
            <PageIcon name="network" className="page-title-icon" />
            Routing
          </h2>
          <p className="muted small">Default gateways configured on your Proxmox interfaces.</p>
        </div>
        <div className="header-actions">
          <RefreshButton
            className="btn secondary"
            aria-busy={live.loading || busy || reports.refreshing}
            disabled={live.loading || busy || reports.refreshing}
            onClick={reports.refresh}
          >
            <RefreshCw size={15} /> Refresh
          </RefreshButton>
          <button className="btn secondary" onClick={onMap}>
            <Network size={13} />
            View Network Map
          </button>
          <Link className="btn primary" to="/proxmox?tab=Networks">
            Configure Gateway
          </Link>
        </div>
      </div>
      <div className="network-stats metric-grid">
        <Stat
          reading={live}
          label={live.data?.errors?.length ? 'Reported Routes' : 'Configured Routes'}
          value={routesKnown ? rows.length : 'Unknown'}
          icon={<Route />}
        />
        <Stat
          reading={live}
          label="Gateways"
          value={routesKnown ? new Set(rows.map((r: any) => r.gateway)).size : 'Unknown'}
          icon={<Globe />}
        />
        <Stat
          reading={live}
          label="Nodes with Gateways"
          value={routesKnown ? new Set(rows.map((r: any) => r.node)).size : 'Unknown'}
          icon={<Layers />}
        />
        <Stat
          reading={live}
          label="IPv4 Defaults"
          value={routesKnown ? rows.filter((r: any) => r.family === 'IPv4').length : 'Unknown'}
          icon={<Route />}
        />
        <Stat
          reading={live}
          label="IPv6 Defaults"
          value={routesKnown ? rows.filter((r: any) => r.family === 'IPv6').length : 'Unknown'}
          icon={<Route />}
        />
      </div>
      {(error || live.error) && (
        <p className="error" role="alert">
          {error || live.error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {reviewNode && <ReviewApply node={reviewNode} url={cluster.data?.cluster?.url} />}
      {navigation}
      <div className="device-workspace">
        <Card>
          <div className="network-panel-head">
            <h3>Configured Routing Table</h3>
            <PageFilter apply={setSearch}>
              <label className="route-search">
                <Search size={14} />
                <input
                  aria-label="Search routes"
                  placeholder="Search gateway, interface or node…"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
              </label>
            </PageFilter>
          </div>
          <div className="header-actions">
            <select aria-label="Route address family" value={family} onChange={e => setFamily(e.target.value)}>
              <option value="all">All Families</option>
              <option>IPv4</option>
              <option>IPv6</option>
            </select>
            <select aria-label="Route node" value={node} onChange={e => setNode(e.target.value)}>
              <option value="all">All Nodes</option>
              {nodes.map((n: any) => (
                <option key={n.node}>{n.node}</option>
              ))}
            </select>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {['Destination', 'Gateway', 'Interface', 'Node', 'Family', 'Interface State', 'Actions'].map(t => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <SelectionBody>
                {filtered.map((r: any) => (
                  <InspectableRow
                    onInspect={() => setSelected(r.id)}
                    aria-label={`Inspect ${r.name || r.node} on ${r.node}`}
                    key={r.id}
                    className={current?.id === r.id ? 'route-selected' : ''}
                  >
                    <td>
                      <span className="route-destination">
                        <Route size={14} />
                        {r.destination}
                      </span>
                    </td>
                    <td>{r.gateway}</td>
                    <td>{r.name}</td>
                    <td>{r.node}</td>
                    <td>{r.family}</td>
                    <td>
                      <Badge tone={r.status === 'up' ? 'green' : 'gray'}>{r.status}</Badge>
                    </td>
                    <td>
                      <div className="table-actions">
                        <TableAction
                          label={`Inspect ${r.name || r.node} on ${r.node}`}
                          onClick={() => setSelected(r.id)}
                        >
                          <Eye size={16} />
                        </TableAction>
                        {admin && ['bridge', 'bond', 'vlan', 'eth'].includes(r.source.type) && (
                          <TableAction
                            label={`Edit ${r.name || r.node} on ${r.node}`}
                            onClick={() => {
                              setError('');
                              setEdit(r);
                            }}
                          >
                            <Pencil size={16} />
                          </TableAction>
                        )}
                      </div>
                    </td>
                  </InspectableRow>
                ))}
              </SelectionBody>
            </table>
          </div>
          {!filtered.length && (
            <p className="muted">{live.loading ? <ReportLoading /> : 'No matching default gateways reported.'}</p>
          )}
          {routesKnown && (
            <small className="muted">
              {filtered.length} configured routes. Interface state does not establish gateway reachability.
            </small>
          )}
        </Card>
        <aside>
          <Card className="route-detail">
            <h3>Default Gateway</h3>
            {current ? (
              <>
                <dl className="task-details">
                  {Object.entries({
                    Destination: current.destination,
                    Gateway: current.gateway,
                    Interface: current.name,
                    Node: current.node,
                    Family: current.family,
                    Source: 'Proxmox interface configuration',
                    Reachability: 'Not measured',
                    Metric: 'Not reported',
                  }).map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{String(v)}</dd>
                    </div>
                  ))}
                </dl>
                <Link className="btn secondary" to="/proxmox?tab=Networks">
                  <Network size={13} />
                  Manage Interface
                </Link>
                <ReviewApply node={current.node} url={cluster.data?.cluster?.url} />
              </>
            ) : (
              <p className="muted">Select a route for details.</p>
            )}
          </Card>
          <Card>
            <h3>Routing Settings</h3>
            <p className="muted small">
              Kernel forwarding, policy routing, dynamic routes and route metrics are not exposed by this provider
              inventory.
            </p>
            <Link className="btn secondary" to="/settings?tab=Connections">
              Connection Settings
            </Link>
          </Card>
        </aside>
      </div>
      <div className="device-summary">
        <Card>
          <h3>Routes by Family</h3>
          <div className="route-ring-summary">
            <div
              className="route-ring"
              style={{
                background: rows.length
                  ? `conic-gradient(#3985ff ${(rows.filter((r: any) => r.family === 'IPv4').length / rows.length) * 100}%,#a855f7 0)`
                  : '#294158',
              }}
            >
              <strong>
                {routesKnown ? rows.length : 'Unknown'}
                <small>Routes</small>
              </strong>
            </div>
            <div className="route-ring-legend">
              {['IPv4', 'IPv6'].map((f, i) => (
                <button key={f} onClick={() => setFamily(family === f ? 'all' : f)}>
                  <i style={{ background: i ? '#a855f7' : '#3985ff' }} />
                  <span>{f}</span>
                  <b>
                    {routesKnown
                      ? `${rows.filter((r: any) => r.family === f).length} (${rows.length ? Math.round((rows.filter((r: any) => r.family === f).length / rows.length) * 100) : 0}%)`
                      : 'Unknown'}
                  </b>
                </button>
              ))}
            </div>
          </div>
        </Card>
        <Card>
          <h3>Gateways by Node</h3>
          {nodes.map((n: any) => (
            <button className="route-node-count" key={n.node} onClick={() => setNode(node === n.node ? 'all' : n.node)}>
              <span>{n.node}</span>
              <i>
                <b
                  style={{
                    width: `${rows.length ? (rows.filter((r: any) => r.node === n.node).length / rows.length) * 100 : 0}%`,
                  }}
                />
              </i>
              <strong>
                {!routesKnown || missingNodes.has(n.node)
                  ? 'Unknown'
                  : rows.filter((r: any) => r.node === n.node).length}
              </strong>
            </button>
          ))}
        </Card>
        <Card>
          <h3>Route Management</h3>
          <p className="muted small">
            Gateway edits are staged before applying. Manage static and policy routes on the system that owns each
            route.
          </p>
          <Link className="btn secondary" to="/audit">
            <FileText size={13} />
            View Configuration Activity
          </Link>
        </Card>
      </div>
      {!!live.data?.errors?.length && (
        <Card>
          <details>
            <summary>Connection diagnostics</summary>
            {live.data.errors.map((e: string) => (
              <p key={e}>{e}</p>
            ))}
          </details>
        </Card>
      )}
      <Modal
        success={success}
        open={!!edit}
        title="Edit Default Gateway"
        onClose={() => (!busy || !!success) && setEdit(null)}
      >
        {edit && (
          <form className="form-grid" onSubmit={save}>
            <p>
              {edit.node} / {edit.name} · {edit.family}
            </p>
            <label>
              Gateway address
              <input name="gateway" required defaultValue={edit.gateway} />
            </label>
            <p className="muted small">
              Stages the gateway on this interface. Apply only after reviewing the node’s network configuration.
            </p>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <button className="btn primary" aria-busy={busy} disabled={busy}>
              {busy ? 'Saving…' : 'Save Configuration'}
            </button>
          </form>
        )}
      </Modal>
    </section>
  );
}

function ReviewApply({ node, url }: { node: string; url?: string }) {
  const target = nodeNetworkUrl(url, node);
  return (
    <div>
      <p className="muted small">
        Saving stages changes. Review the pending configuration in Proxmox before applying; applying can interrupt
        connectivity.
      </p>
      {target ? (
        <a className="btn secondary" href={target} target="_blank" rel="noreferrer">
          Review &amp; Apply in Proxmox · {node}
        </a>
      ) : (
        <Link className="btn secondary" to="/settings?tab=Connections">
          Configure Proxmox connection URL
        </Link>
      )}
    </div>
  );
}
