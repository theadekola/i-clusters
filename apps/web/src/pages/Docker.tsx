import { PageFilter } from '../components/WorkspaceSearch';
import { tabKeys } from '../components/UI';
import { createPortal } from 'react-dom';
import { clusterStorageKey } from '../cluster-context';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import { isActionCancelled } from '../action-cancellation';
import RefreshButton from '../components/RefreshButton';
import { cardValue } from '../components/ReportLoading';
import ReportLoading from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import DockerUpdates from '../components/DockerUpdates';
import '../docker-layout.css';
import BrandIcon, { ServiceIcon, OSIcon } from '../components/BrandIcon';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import DockerHostSelector from '../components/DockerHostSelector';

import DockerEvents from './DockerEvents';
import DockerStacks from './DockerStacks';
import DockerVolumes from './DockerVolumes';
import DockerImages from './DockerImages';
import { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Container,
  Layers,
  Cpu,
  MemoryStick,
  Database,
  RefreshCw,
  Plus,
  Play,
  Square,
  RotateCcw,
  FileText,
  MoreVertical,
  Network,
  Settings,
  Activity,
  Terminal,
  Trash2,
  Download,
} from 'lucide-react';
import { useApi, useResourceRefresh } from '../hooks';
import { api, confirmedApi, setDockerHost } from '../api';
import { Card, Badge, Modal } from '../components/UI';
const bytes = (v: any) =>
  v == null
    ? 'Unknown'
    : `${(v / (v >= 1024 ** 3 ? 1024 ** 3 : 1024 ** 2)).toFixed(1)} ${v >= 1024 ** 3 ? 'GiB' : 'MiB'}`;
