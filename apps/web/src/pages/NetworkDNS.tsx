import { PageFilter } from '../components/WorkspaceSearch';
import { confirmChoice } from '../confirm-choice';
import { isActionCancelled } from '../action-cancellation';
import { canAccessPage } from '../permissions';
import RefreshButton from '../components/RefreshButton';
import ReportLoading from '../components/ReportLoading';
import PageIcon from '../components/PageIcon';
import { InspectableRow, TableAction, SelectionBody } from '../components/TableActions';
import { dnsConfig, sameDnsConfig } from '../dns-config';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Globe, Server, RefreshCw, Eye, Pencil, Search, FileText, Shield, Activity } from 'lucide-react';
import { useApi } from '../hooks';
import { api, confirmedApi } from '../api';
import { Card, Stat, Modal, usePopupSuccess } from '../components/UI';
export default function NetworkDNS({ navigation }: { navigation?: import('react').ReactNode }) {
  const live = useApi<any>('/network/dns', null),
    session = useApi<any>('/auth/me', null);
  const [search, setSearch] = useState(''),
    [selected, setSelected] = useState(''),
    [edit, setEdit] = useState<any>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [editRevision, setEditRevision] = useState(0);
  const [success, setSuccess] = usePopupSuccess(!!edit);
  const rows = live.data?.resolvers || [],
    filtered = rows.filter((r: any) => JSON.stringify(r).toLowerCase().includes(search.toLowerCase())),
    current = filtered.find((r: any) => r.node === selected) || filtered[0],
    admin = ['admin', 'owner'].includes(session.data?.user?.role);
  const latest = rows.find((r: any) => r.node === edit?.node),
    stale = !!edit && !!live.data && (!latest || !sameDnsConfig(edit, latest));
  const reload = async () => {
    if (!edit || busy || !(await confirmChoice('Reload DNS configuration and discard unsaved edits?'))) return;
    setBusy(true);
    setError('');
    try {
      const result = await api('/network/dns'),
        latest = result.resolvers.find((r: any) => r.node === edit.node);
      if (!latest) throw Error('DNS configuration is unavailable for this node.');
      live.setData(result);
      setEdit(latest);
      setEditRevision(v => v + 1);
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const searchDomains = (r: any): string[] =>
    typeof r.search === 'string' ? r.search.trim().split(/\s+/).filter(Boolean) : [];
  const nodeCount = (count: number) => (count === 1 ? '1 node' : `${count} nodes`);
  const resolversKnown = !!live.data && !live.error && (rows.length > 0 || !live.data.errors?.length);
  const servers = rows.flatMap((r: any) => [r.dns1, r.dns2, r.dns3].filter(Boolean)),
    domains = Array.from(new Set<string>(rows.flatMap(searchDomains)));
  const save = async (e: any) => {
    e.preventDefault();
    if (busy || stale || live.error) {
      setError('DNS configuration is stale or unavailable. Reload before saving.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await confirmedApi(`/network/dns/${encodeURIComponent(edit.node)}`, {
        method: 'PUT',
        body: JSON.stringify({ ...Object.fromEntries(new FormData(e.currentTarget)), expectedConfig: dnsConfig(edit) }),
      });
      setMessage('Node DNS configuration updated.');
      setSuccess('DNS configuration saved successfully.');
      await live.refresh();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="network-dns">
      <div className="network-panel-head">
        <div>
          <h2>
            <PageIcon name="network" className="page-title-icon" />
            DNS
          </h2>
          <p className="muted small">Manage resolver configuration reported by your connected Proxmox nodes.</p>
        </div>
        <div className="header-actions">
          <RefreshButton
            className="btn secondary"
            aria-busy={live.loading || busy}
            disabled={live.loading || busy}
            onClick={() => live.refresh()}
          >
            <RefreshCw size={15} /> Refresh
          </RefreshButton>
          {canAccessPage('/audit', session.data?.user?.role) && (
            <Link className="btn secondary" to="/audit">
              <FileText size={14} />
              View Configuration Logs
            </Link>
          )}
          {admin && (
            <button
              className="btn primary"
              disabled={!current}
              onClick={() => {
                setError('');
                setEdit(current);
              }}
            >
              <Pencil size={14} />
              Configure DNS
            </button>
          )}
        </div>
      </div>
      <div className="network-stats metric-grid">
        <Stat
          reading={live}
          label={live.data?.errors?.length ? 'Reported Nodes' : 'Reporting Nodes'}
          value={resolversKnown ? rows.length : 'Unknown'}
          icon={<Server />}
        />
        <Stat
          reading={live}
          label="Resolver Addresses"
          value={resolversKnown ? new Set(servers).size : 'Unknown'}
          icon={<Globe />}
        />
        <Stat
          reading={live}
          label="Search Domains"
          value={resolversKnown ? domains.length : 'Unknown'}
          icon={<Globe />}
        />
      </div>
      <p className="muted small">
        The Proxmox resolver reports configuration only. DNS query statistics and filtering telemetry require a DNS
        provider.
      </p>
      {(error || live.error) && (
        <p className="error" role="alert">
          {error || live.error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {navigation}
      <div className="device-workspace">
        <div>
          <Card>
            <div className="network-panel-head">
              <h3>DNS Resolvers</h3>
              <PageFilter apply={setSearch}>
                <label className="dns-search">
                  <Search size={14} />
                  <input
                    aria-label="Search DNS configuration"
                    placeholder="Search node, domain or address…"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                  />
                </label>
              </PageFilter>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    {['Node', 'Search Domain', 'Primary DNS', 'Secondary DNS', 'Third DNS', 'Actions'].map(t => (
                      <th key={t}>{t}</th>
                    ))}
                  </tr>
                </thead>
                <SelectionBody>
                  {filtered.map((r: any) => (
                    <InspectableRow
                      onInspect={() => setSelected(r.node)}
                      aria-label={`Inspect ${r.name || r.node} on ${r.node}`}
                      key={r.node}
                      className={current?.node === r.node ? 'dns-selected' : ''}
                    >
                      <td>
                        <span className="dns-node">
                          <Server size={14} />
                          <b>{r.node}</b>
                        </span>
                      </td>
                      <td>{r.search || 'Not reported'}</td>
                      <td>{r.dns1 || 'Not configured'}</td>
                      <td>{r.dns2 || 'Not configured'}</td>
                      <td>{r.dns3 || 'Not configured'}</td>
                      <td>
                        <div className="table-actions">
                          <TableAction
                            label={`Inspect ${r.name || r.node} on ${r.node}`}
                            onClick={() => setSelected(r.node)}
                          >
                            <Eye size={16} />
                          </TableAction>
                          {admin && (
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
              <p className="muted">{live.loading ? <ReportLoading /> : 'No matching DNS configuration reported.'}</p>
            )}
          </Card>
          <Card>
            <h3>Search Domains</h3>
            {domains.map(d => (
              <div className="list-row" key={d}>
                <span>{d}</span>
                <b>{nodeCount(rows.filter((r: any) => searchDomains(r).includes(d)).length)}</b>
              </div>
            ))}
            <small className="muted">Resolver search domains are not authoritative DNS zones.</small>
          </Card>
        </div>
        <aside>
          <Card className="dns-settings">
            <h3>DNS Settings</h3>
            {current ? (
              <>
                <dl className="task-details">
                  {Object.entries({
                    Node: current.node,
                    'Search Domain': current.search || 'Not reported',
                    'Primary DNS': current.dns1 || 'Not configured',
                    'Secondary DNS': current.dns2 || 'Not configured',
                    'Third DNS': current.dns3 || 'Not configured',
                  }).map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{String(v)}</dd>
                    </div>
                  ))}
                </dl>
                {admin && (
                  <button
                    className="btn secondary"
                    onClick={() => {
                      setError('');
                      setEdit(current);
                    }}
                  >
                    <Pencil size={13} />
                    Edit Settings
                  </button>
                )}
              </>
            ) : (
              <p className="muted">Select a node.</p>
            )}
          </Card>
          <Card>
            <h3>Zones &amp; Records</h3>
            <p className="muted small">
              The connected Proxmox API manages node resolvers. Authoritative zones, DNS records, filtering and query
              counters require a DNS server connector.
            </p>
            <Link className="btn secondary" to="/settings?tab=Connections">
              Connection Settings
            </Link>
          </Card>
        </aside>
      </div>
      <div className="dns-bottom">
        <Card>
          <h3>Resolver Assignment</h3>
          <div className="dns-ring-summary">
            <div
              className="dns-ring"
              style={{
                background: rows.length
                  ? `conic-gradient(#3985ff ${(rows.filter((r: any) => r.dns1).length / rows.length) * 100}%,#294158 0)`
                  : '#294158',
              }}
            >
              <strong>
                {resolversKnown ? rows.length : 'Unknown'}
                <small>Nodes</small>
              </strong>
            </div>
            <div className="dns-ring-legend">
              <p>
                <i />
                Primary DNS <b>{resolversKnown ? rows.filter((r: any) => r.dns1).length : 'Unknown'}</b>
              </p>
              <p>
                <i />
                Secondary DNS <b>{resolversKnown ? rows.filter((r: any) => r.dns2).length : 'Unknown'}</b>
              </p>
              <p>
                <i />
                Third DNS <b>{resolversKnown ? rows.filter((r: any) => r.dns3).length : 'Unknown'}</b>
              </p>
            </div>
          </div>
        </Card>
        <Card>
          <h3>Resolver Addresses</h3>
          {Array.from(new Set<string>(servers)).map(address => (
            <button
              className="dns-server-count"
              key={address}
              onClick={() => setSearch(search === address ? '' : address)}
            >
              <span>
                <Globe size={13} />
                {address}
              </span>
              <i>
                <b
                  style={{
                    width: `${rows.length ? (rows.filter((r: any) => [r.dns1, r.dns2, r.dns3].includes(address)).length / rows.length) * 100 : 0}%`,
                  }}
                />
              </i>
              <strong>{nodeCount(rows.filter((r: any) => [r.dns1, r.dns2, r.dns3].includes(address)).length)}</strong>
            </button>
          ))}
          {!servers.length && <p className="muted">No resolver addresses reported.</p>}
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
      <small className="muted">
        Last measurement: {live.data?.sampledAt ? new Date(live.data.sampledAt).toLocaleString() : 'Pending'}
      </small>
      <Modal
        success={success}
        open={!!edit}
        title={`Configure DNS · ${edit?.node || ''}`}
        onClose={() => (!busy || !!success) && setEdit(null)}
      >
        {edit && (
          <form key={`${edit.node}:${editRevision}`} className="form-grid" onSubmit={save}>
            {[
              ['search', 'Search domain'],
              ['dns1', 'Primary DNS address'],
              ['dns2', 'Secondary DNS address'],
              ['dns3', 'Third DNS address'],
            ].map(([k, l]) => (
              <label key={k}>
                {l}
                <input name={k} required={k === 'search'} defaultValue={edit[k] || ''} />
              </label>
            ))}
            <p className="muted small">
              Updates the selected node’s resolver settings immediately. Clearing a server field removes that resolver
              address. Clearing all three removes all configured resolvers.
            </p>
            {stale && (
              <p role="alert" className="error">
                DNS configuration changed after this editor opened. Reload before saving.
              </p>
            )}
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <div className="action-row">
              <button type="button" className="btn secondary" aria-busy={busy} disabled={busy} onClick={reload}>
                Reload Configuration
              </button>
              <button className="btn primary" aria-busy={!!busy} disabled={busy || stale || !!live.error}>
                {busy ? 'Saving…' : 'Save DNS Settings'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </section>
  );
}
