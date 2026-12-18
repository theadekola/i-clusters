import { PageFilter } from '../components/WorkspaceSearch';
import BackupNodeFilter from '../components/BackupNodeFilter';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import { isActionCancelled } from '../action-cancellation';
import RefreshButton from '../components/RefreshButton';
import { cardValue } from '../components/ReportLoading';
import ReportLoading from '../components/ReportLoading';
import { reportValue } from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import PageIcon from '../components/PageIcon';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';
import { retentionRule, policyMatchesArchive } from '../retention-presentation';
import {
  distinctBackupPoints,
  jobNodes,
  backupPolicyIncludesNode,
  backupNodeLabel,
  archiveScopeComplete,
} from '../backup-selection';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ShieldCheck,
  CheckCircle,
  Pause,
  Database,
  Clock,
  Calendar,
  Search,
  RefreshCw,
  Plus,
  Pencil,
  Play,
  Info,
  Box,
  LayoutGrid,
  List,
  FileText,
  Eye,
  X,
  HardDrive,
  Trash2,
} from 'lucide-react';
import { useApi, refreshResources, useResourceRefresh } from '../hooks';
import { confirmedApi } from '../api';
import { inventoryComplete } from '../proxmox-state';
import { Card, Badge, Modal, usePopupSuccess } from '../components/UI';
const active = (r: any) => ![false, 0, '0', 'false'].includes(r.enabled);
const configured = (r: any) =>
  r.provider === 'proxmox'
    ? retentionRule(r.rule).configured
    : Number.isFinite(Number(r.lifetime_value)) && Number(r.lifetime_value) > 0;
const title = (r: any) => r.comment || r.description || r.dataset || String(r.id);
const target = (r: any) =>
  r.provider === 'truenas'
    ? r.dataset
    : r.vmid
      ? `Guest ${r.vmid}`
      : [true, 1, '1'].includes(r.all)
        ? 'All guests'
        : r.pool || 'Provider selection';
const rules = (r: any) =>
  r.provider === 'truenas'
    ? [
        {
          name: 'Snapshot lifetime',
          value: configured(r) ? `${r.lifetime_value} ${r.lifetime_unit || ''}` : 'Not reported',
        },
      ]
    : retentionRule(r.rule).items;
const bytes = (v: any) =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0
    ? `${(v / (v >= 1024 ** 4 ? 1024 ** 4 : 1024 ** 3)).toFixed(1)} ${v >= 1024 ** 4 ? 'TiB' : 'GiB'}`
    : 'Unknown';
const created = (r: any) => {
  const v = r.created ?? r.properties?.creation?.rawvalue ?? r.properties?.creation?.value;
  const n = typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v)) ? Number(v) * 1000 : Date.parse(v);
  return Number.isFinite(n) ? n : null;
};
const chartColors = ['#168dff', '#1dd59c', '#ac56ef', '#ffad24', '#fd6389', '#69cbd1'];

