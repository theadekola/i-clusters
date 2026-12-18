import { Translated } from '../i18n/render';
import { PageFilter } from '../components/WorkspaceSearch';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import { isActionCancelled } from '../action-cancellation';
import ProxmoxSectionHeader from '../components/ProxmoxSectionHeader';
import PageIcon from '../components/PageIcon';
import RefreshButton from '../components/RefreshButton';
import DistributionSummary from '../components/DistributionSummary';
import ReportLoading from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import { taskCategory, taskLabel, taskHistory, taskStatusColor } from '../task-presentation';
import { taskState, inventoryComplete } from '../proxmox-state';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Play,
  CheckCircle,
  AlertTriangle,
  Clock,
  RefreshCw,
  ExternalLink,
  Search,
  FileText,
  Monitor,
  Box,
  Archive,
  X,
  Eye,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Legend } from 'recharts';
import { useApi, useResourceRefresh, useRefreshHandler } from '../hooks';
import { api, confirmedApi } from '../api';
import { Card, Badge, Modal } from '../components/UI';
const state = taskState;
const seconds = (t: any) =>
  Number.isFinite(t.starttime) ? Math.max(0, (t.endtime ?? Date.now() / 1000) - t.starttime) : null;
const duration = (v: any) =>
  v == null ? 'Unknown' : v < 60 ? `${Math.floor(v)}s` : `${Math.floor(v / 60)}m ${Math.floor(v % 60)}s`;
