import { PageFilter } from '../components/WorkspaceSearch';
import { chartColors as colors } from '../chart-colors';
import { useProxmoxTaskNotice } from '../proxmox-task-notice';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import { isActionCancelled } from '../action-cancellation';
import RefreshButton from '../components/RefreshButton';
import { cardValue } from '../components/ReportLoading';
import DistributionSummary from '../components/DistributionSummary';
import ReportLoading from '../components/ReportLoading';
import { reportValue } from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import PageIcon from '../components/PageIcon';
import { archiveTime, backupOutcome } from '../backup-reports';
import { inventoryComplete, sourceInventoryComplete } from '../proxmox-state';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Archive,
  CheckCircle,
  AlertTriangle,
  Database,
  Calendar,
  RefreshCw,
  Plus,
  Play,
  RotateCcw,
  ShieldCheck,
  Search,
} from 'lucide-react';
import { useApi, useResourceRefresh } from '../hooks';
import { confirmedApi } from '../api';
import {
  jobNodes,
  jobIncludesNode,
  nextTime,
  formatNextRun,
  backupTargets,
  guestTargets,
  restoreLocation,
  archiveScopeComplete,
  distinctBackupPoints,
} from '../backup-selection';
import { Card, Badge, Modal } from '../components/UI';
const bytes = (v: any) =>
  !Number.isFinite(v) || v < 0
    ? 'Unknown'
    : `${(v / (v >= 1024 ** 4 ? 1024 ** 4 : 1024 ** 3)).toFixed(1)} ${v >= 1024 ** 4 ? 'TiB' : 'GiB'}`;