const next = (r: any) => {
  const value = r['next-run'] ?? r.next_run;
  const n =
    typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))
      ? Number(value)
      : Date.parse(value) / 1000;
  return Number.isFinite(n) && n > 0 ? n : null;
};
const validateRule = (value: string) => {
  if (
    !/^keep-(last|hourly|daily|weekly|monthly|yearly)=\d+(,keep-(last|hourly|daily|weekly|monthly|yearly)=\d+)*$/.test(
      value,
    ) ||
    !value.split(',').some(v => Number(v.split('=')[1]) > 0)
  )
    throw Error('Use a rule such as keep-last=7,keep-weekly=4. Keep at least one backup.');
  const keys = value.split(',').map(v => v.split('=')[0]);
  if (new Set(keys).size !== keys.length) throw Error('Each retention interval can appear only once.');
};
export default function Retention({ navigation }: { navigation?: import('react').ReactNode }) {
  const [params] = useSearchParams(),
    scope = params.get('node') || 'all';
  const reports = useResourceRefresh(['/retention', '/restore', '/audit']);
  const archives = useApi<any>('/restore', null),
    live = useApi<any>('/retention', null),
    session = useApi<any>('/auth/me', null);
  const [search, setSearch] = useState(''),
    [status, setStatus] = useState('all'),
    [type, setType] = useState('all'),
    [targetFilter, setTargetFilter] = useState('all'),
    [layout, setLayout] = useState('list'),
    [selected, setSelected] = useState(''),
    [page, setPage] = useState(0),
    [modal, setModal] = useState<'edit' | 'cleanup' | 'help' | 'group' | null>(null),
    [editId, setEditId] = useState(''),
    [editRule, setEditRule] = useState('keep-last=7'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [cleanup, setCleanup] = useState({ jobId: '', node: '', storage: '', rule: 'keep-last=7', vmid: '' }),
    [preview, setPreview] = useState<any>(null),
    [savedPreview, setLastPreview] = useState<any>(null),
    [closed, setClosed] = useState(true),
    [pageSize, setPageSize] = useState(10),
    [chartDays, setChartDays] = useState('30'),
    [groupKey, setGroupKey] = useState('');
  const [success, setSuccess] = usePopupSuccess(!!modal);
  const ticket = useRef(0),
    role = session.data?.user?.role,
    admin = ['owner', 'admin'].includes(role),
    audit = ['owner', 'admin', 'auditor', 'operator'].includes(role),
    complete = inventoryComplete(live.data, live.error);
  const inventory = [
    ...(live.data?.policies || []).map((r: any) => ({ ...r, provider: 'proxmox', key: `proxmox:${r.id}` })),
    ...(live.data?.truenas || []).map((r: any) => ({ ...r, provider: 'truenas', key: `truenas:${r.id}` })),
  ];
  const rows = inventory.filter(row => backupPolicyIncludesNode(row, scope));
  const nodes = [
    ...inventory.flatMap(jobNodes),
    ...(archives.data?.archiveInventory?.completeNodes || []),
    ...(archives.data?.archiveInventory?.issues || []).map((r: any) => r.node),
    ...(archives.data?.points || []).map((r: any) => r.node),
  ];
  const filtered = rows.filter(
    r =>
      (type === 'all' || r.provider === type) &&
      (status === 'all' ||
        (status === 'unconfigured' ? !configured(r) : configured(r) && active(r) === (status === 'active'))) &&
      (targetFilter === 'all' || target(r) === targetFilter) &&
      JSON.stringify(r).toLowerCase().includes(search.toLowerCase()),
  );
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize)),
    actual = Math.min(page, pages - 1),
    shown = filtered.slice(actual * pageSize, actual * pageSize + pageSize),
    current = filtered.find(r => r.key === selected) || filtered[0],
    policies = rows.filter(configured),
    nextRun = policies
      .filter(r => active(r) && next(r) !== null && next(r)! >= Date.now() / 1000)
      .sort((a, b) => next(a)! - next(b)!)[0];
  const inspected = filtered.find((row: any) => row.key === selected);
  useEffect(() => {
    if (!closed && live.data && !inspected) setClosed(true);
  }, [closed, selected, !!inspected, !!live.data]);
  useEffect(() => setPage(0), [scope, search, status, type, targetFilter, pageSize]);
  useEffect(
    () => () => {
      ticket.current++;
    },
    [],
  );
  const jobs = rows.filter(row => row.provider === 'proxmox');
  const editingJob = jobs.find(job => String(job.id) === editId);
  function chooseJob(job?: any) {
    setEditId(job ? String(job.id) : '');
    setEditRule(job ? retentionRule(job.rule).text || 'keep-last=7' : '');
    setError('');
  }
  const openEdit = (job?: any) => {
    chooseJob(job);
    setModal('edit');
  };
  const openCleanup = (job: any) => {
    const splitIds = (value: any) =>
      String(value ?? '')
        .split(/[,;\s]+/)
        .filter(Boolean);
    const excluded = new Set(splitIds(job.exclude));
    const included = splitIds(job.vmid).filter(id => !excluded.has(id));
    const nodes = jobNodes(job);
    ticket.current++;
    setPreview(null);
    setCleanup({
      jobId: String(job.id),
      node: scope !== 'all' ? scope : nodes.length === 1 ? nodes[0] : '',
      storage: job.storage || '',
      rule: retentionRule(job.rule).text || 'keep-last=7',
      vmid: included.join(', '),
    });
    setError('');
    setModal('cleanup');
  };
  const changeCleanup = (key: string, value: string) => {
    ticket.current++;
    setPreview(null);
    setCleanup(old => ({ ...old, [key]: value }));
  };
  const close = () => {
    if (!busy || success) {
      ticket.current++;
      setModal(null);
      setPreview(null);
    }
  };
  const save = async (e: any) => {
    e.preventDefault();
    if (busy || !admin || live.error || !editingJob) return;
    setError('');
    try {
      validateRule(editRule);
      setBusy(true);
      await confirmedApi('/retention', { method: 'POST', body: JSON.stringify({ jobId: editId, rule: editRule }) });
      setMessage('Retention rule saved on the Proxmox backup job.');
      setSuccess('Retention policy configured successfully.');
      await Promise.all([live.refresh(), archives.refresh()]);
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const previewCleanup = async (e: any) => {
    e.preventDefault();
    if (busy || !admin || live.error) return;
    setError('');
    setPreview(null);
    const request = ++ticket.current;
    try {
      validateRule(cleanup.rule);
      if (!cleanup.node || !cleanup.storage) throw Error('Enter the source node and backup storage.');
      setBusy(true);
      const params = { ...cleanup };
      const result = await confirmedApi(`/retention/preview?${new URLSearchParams(params)}`);
      if (request === ticket.current) {
        const value = {
          items: Array.isArray(result.items) ? result.items : [],
          params,
          scope: result.scope,
          previewToken: result.previewToken,
          fingerprint: JSON.stringify(cleanup),
          time: new Date().toISOString(),
        };
        setPreview(value);
        setLastPreview(value);
      }
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      if (request === ticket.current) setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const runCleanup = async () => {
    if (
      busy ||
      !admin ||
      live.error ||
      !preview?.previewToken ||
      !preview.items.some((r: any) => r.keep === false || r.keep === 0) ||
      preview.fingerprint !== JSON.stringify(cleanup)
    )
      return;
    setBusy(true);
    setError('');
    try {
      const result = await confirmedApi('/retention/run', {
        method: 'POST',
        body: JSON.stringify({ ...preview.params, previewToken: preview.previewToken }),
      });
      setMessage(
        `Cleanup submitted: ${result.result?.task || 'request accepted'}. Check provider task logs for completion.`,
      );
      ticket.current++;
      setPreview(null);
      setModal(null);
      await Promise.all([live.refresh(), archives.refresh()]);
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setPreview(null);
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const pointRows = [
      ...distinctBackupPoints(
        (archives.data?.points || []).filter((r: any) => scope === 'all' || r.node === scope),
      ).map((r: any) => ({ ...r, __snapshot: false })),
      ...(archives.data?.snapshots || [])
        .filter((r: any) => scope === 'all' || r.node === scope)
        .map((r: any) => ({ ...r, __snapshot: true })),
    ],
    archiveAvailable =
      !!archives.data &&
      !archives.error &&
      (pointRows.some((r: any) => Number.isFinite(r.size) && r.size >= 0) ||
        (scope === 'all'
          ? inventoryComplete(archives.data, archives.error)
          : archiveScopeComplete(archives.data, scope)));
  const assignment = pointRows.map((point: any) => {
    const match = policies.filter(r => policyMatchesArchive(r, point)),
      key = match.length === 1 ? match[0].key : match.length ? 'Multiple policies' : 'Unmatched / unknown scope';
    return {
      point,
      key,
      label: match.length === 1 ? title(match[0]) : key,
      size: typeof point.size === 'number' && Number.isFinite(point.size) && point.size >= 0 ? point.size : null,
    };
  });
  const groups = new Map<string, any>();
  for (const r of assignment) {
    const value = groups.get(r.key) || { key: r.key, name: r.label, size: 0, count: 0 };
    value.size += r.size ?? 0;
    value.count++;
    groups.set(r.key, value);
  }
  const distribution = [...groups.values()]
      .sort((a, b) => b.size - a.size)
      .map((r, i) => ({ ...r, color: chartColors[i % chartColors.length] })),
    knownBytes = assignment.reduce((n: number, r: any) => n + (r.size ?? 0), 0),
    missingSizes = assignment.filter((r: any) => r.size === null).length;
  let angle = 0;
  const gradient = distribution
    .map(r => {
      const old = angle;
      angle += knownBytes ? (r.size / knownBytes) * 100 : 0;
      return `${r.color} ${old}% ${angle}%`;
    })
    .join(',');
  const byDay = new Map<string, any>();
  for (const r of assignment) {
    const t = created(r.point);
    if (t === null || t < Date.now() - Number(chartDays) * 86400000 || r.size === null) continue;
    const d = new Date(t),
      day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
      entry = byDay.get(day) || { day, Matched: 0, Multiple: 0, Unmatched: 0 };
    entry[
      r.key === 'Multiple policies' ? 'Multiple' : r.key === 'Unmatched / unknown scope' ? 'Unmatched' : 'Matched'
    ] += r.size / 1024 ** 3;
    byDay.set(day, entry);
  }
  const chart = [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
  const lastPreview = scope === 'all' || savedPreview?.params.node === scope ? savedPreview : null;
  const removed = lastPreview?.items.filter((r: any) => r.keep === false || r.keep === 0) || [],
    previewBytes =
      lastPreview && removed.every((r: any) => typeof r.size === 'number' && Number.isFinite(r.size) && r.size >= 0)
        ? removed.reduce((n: number, r: any) => n + r.size, 0)
        : null;
  const reset = () => {
      setSearch('');
      setStatus('all');
      setType('all');
      setTargetFilter('all');
      setPage(0);
    },
    select = (r: any, inspect = false) => {
      setSelected(r.key);
      setClosed(!inspect);
    };
  const statData = [
    [ShieldCheck, 'Total Policies', complete ? policies.length : 'Unknown', 'Configured provider rules'],
    [
      Database,
      'Known Archive Data',
      archiveAvailable ? bytes(knownBytes) : 'Unknown',
      'Returned archive sizes; no overlap double count',
    ],
    [
      Calendar,
      'Next Policy Run',
      nextRun
        ? new Date(next(nextRun)! * 1000).toLocaleString([], {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })
        : 'Not reported',
      'Provider schedule reading',
    ],
    [
      Trash2,
      'Last Preview: Removals',
      lastPreview ? removed.length : 'Not previewed',
      lastPreview
        ? `${lastPreview.params.node} / ${lastPreview.params.storage}`
        : 'Explicit provider removal decisions',
    ],
    [
      HardDrive,
      'Last Preview: Size',
      lastPreview ? bytes(previewBytes) : 'Not previewed',
      lastPreview
        ? `Preview ${new Date(lastPreview.time).toLocaleTimeString()}; not deleted`
        : 'Known removable sizes; not space already saved',
    ],
  ];

  return (
    <section className="retention-overview retention-v2">
      <div className="page-header">
        <div className="retention-heading">
          <div>
            <h1>
              <PageIcon name="backups" className="page-title-icon" />
              Retention Policies
            </h1>
            <p>Define how backup archives and snapshots are kept and cleaned up.</p>
          </div>
        </div>
        <div className="header-actions">
          {audit && (
            <Link className="btn secondary" to="/users?tab=Audit%20Logs">
              <FileText size={14} /> View Audit Logs
            </Link>
          )}
          <RefreshButton
            className="btn secondary"
            onClick={reports.refresh}
            aria-busy={live.loading || busy || reports.refreshing}
            disabled={live.loading || busy || reports.refreshing}
          >
            <RefreshCw size={14} /> Refresh
          </RefreshButton>
          <button className="btn primary" disabled={!admin} onClick={() => openEdit()}>
            <Plus size={14} /> Create Policy
          </button>
        </div>
      </div>
      <div className="retention-stats metric-grid">
        {statData.map(([Icon, label, value, sub]: any) => (
          <Card key={label}>
            <span className="retention-stat-icon">
              <Icon size={23} />
            </span>
            <div>
              <small>{label}</small>
              <strong>
                {cardValue(
                  value,
                  label === 'Known Archive Data'
                    ? archives
                    : label.startsWith('Last Preview:')
                      ? { data: lastPreview || {} }
                      : live,
                )}
              </strong>
              <small className="muted">{sub}</small>
            </div>
          </Card>
        ))}
      </div>
      {navigation}
      {archives.data && !inventoryComplete(archives.data, archives.error) && (
        <p role="status" className="muted">
          Archive inventory is incomplete. Sizes and policy matches include only returned points.
        </p>
      )}
      {archives.error && (
        <p role="alert" className="error">
          Archive readings unavailable: {archives.error}
        </p>
      )}
      {(error || live.error) && (
        <div className="retention-error" role="alert">
          <span>{error || `Unable to load retention policies: ${live.error}`}</span>
          <button
            className="btn secondary"
            aria-busy={live.loading}
            disabled={live.loading}
            onClick={() => {
              setError('');
              live.refresh();
            }}
          >
            Retry
          </button>
        </div>
      )}
      {message && (
        <p className="retention-message" role="status">
          {message}
        </p>
      )}
      <div className={`retention-workspace ${closed ? 'retention-details-closed' : ''}`}>
        <Card className="retention-list">
          <div className="retention-list-heading">
            <h3>Retention Policies</h3>
            <p>Manage how long backups and dataset snapshots are kept.</p>
          </div>
          <div className="retention-toolbar">
            <BackupNodeFilter nodes={nodes} />
            <PageFilter apply={setSearch}>
              <label>
                <Search size={14} />
                <input
                  aria-label="Search retention policies"
                  placeholder="Search policies..."
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  onInput={e => setSearch(e.currentTarget.value)}
                />
              </label>
            </PageFilter>
            <select aria-label="Retention status" value={status} onChange={e => setStatus(e.target.value)}>
              <option value="all">All Status</option>
              <option value="active">Active</option>
              <option value="disabled">Disabled</option>
              <option value="unconfigured">Not Configured</option>
            </select>
            <select aria-label="Retention type" value={type} onChange={e => setType(e.target.value)}>
              <option value="all">All Types</option>
              <option value="proxmox">Backup</option>
              <option value="truenas">Snapshot</option>
            </select>
            <select aria-label="Retention target" value={targetFilter} onChange={e => setTargetFilter(e.target.value)}>
              <option value="all">All Targets</option>
              {Array.from(new Set<string>(rows.map(target))).map(t => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <button
              className="retention-icon-button"
              aria-label="Reset retention filters"
              title="Reset filters"
              onClick={reset}
            >
              <RefreshCw size={15} />
            </button>
            <div className="retention-layout">
              <button
                aria-label="Retention list view"
                aria-pressed={layout === 'list'}
                onClick={() => setLayout('list')}
                data-icon-control
              >
                <List size={16} />
              </button>
              <button
                aria-label="Retention grid view"
                aria-pressed={layout === 'grid'}
                onClick={() => setLayout('grid')}
                data-icon-control
              >
                <LayoutGrid size={16} />
              </button>
            </div>
          </div>
          {layout === 'list' ? (
            <div className="table-wrap">
              <table className="retention-table single-line-table">
                <thead>
                  <tr>
                    {['Policy Name', 'Type', 'Target', 'Retention Rule', 'Status', 'Next Run', 'Actions'].map(h => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <SelectionBody>
                  {shown.map(r => (
                    <InspectableRow
                      key={r.key}
                      className={current?.key === r.key ? 'selected' : ''}
                      onInspect={() => select(r)}
                      aria-label={`Retention policy ${r.key}`}
                    >
                      <td>
                        <button className="retention-name" onClick={() => select(r)}>
                          <span className={`retention-point-icon ${r.provider}`}>
                            <Database size={18} />
                          </span>
                          <span>
                            <b title={title(r)}>{title(r)}</b>
                            <small>{r.provider === 'proxmox' ? 'Proxmox backup job' : 'TrueNAS snapshot task'}</small>
                          </span>
                        </button>
                      </td>
                      <td>
                        <Badge tone={r.provider === 'proxmox' ? 'purple' : 'blue'}>
                          {r.provider === 'proxmox' ? 'Backup' : 'Snapshot'}
                        </Badge>
                      </td>
                      <td>
                        {target(r)}
                        <small>{[backupNodeLabel(r), r.storage].filter(Boolean).join(' / ')}</small>
                      </td>
                      <td>
                        {
                          <div className="retention-rule-lines">
                            {rules(r).map(rule => (
                              <span key={rule.name}>
                                {rule.name}: {rule.value}
                              </span>
                            ))}
                            {!configured(r) && (
                              <span>
                                {retentionRule(r.rule).issues.length ? 'Rule needs review' : 'Not configured'}
                              </span>
                            )}
                          </div>
                        }
                      </td>
                      <td>
                        <Badge tone={!configured(r) ? 'gray' : active(r) ? 'green' : 'yellow'}>
                          {!configured(r) ? 'Not configured' : active(r) ? 'Active' : 'Disabled'}
                        </Badge>
                      </td>
                      {
                        <td>
                          {active(r) && next(r) !== null && next(r)! >= Date.now() / 1000
                            ? new Date(next(r)! * 1000).toLocaleString()
                            : 'Not reported'}
                        </td>
                      }
                      <td>
                        <div className="retention-row-actions">
                          <button
                            className="retention-icon-button"
                            aria-label={`Inspect ${r.key}`}
                            title="Policy details"
                            onClick={() => select(r, true)}
                          >
                            <Eye size={14} />
                          </button>
                          {r.provider === 'proxmox' && (
                            <button
                              className="retention-icon-button"
                              aria-label={`Edit ${r.key}`}
                              title="Edit retention rule"
                              aria-busy={!!busy}
                              disabled={!admin || busy || !!live.error}
                              onClick={() => openEdit(r)}
                            >
                              <Pencil size={14} />
                            </button>
                          )}
                        </div>
                      </td>
                    </InspectableRow>
                  ))}
                </SelectionBody>
              </table>
            </div>
          ) : (
            <div className="retention-point-grid">
              {shown.map(r => (
                <div className={`backup-grid-card ${current?.key === r.key ? 'selected' : ''}`} key={r.key}>
                  <button className="backup-grid-select" onClick={() => select(r)}>
                    <Database size={22} />
                    <b>{title(r)}</b>
                    <small>{[target(r), backupNodeLabel(r)].filter(Boolean).join(' / ')}</small>
                    {rules(r).map(rule => (
                      <small key={rule.name}>
                        {rule.name}: {rule.value}
                      </small>
                    ))}
                    <Badge tone={active(r) ? 'green' : 'gray'}>
                      {configured(r) ? (active(r) ? 'Active' : 'Disabled') : 'Not configured'}
                    </Badge>
                  </button>
                  <div className="backup-row-actions">
                    <button
                      className="retention-icon-button"
                      aria-label={`Inspect ${r.key}`}
                      onClick={() => select(r, true)}
                    >
                      <Eye size={14} />
                    </button>
                    {r.provider === 'proxmox' && (
                      <button
                        className="retention-icon-button"
                        aria-label={`Edit ${r.key}`}
                        disabled={!admin || busy || !!live.error}
                        onClick={() => openEdit(r)}
                      >
                        <Pencil size={14} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          {!filtered.length && (
            <div className="retention-empty">
              <ShieldCheck size={30} />
              <b>
                {live.loading ? (
                  <ReportLoading inline />
                ) : live.error ? (
                  'Retention inventory unavailable'
                ) : (
                  'No matching policies'
                )}
              </b>
              <small>
                {live.error
                  ? 'Retry to load the provider inventory.'
                  : 'Create a policy for a backup job or adjust the filters.'}
              </small>
            </div>
          )}
          <Pagination
            className="retention-pagination"
            label="Retention policies"
            total={filtered.length}
            page={actual}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        </Card>
        <Modal open={!closed && !!inspected} title="Retention Policy Details" onClose={() => setClosed(true)}>
          {' '}
          <Card className="retention-details">
            <div className="widget-title">
              <h3>{inspected ? title(inspected) : 'Policy Details'}</h3>
              {inspected && (
                <Badge tone={active(inspected) ? 'green' : 'gray'}>
                  {configured(inspected) ? (active(inspected) ? 'Active' : 'Disabled') : 'Not configured'}
                </Badge>
              )}
            </div>
            {inspected ? (
              <>
                <div className="retention-detail-actions">
                  {inspected.provider === 'proxmox' ? (
                    <>
                      <button
                        className="btn secondary"
                        aria-busy={!!busy}
                        disabled={!admin || busy || !!live.error}
                        onClick={() => openEdit(inspected)}
                      >
                        <Pencil size={14} /> Edit Policy
                      </button>
                      <button
                        className="btn secondary"
                        aria-busy={!!busy}
                        disabled={!admin || busy || !!live.error}
                        onClick={() => openCleanup(inspected)}
                      >
                        <Play size={14} /> Preview Cleanup
                      </button>
                    </>
                  ) : (
                    <Link className="btn secondary" to="/backups?tab=Schedules">
                      Manage Snapshot Schedule
                    </Link>
                  )}
                </div>
                <section>
                  <h4>Policy Overview</h4>
                  <dl className="retention-facts">
                    {Object.entries({
                      Type: inspected.provider === 'proxmox' ? 'Backup' : 'Snapshot',
                      Target: target(inspected),
                      Provider: inspected.provider === 'proxmox' ? 'Proxmox' : 'TrueNAS',
                      Node: backupNodeLabel(inspected),
                      Destination: inspected.storage || inspected.dataset || 'Not reported',
                    }).map(([k, v]) => (
                      <div key={k}>
                        <dt>{k}</dt>
                        <dd>{String(v)}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
                <section>
                  <h4>Retention Rules</h4>
                  <div className="retention-rule-list">
                    {rules(inspected).map((rule, i) => (
                      <div key={rule.name}>
                        <span className={`retention-rule-icon color-${i % 3}`}>
                          <Calendar size={15} />
                        </span>
                        <span>{rule.name}</span>
                        <b>{rule.value}</b>
                      </div>
                    ))}
                    {!configured(inspected) && (
                      <p>
                        {inspected.provider === 'proxmox' && retentionRule(inspected.rule).issues.length
                          ? retentionRule(inspected.rule).issues.join(' ')
                          : 'No retention rule is configured for this target.'}
                      </p>
                    )}
                  </div>
                </section>
                <section>
                  <h4>Data &amp; Schedule</h4>
                  <dl className="retention-facts">
                    <div>
                      <dt>Frequency</dt>
                      <dd>
                        {typeof inspected.schedule === 'string'
                          ? inspected.schedule
                          : inspected.schedule
                            ? JSON.stringify(inspected.schedule)
                            : 'Not reported'}
                      </dd>
                    </div>
                    <div>
                      <dt>Next Run</dt>
                      <dd>
                        {active(inspected) && next(inspected) !== null
                          ? new Date(next(inspected)! * 1000).toLocaleString()
                          : 'Not reported'}
                      </dd>
                    </div>
                    <div>
                      <dt>Compression</dt>
                      <dd>{inspected.compress || 'Not reported'}</dd>
                    </div>
                    <div>
                      <dt>Data Covered</dt>
                      <dd>Not reported</dd>
                    </div>
                  </dl>
                </section>
                <section>
                  <Link className="btn secondary" to="/backups?tab=Restore%20Points">
                    View Backups
                  </Link>
                </section>
                <section>
                  <h4>Assigned Targets</h4>
                  <div className="retention-target-chips">
                    {inspected.vmid ? (
                      String(inspected.vmid)
                        .split(/[, ]+/)
                        .filter(Boolean)
                        .map(id => <span key={id}>Guest {id}</span>)
                    ) : (
                      <span>{target(inspected)}</span>
                    )}
                  </div>
                </section>
              </>
            ) : (
              <div className="retention-empty">
                <ShieldCheck size={30} />
                <p>Select a policy target to inspect its rules.</p>
              </div>
            )}
          </Card>
        </Modal>
      </div>
      <div className="retention-analytics">
        <Card className="retention-overview-chart">
          <div className="retention-analytics-head">
            <h3>Backup Retention Overview</h3>
            <select
              aria-label="Retention overview period"
              value={chartDays}
              onChange={e => setChartDays(e.target.value)}
            >
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
              <option value="90">Last 90 days</option>
            </select>
          </div>
          {chart.length ? (
            <ResponsiveContainer width="100%" height={175}>
              <BarChart data={chart}>
                <CartesianGrid vertical={false} stroke="#1c3448" />
                <XAxis
                  dataKey="day"
                  tick={{ fontSize: 9 }}
                  tickFormatter={v =>
                    new Date(v + 'T00:00:00').toLocaleDateString([], { month: 'short', day: 'numeric' })
                  }
                />
                <YAxis width={35} tick={{ fontSize: 9 }} />
                <Tooltip
                  contentStyle={{ background: '#0d1d2c', border: '1px solid #294158', fontSize: 11 }}
                  formatter={(v: any) => Number(v).toFixed(1) + ' GiB'}
                />
                {[
                  ['Matched', '#168dff'],
                  ['Multiple', '#ac56ef'],
                  ['Unmatched', '#ffad24'],
                ].map(([key, color]) => (
                  <Bar key={key} dataKey={key} fill={color} stackId="bytes" isAnimationActive={false} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <p className="retention-chart-empty">
              {archiveAvailable
                ? 'No dated archive-size measurements in this period.'
                : 'Archive measurements unavailable.'}
            </p>
          )}
          <small className="muted">
            Current archive sizes in GiB, grouped by creation date and policy match. This is not a history of retained
            or deleted data.
          </small>
        </Card>
        <Card className="retention-storage-chart">
          <h3>Archive Size by Policy</h3>
          <div className="retention-storage-summary">
            <div
              className="retention-storage-ring"
              style={{ background: knownBytes ? `conic-gradient(${gradient})` : '#294158' }}
            >
              <strong>
                {archiveAvailable ? bytes(knownBytes) : 'Unknown'}
                <small>Known sizes</small>
              </strong>
            </div>
            <div className="retention-storage-legend">
              {distribution.map(r => (
                <button
                  key={r.key}
                  onClick={() => {
                    const policy = rows.find(p => p.key === r.key);
                    if (policy) {
                      reset();
                      select(policy);
                    } else {
                      setGroupKey(r.key);
                      setModal('group');
                    }
                  }}
                >
                  <i style={{ background: r.color }} />
                  <span>{r.name}</span>
                  <b>{bytes(r.size)}</b>
                </button>
              ))}
              {!distribution.length && <p className="muted">No archive sizes reported.</p>}
            </div>
          </div>
          <small className="muted">
            Shared archives count once; overlapping matches are grouped. {missingSizes} points have no reported size.
            Policy match alone does not establish protection.
          </small>
        </Card>
        {audit ? (
          <CleanupHistory node={scope} />
        ) : (
          <Card className="retention-history">
            <h3>Retention Cleanup Activity</h3>
            <p className="retention-chart-empty">Your role cannot view cleanup audit history.</p>
          </Card>
        )}
      </div>
      <Card className="retention-help">
        <Info size={24} />
        <div>
          <b>How Retention Works</b>
          <p>
            Proxmox keeps backups in the configured time buckets. Cleanup previews identify archives to keep or remove.
            TrueNAS uses the lifetime set on each snapshot task.
          </p>
        </div>
        <button className="btn secondary" onClick={() => setModal('help')}>
          Learn More
        </button>
      </Card>
      {!!live.data?.errors?.length && (
        <Card className="retention-diagnostics">
          <details>
            <summary>Connection diagnostics</summary>
            {live.data.errors.map((e: string, i: number) => (
              <p key={i}>{e}</p>
            ))}
          </details>
        </Card>
      )}
      <Modal
        success={success}
        open={!!modal}
        title={
          modal === 'edit'
            ? 'Configure Retention Policy'
            : modal === 'cleanup'
              ? 'Preview Backup Cleanup'
              : modal === 'group'
                ? 'Archive Policy Matching'
                : 'How Retention Works'
        }
        onClose={close}
      >
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {modal === 'edit' && (
          <form onSubmit={save}>
            <label>
              Backup job
              <select
                aria-label="Policy backup job"
                value={editingJob ? editId : ''}
                required
                disabled={busy}
                onChange={event => chooseJob(jobs.find(job => String(job.id) === event.target.value))}
              >
                <option value="">Select backup job</option>
                {jobs.map(job => (
                  <option key={job.id} value={job.id}>
                    {title(job) === String(job.id) ? job.id : [title(job), job.id].join(' · ')}
                  </option>
                ))}
              </select>
            </label>
            {editingJob && (
              <>
                <dl className="retention-facts retention-config-grid">
                  {[
                    ['Schedule', editingJob.schedule],
                    ['Compression', editingJob.compress],
                    ['Mode', editingJob.mode],
                    ['Enabled', editingJob.enabled == null ? null : active(editingJob) ? 'Yes' : 'No'],
                    [
                      'Guest selection',
                      editingJob.pool ||
                        editingJob.vmid ||
                        (editingJob.exclude
                          ? 'Except ' + editingJob.exclude
                          : Number(editingJob.all) === 1
                            ? 'All guests'
                            : null),
                    ],
                    ['Job comment', editingJob.comment],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{value || 'Not reported'}</dd>
                    </div>
                  ))}
                  <div>
                    <dt>Job ID</dt>
                    <dd>{editingJob.id}</dd>
                  </div>
                  <div>
                    <dt>Assigned nodes</dt>
                    <dd>{jobNodes(editingJob).join(', ') || 'Applies to all nodes'}</dd>
                  </div>
                  <div>
                    <dt>Destination</dt>
                    <dd>{editingJob.storage || 'Default'}</dd>
                  </div>
                  <div>
                    <dt>Current rule</dt>
                    <dd>{retentionRule(editingJob.rule).text || 'Not configured'}</dd>
                  </div>
                </dl>
                <label>
                  Proposed rule
                  <input
                    aria-label="Retention rule"
                    name="rule"
                    required
                    disabled={busy}
                    value={editRule}
                    onChange={event => setEditRule(event.target.value)}
                    placeholder="keep-last=7,keep-weekly=4"
                  />
                </label>
              </>
            )}
            <p className="muted">
              Daily, weekly and monthly values are counts of retained backup buckets. A rule is assigned to an existing
              Proxmox backup job.
            </p>
            {!jobs.length && <Link to="/backups?tab=Schedules">Create a backup schedule first</Link>}
            <button className="btn primary" aria-busy={busy} disabled={busy || !admin || !editingJob || !!live.error}>
              {busy ? 'Saving...' : 'Save Policy'}
            </button>
          </form>
        )}
        {modal === 'cleanup' && (
          <>
            <form onSubmit={previewCleanup}>
              <div className="form-grid">
                {[
                  ['node', 'Source node'],
                  ['storage', 'Backup storage'],
                  ['rule', 'Retention rule'],
                  ['vmid', 'Included guest IDs'],
                ].map(([key, label]) => (
                  <label key={key}>
                    {label}
                    <input
                      name={key}
                      value={(cleanup as any)[key]}
                      onChange={e => changeCleanup(key, e.target.value)}
                      required
                      disabled={busy}
                      type="text"
                      placeholder={key === 'vmid' ? '200, 201' : undefined}
                    />
                  </label>
                ))}
              </div>
              <button className="btn secondary" aria-busy={!!busy} disabled={busy || !admin}>
                {busy ? 'Loading...' : 'Preview Cleanup'}
              </button>
            </form>
            {preview && (
              <div className="retention-preview">
                <h4>Cleanup Preview</h4>
                <dl className="retention-facts">
                  <div>
                    <dt>Node</dt>
                    <dd>{preview.params.node}</dd>
                  </div>
                  <div>
                    <dt>Destination</dt>
                    <dd>{preview.params.storage}</dd>
                  </div>
                  <div>
                    <dt>Included guest IDs</dt>
                    <dd>{preview.scope?.included.join(', ') || preview.params.vmid}</dd>
                  </div>
                  <div>
                    <dt>Excluded guest IDs</dt>
                    <dd>{preview.scope?.excluded.join(', ') || 'None'}</dd>
                  </div>
                </dl>
                <small>{preview.items.length} archives returned</small>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Archive</th>
                        <th>Provider Decision</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.items.map((r: any, i: number) => (
                        <tr key={r.volid || i}>
                          <td>{r.volid || r.name || 'Not reported'}</td>
                          <td>
                            {r.keep === true || r.keep === 1
                              ? 'Keep'
                              : r.keep === false || r.keep === 0
                                ? 'Remove'
                                : 'Not reported'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!preview.items.length && <p>No archives returned for this selection.</p>}
                <button
                  className="btn danger"
                  aria-busy={!!busy}
                  disabled={
                    busy ||
                    !admin ||
                    !preview.previewToken ||
                    !preview.items.some((r: any) => r.keep === false || r.keep === 0) ||
                    preview.fingerprint !== JSON.stringify(cleanup)
                  }
                  onClick={runCleanup}
                >
                  Run Cleanup
                </button>
                <p className="muted">
                  Running cleanup requires fresh SSH password approval on the selected Proxmox node. Protected archives
                  and provider retention rules are enforced by Proxmox.
                </p>
              </div>
            )}
          </>
        )}
        {modal === 'group' && (
          <div className="retention-match-details">
            <p>
              {groupKey}. Archives are matched using reported storage, node and explicit guest or dataset selection.
              Ambiguous matches are never added to multiple policy totals.
            </p>
            {assignment
              .filter((r: any) => r.key === groupKey)
              .map((r: any, i: number) => (
                <div key={r.point.id || i}>
                  <span>{r.point.volid || r.point.name || r.point.id}</span>
                  <b>{bytes(r.size)}</b>
                </div>
              ))}
          </div>
        )}
        {modal === 'help' && (
          <div className="retention-explanation">
            <p>
              <b>Proxmox:</b> keep-last=7 keeps the latest seven backups; keep-daily=7 retains daily backups for seven
              daily buckets. Weekly, monthly and yearly rules add their own buckets.
            </p>
            <p>
              <b>TrueNAS:</b> periodic snapshot tasks define the lifetime of snapshots they create. Manage the task in
              TrueNAS to change an existing lifetime.
            </p>
            <p>
              Automatic retention executes through the provider. Cleanup is submitted as a task; inspect provider task
              logs for its final result.
            </p>
            <Link className="btn secondary" to="/proxmox?tab=Tasks%20%26%20Logs">
              View Tasks &amp; Logs
            </Link>
          </div>
        )}
      </Modal>
    </section>
  );
}
function CleanupHistory({ node }: { node: string }) {
  const live = useApi<any>('/audit', null),
    [selected, setSelected] = useState<any>(null);
  const logs = (live.data?.logs || []).filter(
    (r: any) =>
      String(r.action || '').includes('retention') &&
      (node === 'all' || r.details?.result?.node === node || r.details?.node === node || r.node === node),
  );
  return (
    <Card className="retention-history">
      <div className="retention-analytics-head">
        <h3>Retention Cleanup Activity</h3>
        <Link to="/users?tab=Audit%20Logs">View all →</Link>
      </div>
      {live.error ? (
        <p className="retention-chart-empty">
          Activity unavailable.{' '}
          <button className="retention-link-button" onClick={() => live.refresh()}>
            Retry activity
          </button>
        </p>
      ) : logs.length ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date &amp; Time</th>
                <th>Action</th>
                <th>Status</th>
              </tr>
            </thead>
            <SelectionBody>
              {logs.slice(0, 5).map((r: any, i: number) => (
                <InspectableRow
                  key={r.id || i}
                  onInspect={() => setSelected(r)}
                  aria-label={`Retention event ${r.id || i}`}
                >
                  <td>{r.time ? new Date(r.time).toLocaleString() : 'Not reported'}</td>
                  <td>
                    <button className="retention-link-button" onClick={() => setSelected(r)}>
                      {r.action}
                    </button>
                  </td>
                  <td>
                    <Badge tone={r.status === 'success' ? 'green' : r.status === 'failed' ? 'red' : 'blue'}>
                      {r.status || 'Not reported'}
                    </Badge>
                  </td>
                </InspectableRow>
              ))}
            </SelectionBody>
          </table>
        </div>
      ) : (
        <p className="retention-chart-empty">
          {live.loading ? <ReportLoading /> : 'No retention events in the returned audit history.'}
        </p>
      )}
      <small className="muted">
        Policy updates and cleanup requests from the latest 500 audit records. A submitted request does not establish
        deleted bytes.
      </small>
      <Modal open={!!selected} onClose={() => setSelected(null)} title="Retention Event Details">
        {selected && (
          <>
            <h3>{selected.action}</h3>
            <p>{selected.resource}</p>
            <pre className="retention-event-json">{JSON.stringify(selected.details || {}, null, 2)}</pre>
            <Link className="btn secondary" to="/proxmox?tab=Tasks%20%26%20Logs">
              View Provider Task Logs
            </Link>
          </>
        )}
      </Modal>
    </Card>
  );
}
