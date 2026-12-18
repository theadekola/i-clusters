import ManagedKeys from './ManagedKeys';
import { PageFilter } from '../components/WorkspaceSearch';
import { confirmChoice } from '../confirm-choice';
import { useClusterProfiles } from '../cluster-profiles';
import { clusterId } from '../cluster-context';
import RefreshButton from './RefreshButton';
import PageIcon from './PageIcon';
import { connectionTestState } from '../connection-test-state';
import { cardValue } from './ReportLoading';
import ReportLoading from './ReportLoading';
import ConnectorUpdateDialog from './ConnectorUpdateDialog';
import EmptyStateArtwork from './EmptyStateArtwork';
import BrandIcon from './BrandIcon';
import ConfigurationDialog from './ConfigurationDialog';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Plus,
  Search,
  Check,
  ArrowUpRight,
  Settings,
  LayoutGrid,
  List,
  RefreshCw,
  Wifi,
  AlertCircle,
  Bell,
  Layers,
  Clock,
  Trash2,
  Download,
} from 'lucide-react';
import { useApi } from '../hooks';
import { api, setDockerHost } from '../api';
import { Card, Badge, Modal } from './UI';
import { ClusterConnection } from './ClusterConnection';
import DockerConnection from './DockerConnection';
import PairConnector from './PairConnector';
import ClusterHosts, { RemoveClusterDialog } from './ClusterHosts';
import GuestConnections from './GuestConnections';
import ConnectionHealthGuide from './ConnectionHealthGuide';
import './connections.css';
const titles: any = { proxmox: 'Proxmox', docker: 'Docker', truenas: 'TrueNAS' };
const Icon = ({ provider, size = 26 }: { provider: string; size?: number }) => (
  <BrandIcon brand={provider} size={size} fallback="server" />
);
const time = (value: string) =>
  value && !Number.isNaN(Date.parse(value)) ? new Date(value).toLocaleString() : 'Not yet checked';
