import { PageFilter } from '../components/WorkspaceSearch';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import { isActionCancelled } from '../action-cancellation';
import RefreshButton from '../components/RefreshButton';
import ReportLoading from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import { notificationChannels, notificationNames } from '../notification-channels';
import PageIcon from '../components/PageIcon';
import { useSearchParams } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import {
  Settings,
  CheckCircle,
  PauseCircle,
  AlertTriangle,
  Bell,
  Search,
  RotateCcw,
  Eye,
  Pencil,
  Copy,
  Trash2,
  Plus,
  FileText,
  Cpu,
  Database,
  MemoryStick,
  Mail,
  ArrowRight,
  Info,
} from 'lucide-react';
import { confirmedApi } from '../api';
import { useApi } from '../hooks';
import { Card, Badge, Modal } from '../components/UI';
const enabled = (r: any) => r.enabled === true || r.enabled === 1 || r.enabled === '1';
const metricName = (v: string) => (v === 'cpu' ? 'CPU' : v === 'memory' ? 'Memory' : v === 'storage' ? 'Storage' : v);
const metricIcon = (v: string) => (v === 'cpu' ? Cpu : v === 'memory' ? MemoryStick : Database);
export default function AlertRules({
  rules,
  alerts,
  admin,
  owner = false,
  refresh,
  onHistory,
  onNotifications = () => {},
  navigation,
  loading = false,
  unavailable = false,
}: {
  rules: any[];
  alerts: any[];
  admin: boolean;
  owner?: boolean;
  refresh: () => Promise<any>;
  onHistory: () => void;
  onNotifications?: () => void;
  navigation?: import('react').ReactNode;
  loading?: boolean;
  unavailable?: boolean;
}) {
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(''),
    [status, setStatus] = useState('all'),
    [metric, setMetric] = useState('all'),
    [target, setTarget] = useState('all'),
    [edit, setEdit] = useState<any>(null),
    [version, setVersion] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [page, setPage] = useState(0),
    [size, setSize] = useState(10),
    [deleteRow, setDeleteRow] = useState<any>(null),
    [details, setDetails] = useState<any>(null);
  const nameInput = useRef<HTMLInputElement>(null),
    filtered = rules.filter(
      r =>
        (status === 'all' || (enabled(r) ? 'enabled' : 'disabled') === status) &&
        (metric === 'all' || r.metric === metric) &&
        (target === 'all' || r.provider === target) &&
        JSON.stringify(r).toLowerCase().includes(search.toLowerCase()),
    ),
    pages = Math.max(1, Math.ceil(filtered.length / size)),
    actual = Math.min(page, pages - 1),
    shown = filtered.slice(actual * size, actual * size + size);
  useEffect(() => setPage(0), [search, status, metric, target, size]);
  const latest = edit ? rules.find(r => r.id === edit.id) : null,
    stale =
      !!edit &&
      (!latest || ['name', 'provider', 'metric', 'threshold', 'severity'].some(key => latest[key] !== edit[key]));
  const reset = () => {
    setEdit(null);
    setVersion(v => v + 1);
    setError('');
  };
  const create = () => {
    reset();
    window.setTimeout(() => nameInput.current?.focus(), 0);
  };
  useEffect(() => {
    if (params.get('action') === 'create') {
      create();
      const next = new URLSearchParams(params);
      next.delete('action');
      setParams(next, { replace: true });
    }
  }, [params.get('action')]);
  const run = async (path: string, method: string, body: any, message: string, clear = false) => {
    setBusy(true);
    setError('');
    try {
      await confirmedApi(path, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
      setMessage(message);
      if (clear) reset();
      setDeleteRow(null);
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
    if (stale || !admin || unavailable) return;
    run(
      edit ? `/alerts/rules/${encodeURIComponent(edit.id)}` : '/alerts/rules',
      edit ? 'PUT' : 'POST',
      Object.fromEntries(new FormData(e.currentTarget)),
      edit ? 'Rule updated.' : 'Rule created.',
      true,
    );
  };
  const counts = rules
      .map(r => ({
        id: r.id,
        name: r.name,
        count: alerts.filter(a => a.ruleId === r.id || (!a.ruleId && a.key?.startsWith(`rule:${r.id}:`))).length,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5),
    on = rules.filter(enabled).length,
    off = rules.length - on;
  const openEdit = (r: any) => {
    setEdit({ ...r });
    setVersion(v => v + 1);
    setError('');
    window.setTimeout(() => nameInput.current?.focus(), 0);
  };
  return (
    <section className="alert-rules rules-redesign">
      <div className="page-header">
        <div>
          <h1>
            <PageIcon name="alerts" className="page-title-icon" />
            Alert Rules
          </h1>
          <p>Create and manage metric rules, thresholds and alert severity for your infrastructure.</p>
        </div>
        <div className="header-actions">
          <button className="btn secondary" onClick={onHistory}>
            <FileText size={14} /> View Alert History
          </button>
          <RefreshButton
            indicator
            className="btn secondary"
            aria-busy={busy || loading}
            disabled={busy || loading}
            onClick={refresh}
          >
            <RotateCcw size={14} /> Refresh Rules
          </RefreshButton>
          {admin && (
            <button className="btn primary" onClick={create}>
              <Plus size={14} /> Create Alert Rule
            </button>
          )}
        </div>
      </div>
      <div className="rule-stats metric-grid">
        {[
          [Settings, 'Total Rules', rules.length, 'Configured metric rules'],
          [
            CheckCircle,
            'Enabled',
            on,
            rules.length ? `${Math.round((on / rules.length) * 100)}% active` : 'No rules configured',
          ],
          [PauseCircle, 'Disabled', off, 'Not evaluated'],
          [
            AlertTriangle,
            'Critical Rules',
            rules.filter(r => r.severity === 'critical').length,
            'Critical-severity thresholds',
          ],
          [Bell, 'Warning Rules', rules.filter(r => r.severity === 'warning').length, 'Warning-severity thresholds'],
        ].map(([Icon, label, value, sub]: any) => (
          <Card key={label}>
            <span className="rule-stat-icon">
              <Icon size={24} />
            </span>
            <div>
              <small>{label}</small>
              <strong>{loading ? <ReportLoading inline /> : unavailable ? 'Unknown' : value}</strong>
              <small className="muted">{sub}</small>
            </div>
          </Card>
        ))}
      </div>
      {navigation}
      {error && (
        <div className="rule-error" role="alert">
          {error}
        </div>
      )}
      {message && (
        <p className="rule-message" role="status">
          {message}
        </p>
      )}
      <div className="rule-category-tabs" role="group" aria-label="Rule metric categories">
        {[
          ['all', 'All Rules'],
          ['cpu', 'CPU'],
          ['memory', 'Memory'],
          ['storage', 'Storage'],
        ].map(([value, label]) => (
          <button key={value} aria-pressed={metric === value} onClick={() => setMetric(value)}>
            {label}
          </button>
        ))}
      </div>
      <div className="rule-workspace">
        <Card className="rule-list">
          <div className="rule-toolbar">
            <PageFilter apply={setSearch}>
              <label>
                <Search size={14} />
                <input
                  aria-label="Search alert rules"
                  placeholder="Search rules, target or condition..."
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
              </label>
            </PageFilter>
            <select aria-label="Rule status" value={status} onChange={e => setStatus(e.target.value)}>
              <option value="all">All Status</option>
              <option value="enabled">Enabled</option>
              <option value="disabled">Disabled</option>
            </select>
            <select aria-label="Rule metric" value={metric} onChange={e => setMetric(e.target.value)}>
              <option value="all">All Metrics</option>
              {['cpu', 'memory', 'storage'].map(m => (
                <option key={m}>{m}</option>
              ))}
            </select>
            <select aria-label="Rule target" value={target} onChange={e => setTarget(e.target.value)}>
              <option value="all">All Targets</option>
              {Array.from(new Set<string>(rules.map(r => r.provider))).map(p => (
                <option key={p}>{p}</option>
              ))}
            </select>
            <button
              className="btn secondary"
              onClick={() => {
                setSearch('');
                setStatus('all');
                setMetric('all');
                setTarget('all');
              }}
            >
              <RotateCcw size={13} /> Reset
            </button>
          </div>
          <div
            className="table-wrap"
            tabIndex={0}
            role="region"
            aria-label="AlertRules table, scroll horizontally for all columns"
          >
            <table className="rule-table">
              <thead>
                <tr>
                  {['Name', 'Type', 'Target', 'Condition', 'Severity', 'Status', 'Actions'].map(t => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <SelectionBody>
                {shown.map(r => {
                  const Icon = metricIcon(r.metric);
                  return (
                    <InspectableRow
                      key={r.id}
                      className={details?.id === r.id || edit?.id === r.id ? 'selected' : ''}
                      aria-label={`Alert rule ${r.name}`}
                      onInspect={() => setDetails(r)}
                    >
                      <td>
                        <button className="rule-name" onClick={() => setDetails(r)}>
                          <span className={`rule-metric-icon ${r.metric}`}>
                            <Icon size={18} />
                          </span>
                          <b>{r.name}</b>
                        </button>
                      </td>
                      <td>
                        <Badge tone="blue">Metric</Badge>
                      </td>
                      <td>{r.provider === 'all' ? 'All Providers' : r.provider}</td>
                      <td>
                        {metricName(r.metric)} &gt;= {r.threshold}%
                      </td>
                      <td>
                        <Badge tone={r.severity === 'critical' ? 'red' : 'yellow'}>{r.severity}</Badge>
                      </td>
                      <td>
                        <button
                          className="rule-switch"
                          role="switch"
                          aria-checked={enabled(r)}
                          aria-label={`Enable ${r.name}`}
                          title={enabled(r) ? 'Disable rule' : 'Enable rule'}
                          aria-busy={!!busy}
                          disabled={!admin || busy || unavailable}
                          onClick={() =>
                            run(
                              `/alerts/rules/${encodeURIComponent(r.id)}`,
                              'PUT',
                              { enabled: !enabled(r) },
                              enabled(r) ? 'Rule disabled.' : 'Rule enabled.',
                            )
                          }
                        >
                          <i />
                          <span className="rule-switch-label">{enabled(r) ? 'Enabled' : 'Disabled'}</span>
                        </button>
                      </td>
                      <td>
                        <div className="rule-row-actions">
                          <button
                            className="rule-icon-button"
                            aria-label={`View rule ${r.id}`}
                            title="View rule"
                            onClick={() => setDetails(r)}
                          >
                            <Eye size={14} />
                          </button>
                          <button
                            className="rule-icon-button"
                            aria-label={`Edit rule ${r.id}`}
                            title="Edit rule"
                            aria-busy={!!busy}
                            disabled={!admin || busy || unavailable}
                            onClick={() => openEdit(r)}
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            className="rule-icon-button"
                            aria-label={`Duplicate rule ${r.id}`}
                            title="Duplicate rule"
                            aria-busy={!!busy}
                            disabled={!admin || busy || unavailable}
                            onClick={() =>
                              run(
                                '/alerts/rules',
                                'POST',
                                {
                                  name: r.name + ' (copy)',
                                  provider: r.provider,
                                  metric: r.metric,
                                  threshold: r.threshold,
                                  severity: r.severity,
                                },
                                'Rule copy created.',
                              )
                            }
                          >
                            <Copy size={14} />
                          </button>
                          <button
                            className="rule-icon-button danger"
                            aria-label={`Delete rule ${r.id}`}
                            title="Delete rule"
                            aria-busy={!!busy}
                            disabled={!admin || busy || unavailable}
                            onClick={() => {
                              setError('');
                              setDeleteRow(r);
                            }}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </InspectableRow>
                  );
                })}
              </SelectionBody>
            </table>
          </div>
          {!filtered.length && (
            <div className="rule-empty">
              <Settings size={28} />
              <b>
                {loading ? (
                  <ReportLoading inline />
                ) : unavailable ? (
                  'Rule inventory unavailable'
                ) : (
                  'No matching alert rules'
                )}
              </b>
              <small>
                {unavailable
                  ? 'Use Refresh Rules to request the inventory again.'
                  : 'Create a metric rule or adjust these filters.'}
              </small>
            </div>
          )}
          <Pagination
            className="rule-pagination"
            label="Rules"
            total={filtered.length}
            page={actual}
            pageSize={size}
            onPageChange={setPage}
            onPageSizeChange={setSize}
          />
        </Card>
        <Card className="rule-editor">
          <h3>{edit ? 'Edit Alert Rule' : 'Create Alert Rule'}</h3>
          {stale && (
            <div className="rule-stale" role="alert">
              <p>
                {latest
                  ? 'This rule changed after the editor opened. Reload its fields before saving.'
                  : 'This rule no longer exists. Create a new rule or choose another target.'}
              </p>
              {latest && (
                <button className="btn secondary" onClick={() => openEdit(latest)}>
                  Reload Rule
                </button>
              )}
            </div>
          )}
          <form key={`${edit?.id || 'new'}:${version}`} onSubmit={submit}>
            <label>
              Rule Name
              <input
                ref={nameInput}
                name="name"
                required
                defaultValue={edit?.name || ''}
                placeholder="e.g. High CPU Usage"
              />
            </label>
            <label>
              Type
              <select aria-label="Rule condition type" disabled>
                <option>Metric</option>
              </select>
            </label>
            <label>
              Target
              <select name="provider" defaultValue={edit?.provider || 'all'}>
                {['all', 'proxmox', 'docker', 'truenas'].map(p => (
                  <option key={p} value={p}>
                    {p === 'all' ? 'All Providers' : p}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Metric
              <select name="metric" defaultValue={edit?.metric || 'cpu'}>
                {['cpu', 'memory', 'storage'].map(m => (
                  <option key={m} value={m}>
                    {metricName(m)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Condition
              <div className="rule-condition">
                <span>&gt;=</span>
                <input
                  name="threshold"
                  aria-label="Rule threshold"
                  type="number"
                  min="1"
                  max="100"
                  required
                  defaultValue={edit?.threshold ?? 80}
                />
                <span>%</span>
              </div>
            </label>
            <label>
              Severity
              <select name="severity" defaultValue={edit?.severity || 'warning'}>
                <option value="warning">Warning</option>
                <option value="critical">Critical</option>
              </select>
            </label>
            <div className="rule-evaluation">
              <Info size={15} />
              <small>
                Evaluated every 30 seconds from available measurements. Notification channels are configured globally.
              </small>
            </div>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <div className="rule-form-actions">
              <button type="button" className="btn secondary" aria-busy={busy} disabled={busy} onClick={reset}>
                {edit ? 'Cancel Edit' : 'Reset Form'}
              </button>
              <button className="btn primary" aria-busy={!!busy} disabled={!admin || busy || unavailable || stale}>
                {busy ? 'Saving...' : edit ? 'Save Changes' : 'Create Rule'}
              </button>
            </div>
            {!admin && <small className="muted">An administrator can create and modify alert rules.</small>}
          </form>
        </Card>
      </div>
      <div className="rule-bottom">
        <Card>
          <div className="widget-title">
            <h3>Alerts by Rule</h3>
            <small>Stored records</small>
          </div>
          <div className="rule-alert-bars">
            {counts.map((r, i) => (
              <button
                key={r.id}
                disabled={!admin}
                onClick={() => {
                  const match = rules.find(x => x.id === r.id);
                  if (match) openEdit(match);
                }}
              >
                <span>{r.name}</span>
                <i>
                  <b
                    style={{
                      width: `${(r.count / Math.max(1, ...counts.map(x => x.count))) * 100}%`,
                      background: ['#ff536b', '#ffad24', '#9b74ff', '#398dff', '#23c9c8'][i],
                    }}
                  />
                </i>
                <strong>{r.count}</strong>
              </button>
            ))}
          </div>
          {!counts.length && <p className="muted">No rule-linked alert records.</p>}
        </Card>
        <Card>
          <h3>Rule Status Distribution</h3>
          <div className="rule-distribution">
            <div
              className="rule-ring"
              style={{
                background: rules.length
                  ? `conic-gradient(#1dd59c ${(on / rules.length) * 100}%,#ff536b 0)`
                  : '#294158',
              }}
            >
              <strong>
                {unavailable ? '?' : rules.length}
                <small>Rules</small>
              </strong>
            </div>
            <div className="rule-legend">
              {[
                ['enabled', 'Enabled', on],
                ['disabled', 'Disabled', off],
              ].map(([value, label, count]: any) => (
                <button key={value} onClick={() => setStatus(value)}>
                  <i className={value} />
                  <span>{label}</span>
                  <b>
                    {count} ({rules.length ? Math.round((count / rules.length) * 100) : 0}%)
                  </b>
                </button>
              ))}
            </div>
          </div>
        </Card>
        {owner ? (
          <RuleChannels onView={onNotifications} />
        ) : (
          <Card>
            <h3>Notification Channels</h3>
            <p className="muted">
              Channel configuration is available to the owner. Rule notifications use the globally configured channels.
            </p>
            <button className="btn secondary" onClick={onNotifications}>
              View Notifications <ArrowRight size={12} />
            </button>
          </Card>
        )}
      </div>
      <Modal open={!!details} title="Alert Rule Details" onClose={() => setDetails(null)}>
        {details && (
          <>
            <h3>{details.name}</h3>
            <dl className="task-details">
              {[
                ['Provider', details.provider === 'all' ? 'All Providers' : details.provider],
                ['Condition', `${metricName(details.metric)} >= ${details.threshold}%`],
                ['Severity', details.severity],
                ['Status', enabled(details) ? 'Enabled' : 'Disabled'],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </>
        )}
      </Modal>
      <Modal open={!!deleteRow} title="Delete Alert Rule" onClose={() => !busy && setDeleteRow(null)}>
        {deleteRow && (
          <>
            <p>Delete {deleteRow.name}? Existing alert history is retained.</p>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <button
              className="btn danger"
              aria-busy={!!busy}
              disabled={busy || !admin}
              onClick={() =>
                run(
                  `/alerts/rules/${encodeURIComponent(deleteRow.id)}`,
                  'DELETE',
                  undefined,
                  'Rule deleted.',
                  edit?.id === deleteRow.id,
                )
              }
            >
              Delete Rule
            </button>
          </>
        )}
      </Modal>
    </section>
  );
}
function RuleChannels({ onView }: { onView: () => void }) {
  const live = useApi<any>('/notifications', null),
    channels = live.data?.channels || [];
  return (
    <Card className="rule-channels">
      <div className="widget-title">
        <h3>Notification Channels</h3>
        <button onClick={onView}>
          View All <ArrowRight size={12} />
        </button>
      </div>
      {live.error && (
        <p className="error" role="alert">
          Channels unavailable: {live.error}
        </p>
      )}
      {notificationChannels.map(c => (
        <button className="rule-channel" key={c} onClick={onView}>
          <span>
            <Mail size={16} />
          </span>
          <b>{notificationNames[c]}</b>
          <Badge tone={channels.includes(c) ? 'green' : 'gray'}>
            {!live.data || live.error ? 'Unknown' : channels.includes(c) ? 'Configured' : 'Not configured'}
          </Badge>
        </button>
      ))}
      <small className="muted">Delivery configuration applies globally to matching rule alerts.</small>
    </Card>
  );
}
