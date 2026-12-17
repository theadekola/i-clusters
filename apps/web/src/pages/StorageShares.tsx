import { PageFilter } from '../components/WorkspaceSearch';
import { tabKeys } from '../components/UI';
import { isActionCancelled } from '../action-cancellation';
import RefreshButton from '../components/RefreshButton';
import { cardValue } from '../components/ReportLoading';
import DistributionSummary from '../components/DistributionSummary';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import ReportLoading from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import { storageTabs } from '../storage-navigation';
import PageIcon from '../components/PageIcon';
import { useEffect, useState } from 'react';
import { storageTargetKey, useStorageDialog } from '../storage-dialog';
import { Link } from 'react-router-dom';
import {
  Folder,
  Users,
  Network,
  Shield,
  RefreshCw,
  Plus,
  Search,
  Eye,
  Pencil,
  Trash2,
  FileText,
  CheckCircle,
} from 'lucide-react';
import { useApi } from '../hooks';
import { api, confirmedApi } from '../api';
import { Card, Badge, Modal } from '../components/UI';
const bytes = (v: any) =>
  v == null
    ? 'Not reported'
    : v >= 1024 ** 3
      ? `${(v / 1024 ** 3).toFixed(1)} GiB`
      : v >= 1024 ** 2
        ? `${(v / 1024 ** 2).toFixed(1)} MiB`
        : v >= 1024
          ? `${(v / 1024).toFixed(1)} KiB`
          : `${v} B`;
