import { Translated } from '../i18n/render';
import { PageFilter } from '../components/WorkspaceSearch';
import { documentation } from '../documentation';
import { isActionCancelled } from '../action-cancellation';
import BrandIcon from '../components/BrandIcon';
import RefreshButton from '../components/RefreshButton';
import { cardValue } from '../components/ReportLoading';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import ReportLoading from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import { useState, useRef } from 'react';
import {
  Layers,
  Play,
  Square,
  Container,
  RotateCcw,
  Search,
  Eye,
  RefreshCw,
  FileText,
  Network,
  Database,
} from 'lucide-react';
import { api, confirmedApi } from '../api';
import { Card, Badge, Modal } from '../components/UI';
export default function DockerStacks({
  renderActions,
  navigation,
  hostSelector,
  data,
  enabled,
  refresh,
}: {
  renderActions?: (actions: React.ReactNode) => React.ReactNode;
  navigation?: import('react').ReactNode;
  hostSelector?: import('react').ReactNode;
  data: any;
  enabled: boolean;
  refresh: () => Promise<any>;
}) {
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const rows = data?.containers || [],
    stacks = data?.stacks || [];
  const members = (s: any) => rows.filter((c: any) => c.labels?.['com.docker.compose.project'] === s.name);
  const state = (s: any) => {
    const cs = members(s),
      n = cs.filter((c: any) => c.status === 'running').length;
    return n === cs.length && n > 0 ? 'Running' : n === 0 ? 'Stopped' : 'Partial';
  };
  const services = (s: any) => [
    ...new Set(
      members(s)
        .map((c: any) => c.labels?.['com.docker.compose.service'])
        .filter(Boolean),
    ),
  ];
  const [search, setSearch] = useState(''),
    [filter, setFilter] = useState('all'),
    [page, setPage] = useState(0),
    [id, setId] = useState(''),
    [modal, setModal] = useState(''),
    [logs, setLogs] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState('');
  const filtered = stacks.filter(
    (s: any) =>
      `${s.name} ${services(s).join(' ')} ${members(s)
        .map((c: any) => c.name)
        .join(' ')}`
        .toLowerCase()
        .includes(search.toLowerCase()) &&
      (filter === 'all' || state(s) === filter),
  );
  const pages = Math.max(1, Math.ceil(filtered.length / rowsPerPage)),
    current = Math.min(page, pages - 1),
    selected = filtered.find((s: any) => s.id === id) || filtered[0],
    cs = selected ? members(selected) : [];
  const label = (name: string) =>
    [...new Set(cs.map((c: any) => c.labels?.[name]).filter(Boolean))].join(', ') || 'Not reported';
  const action = async (a: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await confirmedApi(`/docker/stack/${encodeURIComponent(selected.id)}/${a}`, { method: 'POST', body: '{}' });
      setNotice(`Stack ${a} completed.`);
      await refresh();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
      try {
        await refresh();
      } catch {}
    } finally {
      setBusy(false);
    }
  };
  const request = useRef(0);
  const log = async (c: any) => {
    const version = ++request.current;
    setModal(`Logs: ${c.name}`);
    setLogs('Loading...');
    try {
      const result = await api(`/docker/container/${encodeURIComponent(c.id)}/logs`);
      if (version === request.current) setLogs(result.logs || 'No log output.');
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      if (version === request.current) setLogs(e.message);
    }
  };
  const inspect = async () => {
    setModal('Inspect Stack');
    setLogs('Loading...');
    try {
      const result = await Promise.all(
        cs.map(async (c: any) => ({
          name: c.name,
          id: c.id,
          status: c.status,
          service: c.labels?.['com.docker.compose.service'],
          mounts: c.mounts || [],
          image: c.image,
        })),
      );
      setLogs(JSON.stringify(result, null, 2));
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setLogs(e.message);
    }
  };
  const headerActions = (
    <>
      {!renderActions && (
        <RefreshButton className="btn secondary" aria-busy={busy} disabled={busy} onClick={refresh}>
          <RefreshCw size={14} />
          Refresh
        </RefreshButton>
      )}
      <a className="btn secondary" href={documentation.compose} rel="noreferrer">
        Compose Documentation
      </a>
    </>
  );
  return (
    <div className="compose-manager">
      {renderActions ? (
        renderActions(headerActions)
      ) : (
        <div className="volume-header docker-page-header">
          <div>
            <h2>
              <BrandIcon brand="docker" size={24} />
              Compose Stacks
            </h2>
            <p className="muted">Monitor and control applications discovered from Docker Compose labels.</p>
          </div>
          {hostSelector}
          <div className="header-actions">{headerActions}</div>
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}

      <div className="volume-summary metric-grid">
        {[
          [Layers, 'Total Stacks', stacks.length],
          [Play, 'Running', stacks.filter((s: any) => state(s) === 'Running').length],
          [Square, 'Stopped', stacks.filter((s: any) => state(s) === 'Stopped').length],
          [Container, 'Total Containers', stacks.reduce((n: number, s: any) => n + members(s).length, 0)],
        ].map(([Icon, title, value]: any) => (
          <Card className="compose-stat" key={title}>
            <span className="compose-stat-icon">
              <Icon size={24} />
            </span>
            <div>
              <small>{title}</small>
              <strong>{cardValue(data?.host ? value : 'Unknown', { data })}</strong>
              <small className="muted">
                {title === 'Running' || title === 'Stopped'
                  ? `${stacks.length ? Math.round((value / stacks.length) * 100) : 0}% of reported stacks`
                  : title === 'Total Containers'
                    ? 'Across all stacks'
                    : 'Compose project inventory'}
              </small>
            </div>
          </Card>
        ))}
      </div>
      {navigation}
      <div className="compose-workspace">
        <Card>
          <div className="volume-toolbar">
            <h3>Stacks</h3>
            <PageFilter
              apply={value => {
                setSearch(value);
                setPage(0);
              }}
            >
              <label className="compose-search">
                <Search size={14} />
                <input
                  aria-label="Search stacks"
                  placeholder="Search stack or service..."
                  value={search}
                  onChange={e => {
                    setSearch(e.target.value);
                    setPage(0);
                  }}
                />
              </label>
            </PageFilter>
            <select
              aria-label="Stack status"
              value={filter}
              onChange={e => {
                setFilter(e.target.value);
                setPage(0);
              }}
            >
              <option value="all">All Status</option>
              {['Running', 'Stopped', 'Partial'].map(s => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {['Name', 'Services', 'Containers', 'Status', 'Actions'].map(t => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <SelectionBody>
                {filtered.slice(current * rowsPerPage, current * rowsPerPage + rowsPerPage).map((s: any) => (
                  <InspectableRow
                    onInspect={() => {
                      setId(s.id);
                      setError('');
                    }}
                    aria-label={`View stack ${s.name}`}
                    key={s.id}
                    className={selected?.id === s.id ? 'image-selected' : ''}
                  >
                    <td>
                      <span className="resource-identity image-name">
                        <Layers size={16} />
                        {s.name}
                      </span>
                    </td>
                    <td>{services(s).length || 'Not reported'}</td>
                    <td>
                      {members(s).filter((c: any) => c.status === 'running').length}/{members(s).length} running
                    </td>
                    <td>
                      <Badge tone={state(s) === 'Running' ? 'green' : state(s) === 'Partial' ? 'yellow' : 'gray'}>
                        {state(s)}
                      </Badge>
                    </td>
                    <td>
                      <button
                        className="btn secondary small"
                        aria-label={`View ${s.name}`}
                        onClick={() => {
                          setId(s.id);
                          setError('');
                        }}
                      >
                        <Eye size={14} />
                        View
                      </button>
                    </td>
                  </InspectableRow>
                ))}
              </SelectionBody>
            </table>
          </div>
          {!filtered.length && (
            <p className="muted">
              No matching Compose projects reported. Connect Docker Engine to discover its Compose labels.
            </p>
          )}
          <Pagination
            className="vm-pagination"
            label="Stacks"
            total={filtered.length}
            page={current}
            pageSize={rowsPerPage}
            onPageChange={setPage}
            onPageSizeChange={setRowsPerPage}
          />
        </Card>
        <Card className="compose-details">
          {selected ? (
            <>
              <h3>Stack Details</h3>
              <h3 className="compose-selected-title">
                <span className="compose-app-icon">
                  <Layers size={25} />
                </span>
                {selected.name} <Badge tone={state(selected) === 'Running' ? 'green' : 'gray'}>{state(selected)}</Badge>
              </h3>
              <dl className="task-details">
                {Object.entries({
                  Location: label('com.docker.compose.project.working_dir'),
                  'Compose Files': label('com.docker.compose.project.config_files'),
                  Services: services(selected).join(', ') || 'Not reported',
                  Containers: cs.length,
                  Volumes:
                    [
                      ...new Set(
                        cs.flatMap((c: any) =>
                          (c.mounts || []).filter((m: any) => m.Type === 'volume').map((m: any) => m.Name),
                        ),
                      ),
                    ].join(', ') || 'None reported',
                  Networks:
                    [...new Set(cs.flatMap((c: any) => Object.keys(c.networks || {})))].join(', ') || 'None reported',
                  'Compose Version': label('com.docker.compose.version'),
                }).map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
              <div className="header-actions">
                {['start', 'stop', 'restart'].map(a => (
                  <button
                    className={a === 'stop' ? 'btn danger' : a === 'restart' ? 'btn primary' : 'btn secondary'}
                    key={a}
                    aria-busy={!!busy}
                    disabled={
                      !enabled ||
                      busy ||
                      (a === 'start' && state(selected) === 'Running') ||
                      (a === 'stop' && state(selected) === 'Stopped')
                    }
                    onClick={() => action(a)}
                  >
                    {a === 'start' ? <Play size={14} /> : a === 'stop' ? <Square size={14} /> : <RotateCcw size={14} />}{' '}
                    {a[0].toUpperCase() + a.slice(1)}
                  </button>
                ))}
              </div>
              <div className="header-actions compose-quick">
                <button className="btn secondary small" onClick={inspect}>
                  <Eye size={14} />
                  Inspect Services
                </button>
              </div>
            </>
          ) : (
            <p>Select a stack to see details.</p>
          )}
        </Card>
      </div>
      <div className="compose-bottom">
        <Card>
          <h3>Services {selected ? `· ${selected.name}` : ''}</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Service</th>
                  <th>Container</th>
                  <th>Image</th>
                  <th>Status</th>
                  <th>Logs</th>
                </tr>
              </thead>
              <SelectionBody>
                {cs.map((c: any) => (
                  <InspectableRow key={c.id} onInspect={() => log(c)} aria-label={`Service ${c.name}`}>
                    <td>{c.labels?.['com.docker.compose.service'] || 'Not reported'}</td>
                    <td>{c.name}</td>
                    <td>{c.image}</td>
                    <td>
                      <Badge tone={c.status === 'running' ? 'green' : 'gray'}>{c.status}</Badge>
                    </td>
                    <td>
                      <button className="btn secondary small" disabled={!data?.host} onClick={() => log(c)}>
                        <FileText size={13} />
                        View Logs
                      </button>
                    </td>
                  </InspectableRow>
                ))}
              </SelectionBody>
            </table>
          </div>
        </Card>
        <Card className="compose-inventory">
          <h3>
            <FileText size={16} /> Stack Inventory
          </h3>
          <pre className="compose-code">
            {selected ? (
              JSON.stringify(
                {
                  project: selected.name,
                  services: cs.map((c: any) => ({
                    service: c.labels?.['com.docker.compose.service'] || c.name,
                    image: c.image,
                    status: c.status,
                  })),
                },
                null,
                2,
              )
            ) : (
              <Translated text="Select a stack to view its inventory." />
            )}
          </pre>
          <small className="muted">
            Reported service inventory. Original Compose files and environment variables require host access.
          </small>
        </Card>
      </div>
      <Modal
        open={!!modal}
        title={modal}
        onClose={() => {
          request.current++;
          setModal('');
        }}
      >
        <pre className="task-log">{logs === 'Loading...' ? <ReportLoading /> : logs}</pre>
      </Modal>
    </div>
  );
}