const compactTime = (value: string) =>
  value && !Number.isNaN(Date.parse(value))
    ? new Date(value).toLocaleString([], {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : 'Not yet checked';
function checkedTime(value: string) {
  const date = new Date(value);
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
    : compactTime(value);
}
function ConnectionHeader({ actions }: { actions?: ReactNode }) {
  return (
    <header className="settings-overview-heading">
      <PageIcon name="settings" size={31} />
      <div>
        <h1>Connections</h1>
        <p>Configure and customize your i-Clusters.</p>
      </div>
      {actions}
    </header>
  );
}
export default function ConnectionManager({ navigation }: { navigation?: ReactNode } = {}) {
  const session = useApi<any>('/auth/me', null);
  if (session.error) return <p role="alert">{session.error}</p>;
  if (!session.data) return <p>Checking connection permissions…</p>;
  return session.data.user.role === 'owner' ? (
    <OwnerConnections navigation={navigation} />
  ) : (
    <>
      <ConnectionHeader />
      {navigation}
      <Card>
        <h3>Connections</h3>
        <p>Ask an i-Clusters owner to add or change connections.</p>
      </Card>
    </>
  );
}
function OwnerConnections({ navigation }: { navigation?: ReactNode }) {
  const [keysOpen, setKeysOpen] = useState(false),
    [keyBusy, setKeyBusy] = useState(false);
  const hostProfiles = useClusterProfiles();
  const notifications = useApi<any>('/notifications', null);
  const [guestRevision, setGuestRevision] = useState(0);
  const [configuration, setConfiguration] = useState(''),
    [updateNode, setUpdateNode] = useState<any>(null);
  const [query, setQuery] = useSearchParams(),
    navigate = useNavigate();
  const cluster = useApi<any>('/connections/proxmox', { cluster: null }),
    direct = useApi<any>('/connections/docker', { connection: null }),
    nodes = useApi<any>('/node-agents', { nodes: [] }),
    health = useApi<any>('/connections/health', { connections: [], counts: null });
  const [checkFailure, setCheckFailure] = useState('');
  useEffect(() => setCheckFailure(''), [health.data]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [statuses, setStatuses] = useState<Record<string, any>>({}),
    [search, setSearch] = useState(''),
    [filter, setFilter] = useState('all'),
    [sort, setSort] = useState('name'),
    [view, setView] = useState<'grid' | 'list'>('grid'),
    [selected, setSelected] = useState('');
  useEffect(() => {
    if (window.location.hash === '#connection-health')
      document.getElementById('connection-health')?.scrollIntoView?.({ block: 'start' });
  }, []);
  const [removeProfile, setRemoveProfile] = useState<{ id: string; name: string; endpoint?: string } | null>(null);
  const section = ['host', 'connected', 'setup', 'notifications'].includes(query.get('section') || '')
    ? query.get('section')!
    : window.location.hash === '#connection-health'
      ? 'setup'
      : 'connected';
  const changeSection = (value: string) => {
    const next = new URLSearchParams(query);
    next.set('tab', 'Connections');
    next.set('section', value);
    next.delete('setup');
    setQuery(next);
  };
  const setup = query.get('setup') || '',
    choose = (kind: string) => {
      setSelected('');
      const next = new URLSearchParams(query);
      next.set('tab', 'Connections');
      if (kind) next.set('setup', kind);
      else next.delete('setup');
      setQuery(next);
    };
  useEffect(() => {
    if (setup)
      document.getElementById('connection-add-setup')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [setup]);
  useEffect(() => {
    if (setup === 'truenas') {
      setConfiguration(setup);
      choose('');
    }
  }, [setup]);
  const refresh = async () => {
    setStatuses({});
    setGuestRevision(v => v + 1);
    await Promise.all([
      cluster.refresh(),
      direct.refresh(),
      nodes.refresh(),
      health.refresh(),
      notifications.refresh(),
    ]);
  };
  useEffect(() => {
    const id = query.get('connector');
    if (id && nodes.data.nodes.some((n: any) => n.id === id)) {
      setSelected(nodes.data.nodes.find((n: any) => n.id === id)?.kind === 'docker' ? id + ':node' : id);
      const next = new URLSearchParams(query);
      next.delete('connector');
      setQuery(next, { replace: true });
    }
  }, [query, nodes.data.nodes]);
  const checkSetup = async () => {
    setStatuses({});
    setBusy(true);
    setError('');
    setMessage('Checking connection setup…');
    try {
      const result = await api('/connections/health?refresh=1');
      health.setData(result);
      setCheckFailure('');
      setGuestRevision(v => v + 1);
      await Promise.all([nodes.refresh(), cluster.refresh(), direct.refresh()]);
      setMessage(
        result.refreshing
          ? 'Available checks are shown. Remaining provider checks are running in the background.'
          : 'Connection setup checks completed.',
      );
    } catch (e: any) {
      setCheckFailure(e.message);
      setError(e.message);
      setMessage('');
    } finally {
      setBusy(false);
    }
  };
  const test = async (row: any, connect = false) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      let result: any;
      if (row.id === 'proxmox') result = await api('/connections/proxmox/verify');
      else if (row.id === 'direct') result = await api('/connections/docker/verify');
      else if (row.verifyHost) result = await api(`/docker/hosts/${encodeURIComponent(row.verifyHost)}/verify`);
      else if (row.agentId) {
        const inventory = await api('/node-agents'),
          node = inventory.nodes.find((n: any) => n.id === row.agentId);
        if (!node?.online) throw Error('Connector is offline. Check its service and HTTPS connection.');
        result = { status: 'reachable' };
      } else if (row.provider === 'truenas') {
        result = await api('/configuration/' + row.provider + '/test', {
          method: 'POST',
          body: JSON.stringify({ confirm: true }),
        });
        if (!result.result?.verified) throw Error('Connection could not be verified.');
      } else {
        await checkSetup();
        if (connect) navigate(row.manage);
        return;
      }
      if (result.status && result.status !== 'reachable') throw Error(result.message || 'Connection unavailable');
      setStatuses(s => ({
        ...s,
        [row.id]: {
          status: row.agentId && !row.verifyHost && row.kind === 'docker' ? row.status : 'online',
          checkedAt: new Date().toISOString(),
        },
      }));
      setMessage(
        row.agentId && !row.verifyHost
          ? 'Connector verified. Guest Engine access still needs its own verification.'
          : 'Connection verified.',
      );
      if (connect && row.kind === 'docker' && (row.id === 'direct' || row.verifyHost)) {
        setDockerHost(row.id === 'direct' ? '' : row.verifyHost);
        navigate('/docker');
      } else if (connect) navigate(row.manage);
    } catch (e: any) {
      setError(e.message);
      setStatuses(s => ({ ...s, [row.id]: { status: 'unverified', checkedAt: new Date().toISOString() } }));
      setSelected(row.id);
    } finally {
      setBusy(false);
    }
  };
  const removal = (row: any) =>
    row.id === 'proxmox' && row.source === 'saved'
      ? '/connections/proxmox'
      : row.id === 'direct' && row.source === 'saved'
        ? '/connections/docker'
        : row.agentId && (!row.id.includes(':') || row.id === row.agentId + ':node')
          ? '/node-agents/' + encodeURIComponent(row.agentId)
          : null;
  const remove = async (row: any) => {
    const path = removal(row);
    if (path === '/connections/proxmox') {
      setRemoveProfile({ id: clusterId, name: row.name, endpoint: row.endpoint });
      return;
    }
    if (
      !path ||
      !(await confirmChoice(
        'Remove this connection? This revokes i-Clusters access; it does not delete hosts, VMs or containers.',
      ))
    )
      return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api(path, { method: 'DELETE' });
      setStatuses(s => {
        const next = { ...s };
        delete next[row.id];
        return next;
      });
      setSelected('');
      window.dispatchEvent(new Event('iclusters-settings'));
      await refresh();
      setMessage('Connection removed. Connector services must be uninstalled separately on their hosts.');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  // Configuration remains visible if a health read fails; unverified is never presented as online.
  const fallback = [
    ...(cluster.data.cluster
      ? [
          {
            id: 'proxmox',
            kind: 'proxmox',
            provider: 'proxmox',
            name: cluster.data.cluster.name,
            endpoint: cluster.data.cluster.host,
            source: cluster.data.cluster.source,
            method: 'Proxmox API',
            manage: '/proxmox',
          },
        ]
      : []),
    ...nodes.data.nodes.map((n: any) => ({
      id: n.kind === 'docker' ? n.id + ':node' : n.id,
      agentId: n.id,
      kind: n.kind === 'docker' ? 'docker' : 'proxmox',
      provider: n.kind === 'docker' ? 'docker' : 'proxmox',
      name: n.name,
      endpoint: n.hostname || n.name,
      method: 'Paired connector',
      manage: '/docker',
    })),
    ...(direct.data.connection
      ? [
          {
            id: 'direct',
            kind: 'docker',
            provider: 'docker',
            name: 'Direct Docker API',
            endpoint: direct.data.connection.url,
            source: direct.data.connection.source,
            method: 'Advanced · Docker HTTPS API',
            manage: '/docker',
          },
        ]
      : []),
  ].map(r => ({ ...r, status: 'unverified', issues: [] }));
  const rows = (health.data.connections?.length ? health.data.connections : fallback).map((r: any) => ({
    ...connectionTestState(r, statuses[r.id]),
    ...(health.error ? { status: 'unverified' } : {}),
    connector: nodes.data.nodes.find((n: any) => n.id === r.agentId),
  }));
  const summaryReading = {
    ...health,
    data: health.data?.counts ? health.data : null,
    error: health.error || checkFailure || cluster.error || direct.error || nodes.error,
  };
  const ready = rows.filter((r: any) => r.status === 'online' && !r.issues?.length),
    attention = rows.filter((r: any) => r.status !== 'online' || r.issues?.length);
  const pendingUpdates = nodes.data.nodes.filter((n: any) => n.update?.available);
  const scoped = section === 'connected' ? ready : attention;
  const count = (key: string) => (key === 'all' ? scoped.length : scoped.filter((r: any) => r.kind === key).length);
  const matches = (section === 'connected' ? ready : attention)
    .filter(
      (r: any) =>
        (filter === 'all' || r.kind === filter) &&
        [r.name, r.endpoint, r.method].join(' ').toLowerCase().includes(search.toLowerCase()),
    )
    .sort((a: any, b: any) =>
      String(sort === 'status' ? a.status : a.name).localeCompare(String(sort === 'status' ? b.status : b.name)),
    );
  const row = rows.find((r: any) => r.id === selected),
    edit = (r: any) =>
      r.id === 'proxmox' ? 'proxmox' : r.id === 'direct' ? 'direct' : r.provider === 'truenas' ? 'truenas' : '';
  const gotoSetup = () => {
    setSelected('');
    setFilter('all');
    setSearch('');
    changeSection('setup');
    setTimeout(
      () => document.getElementById('connection-guest-setup')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }),
      0,
    );
  };
  return (
    <section className="connections-page" aria-label="Connections">
      <ConnectionHeader
        actions={
          <div className="settings-overview-actions connection-heading-actions">
            <RefreshButton
              className="btn secondary"
              aria-busy={busy || health.loading}
              disabled={busy || health.loading}
              onClick={checkSetup}
            >
              <RefreshCw size={16} />
              {busy ? 'Checking…' : 'Recheck Connections'}
            </RefreshButton>
            <button className="btn secondary" onClick={() => setKeysOpen(true)}>
              SSH Key Manager
            </button>
            <button className="btn primary" aria-busy={busy} disabled={busy} onClick={() => choose('choose')}>
              <Plus size={17} />
              Add Connection
            </button>
          </div>
        }
      />
      {navigation}
      {keysOpen && (
        <Modal open title="SSH Key Manager" closeDisabled={keyBusy} onClose={() => setKeysOpen(false)}>
          <ManagedKeys onBusy={setKeyBusy} />
        </Modal>
      )}
      <div className="connection-overview metric-grid" aria-label="Connection summary">
        <button type="button" onClick={() => changeSection('host')}>
          <span className="connection-stat-icon">
            <Layers size={22} />
          </span>
          <span>
            <strong>
              {hostProfiles.error ? (
                'Unknown'
              ) : hostProfiles.loading && !hostProfiles.profiles.length ? (
                <ReportLoading inline />
              ) : (
                hostProfiles.profiles.filter(p => p.configured).length
              )}
            </strong>
            <small>Configured hosts</small>
          </span>
          <ArrowUpRight size={18} />
        </button>
        <button type="button" onClick={() => changeSection('connected')}>
          <span className="connection-stat-icon">
            <Wifi size={22} />
          </span>
          <span>
            <strong>{cardValue(ready.length, summaryReading)}</strong>
            <small>Connected sources</small>
          </span>
          <Check size={18} />
        </button>
        <button type="button" onClick={() => changeSection('setup')}>
          <span className="connection-stat-icon warning">
            <AlertCircle size={22} />
          </span>
          <span>
            <strong>{cardValue(attention.length, summaryReading)}</strong>
            <small>Sources needing attention</small>
          </span>
          <ArrowUpRight size={18} />
        </button>
        <button type="button" onClick={() => navigate('/settings?tab=Integrations')}>
          <span className="connection-stat-icon">
            <Bell size={22} />
          </span>
          <span>
            <strong>
              {notifications.error ? 'Unknown' : notifications.data ? notifications.data.channels?.length || 0 : '…'}
            </strong>
            <small>Notification channels configured</small>
          </span>
          <ArrowUpRight size={18} />
        </button>
      </div>
      <nav className="connection-workspaces tabs" aria-label="Connection sections">
        {[
          ['connected', 'Connected', Wifi],
          ['host', 'Host', Layers],
          ['setup', 'Needs Setup', Settings],
        ].map(([id, label, Glyph]: any) => (
          <button
            type="button"
            key={id}
            aria-current={section === id ? 'page' : undefined}
            className={`tab ${section === id ? 'active' : ''}`}
            onClick={() => changeSection(id)}
          >
            <Glyph size={18} />
            {label}
          </button>
        ))}
      </nav>
      {(error || cluster.error || direct.error || nodes.error || health.error) && (
        <div className="connection-feedback" role="alert">
          <p className="error">{error || cluster.error || direct.error || nodes.error || health.error}</p>
          <button type="button" className="btn secondary small" aria-busy={busy} disabled={busy} onClick={checkSetup}>
            Retry connection checks
          </button>
        </div>
      )}
      {message && (
        <p role="status" className="connection-feedback">
          {message}
        </p>
      )}
      {removeProfile && (
        <RemoveClusterDialog
          profile={removeProfile}
          onClose={() => setRemoveProfile(null)}
          onRemoved={() => {
            setRemoveProfile(null);
            setSelected('');
            void refresh();
          }}
        />
      )}
      {section === 'host' ? (
        <ClusterHosts />
      ) : (
        <>
          <div className="connection-section-heading" id="connection-health">
            <div>
              <h2>{section === 'connected' ? 'Connected sources' : 'Complete your connections'}</h2>
              <p>
                {section === 'connected'
                  ? 'Verified infrastructure sources and their management pages.'
                  : 'Resolve access issues below. Guest agents and optional Docker setup are listed separately.'}
              </p>
            </div>
            <PageFilter apply={setSearch}>
              <label className="connection-search">
                <Search size={17} />
                <input
                  aria-label="Search connections"
                  placeholder="Search name, node or address…"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
              </label>
            </PageFilter>
          </div>
          <div className="connections-controls">
            <div className="connection-filters" role="group" aria-label="Filter connection type">
              {['all', 'proxmox', 'docker', 'other'].map(kind => (
                <button
                  className={`btn secondary small ${filter === kind ? 'active' : ''}`}
                  aria-pressed={filter === kind}
                  key={kind}
                  onClick={() => setFilter(kind)}
                >
                  {kind === 'all' ? 'All' : kind === 'other' ? 'Services' : titles[kind]} ({count(kind)})
                </button>
              ))}
            </div>
            <div className="connection-view">
              <button
                className="icon-btn"
                aria-label="Grid view"
                aria-pressed={view === 'grid'}
                onClick={() => setView('grid')}
              >
                <LayoutGrid size={19} />
              </button>
              <button
                className="icon-btn"
                aria-label="List view"
                aria-pressed={view === 'list'}
                onClick={() => setView('list')}
              >
                <List size={19} />
              </button>
              <select aria-label="Sort connections" value={sort} onChange={e => setSort(e.target.value)}>
                <option value="name">Name (A–Z)</option>
                <option value="status">Status</option>
              </select>
            </div>
          </div>
          {health.loading && !rows.length && (
            <p role="status">
              <ReportLoading />
            </p>
          )}
          <div className={`connection-inventory ${view}`} aria-label="Connection inventory">
            {matches.map((r: any) => (
              <article className={`connection-row ${r.status}`} key={r.id}>
                <span className={`connection-provider-icon ${r.provider}`}>
                  <Icon provider={r.provider} />
                </span>
                <div className="connection-identity">
                  <div className="connection-title-line">
                    <h3 title={r.name}>{r.name}</h3>
                    <div className="connection-row-state">
                      <Badge
                        tone={
                          r.status === 'online' && !r.issues?.length
                            ? 'green'
                            : r.status === 'offline'
                              ? 'red'
                              : 'yellow'
                        }
                      >
                        {r.status === 'online' && !r.issues?.length
                          ? 'Connected'
                          : r.status === 'offline'
                            ? 'Offline'
                            : r.status === 'unverified'
                              ? 'Not verified'
                              : 'Needs setup'}
                      </Badge>
                    </div>
                  </div>
                </div>
                <div className="connection-details">
                  <div className="connection-method-time">
                    <span title={r.method}>{r.method}</span>
                    <small title={`Last checked: ${time(r.checkedAt)}`}>
                      <Clock aria-hidden="true" size={12} />
                      <span className="checked-label">Last checked: </span>
                      {checkedTime(r.checkedAt)}
                    </small>
                  </div>
                  <small>{r.summary || 'Recheck connections to load measurements'}</small>
                  {!!r.issues?.length && (
                    <small>
                      {r.issues.length} access {r.issues.length === 1 ? 'issue' : 'issues'}
                    </small>
                  )}
                </div>
                <div className="connection-row-actions">
                  <button
                    className="btn text-action small"
                    title="Open"
                    aria-busy={busy}
                    disabled={busy}
                    onClick={() => test(r, true)}
                  >
                    <ArrowUpRight size={15} />
                    Open
                  </button>
                  <button
                    className="btn text-action small"
                    title="Test"
                    aria-busy={busy}
                    disabled={busy}
                    onClick={() => test(r)}
                  >
                    <Check size={15} />
                    Test
                  </button>
                  <button
                    className="btn text-action small"
                    title={section === 'setup' ? 'Fix Setup' : 'Manage'}
                    aria-busy={busy}
                    disabled={busy}
                    onClick={() => setSelected(r.id)}
                  >
                    <Settings size={15} />
                    {section === 'setup' ? 'Fix Setup' : 'Manage'}
                  </button>
                  {r.connector?.update?.available &&
                    r.id === (r.connector.kind === 'docker' ? r.agentId + ':node' : r.agentId) && (
                      <button
                        className="btn primary small"
                        title="Update Connector"
                        aria-busy={busy}
                        disabled={busy}
                        onClick={() => setUpdateNode(r.connector)}
                      >
                        <Download size={15} />
                        <span>Update Connector</span>
                      </button>
                    )}
                  {removal(r) && (
                    <button
                      className="btn text-action small"
                      title="Remove"
                      aria-busy={busy}
                      disabled={busy}
                      onClick={() => remove(r)}
                    >
                      <Trash2 size={15} />
                      Remove
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
          {!matches.length && !health.loading && (
            <Card className="connection-empty">
              <EmptyStateArtwork kind={search ? 'search' : 'connections'} />
              <h3>
                {search
                  ? 'No matching connections'
                  : section === 'connected'
                    ? 'No connected sources in this view'
                    : 'No provider issues in this view'}
              </h3>
              <p>
                {section === 'connected'
                  ? 'Add a connection or complete an existing setup to see it here.'
                  : 'VM guest access and optional Docker installation can still need separate setup below.'}
              </p>
              {(search || filter !== 'all') && (
                <button
                  className="btn secondary"
                  onClick={() => {
                    setSearch('');
                    setFilter('all');
                  }}
                >
                  Clear filters
                </button>
              )}
            </Card>
          )}
          {pendingUpdates.length > 0 && (
            <Card className="connector-update-notice">
              <h3>Connector updates available</h3>
              <p>Update each paired host once. Its guests share the connector.</p>
              {pendingUpdates.map((n: any) => (
                <button
                  key={n.id}
                  className="btn secondary small"
                  aria-busy={busy}
                  disabled={busy}
                  onClick={() => setUpdateNode(n)}
                >
                  Update connector · {n.name}
                </button>
              ))}
            </Card>
          )}
          {(filter === 'all' || filter === 'proxmox' || filter === 'docker') && (
            <GuestConnections
              filter={filter}
              view={view}
              section={section}
              hasCluster={!!cluster.data.cluster || rows.some((r: any) => r.id === 'proxmox')}
              search={search}
              revision={guestRevision}
              onChanged={() => {
                void refresh();
              }}
            />
          )}
          {section === 'setup' && (
            <Card className="connection-next-step">
              <Plus size={24} />
              <div>
                <h3>Need another connection?</h3>
                <p>Add a Proxmox API, pair a node or Docker host, or configure a service.</p>
              </div>
              <button className="btn primary" onClick={() => choose('choose')}>
                Add Connection
              </button>
            </Card>
          )}
        </>
      )}
      <Modal
        open={!!setup}
        title={
          setup === 'choose'
            ? 'Add a connection'
            : setup.startsWith('proxmox') && setup !== 'proxmox-node'
              ? 'Proxmox API connection'
              : setup === 'proxmox-node'
                ? 'Pair a Proxmox server'
                : setup === 'docker'
                  ? 'Pair a Docker host'
                  : setup === 'direct'
                    ? 'Direct Docker API'
                    : 'Connect a service'
        }
        onClose={() => choose('')}
      >
        <div className="connection-setup-flow" id="connection-add-setup" data-step={setup}>
          {setup === 'choose' && (
            <>
              <p className="muted">
                Choose what you want i-Clusters to connect to. You can configure guest access after the provider is
                connected.
              </p>
              <div className="connection-catalog">
                {[
                  [
                    'proxmox',
                    'Proxmox',
                    'Discover nodes, VMs, containers and backups through the Proxmox API.',
                    'proxmox',
                  ],
                  [
                    'docker',
                    'Docker host',
                    'Pair a standalone Linux Docker server. No exposed Docker API port is needed.',
                    'docker',
                  ],
                  ['truenas', 'TrueNAS', 'Connect pools, shares, datasets and storage measurements.', 'truenas'],
                ].map(([id, title, detail, provider]) => (
                  <button
                    type="button"
                    key={id}
                    onClick={() => {
                      if (id === 'truenas') {
                        choose('');
                        setConfiguration(id);
                      } else choose(id);
                    }}
                  >
                    <Icon provider={provider} />
                    <span>
                      <b>{title}</b>
                      <small>{detail}</small>
                    </span>
                    <ArrowUpRight size={18} />
                  </button>
                ))}
              </div>
            </>
          )}
          {setup !== 'choose' && (
            <button
              type="button"
              className="btn ghost small"
              onClick={() => choose(setup === 'direct' ? 'docker' : 'choose')}
            >
              {setup === 'direct' ? 'Back to Docker setup' : 'Back to connection types'}
            </button>
          )}
          {setup === 'proxmox' && (
            <>
              <p>Connect your Proxmox API, or add another cluster with its own credentials.</p>
              <ClusterConnection
                compact
                autoOpen={!cluster.data.cluster}
                label={cluster.data.cluster ? 'Edit cluster connection' : 'Enter Proxmox Connection'}
                onConnected={() => choose('proxmox-options')}
                onSaved={refresh}
              />
              {!!cluster.data.cluster && <ClusterConnection compact createNew label="Add cluster" onSaved={refresh} />}
              {!!cluster.data.cluster && (
                <div className="connection-next-step">
                  <p>
                    After connecting the API, pair each Proxmox server if you want Docker discovery inside its guests.
                  </p>
                  <button className="btn secondary" onClick={() => choose('proxmox-node')}>
                    Pair Proxmox Server
                  </button>
                </div>
              )}
            </>
          )}
          {setup === 'proxmox-options' && (
            <>
              <p>After connecting the API, pair each Proxmox server if you want Docker discovery inside its guests.</p>
              <div className="connection-setup-actions">
                <button className="btn primary" onClick={() => choose('')}>
                  Done
                </button>
                <button className="btn secondary" onClick={() => choose('proxmox-node')}>
                  Pair Proxmox Server
                </button>
              </div>
            </>
          )}
          {setup === 'proxmox-node' && <PairConnector kind="proxmox" onPaired={refresh} onComplete={gotoSetup} />}
          {setup === 'docker' && (
            <>
              <PairConnector kind="docker" onPaired={refresh} onComplete={() => choose('')} />
              <details>
                <summary>Advanced connection methods</summary>
                <p>Use an existing Docker HTTPS API with client certificates.</p>
                <button type="button" className="btn secondary" onClick={() => choose('direct')}>
                  Direct Docker API
                </button>
              </details>
            </>
          )}
          {setup === 'direct' && (
            <>
              <p>
                Use an existing trusted Docker HTTPS endpoint and client certificates. One direct endpoint is supported.
              </p>
              <DockerConnection
                owner
                autoOpen
                onBack={() => choose('docker')}
                label="Enter Direct Docker API"
                onConnected={() => choose('')}
                refresh={refresh}
              />
            </>
          )}
          {setup === 'other' && (
            <button
              className="btn secondary"
              onClick={() => {
                choose('');
                setConfiguration('truenas');
              }}
            >
              Configure TrueNAS
            </button>
          )}
        </div>
      </Modal>
      {updateNode && (
        <ConnectorUpdateDialog
          key={updateNode.id}
          node={updateNode}
          onClose={() => setUpdateNode(null)}
          onUpdated={() => {
            void refresh();
          }}
        />
      )}
      <ConfigurationDialog
        service={configuration}
        onClose={() => setConfiguration('')}
        onSaved={() => {
          void refresh();
        }}
      />
      <ConnectionHealthGuide
        row={row}
        busy={busy}
        error={error}
        message={message}
        onClose={() => setSelected('')}
        onRecheck={checkSetup}
        onSetup={gotoSetup}
        onUpdate={
          row?.connector?.update?.available
            ? () => {
                setUpdateNode(row.connector);
                setSelected('');
              }
            : undefined
        }
        onEdit={
          row && edit(row)
            ? () => {
                const target = edit(row);
                setSelected('');
                if (target === 'truenas') setConfiguration(target);
                else choose(target);
              }
            : undefined
        }
        onRemove={row && removal(row) ? () => remove(row) : undefined}
      />
    </section>
  );
}