export default function StorageShares({ onTab }: { onTab: (t: string) => void }) {
  const [refreshFailure, setRefreshFailure] = useState('');
  const [inspectionKey, setInspectionKey] = useState('');
  const [mountNodes, setMountNodes] = useState<string[]>([]);
  const [rowsPerPage, setRowsPerPage] = useState(8);
  const live = useApi<any>('/storage/shares', null),
    session = useApi<any>('/auth/me', null),
    d = live.data,
    rows = d?.resources || [],
    admin = ['owner', 'admin'].includes(session.data?.user?.role);
  const [search, setSearch] = useState(''),
    [type, setType] = useState('all'),
    [selected, setSelected] = useState(''),
    [page, setPage] = useState(0),
    [protocol, setProtocol] = useState('smb'),
    [working, setBusy] = useState(false),
    [message, setMessage] = useState('');
  const filtered = rows.filter(
      (r: any) =>
        (type === 'all' || r.protocol === type) &&
        `${r.name} ${r.path} ${r.provider} ${r.server || ''}`.toLowerCase().includes(search.toLowerCase()),
    ),
    pages = Math.max(1, Math.ceil(filtered.length / rowsPerPage)),
    active = Math.min(page, pages - 1),
    shown = filtered.slice(active * rowsPerPage, active * rowsPerPage + rowsPerPage),
    current = filtered.find((r: any) => r.id === selected) || filtered[0],
    managed = current?.provider === 'truenas';
  const dialog = useStorageDialog(current, setMessage),
    { modal, target, extra, error, setError } = dialog,
    busy = working || dialog.reading;
  const inspecting = !!inspectionKey && inspectionKey === storageTargetKey(current);
  const inspect = (row: any) => {
    dialog.close();
    setSelected(row.id);
    setInspectionKey(storageTargetKey(row));
  };
  useEffect(() => {
    if (inspectionKey && !inspecting) setInspectionKey('');
  }, [inspectionKey, inspecting]);
  const nodeInventory = useApi<{ nodes?: string[] } | null>(
    modal === 'Mount Remote NFS' ? '/proxmox/storage' : null,
    null,
    0,
  );
  const nodes = nodeInventory.data?.nodes || [];
  const nodesReady = !nodeInventory.loading && !nodeInventory.error && Array.isArray(nodeInventory.data?.nodes);
  const missingMountNodes = mountNodes.some(node => !nodes.includes(node));
  const targetEndpoint = target
    ? `/storage/shares/${target.protocol.toLowerCase()}/${encodeURIComponent(target.resourceId)}`
    : '';
  const endpoint = current
    ? `/storage/shares/${current.protocol.toLowerCase()}/${encodeURIComponent(current.resourceId)}`
    : '';
  const status = (r: any) =>
    r.locked ? 'Locked' : r.enabled === true ? 'Enabled' : r.enabled === false ? 'Disabled' : 'Not reported';
  const counts = ['SMB', 'NFS', 'NFS mount']
    .map(name => ({ name, value: rows.filter((r: any) => r.protocol === name).length }))
    .filter(r => r.value);
  const open = (name: string) => {
    if (name === 'Mount Remote NFS') setMountNodes([]);
    dialog.open(name, !['Create Share', 'Mount Remote NFS'].includes(name));
    if (name === 'Edit Share') setProtocol(current.protocol.toLowerCase());
  };
  useEffect(() => setRefreshFailure(''), [live.data]);
  const refresh = async () => {
    setBusy(true);
    try {
      live.setData(await api('/storage/shares', { headers: { 'X-IClusters-Refresh': '1' } }));
      setError('');
      setRefreshFailure('');
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
      setRefreshFailure(e.message);
    } finally {
      setBusy(false);
    }
  };
  const read = (view: string, title: string) =>
    dialog.read(title, (selected, signal) =>
      api(`/storage/shares/${selected.protocol.toLowerCase()}/${encodeURIComponent(selected.resourceId)}/${view}`, {
        signal,
      }),
    );
  const run = async (path: string, method: string, body: any) => {
    setBusy(true);
    setError('');
    try {
      const r = await confirmedApi(path, { method, body: JSON.stringify(body) });
      setMessage(r.message || 'Operation completed.');
      if (modal) dialog.succeed('Share configuration saved successfully.');
      else dialog.close();
      await refresh();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: any) => {
    e.preventDefault();
    const f: any = Object.fromEntries(new FormData(e.currentTarget));
    if (!admin || busy) return;
    if (['Edit Share', 'Set Permissions'].includes(modal) && !dialog.valid()) {
      dialog.close();
      setMessage('The selected share is no longer available. Select it again.');
      return;
    }
    if (modal === 'Mount Remote NFS') {
      if (!nodesReady || missingMountNodes) return;
      return run('/proxmox/storage', 'POST', {
        type: 'nfs',
        storage: f.storage,
        server: f.server,
        export: f.export,
        nodes: mountNodes.join(',') || undefined,
      });
    }
    if (modal === 'Set Permissions')
      return run(`${targetEndpoint}/permissions`, 'PUT', { mode: f.mode, uid: f.uid, gid: f.gid });
    const body: any = { path: f.path, comment: f.comment, enabled: f.enabled === 'on' };
    if (protocol === 'smb') body.name = f.name;
    else {
      body.networks = f.networks
        .split(',')
        .map((s: string) => s.trim())
        .filter(Boolean);
      body.ro = f.ro === 'on';
    }
    return run(
      modal === 'Edit Share' ? targetEndpoint : `/storage/shares/${protocol}`,
      modal === 'Edit Share' ? 'PUT' : 'POST',
      body,
    );
  };
  return (
    <section className="storage-overview storage-datasets storage-shares">
      <div className="page-header">
        <div>
          <h1>
            <PageIcon name="storage" className="page-title-icon" />
            Shares
          </h1>
          <p className="muted">Manage SMB and NFS exports and inspect Proxmox remote NFS storage.</p>
        </div>
        <div className="header-actions">
          <RefreshButton
            className="btn secondary"
            aria-busy={busy || live.loading}
            disabled={busy || live.loading}
            onClick={refresh}
          >
            <RefreshCw size={14} />
            Refresh
          </RefreshButton>
          {admin && (
            <>
              <button
                className="btn secondary"
                aria-busy={!!busy}
                disabled={!d?.proxmoxEnabled || busy}
                onClick={() => open('Mount Remote NFS')}
              >
                <Network size={14} />
                Mount Remote NFS
              </button>
              <button
                className="btn primary"
                aria-busy={!!busy}
                disabled={!d?.truenasEnabled || busy}
                onClick={() => {
                  setProtocol('smb');
                  open('Create Share');
                }}
              >
                <Plus size={14} />
                Create Share
              </button>
            </>
          )}
        </div>
      </div>
      <div className="dataset-stat-grid metric-grid">
        {[
          [
            Folder,
            d?.errors?.length ? 'Reported Shares / Mounts' : 'Total Shares / Mounts',
            d ? rows.length : '--',
            'Provider-reported entries',
          ],
          [
            Users,
            'Enabled Exports',
            rows.filter((r: any) => r.provider === 'truenas' && r.enabled).length,
            'Configuration state',
          ],
          [
            Network,
            'Remote NFS Mounts',
            rows.filter((r: any) => r.provider === 'proxmox').length,
            'Registered in Proxmox',
          ],
          [
            Shield,
            'Read-only NFS Exports',
            rows.filter((r: any) => r.provider === 'truenas' && r.protocol === 'NFS' && r.readonly).length,
            'Provider-reported restrictions',
          ],
          [
            Network,
            'Running Share Services',
            (d?.services || []).filter((s: any) => s.state === 'RUNNING').length,
            'TrueNAS SMB / NFS services',
          ],
        ].map(([Icon, label, value, sub]: any) => (
          <Card key={label}>
            <div>
              <small className="muted">{label}</small>
              <strong>{cardValue(value, { ...live, error: live.error || refreshFailure })}</strong>
              <small className="muted">{sub}</small>
            </div>
            <span>
              <Icon size={23} />
            </span>
          </Card>
        ))}
      </div>
      <div className="tabs" role="tablist" onKeyDown={tabKeys}>
        {storageTabs.map(t => (
          <button
            role="tab"
            tabIndex={t === 'Shares' ? 0 : -1}
            aria-selected={t === 'Shares'}
            className={t === 'Shares' ? 'active' : ''}
            key={t}
            onClick={() => onTab(t)}
          >
            {t}
          </button>
        ))}
      </div>
      {(error || live.error) && (
        <p className="error" role="alert">
          {error || live.error}
        </p>
      )}
      {message && (
        <p className="storage-feedback" role="status">
          {message}
          <button className="btn ghost small" onClick={() => setMessage('')}>
            Dismiss
          </button>
        </p>
      )}
      <div className="dataset-layout">
        <Card className="storage-pool-table">
          <div className="storage-overview-toolbar">
            <h3>Shares</h3>
            <PageFilter
              apply={value => {
                setSearch(value);
                setPage(0);
              }}
            >
              <label>
                <Search size={14} />
                <input
                  aria-label="Search shares"
                  placeholder="Search name, path or server..."
                  value={search}
                  onChange={e => {
                    setSearch(e.target.value);
                    setPage(0);
                  }}
                />
              </label>
            </PageFilter>
            <select
              aria-label="Share protocol"
              value={type}
              onChange={e => {
                setType(e.target.value);
                setPage(0);
              }}
            >
              <option value="all">All Types</option>
              {['SMB', 'NFS', 'NFS mount'].map(v => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {['Name', 'Path / Export', 'Protocol', 'Provider', 'Status', 'Actions'].map(t => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <SelectionBody>
                {shown.map((r: any) => (
                  <InspectableRow
                    onInspect={() => inspect(r)}
                    aria-label={`Inspect ${r.name}`}
                    key={r.id}
                    className={inspecting && current?.id === r.id ? 'selected' : ''}
                  >
                    <td>
                      <span className="resource-identity storage-resource-name">
                        <Folder size={14} />
                        {r.name}
                      </span>
                    </td>
                    <td>
                      {r.path || 'Not reported'}
                      {r.server && <small className="docker-image">{r.server}</small>}
                    </td>
                    <td>{r.protocol}</td>
                    <td>{r.provider}</td>
                    <td>
                      <Badge tone={r.locked ? 'yellow' : r.enabled ? 'green' : 'gray'}>{status(r)}</Badge>
                    </td>
                    <td>
                      <button
                        className="btn secondary small"
                        aria-label={`Inspect ${r.name}`}
                        onClick={() => inspect(r)}
                      >
                        <Eye size={13} />
                        Inspect
                      </button>
                    </td>
                  </InspectableRow>
                ))}
              </SelectionBody>
            </table>
          </div>
          {!shown.length && (
            <p className="muted">
              {live.loading ? (
                <ReportLoading />
              ) : (
                'No matching shares reported. Connect TrueNAS for SMB/NFS export management.'
              )}
            </p>
          )}
          <Pagination
            className="storage-overview-pagination"
            label="Shares"
            total={filtered.length}
            page={active}
            pageSize={rowsPerPage}
            onPageChange={setPage}
            onPageSizeChange={setRowsPerPage}
          />
        </Card>
      </div>
      <div className="dataset-bottom">
        <Card>
          <h3>Share Types</h3>
          <DistributionSummary
            items={counts.map((r: any, i: number) => ({
              id: r.name,
              name: r.name,
              value: r.value,
              color: ['#168aff', '#00cc8d', '#8854ef'][i],
              onClick: () => {
                setType(r.name);
                setPage(0);
              },
            }))}
            total={String(rows.length)}
            label="Shares"
          />
        </Card>
        <Card>
          <h3>Share Services</h3>
          {(d?.services || []).map((s: any) => (
            <p key={s.id || s.service}>
              {s.service === 'cifs' ? 'SMB' : s.service}{' '}
              <Badge tone={s.state === 'RUNNING' ? 'green' : 'gray'}>{s.state || 'Not reported'}</Badge>
            </p>
          ))}
          <p className="muted">
            Client user counts, sessions and per-share space usage are not supplied by this inventory. Shares can
            overlap the same filesystem.
          </p>
        </Card>
        <Card>
          <h3>Quick Actions</h3>
          <div className="dataset-quick-actions">
            {admin && (
              <>
                <button
                  className="btn secondary"
                  aria-busy={!!busy}
                  disabled={!d?.truenasEnabled || busy}
                  onClick={() => {
                    setProtocol('smb');
                    open('Create Share');
                  }}
                >
                  <Plus size={15} />
                  Create Share
                </button>
                <button
                  className="btn secondary"
                  aria-busy={!!busy}
                  disabled={!d?.proxmoxEnabled || busy}
                  onClick={() => open('Mount Remote NFS')}
                >
                  <Network size={15} />
                  Mount Remote NFS
                </button>
              </>
            )}
            <button
              className="btn secondary"
              aria-busy={!!busy}
              disabled={!managed || busy}
              onClick={() => read('check', 'Check Share')}
            >
              <CheckCircle size={15} />
              Check Path &amp; Service
            </button>
            <button
              className="btn secondary"
              aria-busy={!!busy}
              disabled={!managed || busy}
              onClick={() => read('permissions', 'Permissions')}
            >
              <Shield size={15} />
              Manage Permissions
            </button>
            <button
              className="btn secondary"
              aria-busy={!!busy}
              disabled={!managed || busy}
              onClick={() => read('browse', 'Browse Share')}
            >
              <Folder size={15} />
              Browse Files
            </button>
            <Link className="btn secondary" to="/audit">
              <FileText size={15} />
              View Action Logs
            </Link>
          </div>
        </Card>
      </div>
      {!!d?.errors?.length && (
        <Card>
          <details>
            <summary>Provider limitations ({d.errors.length})</summary>
            {d.errors.map((e: string) => (
              <p className="muted" key={e}>
                {e}
              </p>
            ))}
          </details>
        </Card>
      )}
      <small className="muted">
        Last measurement: {d?.sampledAt ? new Date(d.sampledAt).toLocaleString() : 'Not available'}
      </small>
      <Modal
        open={inspecting}
        title="Share Details"
        closeDisabled={busy}
        onClose={() => {
          setInspectionKey('');
          setError('');
        }}
      >
        {inspecting && (
          <div className="share-detail-card">
            <div className="share-detail-heading">
              <span className="share-detail-icon">
                <Folder size={24} aria-hidden="true" />
              </span>
              <div>
                <h4>{current.name}</h4>
                <p className="muted">{current.description}</p>
              </div>
              <Badge tone={current.locked ? 'yellow' : current.enabled ? 'green' : 'gray'}>{status(current)}</Badge>
            </div>
            <div className="share-detail-path">
              <span className="muted">Path / Export</span>
              <code>{current.path || 'Not reported'}</code>
            </div>
            <dl className="share-detail-grid">
              {[
                ['Protocol', current.protocol],
                ['Provider', current.provider],
                ['Server', current.server],
                ['Nodes', current.nodes],
                ['Read Only', current.readonly == null ? 'Not reported' : current.readonly ? 'Yes' : 'No'],
                ['Allowed Networks', current.networks?.join(', ') || 'Not specified'],
                ['Allowed Hosts', current.hosts?.join(', ') || current.hostsallow?.join(', ') || 'Not specified'],
                ['Denied Hosts', current.hostsdeny?.join(', ') || 'Not specified'],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value || 'Not reported'}</dd>
                </div>
              ))}
            </dl>
            <div className="share-detail-note muted">
              <p>Enabled is a configuration setting. Service status and client access are checked separately.</p>
              {!managed && (
                <p>This is a remote mount, not an export hosted by Proxmox. Manage its export on the NFS server.</p>
              )}
            </div>
            {error && !modal && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            {managed && (
              <div className="header-actions">
                {admin && (
                  <>
                    <button
                      className="btn secondary small"
                      aria-busy={busy}
                      disabled={busy}
                      onClick={() => open('Edit Share')}
                    >
                      <Pencil size={13} />
                      Edit Share
                    </button>
                    <button
                      className="btn secondary small"
                      aria-busy={busy}
                      disabled={busy}
                      onClick={() => run(`${endpoint}/toggle`, 'POST', {})}
                    >
                      {current.enabled ? 'Disable' : 'Enable'}
                    </button>
                    <button
                      className="btn danger small"
                      aria-busy={busy}
                      disabled={busy}
                      onClick={() => run(endpoint, 'DELETE', {})}
                    >
                      <Trash2 size={13} />
                      Delete
                    </button>
                  </>
                )}
                <>
                  <button
                    className="btn secondary small"
                    aria-busy={busy}
                    disabled={busy}
                    onClick={() => read('permissions', 'Permissions')}
                  >
                    Permissions
                  </button>
                  <button
                    className="btn secondary small"
                    aria-busy={busy}
                    disabled={busy}
                    onClick={() => read('browse', 'Browse Share')}
                  >
                    <Folder size={15} />
                    Browse Files
                  </button>
                </>
              </div>
            )}
          </div>
        )}
      </Modal>
      <Modal
        success={dialog.success}
        open={!!modal}
        title={modal}
        onClose={() => (!busy || !!dialog.success) && dialog.close()}
      >
        {['Browse Share', 'Permissions', 'Check Share'].includes(modal) ? (
          <>
            <p className="muted">{extra?.path}</p>
            {busy && (
              <p>
                <ReportLoading />
              </p>
            )}
            {modal === 'Browse Share' && extra && (
              <div className="table-wrap dataset-browse">
                <table>
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Type</th>
                      <th>Size</th>
                    </tr>
                  </thead>
                  <tbody>
                    {extra.entries?.map((r: any) => (
                      <tr key={r.path}>
                        <td>{r.name}</td>
                        <td>{r.type}</td>
                        <td>{bytes(r.size)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <small className="muted">Read-only root listing, up to 200 entries.</small>
              </div>
            )}
            {modal === 'Permissions' && extra && (
              <>
                <pre className="dataset-report">{JSON.stringify(extra.permissions, null, 2)}</pre>
                {admin && (
                  <button className="btn secondary" onClick={() => open('Set Permissions')}>
                    Set Unix Permissions
                  </button>
                )}
              </>
            )}
            {modal === 'Check Share' && extra && (
              <>
                <p>Directory type: {extra.stat?.type || 'Not reported'}</p>
                {extra.services?.map((s: any) => (
                  <p key={s.id || s.service}>
                    {s.service}: {s.state || 'Not reported'}
                  </p>
                ))}
                <p className="muted">
                  Verifies server-side directory and service state. It does not authenticate a client session or verify
                  network reachability from your device.
                </p>
              </>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
          </>
        ) : (
          <form className={modal === 'Mount Remote NFS' ? 'form-grid remote-nfs-form' : 'form-grid'} onSubmit={submit}>
            {target && (
              <p className="muted">
                Share: {target.name} / {target.path}
              </p>
            )}
            {modal === 'Mount Remote NFS' ? (
              <>
                <label>
                  Proxmox storage ID
                  <input name="storage" required pattern="[A-Za-z][A-Za-z0-9_-]*" />
                </label>
                <label>
                  NFS server
                  <input name="server" required />
                </label>
                <label>
                  Export path
                  <input name="export" required placeholder="/mnt/tank/media" />
                </label>
                <div className="remote-nfs-nodes">
                  <span className="muted" id="remote-nfs-node-label">
                    Restrict to nodes (optional)
                  </span>
                  <details className="remote-nfs-node-picker">
                    <summary aria-describedby="remote-nfs-node-label">
                      {nodeInventory.loading ? <ReportLoading /> : mountNodes.join(', ') || 'Select nodes'}
                    </summary>
                    <fieldset aria-labelledby="remote-nfs-node-label" disabled={busy || !nodesReady}>
                      <small className="muted">All configured nodes apply when none are selected.</small>
                      {nodes.map(node => (
                        <label key={node}>
                          <input
                            type="checkbox"
                            name="nodes"
                            value={node}
                            checked={mountNodes.includes(node)}
                            onChange={event => {
                              const checked = event.currentTarget.checked;
                              setMountNodes(previous =>
                                checked ? [...previous, node] : previous.filter(value => value !== node),
                              );
                            }}
                          />
                          {node}
                        </label>
                      ))}
                    </fieldset>
                  </details>
                  {nodesReady && missingMountNodes && (
                    <div className="remote-nfs-node-error">
                      <small role="alert">The available nodes changed.</small>
                      <button
                        type="button"
                        className="btn secondary small"
                        onClick={() => setMountNodes(previous => previous.filter(node => nodes.includes(node)))}
                      >
                        Reset selection
                      </button>
                    </div>
                  )}
                  {!nodesReady && !nodeInventory.loading && (
                    <div className="remote-nfs-node-error">
                      <small role="alert">{nodeInventory.error || 'Node inventory is unavailable.'}</small>
                      <button type="button" className="btn secondary small" onClick={nodeInventory.refresh}>
                        Retry
                      </button>
                    </div>
                  )}
                </div>
                <p className="muted remote-nfs-instructions">
                  Registers an existing export as Proxmox storage. Proxmox validates the mount; no local i-Clusters OS
                  mount is created.
                </p>
              </>
            ) : modal === 'Set Permissions' ? (
              <>
                <label>
                  Unix mode
                  <input name="mode" required pattern="0?[0-7]{3}" placeholder="750" />
                </label>
                <label>
                  Owner UID (optional)
                  <input name="uid" type="number" min="0" />
                </label>
                <label>
                  Group GID (optional)
                  <input name="gid" type="number" min="0" />
                </label>
                <p className="muted">
                  Changes this share directory only. Extended ACLs are preserved; conflicting modes can be rejected by
                  TrueNAS.
                </p>
              </>
            ) : (
              <>
                <label>
                  Protocol
                  <select
                    value={protocol}
                    disabled={modal === 'Edit Share'}
                    onChange={e => setProtocol(e.target.value)}
                  >
                    <option value="smb">SMB</option>
                    <option value="nfs">NFS</option>
                  </select>
                </label>
                {protocol === 'smb' && (
                  <label>
                    Share name
                    <input name="name" required defaultValue={modal === 'Edit Share' ? target?.name : ''} />
                  </label>
                )}
                <label>
                  Existing TrueNAS directory
                  <input
                    name="path"
                    required
                    placeholder="/mnt/tank/media"
                    defaultValue={modal === 'Edit Share' ? target?.path : ''}
                  />
                </label>
                <label>
                  Description
                  <input name="comment" defaultValue={modal === 'Edit Share' ? target?.description : ''} />
                </label>
                {protocol === 'nfs' && (
                  <>
                    <label>
                      Allowed networks (comma-separated CIDR)
                      <input
                        name="networks"
                        required
                        placeholder="192.168.10.0/24"
                        defaultValue={modal === 'Edit Share' ? target?.networks?.join(', ') : ''}
                      />
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        name="ro"
                        defaultChecked={modal === 'Edit Share' ? target?.readonly : true}
                      />
                      Read-only
                    </label>
                  </>
                )}
                <label>
                  <input
                    type="checkbox"
                    name="enabled"
                    defaultChecked={modal === 'Edit Share' ? target?.enabled : true}
                  />
                  Enabled
                </label>
                <p className="muted">
                  Uses existing filesystem permissions. Share creation does not automatically start a stopped SMB or NFS
                  service.
                </p>
              </>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <button
              className="btn primary"
              aria-busy={busy}
              disabled={busy || (modal === 'Mount Remote NFS' && (!nodesReady || missingMountNodes))}
            >
              {busy ? 'Working...' : 'Submit'}
            </button>
          </form>
        )}
      </Modal>
    </section>
  );
}