export default function ProxmoxBackups({
  navigation,
  role,
  hours,
  onTasks,
  onStorage,
  archiveView = false,
  reportingPeriod,
  onRecovery,
}: {
  archiveView?: boolean;
  reportingPeriod?: import('react').ReactNode;
  onRecovery?: () => void;
  navigation?: import('react').ReactNode;
  role?: string;
  hours: string;
  onTasks: () => void;
  onStorage: () => void;
}) {
  const reports = useResourceRefresh(['/backups', '/backups/jobs', '/proxmox/tasks', '/proxmox/storage', '/proxmox']);
  const live = useApi<any>('/backups', null),
    jobReport = useApi<any>('/backups/jobs', null),
    tasks = useApi<any>(`/proxmox/tasks?hours=${hours}`, null),
    stores = useApi<any>('/proxmox/storage', null),
    guests = useApi<any>('/proxmox', null),
    navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(''),
    [status, setStatus] = useState('all'),
    [kind, setKind] = useState('all'),
    [page, setPage] = useState(0),
    [size, setSize] = useState(10),
    [modal, setModal] = useState<'run' | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const node = params.get('node') || 'all';
  const setNode = (value: string) => {
    const next = new URLSearchParams(params);
    if (value === 'all') next.delete('node');
    else next.set('node', value);
    setParams(next, { replace: true, state: location.state, preventScrollReset: true });
  };
  const location = useLocation(),
    [inspectedId, setInspectedId] = useState('');
  const view = archiveView ? 'archives' : 'jobs';
  const admin = ['owner', 'admin'].includes(role || ''),
    operator = admin || role === 'operator',
    jobs = jobReport.data?.jobs || live.data?.jobs || [],
    raw = live.data?.points || [],
    resources = stores.data?.resources || [];
  const [formNode, setFormNode] = useState('');
  const destination = formNode || guests.data?.nodes?.[0]?.name || '';
  const nodeTargets = backupTargets(resources, destination);
  const nodeGuests = guestTargets([...(guests.data?.vms || []), ...(guests.data?.lxc || [])], destination);

  useEffect(() => {
    if (params.get('action') === 'Run Backup' && role) {
      if (operator) setModal('run');
      else setError('Your role cannot run backups.');
      const next = new URLSearchParams(params);
      next.delete('action');
      setParams(next, { replace: true });
    }
  }, [params.get('action'), role]);
  // The same shared archive can be visible from multiple cluster nodes.
  const scopedRaw = raw.filter(
    (p: any) => (node === 'all' || p.node === node) && (!params.get('storage') || p.storage === params.get('storage')),
  );
  const guestNames = new Map<string, string>();
  for (const [type, list] of [
    ['qemu', guests.data?.vms],
    ['lxc', guests.data?.lxc],
  ]) {
    for (const guest of list || [])
      guestNames.set(JSON.stringify([guest.node, type, String(guest.vmid ?? guest.id)]), guest.name);
  }
  const points = distinctBackupPoints(
    scopedRaw.map((p: any) => ({
      ...p,
      guestName: p.guestName || guestNames.get(JSON.stringify([p.node, p.type, String(p.vmid)])),
      shared:
        p.shared === true || resources.some((r: any) => r.node === p.node && r.name === p.storage && r.shared === true),
    })),
  );
  const scopedJobs = jobs.filter((j: any) => jobIncludesNode(j, node));
  const now = Date.now();
  const upcoming = scopedJobs
    .filter((job: any) => ![0, false, '0', 'false'].includes(job.enabled))
    .map(nextTime)
    .filter((time: number | null): time is number => time !== null && time >= now);
  const next = upcoming.length ? upcoming.reduce((first: number, time: number) => Math.min(first, time)) : null;
  const backupTasks = (tasks.data?.tasks || []).filter(
      (t: any) => t.type === 'vzdump' && (node === 'all' || t.node === node),
    ),
    success = backupTasks.filter((t: any) => backupOutcome(t) === 'Successful'),
    failed = backupTasks.filter((t: any) => backupOutcome(t) === 'Failed');
  const storage = params.get('storage'),
    coverage = live.data?.archiveInventory;
  const issue = coverage?.issues?.find(
    (i: any) => (node === 'all' || i.node === node) && (!storage || !i.storage || i.storage === storage),
  );
  const checked = coverage?.destinations?.filter(
    (d: any) => d.storage === storage && (node === 'all' || d.node === node),
  );
  const archivesComplete =
    Array.isArray(live.data?.points) &&
    !live.error &&
    !issue &&
    (storage && node !== 'all' && Array.isArray(checked)
      ? checked.length > 0
      : archiveScopeComplete(live.data, node === 'all' ? '' : node));
  const inspected = archiveView ? points.find((p: any) => p.id === inspectedId) : null;
  const inspectedJob = !archiveView ? scopedJobs.find((j: any) => j.id === inspectedId) : null;
  const guestLabel = (p: any) =>
    [p.type === 'qemu' ? 'VM' : p.type === 'lxc' ? 'LXC' : p.type, p.vmid, p.guestName].filter(Boolean).join(' · ') ||
    'Not reported';
  const createdLabel = (p: any) => {
    const value = archiveTime(p);
    return value === null ? 'Not reported' : new Date(value).toLocaleString();
  };
  const taskResults = new Map<string, string>(
    backupTasks.filter((t: any) => t.upid).map((t: any) => [t.upid, t.exitstatus || t.status]),
  );
  const jobGuests = (job: any) => {
    const scope = job.vmid || job.pool || ([true, 1, '1'].includes(job.all) ? 'All guests' : 'Provider selection');
    return job.exclude ? [scope, '−', job.exclude].join(' ') : scope;
  };
  const jobOutcome = (job: any) =>
    [job['last-run-state'], job['last-run-status'], taskResults.get(job['last-run-upid'])].find(
      value => typeof value === 'string' && value.trim(),
    ) || 'Result not reported';
  const total =
    points.length && points.every((p: any) => Number.isFinite(p.size) && p.size >= 0)
      ? points.reduce((s: number, p: any) => s + p.size, 0)
      : points.length
        ? null
        : archivesComplete
          ? 0
          : null;
  const filtered = (view === 'jobs' ? scopedJobs : points).filter(
    (r: any) =>
      (status === 'all' ||
        (view === 'jobs'
          ? [0, false, '0'].includes(r.enabled)
            ? 'disabled'
            : 'enabled'
          : r.protected
            ? 'protected'
            : 'unprotected') === status) &&
      (kind === 'all' || r.type === kind) &&
      Object.values(r).join(' ').toLowerCase().includes(search.toLowerCase()),
  );
  const pages = Math.max(1, Math.ceil(filtered.length / size)),
    actual = Math.min(page, pages - 1),
    shown = filtered.slice(actual * size, (actual + 1) * size);
  useEffect(() => setPage(0), [search, node, status, view, kind, size]);
  const refresh = reports.refresh;
  const { notice, report, clear } = useProxmoxTaskNotice(refresh);
  const runJob = async (j: any) => {
    if (busy || !operator || live.error || jobNodes(j).length !== 1) return;
    setBusy(true);
    setError('');
    clear();
    try {
      const r = await confirmedApi(`/backups/${encodeURIComponent(j.id)}/run`, { method: 'POST' });
      report(r, 'Task accepted. Check task history for completion.');
      await tasks.refresh();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const submit = async (e: any) => {
    e.preventDefault();
    if (busy || !operator || guests.error || stores.error || !nodeTargets.length || !nodeGuests.length) return;
    const body = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    setError('');
    clear();
    try {
      const r = await confirmedApi('/proxmox/backup', { method: 'POST', body: JSON.stringify(body) });
      report(r, 'Task accepted. Check task history for completion.');
      setModal(null);
      await refresh();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const storageData = Object.entries(
    points.reduce((a: any, p: any) => {
      if (Number.isFinite(p.size) && p.size >= 0) a[p.storage] = (a[p.storage] || 0) + p.size;
      return a;
    }, {}),
  ).map(([name, value]) => ({ name, value }));
  const targets = resources
    .filter((r: any) => node === 'all' || r.node === node)
    .filter((r: any) =>
      String(r.content || '')
        .split(',')
        .includes('backup'),
    )
    .filter((r: any, i: number, a: any[]) => !r.shared || a.findIndex(s => s.shared && s.name === r.name) === i);
  const allGuests = [...(guests.data?.vms || []), ...(guests.data?.lxc || [])];
  const jobsComplete = sourceInventoryComplete(
      Array.isArray(jobReport.data?.jobs) ? jobReport.data : live.data,
      'jobs',
      Array.isArray(jobReport.data?.jobs) ? jobReport.error : live.error,
    ),
    archivesKnown =
      !!live.data &&
      !live.error &&
      Array.isArray(live.data.points) &&
      live.data.archiveInventory?.configured !== false &&
      (archivesComplete || points.length > 0);
  const jobScopeIssues =
    jobsComplete && !stores.error
      ? scopedJobs
          .filter((j: any) => ![0, false, '0'].includes(j.enabled) && j.storage)
          .map((j: any) => {
            const assigned = jobNodes(j);
            const nodes =
              node !== 'all'
                ? [node]
                : assigned.length
                  ? assigned
                  : Array.from(new Set(resources.map((r: any) => r.node).filter(Boolean)));
            const unavailable = nodes.filter((n: any) => {
              const target = resources.find((r: any) => r.node === n && r.name === j.storage);
              return target && (target.applicable === false || target.status !== 'online');
            });
            return { job: j, unavailable };
          })
          .filter((row: any) => row.unavailable.length)
      : [];

  return (
    <section className="backup-manager">
      <div className="page-header">
        <div>
          <h2>
            <PageIcon name="backups" className="page-title-icon" />
            Backups Overview
          </h2>
          <p className="muted">Manage cluster backup jobs, archives and operations.</p>
        </div>
        <div className="header-actions">
          {reportingPeriod}
          <Link
            className="btn secondary"
            to={'/monitoring?' + new URLSearchParams({ tab: 'Backup Trends', node, hours })}
          >
            View backup trends
          </Link>
          <RefreshButton
            className="btn secondary"
            onClick={refresh}
            aria-busy={live.loading || reports.refreshing}
            disabled={live.loading || reports.refreshing}
          >
            <RefreshCw size={15} /> Refresh
          </RefreshButton>
          <button
            className="btn primary"
            disabled={!operator}
            onClick={() => {
              setError('');
              setModal('run');
            }}
          >
            <Plus size={15} /> Create Backup
          </button>
          <button
            className="btn secondary"
            disabled={!operator}
            onClick={() => {
              setError('');
              setModal('run');
            }}
          >
            <Play size={15} /> Run Backup Now
          </button>
          {archiveView && onRecovery && (
            <button className="btn secondary" disabled={!admin} onClick={onRecovery}>
              Recovery Tests
            </button>
          )}
        </div>
      </div>
      {[
        live.error,
        jobReport.error,
        tasks.error,
        stores.error,
        guests.error,
        error,
        ...(live.data?.errors || []),
        ...(tasks.data?.errors || []),
        ...(stores.data?.errors || []),
        ...(guests.data?.errors || []),
      ]
        .filter(Boolean)
        .map((e: string, i: number) => (
          <p className="error" role="alert" key={i}>
            {e}
          </p>
        ))}
      {live.data && !inventoryComplete(live.data, live.error) && (
        <p role="status" className="muted">
          Backup inventory is incomplete. Lists and sizes contain only returned records.
        </p>
      )}
      {notice && (
        <p className={notice.failed ? 'error' : undefined} role={notice.failed ? 'alert' : 'status'}>
          {notice.message}
        </p>
      )}
      {tasks.data?.truncated?.length > 0 && (
        <p className="muted">
          Backup task counts use up to 500 returned tasks per node. Narrow the time range for more detail.
        </p>
      )}
      <div className="backup-stats metric-grid">
        {[
          [Calendar, jobsComplete ? scopedJobs.length : 'Unknown', 'Total Backup Jobs', 'Configured Proxmox jobs'],
          [
            Archive,
            archivesKnown ? points.length : 'Unknown',
            'Backup Archives',
            archivesComplete ? 'Accessible stored archives' : 'Verified archives / inventory incomplete',
          ],
          [
            CheckCircle,
            inventoryComplete(tasks.data, tasks.error) ? success.length : 'Unknown',
            'Successful Tasks',
            `Last ${hours} hours · returned history`,
          ],
          [
            AlertTriangle,
            inventoryComplete(tasks.data, tasks.error) ? failed.length : 'Unknown',
            'Failed Tasks',
            `Last ${hours} hours · returned history`,
          ],
          [Database, bytes(!live.error ? total : null), 'Total Backup Size', 'Known archive sizes'],
          [Calendar, next !== null ? formatNextRun(next) : 'Not reported', 'Next Scheduled', 'From Proxmox scheduler'],
        ].map(([Icon, value, label, sub]: any) => (
          <Card className="vm-stat" key={label}>
            <span className="vm-stat-icon">
              <Icon size={24} />
            </span>
            <div>
              <small>{label}</small>
              <strong>
                {cardValue(
                  value,
                  label === 'Total Backup Jobs' || label === 'Next Scheduled'
                    ? jobReport
                    : label === 'Successful Tasks' || label === 'Failed Tasks'
                      ? tasks
                      : label === 'Backup Archives' && archivesComplete
                        ? { ...live, data: { ...live.data, errors: [] } }
                        : live,
                )}
              </strong>
              <small className="muted">{sub}</small>
            </div>
          </Card>
        ))}
      </div>
      {jobScopeIssues.length > 0 && (
        <div className="backup-scope-warning" role="status">
          <strong>Backup destination needs attention</strong>
          {jobScopeIssues.map(({ job, unavailable }: any) => (
            <p key={job.id}>
              {job.comment || job.id}: destination {job.storage} is not available for this job on{' '}
              {unavailable.join(', ')}. Configure an available destination for every scheduled node in Proxmox, or limit
              the job to nodes where this destination is available.
            </p>
          ))}
          <button className="btn secondary small" onClick={onStorage}>
            Inspect backup destinations
          </button>
          <p className="muted">
            Acknowledging a storage alert does not mount storage or change a backup job. Earlier failed tasks remain in
            report history after configuration is corrected.
          </p>
        </div>
      )}
      {navigation}
      {archiveView && (
        <div className="backup-archive-scope">
          {location.state?.fromDestination && (
            <button className="btn secondary small" onClick={() => navigate(-1)}>
              Back
            </button>
          )}
          {(storage || node !== 'all') && (
            <strong>{[node === 'all' ? 'All Nodes' : node, storage].filter(Boolean).join(' / ')}</strong>
          )}
        </div>
      )}
      <div className={`backup-workspace backup-inventory-full ${archiveView ? 'backup-archives-workspace' : ''}`}>
        <Card className="vm-list-card">
          <div className="vm-toolbar">
            <h3>{view === 'jobs' ? 'Backup Jobs' : 'Backup Archives'}</h3>
            <PageFilter apply={setSearch}>
              <label className="backup-search">
                <Search size={14} />
                <input
                  placeholder="Search backups..."
                  aria-label="Search backups"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  onInput={e => setSearch(e.currentTarget.value)}
                />
              </label>
            </PageFilter>
            <select aria-label="Backup node" value={node} onChange={e => setNode(e.target.value)}>
              <option value="all">All Nodes</option>
              {Array.from(
                new Set([
                  ...(node === 'all' ? [] : [node]),
                  ...jobs.flatMap(jobNodes),
                  ...[...raw, ...resources].map((r: any) => r.node).filter(Boolean),
                ]),
              ).map((n: any) => (
                <option key={n}>{n}</option>
              ))}
            </select>
            <select aria-label="Backup status" value={status} onChange={e => setStatus(e.target.value)}>
              <option value="all">All Status</option>
              {(view === 'jobs' ? ['enabled', 'disabled'] : ['protected', 'unprotected']).map(s => (
                <option key={s}>{s}</option>
              ))}
            </select>
            {view === 'archives' && (
              <select aria-label="Archive type" value={kind} onChange={e => setKind(e.target.value)}>
                <option value="all">All Types</option>
                <option value="qemu">VM</option>
                <option value="lxc">LXC</option>
              </select>
            )}
          </div>
          <div className="table-wrap">
            <table className="backup-table single-line-table">
              <thead>
                <tr>
                  {(view === 'jobs'
                    ? ['Name / ID', 'Node', 'Guests', 'Target', 'Schedule', 'Status', 'Actions']
                    : ['Archive', 'Node', 'Type / Guest', 'Storage', 'Created', 'Size', 'Actions']
                  ).map(s => (
                    <th key={s}>{s}</th>
                  ))}
                </tr>
              </thead>
              <SelectionBody>
                {shown.map((r: any) =>
                  view === 'jobs' ? (
                    <InspectableRow
                      key={r.id}
                      inspectOnActivate
                      onInspect={() => setInspectedId(r.id)}
                      aria-label={`Backup job ${r.comment || r.id}`}
                    >
                      <td>
                        <b>{r.comment || r.id}</b>
                        <small className="task-id" title={r.id}>
                          {r.id}
                        </small>
                      </td>
                      <td>{r.node || 'All Nodes'}</td>
                      <td>{jobGuests(r)}</td>
                      <td>{r.storage || 'Default'}</td>
                      <td>{r.schedule || 'Not reported'}</td>
                      <td>
                        <Badge tone={[0, false, '0'].includes(r.enabled) ? 'gray' : 'green'}>
                          {[0, false, '0'].includes(r.enabled) ? 'Disabled' : 'Enabled'}
                        </Badge>
                        <small>{jobOutcome(r)}</small>
                      </td>
                      <td>
                        <div className="header-actions">
                          <button
                            className="btn secondary small"
                            aria-busy={!!busy}
                            disabled={!operator || busy || jobNodes(r).length !== 1}
                            title={
                              jobNodes(r).length !== 1 ? 'Cluster-wide jobs run through the Proxmox scheduler' : ''
                            }
                            onClick={() => runJob(r)}
                          >
                            Run
                          </button>
                        </div>
                      </td>
                    </InspectableRow>
                  ) : (
                    <InspectableRow
                      key={r.id}
                      inspectOnActivate
                      onInspect={() => setInspectedId(r.id)}
                      aria-label={`Backup archive ${r.volid || r.id}`}
                    >
                      <td>
                        <b>{guestLabel(r)}</b>
                        <small>{r.protected ? 'Protected' : 'Unprotected'}</small>
                      </td>
                      <td>{r.node}</td>
                      <td>
                        {r.type === 'qemu' ? 'VM' : r.type === 'lxc' ? 'LXC' : r.type} {r.vmid || ''}
                      </td>
                      <td>{r.storage}</td>
                      <td>{createdLabel(r)}</td>
                      <td>{bytes(r.size)}</td>
                      <td>
                        <div className="table-actions">
                          <button className="btn secondary small" onClick={() => setInspectedId(r.id)}>
                            Details
                          </button>{' '}
                          <button
                            className="btn secondary small"
                            disabled={!admin}
                            onClick={() => navigate(restoreLocation(r.id))}
                          >
                            Restore
                          </button>
                        </div>
                      </td>
                    </InspectableRow>
                  ),
                )}
              </SelectionBody>
            </table>
          </div>
          {!shown.length && (
            <p className="muted">
              {live.loading && !live.data ? (
                <ReportLoading />
              ) : !archiveView ? (
                'No matching backups reported.'
              ) : live.error || issue ? (
                issue?.message || live.error
              ) : !archivesComplete ? (
                'Inventory incomplete or unavailable'
              ) : !points.length ? (
                'No archives returned for this selection.'
              ) : (
                'No matching backups reported.'
              )}
            </p>
          )}
          <Pagination
            className="vm-pagination"
            label="Backups"
            total={filtered.length}
            page={actual}
            pageSize={size}
            onPageChange={setPage}
            onPageSizeChange={setSize}
          />
        </Card>
      </div>
      <div className="backup-history">
        <Card>
          <h3>Backup Storage</h3>
          <DistributionSummary
            items={storageData.map((s: any, i: number) => ({
              id: s.name,
              name: s.name,
              value: s.value,
              color: colors[i % colors.length],
            }))}
            total={bytes(storageData.reduce((sum: number, s: any) => sum + s.value, 0))}
            label="Archive sizes"
            format={bytes}
            footer="Shared archives deduplicated when storage metadata identifies them."
          />
        </Card>
        <Card>
          <div className="vm-toolbar">
            <h3>Recent Backup Activity</h3>
            <button className="btn secondary small" onClick={onTasks}>
              View All
            </button>
          </div>
          {backupTasks.slice(0, 5).map((t: any) => (
            <button className="backup-activity" key={t.upid} onClick={onTasks}>
              <ShieldCheck size={18} />
              <span>
                <b>
                  {t.node} · Guest {t.id || 'selection'}
                </b>
                <small>
                  {t.status || 'Running'} · {new Date(t.starttime * 1000).toLocaleString()}
                </small>
              </span>
            </button>
          ))}
          {!backupTasks.length && <p className="muted">No backup tasks reported in this period.</p>}
        </Card>
      </div>
      <Modal open={!!inspectedJob} title="Backup Jobs" onClose={() => setInspectedId('')}>
        {inspectedJob && (
          <dl className="restore-facts">
            {Object.entries({
              Name: inspectedJob.comment || inspectedJob.id,
              Node: inspectedJob.node || 'All Nodes',
              Guests: jobGuests(inspectedJob),
              Destination: inspectedJob.storage || 'Default',
              Schedule: inspectedJob.schedule || 'Not reported',
              Result: jobOutcome(inspectedJob),
            }).map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{String(value)}</dd>
              </div>
            ))}
          </dl>
        )}
      </Modal>
      <Modal open={!!inspected} title="Archive Overview" onClose={() => setInspectedId('')}>
        {inspected && (
          <dl className="restore-facts">
            {Object.entries({
              Guest: guestLabel(inspected),
              Archive: inspected.volid,
              Node: inspected.node,
              Storage: inspected.storage,
              Created: createdLabel(inspected),
              Size: bytes(inspected.size),
              Protection: inspected.protected ? 'Protected' : 'Unprotected',
            }).map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{String(value ?? 'Not reported')}</dd>
              </div>
            ))}
          </dl>
        )}
      </Modal>
      <Modal
        open={!!modal}
        onClose={() => {
          if (!busy) setModal(null);
        }}
        title="Run Guest Backup"
      >
        <form onSubmit={submit}>
          {[guests.error, stores.error, ...(guests.data?.errors || []), ...(stores.data?.errors || [])]
            .filter(Boolean)
            .map((text: string, i: number) => (
              <p className="error" role="alert" key={i}>
                {text}
              </p>
            ))}
          {!guests.loading && !nodeGuests.length && (
            <p role="status" className="muted">
              No eligible guests are reported for this node. Refresh discovery or check cluster permissions.
            </p>
          )}
          {!stores.loading && !nodeTargets.length && (
            <p role="status" className="muted">
              No active backup storage is reported for this node.
            </p>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="form-grid">
            <label>
              Node
              <select name="node" required value={destination} onChange={e => setFormNode(e.target.value)}>
                {(guests.data?.nodes || []).map((n: any) => (
                  <option key={n.name} value={n.name}>
                    {n.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Guest ID
              <input
                key={`${destination}:${modal}`}
                name="vmid"
                required
                list="backup-node-guests"
                pattern="[0-9]+"
                placeholder={nodeGuests
                  .map((g: any) => g.id)
                  .slice(0, 4)
                  .join(', ')}
              />
              <datalist id="backup-node-guests">
                {nodeGuests.map((g: any) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </datalist>
            </label>
            <label>
              Backup storage
              <select key={destination} name="storage" required>
                <option value="">Select storage for this node</option>
                {nodeTargets.map((r: any) => (
                  <option key={r.id} value={r.name}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="muted">The task runs in Proxmox. Completion and errors appear in Tasks &amp; Logs.</p>
          <button
            className="btn primary"
            aria-busy={!!busy}
            disabled={
              busy || !operator || !!guests.error || !!stores.error || !nodeTargets.length || !nodeGuests.length
            }
          >
            {busy ? 'Submitting...' : 'Submit'}
          </button>
        </form>
      </Modal>
    </section>
  );
}