const colors = ['#22c55e', '#3b82f6', '#ef4444', '#a855f7', '#f59e0b', '#14b8a6'];
export default function ProxmoxTasks({
  navigation,
  role,
  clusterUrl,
  hours,
  data,
  restartId = '',
  requestedTask = '',
}: {
  requestedTask?: string;
  restartId?: string;
  navigation?: import('react').ReactNode;
  data?: any;
  role?: string;
  clusterUrl?: string;
  hours: string;
}) {
  const taskPath = restartId ? '/maintenance/restarts/' + encodeURIComponent(restartId) + '/history' : '/proxmox/tasks';
  const reports = useResourceRefresh([taskPath]);
  const readTask = useRef<null | (() => Promise<void>)>(null);
  useRefreshHandler(taskPath, async () => {
    if (readTask.current) {
      setLogLoading(true);
      await readTask.current();
    }
  });
  const refresh = reports.refresh;
  const live = useApi<any>(`${taskPath}?hours=${hours}`, null),
    navigate = useNavigate(),
    rows = live.data?.tasks || [];
  const [search, setSearch] = useState(''),
    [category, setCategory] = useState('all'),
    [node, setNode] = useState('all'),
    [status, setStatus] = useState('all'),
    [type, setType] = useState('all'),
    [page, setPage] = useState(0),
    [size, setSize] = useState(10),
    [selected, setSelected] = useState<any>(null),
    [details, setDetails] = useState<any>(null),
    [logs, setLogs] = useState<any[]>([]),
    [offset, setOffset] = useState(0),
    [auto, setAuto] = useState(true),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [logLoading, setLogLoading] = useState(false),
    [run, setRun] = useState(false),
    [historyDays, setHistoryDays] = useState('7');
  const historyLive = useApi<any>(`${taskPath}?hours=${Number(historyDays) * 24}`, null);
  const openedReceipt = useRef('');
  const receipt = live.data?.restart;
  useEffect(() => {
    if (!receipt) return;
    const upid = requestedTask || receipt.task;
    if (!upid || openedReceipt.current === upid) return;
    const item = live.data.tasks.find((t: any) => t.upid === upid);
    if (!item && upid !== receipt.task) {
      setError('The selected task is outside the returned guest history.');
      return;
    }
    openedReceipt.current = upid;
    setSelected(
      item || {
        node: receipt.node,
        id: receipt.guest,
        upid,
        type: (receipt.kind === 'vm' ? 'qm' : 'vz') + receipt.operation,
        starttime: Date.parse(receipt.attempt_at) / 1000,
      },
    );
    setOffset(0);
  }, [receipt, live.data, requestedTask]);
  const selectionVersion = useRef(0),
    mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      selectionVersion.current++;
    };
  }, []);
  const logBox = useRef<HTMLPreElement>(null),
    admin = ['owner', 'admin'].includes(role || '');
  const filtered = rows.filter(
    (t: any) =>
      (node === 'all' || t.node === node) &&
      (status === 'all' || state(t) === status) &&
      (type === 'all' || t.type === type) &&
      (category === 'all' || taskCategory(t.type || '') === category) &&
      [t.upid, t.id, t.node, t.type, t.user, t.status].join(' ').toLowerCase().includes(search.toLowerCase()),
  );
  useEffect(() => setPage(0), [search, node, status, type, category, size, hours]);
  const pages = Math.max(1, Math.ceil(filtered.length / size)),
    shown = filtered.slice(Math.min(page, pages - 1) * size, (Math.min(page, pages - 1) + 1) * size);
  useEffect(() => {
    if (!selected) {
      readTask.current = null;
      setLogLoading(false);
      return;
    }
    let active = true,
      timer: any,
      failures = 0;
    setLogs([]);
    setLogLoading(true);
    let pending: Promise<void> | null = null;
    const load = () => {
      if (pending) return pending;
      pending = (async () => {
        try {
          const path = `/tasks/${encodeURIComponent(selected.node)}/${encodeURIComponent(selected.upid)}`;
          const [d, l] = await Promise.all([api(path), api(`${path}/log?start=${offset}`)]);
          if (!active) return;
          setDetails(d);
          setLogs(l.logs || []);
          setLogLoading(false);
          setError('');
          failures = 0;
          if (state(d) === 'Running') timer = window.setTimeout(load, 5000);
        } catch (e: any) {
          if (isActionCancelled(e)) return;
          if (!active) return;
          setLogLoading(false);
          setError(e.message);
          if (![401, 403, 404].includes(e.status))
            timer = window.setTimeout(load, Math.min(30000, 5000 * 2 ** failures++));
        }
      })().finally(() => {
        pending = null;
      });
      return pending;
    };
    readTask.current = async () => {
      window.clearTimeout(timer);
      await load();
    };
    load();
    return () => {
      active = false;
      readTask.current = null;
      window.clearTimeout(timer);
    };
  }, [selected?.upid, selected?.node, offset]);
  useEffect(() => {
    if (auto && logBox.current) logBox.current.scrollTop = logBox.current.scrollHeight;
  }, [logs, auto]);
  const select = (t: any) => {
    if (selected?.upid === t.upid && selected?.node === t.node) return;
    selectionVersion.current++;
    setSelected(t);
    setDetails(null);
    setLogs([]);
    setOffset(0);
    setError('');
  };
  useEffect(() => setPage(p => Math.min(p, pages - 1)), [pages]);
  const close = () => {
    selectionVersion.current++;
    setSelected(null);
    setDetails(null);
    setLogs([]);
    setLogLoading(false);
    setError('');
  };
  const target = (t: any) => {
    const guest = [...(data?.vms || []), ...(data?.lxc || [])].find(
      (g: any) => g.node === t.node && String(g.id) === String(t.id),
    );
    return guest ? `${guest.name} (${t.id})` : t.id || '--';
  };
  const stop = async () => {
    if (!selected || busy) return;
    const target = selected,
      version = selectionVersion.current,
      isCurrent = () => mounted.current && version === selectionVersion.current;
    setBusy(true);
    setError('');
    try {
      const path = `/tasks/${encodeURIComponent(target.node)}/${encodeURIComponent(target.upid)}`;
      await confirmedApi(path, { method: 'DELETE' });
      await live.refresh();
      if (!isCurrent()) return;
      const result = await api(path);
      if (isCurrent()) setDetails(result);
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      if (isCurrent()) setError(e.message);
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  const finished = rows.filter(
      (t: any) => Number.isFinite(t.endtime) && Number.isFinite(t.starttime) && t.endtime >= t.starttime,
    ),
    avg = finished.length ? finished.reduce((s: number, t: any) => s + (seconds(t) || 0), 0) / finished.length : null;
  const distribution = (key: (t: any) => string) =>
    Object.entries(
      rows.reduce((a: any, t: any) => {
        const k = key(t);
        a[k] = (a[k] || 0) + 1;
        return a;
      }, {}),
    ).map(([name, value]) => ({ name, value }));
  const history = taskHistory(historyLive.error ? [] : historyLive.data?.tasks || [], state);
  const visibleTypes = distribution(t => taskCategory(t.type || '')),
    visibleStatuses = distribution(state);
  const chart = (title: string, items: any[], filter: 'type' | 'status') => (
    <Card className="task-ring-card">
      <h3>{title}</h3>
      <DistributionSummary
        items={items.map((d: any, i: number) => ({
          id: d.name,
          name: d.name,
          value: d.value,
          color: filter === 'status' ? taskStatusColor[d.name] || colors[i % colors.length] : colors[i % colors.length],
          onClick: () => {
            if (filter === 'status') setStatus(d.name);
            else {
              setSearch('');
              setType('all');
              setCategory(d.name);
            }
          },
        }))}
        total={rows.length.toLocaleString()}
        label="Total tasks"
      />
    </Card>
  );
  return (
    <section className="task-manager">
      <ProxmoxSectionHeader
        title={
          <>
            <PageIcon name="monitoring" className="page-title-icon" />
            Tasks &amp; Logs
          </>
        }
        description="Live cluster operations and node task logs."
        actions={
          <>
            {!navigation && (
              <RefreshButton
                className="btn secondary"
                aria-busy={live.loading || reports.refreshing || logLoading}
                disabled={live.loading || reports.refreshing || logLoading}
                onClick={refresh}
              >
                <RefreshCw size={15} /> Refresh
              </RefreshButton>
            )}
            <button className="btn primary" onClick={() => setRun(true)} disabled={!admin}>
              <Play size={15} /> Run Task
            </button>
          </>
        }
      />
      {receipt && (
        <p>
          <b>{receipt.name}</b> ({receipt.node} / {receipt.guest}){' '}
          <button
            type="button"
            className="btn secondary small"
            onClick={() => navigate('/proxmox?tab=Tasks%20%26%20Logs')}
          >
            View All Tasks
          </button>
        </p>
      )}
      {(live.error || error) && (
        <p className="error" role="alert">
          {live.error || error}
        </p>
      )}
      {live.data?.errors?.map((e: string) => (
        <p className="error" key={e}>
          {e}
        </p>
      ))}
      {live.data?.truncated?.length > 0 && (
        <p className="muted">
          Showing up to 500 tasks per node. Narrow the time range to see more detail. Counts describe the returned
          tasks.
        </p>
      )}
      <div className="task-stats metric-grid">
        {[
          [Play, rows.filter((t: any) => state(t) === 'Running').length, 'Running Tasks'],
          [CheckCircle, rows.filter((t: any) => state(t) === 'Completed').length, 'Completed'],
          [AlertTriangle, rows.filter((t: any) => state(t) === 'Failed').length, 'Failed Tasks'],
          [Clock, duration(avg), 'Average Duration'],
        ].map(([Icon, value, label]: any) => (
          <Card className="vm-stat" key={label}>
            <span className="vm-stat-icon">
              <Icon size={25} />
            </span>
            <div>
              <small>{label}</small>
              <strong>{inventoryComplete(live.data, live.error) ? value : 'Unknown'}</strong>
              <small className="muted">Returned tasks · last {hours} hours</small>
            </div>
          </Card>
        ))}
      </div>
      {navigation}
      <div className={selected ? 'task-workspace' : 'task-workspace task-list-only'}>
        <Card className="vm-list-card">
          <div className="vm-toolbar">
            <div>
              <h3>Recent Tasks</h3>
              <small className="muted">Use a task’s View action to inspect its status and log.</small>
            </div>
            <PageFilter apply={setSearch}>
              <label className="task-search">
                <Search size={14} />
                <input
                  aria-label="Search tasks"
                  placeholder="Search tasks..."
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
              </label>
            </PageFilter>
            <select aria-label="Task node" value={node} onChange={e => setNode(e.target.value)}>
              <option value="all">All Nodes</option>
              {live.data?.nodes?.map((n: any) => (
                <option key={n.node}>{n.node}</option>
              ))}
            </select>
            <select aria-label="Task status" value={status} onChange={e => setStatus(e.target.value)}>
              <option value="all">All Status</option>
              {['Running', 'Completed', 'Failed', 'Unknown'].map(s => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <select
              aria-label="Task type"
              value={type}
              onChange={e => {
                setType(e.target.value);
                setCategory('all');
              }}
            >
              <option value="all">All Types</option>
              {Array.from(new Set(rows.map((t: any) => t.type))).map((t: any) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </div>
          <div className="table-wrap">
            <table className="task-table">
              <thead>
                <tr>
                  {['Task / ID', 'Target', 'Node', 'User', 'Status', 'Progress', 'Started', 'Duration', 'Actions'].map(
                    t => (
                      <th key={t}>{t}</th>
                    ),
                  )}
                </tr>
              </thead>
              <SelectionBody>
                {shown.map((t: any) => (
                  <InspectableRow
                    key={t.upid}
                    className={selected?.upid === t.upid && selected?.node === t.node ? 'task-selected' : ''}
                    onInspect={() => select(t)}
                    aria-label={`Task ${t.upid}`}
                  >
                    <td>
                      <span className="task-operation">
                        <FileText size={16} />
                        <b>{taskLabel(t.type)}</b>
                      </span>
                      <small className="task-id" title={t.upid}>
                        {t.upid}
                      </small>
                    </td>
                    <td>{target(t)}</td>
                    <td>{t.node}</td>
                    <td>{t.user || 'Unknown'}</td>
                    <td>
                      <Badge
                        tone={
                          state(t) === 'Failed'
                            ? 'red'
                            : state(t) === 'Running'
                              ? 'blue'
                              : state(t) === 'Unknown'
                                ? 'gray'
                                : 'green'
                        }
                      >
                        {state(t)}
                      </Badge>
                    </td>
                    <td>
                      <div className="task-progress">
                        <i>
                          <span style={{ width: state(t) === 'Completed' ? '100%' : '0%' }} />
                        </i>
                        <small>{state(t) === 'Completed' ? '100%' : 'Not reported'}</small>
                      </div>
                    </td>
                    <td>{new Date(t.starttime * 1000).toLocaleString()}</td>
                    <td>{duration(seconds(t))}</td>
                    <td>
                      <button
                        className="icon-btn"
                        title="View task"
                        aria-label={`View task ${t.upid}`}
                        onClick={event => {
                          event.stopPropagation();
                          select(t);
                        }}
                      >
                        <Eye size={14} />
                        <span className="task-visually-hidden">View</span>
                      </button>
                    </td>
                  </InspectableRow>
                ))}
              </SelectionBody>
            </table>
          </div>
          {!shown.length && <p className="muted">{live.loading ? <ReportLoading /> : 'No matching tasks reported.'}</p>}
          <Pagination
            className="vm-pagination"
            label="Tasks"
            total={filtered.length}
            page={Math.min(page, pages - 1)}
            pageSize={size}
            onPageChange={setPage}
            onPageSizeChange={setSize}
          >
            {category !== 'all' && (
              <button className="btn secondary small" onClick={() => setCategory('all')}>
                Clear {category}
              </button>
            )}
          </Pagination>
        </Card>
        {selected && (
          <div className="task-detail-stack">
            <Card className="task-detail-card">
              <div className="task-detail-heading">
                <h3>Task Details</h3>
                {selected && (
                  <button
                    className="btn secondary small"
                    aria-label="Close task details"
                    onClick={close}
                    data-icon-control
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
              {selected ? (
                <>
                  <Badge
                    tone={
                      state(details || selected) === 'Failed'
                        ? 'red'
                        : state(details || selected) === 'Completed'
                          ? 'green'
                          : state(details || selected) === 'Running'
                            ? 'blue'
                            : 'gray'
                    }
                  >
                    {state(details || selected)}
                  </Badge>
                  <div className="task-selected-operation">
                    <FileText size={23} />
                    <span>
                      <b>{taskLabel(selected.type)}</b>
                      <small>{target(selected)}</small>
                    </span>
                  </div>
                  <dl className="task-details">
                    {Object.entries({
                      Task: selected.upid,
                      Node: selected.node,
                      Target: target(selected),
                      User: details?.user || selected.user || 'Unknown',
                      Started: new Date(selected.starttime * 1000).toLocaleString(),
                      Duration: duration(seconds({ ...selected, ...details })),
                      Result: details?.exitstatus || selected.status || 'Pending',
                      Progress: state(details || selected) === 'Completed' ? '100%' : 'Not reported by Proxmox',
                    }).map(([k, v]) => (
                      <div key={k}>
                        <dt>{k}</dt>
                        <dd>{v}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="header-actions">
                    <button
                      className="btn danger"
                      aria-busy={!!busy}
                      disabled={!admin || busy || state(details || selected) !== 'Running'}
                      onClick={stop}
                    >
                      Stop Task
                    </button>
                    {clusterUrl && (
                      <a className="btn secondary" href={clusterUrl} target="_blank" rel="noreferrer">
                        <ExternalLink size={14} /> Open Proxmox
                      </a>
                    )}
                  </div>
                </>
              ) : (
                <p className="muted">Choose a task from the list.</p>
              )}
            </Card>
            <Card className="task-log-card">
              <div className="vm-toolbar">
                <h3>Live Task Log</h3>
                <label>
                  <input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} /> Auto-scroll
                </label>
              </div>
              <pre className="task-log" ref={logBox}>
                {logLoading ? (
                  <ReportLoading />
                ) : logs.length ? (
                  logs.map(l => `${l.n}: ${l.t}`).join('\n')
                ) : selected ? (
                  <Translated text="No log lines received yet." />
                ) : (
                  <Translated text="Select a task to load its log." />
                )}
              </pre>
              {selected && (
                <>
                  <small className="muted">Updates every 5 seconds · up to 500 lines per page.</small>
                  <div className="task-log-actions">
                    <button
                      className="btn secondary small"
                      disabled={!offset}
                      onClick={() => setOffset(Math.max(0, offset - 500))}
                    >
                      Previous lines
                    </button>
                    <button
                      className="btn secondary small"
                      disabled={logLoading || logs.length < 500}
                      onClick={() => setOffset(offset + 500)}
                    >
                      Next lines
                    </button>
                  </div>
                </>
              )}
            </Card>
          </div>
        )}
      </div>
      <div className="task-charts">
        {chart('Task Types', visibleTypes, 'type')}
        {chart('Task Status', visibleStatuses, 'status')}
        <Card className="task-history-card">
          <div className="widget-title">
            <h3>Task History</h3>
            <select aria-label="Chart history range" value={historyDays} onChange={e => setHistoryDays(e.target.value)}>
              {['7', '14', '30'].map(n => (
                <option key={n} value={n}>
                  Last {n} days
                </option>
              ))}
            </select>
          </div>
          <small className="muted">Returned tasks grouped by start date.</small>
          {historyLive.error && (
            <p role="alert" className="error">
              Task history unavailable: {historyLive.error}
            </p>
          )}
          {history.length ? (
            <ResponsiveContainer width="100%" height={160}>
              <BarChart data={history}>
                <XAxis dataKey="day" tick={{ fontSize: 9 }} />
                <YAxis allowDecimals={false} width={28} tick={{ fontSize: 9 }} />
                <Tooltip />
                <Legend />
                {['Completed', 'Running', 'Failed', 'Unknown'].map((s, i) => (
                  <Bar key={s} dataKey={s} stackId="status" fill={taskStatusColor[s]} maxBarSize={35} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <p className="muted">No history reported for this period.</p>
          )}
          {historyLive.error && (
            <p className="error" role="alert">
              {historyLive.error}
            </p>
          )}
          {historyLive.data?.errors?.length > 0 && (
            <small className="muted">History is incomplete for {historyLive.data.errors.length} node readings.</small>
          )}
          {historyLive.data?.truncated?.length > 0 && (
            <small className="muted">History is limited to 500 returned tasks per node.</small>
          )}
        </Card>
      </div>
      <Modal open={run} onClose={() => setRun(false)} title="Run a Proxmox task">
        <p className="muted">Choose an operation. Its form submits to Proxmox and returns a task ID.</p>
        <div className="header-actions">
          <button className="btn primary" onClick={() => navigate('/proxmox?action=Create%20VM')}>
            Create VM
          </button>
          <button className="btn secondary" onClick={() => navigate('/proxmox?action=Create%20CT')}>
            Create Container
          </button>
          <button className="btn secondary" onClick={() => navigate('/backups?action=Run%20Backup')}>
            Run Backup
          </button>
        </div>
      </Modal>
    </section>
  );
}