export default function Docker() {
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const reports = useResourceRefresh(['/docker']);
  const [tabActions, setTabActions] = useState<HTMLDivElement | null>(null);
  const renderActions = (actions: React.ReactNode) => (tabActions ? createPortal(actions, tabActions) : null);
  const live = useApi<any>('/docker', null),
    session = useApi<any>('/auth/me', null),
    data = live.error ? null : live.data,
    rows = data?.containers || [],
    host = data?.host;
  const inventoryLoading = live.loading && !data && !live.error;
  const role = session.data?.user?.role,
    admin = ['owner', 'admin'].includes(role || ''),
    operator = admin || role === 'operator',
    enabled = operator && !!host && !data?.readOnly;
  const [search, setSearch] = useState(''),
    [status, setStatus] = useState('all'),
    [page, setPage] = useState(0),
    [selectedId, setSelectedId] = useState(''),
    [logs, setLogs] = useState(''),
    [modal, setModal] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const [trackingUpdate, setTrackingUpdate] = useState(false);
  const [params, setParams] = useSearchParams(),
    tabs = ['Containers', 'Images', 'Volumes', 'Compose Stacks', 'Events', 'Updates'];
  const notificationHost = params.get('host');
  useEffect(() => {
    if (!notificationHost) return;
    let cancelled = false;
    const id = notificationHost === 'direct' ? '' : notificationHost;
    void api('/docker/hosts/' + encodeURIComponent(id || 'direct') + '/verify')
      .then(r => {
        if (cancelled) return;
        if (!r.host?.version) throw Error('The notification host could not be verified.');
        setDockerHost(id);
        const next = new URLSearchParams(params);
        next.delete('host');
        setParams(next, { replace: true });
      })
      .catch(e => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [notificationHost]);
  const view = tabs.includes(params.get('tab') || '') ? params.get('tab')! : 'Containers';
  const selected = rows.find((r: any) => r.id === selectedId);
  const [connection, setConnection] = useState(
    () => localStorage.getItem(clusterStorageKey('iclusters_docker_host')) || '',
  );
  const location = useLocation(),
    navigate = useNavigate();
  const logView = location.state?.dockerLogs;
  const actionPending = useRef(false);
  const logRequest = useRef(0),
    logController = useRef<AbortController | null>(null);
  const cancelLogs = () => {
    logRequest.current++;
    logController.current?.abort();
    logController.current = null;
  };
  const closeModal = () => {
    cancelLogs();
    setModal('');
    setLogs('');
  };
  useEffect(() => {
    const changed = () => {
      cancelLogs();
      setTrackingUpdate(false);
      setConnection(localStorage.getItem(clusterStorageKey('iclusters_docker_host')) || '');
      setSelectedId('');
      setModal('');
      setLogs('');
      setError('');
      setMessage('');
      setPage(0);
    };
    window.addEventListener('iclusters-connection', changed);
    return () => {
      window.removeEventListener('iclusters-connection', changed);
      cancelLogs();
    };
  }, []);
  useEffect(() => {
    if (data && selectedId && !selected) {
      closeModal();
      setSelectedId('');
      setMessage('The selected container is no longer reported. Select another container.');
    }
  }, [data, selectedId, selected]);
  useEffect(() => {
    closeModal();
    setPage(0);
    setSearch('');
    setStatus('all');
  }, [view]);
  const requestedContainer = params.get('container');
  useEffect(() => {
    if (!requestedContainer || notificationHost || live.loading || !data) return;
    const target = rows.find((item: any) => item.id === requestedContainer);
    const next = new URLSearchParams(params);
    next.delete('container');
    setParams(next, { replace: true });
    if (target) {
      setSearch(target.name);
      setSelectedId(target.id);
      setPage(0);
    } else setMessage('The linked container is no longer reported on this host.');
  }, [requestedContainer, notificationHost, live.loading, data]);
  const execute = async (
    path: string,
    method = 'POST',
    body: any = {},
    review?: { title?: string; description?: string },
  ) => {
    if (actionPending.current) return null;
    if (connection !== (localStorage.getItem(clusterStorageKey('iclusters_docker_host')) || '')) {
      closeModal();
      return null;
    }
    actionPending.current = true;
    setBusy(true);
    setError('');
    try {
      const r = await confirmedApi(path, { method, body: method === 'GET' ? undefined : JSON.stringify(body) }, review);
      if (connection === (localStorage.getItem(clusterStorageKey('iclusters_docker_host')) || ''))
        setMessage('Docker operation completed.');
      await live.refresh();
      return connection === (localStorage.getItem(clusterStorageKey('iclusters_docker_host')) || '') ? r : null;
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      if (connection === (localStorage.getItem(clusterStorageKey('iclusters_docker_host')) || '')) setError(e.message);
      return null;
    } finally {
      actionPending.current = false;
      setBusy(false);
    }
  };
  const action = (r: any, a: string) =>
    execute(
      `/actions/docker/container/${encodeURIComponent(r.id)}/${a}`,
      'POST',
      {},
      {
        title: `${a[0].toUpperCase() + a.slice(1)} container · ${r.name}`,
        description: `${a[0].toUpperCase() + a.slice(1)} ${r.name} on ${data?.host?.hostname || 'the selected Docker host'}. ${a === 'remove' ? 'This removes the container.' : a === 'stop' || a === 'restart' || a === 'pause' ? 'This can interrupt its services.' : 'This resumes the paused container.'}`,
      },
    );
  const readLogs = async (r: any) => {
    if (!r || !host) return;
    cancelLogs();
    const version = logRequest.current,
      controller = new AbortController();
    logController.current = controller;
    setSelectedId(r.id);
    setLogs('Loading logs...');
    setModal('Logs');
    try {
      const result = await api(`/docker/container/${encodeURIComponent(r.id)}/logs`, { signal: controller.signal });
      if (version === logRequest.current) setLogs(result.logs || 'No log output.');
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      if (version === logRequest.current && !controller.signal.aborted) setLogs(e.message);
    }
  };
  const inspect = (container: any) => {
    if (!host || notificationHost) return;
    navigate(location.pathname + location.search, {
      state: { ...location.state, dockerLogs: { id: container.id, connection } },
      preventScrollReset: true,
    });
  };
  const logId = logView?.connection === connection ? logView.id : null;
  const logAvailable = !!host && rows.some((r: any) => r.id === logId);
  useEffect(() => {
    if (logId && logAvailable) {
      void readLogs({ id: logId });
    } else if (modal === 'Logs') {
      closeModal();
    }
    return cancelLogs;
  }, [logId, logAvailable, connection]);
  const changeView = (v: string) => {
    closeModal();
    const next = new URLSearchParams(params);
    next.set('tab', v);
    setParams(next);
    setPage(0);
    setSearch('');
    setStatus('all');
  };
  const filtered = rows
      .filter(
        (r: any) =>
          (status === 'all' || r.status === status) &&
          `${r.name} ${r.image}`.toLowerCase().includes(search.toLowerCase()),
      )
      .sort(
        (a: any, b: any) => String(a.name).localeCompare(String(b.name)) || String(a.id).localeCompare(String(b.id)),
      ),
    pages = Math.max(1, Math.ceil(filtered.length / rowsPerPage)),
    actual = Math.min(page, pages - 1),
    shown = filtered.slice(actual * rowsPerPage, actual * rowsPerPage + rowsPerPage);
  const running = rows.filter((r: any) => r.status === 'running'),
    cpuRows = running.filter((r: any) => Number.isFinite(r.cpu)),
    memoryRows = running.filter((r: any) => Number.isFinite(r.memory)),
    cpu = cpuRows.length
      ? cpuRows.reduce((s: number, r: any) => s + r.cpu, 0)
      : running.length
        ? null
        : host
          ? 0
          : null,
    memory = memoryRows.length
      ? memoryRows.reduce((s: number, r: any) => s + r.memory, 0)
      : running.length
        ? null
        : host
          ? 0
          : null;
  const engineReported = !!host && Array.isArray(data?.containers);
  const inventoryUnavailable = !engineReported && !rows.length;
  const stopped = rows.filter((row: any) => ['exited', 'stopped'].includes(row.status)).length;
  const other = rows.length - running.length - stopped;
  const containerSummary = engineReported ? (
    <>
      <span>
        {running.length} running · {stopped} stopped
      </span>
      {other > 0 && (
        <>
          {' '}
          · <span>Other</span> {other}
        </>
      )}
    </>
  ) : rows.length ? (
    `${rows.length} reported`
  ) : (
    'Inventory incomplete or unavailable'
  );
  const resourceKey = ({ Images: 'images', Volumes: 'volumes', 'Compose Stacks': 'stacks' } as any)[view],
    resourceRows = (data?.[resourceKey] || []).filter((r: any) =>
      Object.values(r).join(' ').toLowerCase().includes(search.toLowerCase()),
    );
  const submit = async (e: any) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const body: any = Object.fromEntries(form);
    if (modal === 'Create Container') body.start = form.has('start');
    const path =
      modal === 'Prune'
        ? `/docker/prune/${body.kind}`
        : modal === 'Create Container'
          ? '/docker/container'
          : modal === 'Create Volume'
            ? '/docker/volume'
            : '/docker/network';
    if (await execute(path, 'POST', body)) setModal('');
  };
  const resourceView = ['Images', 'Volumes', 'Compose Stacks', 'Events', 'Updates'].includes(view),
    standalone = resourceView;
  const connectionFeedback = (
    <>
      {' '}
      {(live.error || error) && (
        <p className="error" role="alert">
          {live.error || error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {host && data?.note && <p className="muted">{data.note}</p>}
    </>
  );
  const hostSelector = (
    <DockerHostSelector
      compact
      onSelected={
        notificationHost
          ? () => {
              const next = new URLSearchParams(params);
              next.delete('host');
              setParams(next, { replace: true });
              setError('');
            }
          : undefined
      }
    />
  );
  const navigation = (
    <div className="tabs" role="tablist" onKeyDown={tabKeys} aria-label="Docker resources">
      {['Containers', 'Images', 'Volumes', 'Compose Stacks', 'Events', 'Updates'].map(v => (
        <button
          role="tab"
          tabIndex={view === v ? 0 : -1}
          aria-selected={view === v}
          className={view === v ? 'active' : ''}
          key={v}
          onClick={() => changeView(v)}
        >
          {(() => {
            const Icon = (
              {
                Containers: Container,
                Images: Layers,
                Volumes: Database,
                'Compose Stacks': Layers,
                Events: Activity,
                Updates: Download,
                Settings: Settings,
              } as any
            )[v];
            return <Icon size={14} />;
          })()}
          {v}
        </button>
      ))}
    </div>
  );
  return (
    <section className="docker-manager">
      <div className="page-header docker-page-header">
        <div>
          <div className="docker-host-heading">
            <h1>
              <BrandIcon brand="docker" size={27} />
              <span className="docker-host-name">
                Docker Host: {host?.hostname || (inventoryLoading ? <ReportLoading inline /> : 'Not connected')}
              </span>
            </h1>
            <Badge tone={host ? 'green' : 'gray'}>
              {host ? 'Connected' : inventoryLoading ? <ReportLoading inline /> : 'Unavailable'}
            </Badge>
          </div>
          <p className="muted">Manage live containers, images, volumes and networks.</p>
          {host?.os && (
            <small className="docker-host-os">
              <OSIcon hints={[host.os]} size={18} /> {host.os}
            </small>
          )}
        </div>
        <div className="docker-command-bar">
          {hostSelector}
          <div className="header-actions">
            <RefreshButton
              className="btn secondary"
              aria-busy={live.loading || busy || reports.refreshing}
              disabled={live.loading || busy || reports.refreshing}
              onClick={reports.refresh}
            >
              <RefreshCw size={15} />
              Refresh Docker
            </RefreshButton>
            {role === 'owner' && (
              <Link
                className="btn primary"
                to={host || inventoryLoading ? '/settings?tab=Connections' : '/settings?tab=Connections&setup=docker'}
              >
                {host || inventoryLoading ? 'Manage Connections' : 'Connect a Docker Host'}
              </Link>
            )}
            <div className="docker-tab-actions" ref={setTabActions} />
          </div>
        </div>
      </div>

      {connectionFeedback}
      {!standalone && host && !notificationHost && (
        <div className="docker-stats metric-grid">
          {[
            [Container, data ? rows.length : 'Unknown', 'Containers', `${running.length} running`],
            [Layers, data?.images?.length ?? 'Unknown', 'Images', 'Reported image inventory'],
            [
              Cpu,
              cpu == null ? 'Unknown' : `${cpu.toFixed(1)}%`,
              'Container CPU',
              `${cpuRows.length}/${running.length} running containers measured · ${host?.cores ?? 'Unknown'} host cores`,
            ],
            [
              MemoryStick,
              bytes(memory),
              'Container Memory',
              `${memoryRows.length}/${running.length} running containers measured · ${bytes(host?.memoryTotal)} host capacity`,
            ],
            [
              Database,
              data?.volumes?.length ?? 'Unknown',
              'Volumes',
              `${data?.networks?.length ?? 'Unknown'} networks`,
            ],
          ].map(([Icon, value, label, sub]: any) => (
            <Card className="vm-stat" key={label}>
              <span className="vm-stat-icon">
                <Icon size={24} />
              </span>
              <div>
                <small>{label}</small>
                <strong>{cardValue(value, live)}</strong>
                <small className="muted">{sub}</small>
              </div>
            </Card>
          ))}
        </div>
      )}

      {notificationHost || (!host && !(view === 'Updates' && trackingUpdate)) ? (
        <>
          {navigation}
          <p className="muted" role="status">
            {inventoryLoading || (notificationHost && !error) ? (
              <ReportLoading />
            ) : (
              'Connect a Docker host to view its resources.'
            )}
          </p>
        </>
      ) : view === 'Updates' ? (
        <DockerUpdates
          onTrackingChange={setTrackingUpdate}
          renderActions={renderActions}
          navigation={navigation}
          key={connection}
          owner={role === 'owner'}
          userId={session.data?.user?.sub}
          onUpdated={() => {
            void live.refresh();
          }}
        />
      ) : view === 'Events' ? (
        <DockerEvents renderActions={renderActions} key={connection} navigation={navigation} host={host} />
      ) : view === 'Images' ? (
        <DockerImages
          renderActions={renderActions}
          key={connection}
          navigation={navigation}
          data={data}
          enabled={enabled}
          admin={admin}
          refresh={reports.refresh}
        />
      ) : view === 'Volumes' ? (
        <DockerVolumes
          renderActions={renderActions}
          key={connection}
          navigation={navigation}
          data={data}
          enabled={enabled}
          admin={admin}
          refresh={reports.refresh}
        />
      ) : view === 'Compose Stacks' ? (
        <DockerStacks
          renderActions={renderActions}
          key={connection}
          navigation={navigation}
          data={data}
          enabled={enabled}
          refresh={reports.refresh}
        />
      ) : (
        <>
          {navigation}
          <div className="docker-workspace">
            <Card className="vm-list-card">
              <div className="vm-toolbar">
                <h3>
                  {view} <small className="docker-counts">{containerSummary}</small>
                </h3>
                {resourceKey || view === 'Containers' ? (
                  <PageFilter
                    apply={value => {
                      setSearch(value);
                      setPage(0);
                    }}
                  >
                    <input
                      aria-label="Search Docker resources"
                      placeholder="Search resources..."
                      value={search}
                      onInput={e => {
                        setSearch(e.currentTarget.value);
                        setPage(0);
                      }}
                    />
                  </PageFilter>
                ) : null}
                {view === 'Containers' && (
                  <select
                    aria-label="Container status"
                    value={status}
                    onChange={e => {
                      setStatus(e.target.value);
                      setPage(0);
                    }}
                  >
                    <option value="all">All Status</option>
                    {Array.from(new Set(rows.map((r: any) => r.status))).map((s: any) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                )}
              </div>
              {view === 'Containers' ? (
                <>
                  <div className="table-wrap">
                    <table className="docker-table">
                      <thead>
                        <tr>
                          {['Name / Image', 'Status', 'Ports', 'CPU', 'Memory', 'Actions'].map(s => (
                            <th key={s}>{s}</th>
                          ))}
                        </tr>
                      </thead>
                      <SelectionBody>
                        {shown.map((r: any) => (
                          <InspectableRow
                            key={r.id}
                            className={selected?.id === r.id ? 'selected' : ''}
                            aria-label={`Container ${r.name}`}
                            onInspect={() => {
                              cancelLogs();
                              setSelectedId(r.id);
                              setError('');
                              setModal('Container Actions');
                            }}
                          >
                            <td>
                              <span className="docker-container-name">
                                <ServiceIcon image={r.image} size={21} />
                                <b>{r.name}</b>
                              </span>
                              <small className="docker-row-host">{host?.hostname || r.host || 'Unknown'}</small>
                              <small className="docker-image" title={r.image}>
                                {r.image || 'Unknown'}
                              </small>
                            </td>
                            <td>
                              <Badge tone={r.status === 'running' ? 'green' : 'gray'}>{r.status}</Badge>
                            </td>
                            <td>{r.ports || 'Not reported'}</td>
                            <td>{r.cpu == null ? 'Unknown' : `${r.cpu}%`}</td>
                            <td>{bytes(r.memory)}</td>
                            <td>
                              <div className="table-actions">
                                <button
                                  className="icon-btn container-logs"
                                  title="Logs"
                                  aria-label="Logs"
                                  aria-description={r.name}
                                  disabled={!host || !!notificationHost}
                                  onClick={() => inspect(r)}
                                >
                                  <FileText size={16} />
                                </button>
                                <button
                                  className="icon-btn"
                                  disabled={!!notificationHost}
                                  aria-label={`Actions for ${r.name}`}
                                  onClick={event => {
                                    event.stopPropagation();
                                    cancelLogs();
                                    setSelectedId(r.id);
                                    setError('');
                                    setModal('Container Actions');
                                  }}
                                >
                                  <MoreVertical size={16} />
                                </button>
                              </div>
                              {r.statsError && (
                                <details className="docker-reading-error">
                                  <summary>Stats unavailable</summary>
                                  {r.statsError}
                                </details>
                              )}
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
                      ) : inventoryUnavailable ? (
                        'Docker inventory unavailable'
                      ) : (
                        'No matching containers reported.'
                      )}
                    </p>
                  )}
                  {!inventoryUnavailable && (
                    <Pagination
                      className="vm-pagination"
                      label="Containers"
                      total={filtered.length}
                      page={actual}
                      pageSize={rowsPerPage}
                      onPageChange={setPage}
                      onPageSizeChange={setRowsPerPage}
                    />
                  )}
                </>
              ) : resourceKey ? (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Details</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {resourceRows.map((r: any) => (
                        <tr key={r.id}>
                          <td>{r.name}</td>
                          <td>
                            {view === 'Images'
                              ? `${bytes(r.size)} · ${r.created ? new Date(r.created * 1000).toLocaleString() : 'Unknown'}`
                              : view === 'Volumes'
                                ? `${r.driver} · ${r.mountpoint}`
                                : `${r.containers} containers`}
                          </td>
                          <td>
                            <div className="table-actions">
                              {view === 'Compose Stacks'
                                ? ['start', 'stop', 'restart'].map(a => (
                                    <button
                                      className="btn secondary small"
                                      aria-busy={!!busy}
                                      disabled={!enabled || busy}
                                      key={a}
                                      onClick={() => execute(`/docker/stack/${encodeURIComponent(r.id)}/${a}`)}
                                    >
                                      {a}
                                    </button>
                                  ))
                                : view === 'Volumes' && (
                                    <button
                                      className="btn secondary small"
                                      aria-busy={!!busy}
                                      disabled={!admin || !host || busy}
                                      onClick={() => execute(`/docker/volume/${encodeURIComponent(r.id)}`, 'DELETE')}
                                    >
                                      Remove
                                    </button>
                                  )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!resourceRows.length && <p className="muted">No resources reported.</p>}
                </div>
              ) : (
                <>
                  <h3>Docker Connection</h3>
                  <p className="muted">
                    Automatic node connections are managed above. An optional direct Engine connection can be configured
                    here for hosts outside Proxmox.
                  </p>
                  <p className="muted">Saved direct connection settings apply immediately.</p>
                </>
              )}
            </Card>
          </div>
        </>
      )}
      <Modal
        open={!!modal}
        title={modal === 'Logs' ? `Logs: ${selected?.name}` : modal}
        onClose={() => {
          if (busy) return;
          if (modal === 'Logs' && logId) navigate(-1);
          else closeModal();
        }}
      >
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {modal === 'Logs' ? (
          <>
            <pre className="task-log">{logs}</pre>
            <RefreshButton
              indicator
              className="btn secondary"
              disabled={!selected || !host}
              onClick={() => readLogs(selected)}
            >
              Refresh Logs
            </RefreshButton>
          </>
        ) : modal === 'Container Actions' ? (
          <>
            <h3>{selected?.name}</h3>
            <dl className="task-details">
              {Object.entries({
                Image: selected?.image,
                Status: selected?.status,
                Ports: selected?.ports || 'Not reported',
                CPU: selected?.cpu == null ? 'Unknown' : `${selected.cpu}%`,
                Memory: bytes(selected?.memory),
              }).map(([key, value]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <div className="header-actions">
              {['start', 'stop', 'restart', 'pause', 'unpause', 'remove'].map(a => (
                <button
                  className="btn secondary"
                  key={a}
                  aria-busy={!!busy}
                  disabled={
                    !enabled ||
                    busy ||
                    !selected ||
                    (a === 'remove' && !admin) ||
                    (a === 'start' && !['created', 'exited'].includes(selected?.status)) ||
                    (['stop', 'restart'].includes(a) && !['running', 'paused'].includes(selected?.status)) ||
                    (a === 'pause' && selected?.status !== 'running') ||
                    (a === 'unpause' && selected?.status !== 'paused')
                  }
                  onClick={async () => {
                    if (await action(selected, a)) setModal('');
                  }}
                >
                  {a}
                </button>
              ))}
              <button
                className="btn secondary"
                aria-busy={!!busy}
                disabled={busy || !selected || !host}
                onClick={() => inspect(selected)}
              >
                <FileText size={14} />
                Logs
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={submit} className="form-grid">
            {modal === 'Prune' ? (
              <label>
                Unused resource type
                <select name="kind">
                  {['containers', 'images', 'volumes', 'networks'].map(k => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
            ) : (
              <label>
                Name
                <input name="name" required />
              </label>
            )}
            {modal === 'Create Container' && (
              <>
                <label>
                  Image
                  <input name="image" required placeholder="nginx:alpine" />
                </label>
                <label>
                  <input name="start" type="checkbox" /> Start immediately
                </label>
                <label>
                  Port mappings (optional)
                  <input name="ports" placeholder="8080:80" />
                </label>
              </>
            )}
            <button className="btn primary" aria-busy={busy} disabled={busy}>
              {busy ? 'Working...' : 'Submit'}
            </button>
          </form>
        )}
      </Modal>
    </section>
  );
}
