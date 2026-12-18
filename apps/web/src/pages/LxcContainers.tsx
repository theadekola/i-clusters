import { PageFilter } from '../components/WorkspaceSearch';
import { GuestHardware } from '../components/GuestHardware';
import { useProxmoxTaskNotice } from '../proxmox-task-notice';
import { Link } from 'react-router-dom';
import { ProxmoxResourceCard, LayoutSwitch } from '../components/ProxmoxResourceCard';
import { MobileGuestList, GuestStatus, useGuestInventory } from '../components/GuestInventory';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import { isActionCancelled } from '../action-cancellation';
import ProxmoxSectionHeader from '../components/ProxmoxSectionHeader';
import BrandIcon from '../components/BrandIcon';
import RefreshButton from '../components/RefreshButton';
import CtCreateWizard from '../components/CtCreateWizard';
import { guestAvailability } from '../proxmox-availability';
import { cardValue } from '../components/ReportLoading';
import ReportLoading from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import { OSIcon } from '../components/BrandIcon';
import { inventoryComplete } from '../proxmox-state';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Archive,
  Box,
  Cpu,
  HardDrive,
  MemoryStick,
  MoreHorizontal,
  Play,
  Power,
  RefreshCw,
  RotateCw,
  Search,
  Tag,
  Terminal,
  Network,
  ArrowDown,
  ArrowUp,
  Settings2,
  Monitor,
} from 'lucide-react';
import { api, confirmedApi } from '../api';
import { useApi } from '../hooks';
import { Badge, Card, Modal } from '../components/UI';

const bytes = (value: any, missing = 'Unavailable') =>
  value == null
    ? missing
    : Number(value) >= 1024 ** 3
      ? `${(Number(value) / 1024 ** 3).toFixed(1)} GiB`
      : Number(value) >= 1024 ** 2
        ? `${(Number(value) / 1024 ** 2).toFixed(1)} MiB`
        : `${Number(value)} B`;
const duration = (value: any) =>
  value == null
    ? 'Unavailable'
    : `${Math.floor(Number(value) / 86400)}d ${Math.floor((Number(value) % 86400) / 3600)}h`;
const percent = (value: any, missing = 'Unavailable') => (value == null ? missing : `${Math.round(Number(value))}%`);
const sum = (rows: any[], key: string) =>
  rows.length && rows.every(row => typeof row[key] === 'number')
    ? rows.reduce((total, row) => total + row[key], 0)
    : null;
const tone = (status: string) => (status === 'running' ? 'green' : status === 'stopped' ? 'red' : 'gray');

export default function LxcContainers({
  navigation,
  data,
  role,
  clusterUrl,
  refresh,
  loading = false,
}: {
  navigation?: import('react').ReactNode;
  data: any;
  loading?: boolean;
  role?: string;
  clusterUrl?: string;
  refresh: () => Promise<void>;
}) {
  const [params, setParams] = useSearchParams();
  const containers = data?.lxc || [],
    nodes = data?.nodes || [],
    storage = data?.storage || [],
    operator = ['operator', 'admin', 'owner'].includes(role || '');
  const {
    listRef,
    openShell,
    openConsole,
    selected,
    setSelected,
    node,
    setNode,
    search,
    setSearch,
    status,
    setStatus,
    layout,
    setLayout,
    page,
    setPage,
    rowsPerPage,
    setRowsPerPage,
  } = useGuestInventory('lxc', !!data);
  const [createNode, setCreateNode] = useState(''),
    [templates, setTemplates] = useState<any>(null),
    [templateError, setTemplateError] = useState(''),
    [templateLoading, setTemplateLoading] = useState(false),
    [templateRevision, setTemplateRevision] = useState(0);
  const [operationTarget, setOperationTarget] = useState<any>(null);
  const [modal, setModal] = useState<'create' | 'snapshot' | 'backup' | null>(null),
    [pending, setPending] = useState(''),
    [failure, setFailure] = useState('');
  useEffect(() => {
    if (operator && params.get('action') === 'Create CT') {
      setModal('create');
      const next = new URLSearchParams(params);
      next.delete('action');
      next.set('tab', 'LXC Containers');
      setParams(next, { replace: true });
    }
  }, [params.get('action'), operator]);
  const { notice, report, clear } = useProxmoxTaskNotice(refresh);
  const message = notice?.message;
  const noticeFailed = !!(failure || notice?.failed);
  const filtered = useMemo(
    () =>
      containers
        .filter(
          (ct: any) =>
            (node === 'all' || ct.node === node) &&
            (status === 'all' || ct.status === status) &&
            `${ct.id} ${ct.name} ${ct.node}`.toLowerCase().includes(search.toLowerCase()),
        )
        .sort((a: any, b: any) => Number(a.id) - Number(b.id)),
    [containers, node, status, search],
  );
  const pages = Math.max(1, Math.ceil(filtered.length / rowsPerPage)),
    activePage =
      selected && !params.has('page')
        ? Math.floor(
            Math.max(
              0,
              filtered.findIndex((guest: any) => String(guest.id) === selected),
            ) / rowsPerPage,
          ) + 1
        : Math.min(page, pages);
  const visible = filtered.slice((activePage - 1) * rowsPerPage, activePage * rowsPerPage);
  const current = visible.find((guest: any) => String(guest.id) === selected);
  const destination = createNode || nodes[0]?.name || '';
  useEffect(() => {
    setTemplates(null);
    setTemplateError('');
    if (modal !== 'create' || !destination || !operator) return;
    const controller = new AbortController();
    setTemplateLoading(true);
    api<any>(`/proxmox/ct-templates/${encodeURIComponent(destination)}`, { signal: controller.signal })
      .then(result => {
        if (!controller.signal.aborted) setTemplates(result);
      })
      .catch(e => {
        if (!controller.signal.aborted) setTemplateError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setTemplateLoading(false);
      });
    return () => controller.abort();
  }, [modal, destination, operator, templateRevision]);
  const eligibleStorage = storage.filter(
    (s: any) =>
      s.node === (modal === 'backup' ? operationTarget?.node : destination) &&
      s.status === 'online' &&
      String(s.content || '')
        .split(',')
        .includes(modal === 'backup' ? 'backup' : 'rootdir'),
  );
  const available = guestAvailability(containers),
    usedMemory = available.memory,
    totalMemory = available.memoryTotal,
    usedDisk = available.disk,
    totalDisk = available.diskTotal;
  const measuredCpu = containers.filter(
      (ct: any) =>
        ct.nodeAvailable !== false &&
        ct.status !== 'unknown' &&
        typeof ct.cpu === 'number' &&
        Number.isFinite(ct.cpu) &&
        ct.cpu >= 0,
    ),
    averageCpu = measuredCpu.length
      ? Math.round(measuredCpu.reduce((total: number, ct: any) => total + ct.cpu, 0) / measuredCpu.length)
      : null;
  const run = async (operation: string) => {
    if (!current) return;
    setPending(operation);
    setFailure('');
    clear();
    try {
      const result: any = await confirmedApi(`/actions/proxmox/lxc/${encodeURIComponent(current.id)}/${operation}`, {
        method: 'POST',
        body: JSON.stringify({ node: current.node }),
      });
      report(result, `${operation} submitted.`);
      await refresh();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setFailure(e.message);
    } finally {
      setPending('');
    }
  };
  const submit = async (event: any) => {
    event.preventDefault();
    if (
      modal !== 'create' &&
      (!operationTarget || !containers.some((r: any) => r.id === operationTarget.id && r.node === operationTarget.node))
    ) {
      setFailure('The selected guest is no longer available on this node. Close the dialog and select it again.');
      return;
    }
    const form = event.currentTarget,
      values = Object.fromEntries(new FormData(form));
    setPending(modal || '');
    setFailure('');
    clear();
    try {
      let result: any;
      if (modal === 'create') {
        result = await confirmedApi('/proxmox/ct', {
          method: 'POST',
          body: JSON.stringify({ ...values, openConsole: true }),
        });
        const guest = result.result;
        setModal(null);
        openConsole({ id: String(guest.vmid), node: guest.node, name: String(values.name) }, guest);
        return;
      } else if (modal === 'snapshot')
        result = await confirmedApi(`/actions/proxmox/lxc/${encodeURIComponent(operationTarget.id)}/snapshot`, {
          method: 'POST',
          body: JSON.stringify({ node: operationTarget.node, name: values.name }),
        });
      else
        result = await api('/proxmox/backup', {
          method: 'POST',
          body: JSON.stringify({ node: operationTarget.node, vmid: operationTarget.id, storage: values.storage }),
        });
      report(result, 'Task accepted.');
      setModal(null);
      await refresh();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setFailure(e.message);
    } finally {
      for (const name of ['password', 'confirmPassword']) {
        const input = form.querySelector(`input[name=${name}]`);
        if (input) input.value = '';
      }
      setPending('');
    }
  };
  return (
    <section className="vm-manager guest-inventory">
      <ProxmoxSectionHeader
        title={
          <>
            <BrandIcon brand="proxmox" size={24} />
            LXC Containers
          </>
        }
        description="Create, monitor and manage containers reported by the connected Proxmox cluster."
        actions={
          <>
            {!navigation && (
              <RefreshButton className="btn secondary" onClick={refresh}>
                <RefreshCw size={14} />
                Refresh
              </RefreshButton>
            )}
            {operator && (
              <button className="btn primary" onClick={() => setModal('create')}>
                + Create Container
              </button>
            )}
          </>
        }
      />
      {!current && (failure || message) && (
        <p className={noticeFailed ? 'login-error' : 'vm-message'} role={noticeFailed ? 'alert' : 'status'}>
          {failure || message}
        </p>
      )}
      <div className="vm-stats metric-grid">
        <CtStat
          reading={{ loading, data: loading && !data?.sampledAt ? null : data }}
          icon={Box}
          label="Total Containers"
          value={
            data?.resourceInventoryComplete === true || inventoryComplete(data)
              ? containers.length
              : loading || data?.refreshing
                ? 'Loading…'
                : 'Unknown'
          }
          detail={`${containers.filter((ct: any) => ct.status === 'running').length} running · ${containers.filter((ct: any) => ct.status === 'stopped').length} stopped`}
        />
        <CtStat
          reading={{ loading, data: loading && !data?.sampledAt ? null : data }}
          icon={Cpu}
          label="Average CPU"
          value={averageCpu == null ? 'Unavailable' : `${averageCpu}%`}
          detail={`${measuredCpu.length}/${containers.length} containers reporting`}
        />
        <CtStat
          reading={{ loading, data: loading && !data?.sampledAt ? null : data }}
          icon={MemoryStick}
          label="Memory Usage"
          value={bytes(usedMemory)}
          detail={totalMemory == null ? 'Capacity unavailable' : `of ${bytes(totalMemory)}`}
        />
        <CtStat
          reading={{ loading, data: loading && !data?.sampledAt ? null : data }}
          icon={HardDrive}
          label="Root Disk Usage"
          value={bytes(usedDisk)}
          detail={
            totalDisk == null && available.rootCapacity != null
              ? `${bytes(available.rootCapacity)} root capacity · ${available.rootReadings}/${containers.length} containers`
              : totalDisk == null
                ? 'Capacity unavailable'
                : `of ${bytes(totalDisk)}`
          }
        />
      </div>
      {navigation}
      <div className="vm-workspace">
        <Card className="vm-list-card">
          <div className="vm-filters">
            <select aria-label="Filter containers by node" value={node} onChange={e => setNode(e.target.value)}>
              <option value="all">All Nodes</option>
              {nodes.map((item: any) => (
                <option key={item.name}>{item.name}</option>
              ))}
            </select>
            <select aria-label="Filter containers by status" value={status} onChange={e => setStatus(e.target.value)}>
              <option value="all">All Status</option>
              {[...new Set(containers.map((ct: any) => ct.status).filter(Boolean))].map((value: any) => (
                <option key={value}>{value}</option>
              ))}
            </select>
            <PageFilter apply={setSearch}>
              <label className="vm-search">
                <Search size={14} />
                <input
                  aria-label="Search containers"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Search containers…"
                />
              </label>
            </PageFilter>
            <LayoutSwitch grid={layout === 'grid'} onChange={grid => setLayout(grid ? 'grid' : 'list')} />
          </div>
          {layout === 'list' && <MobileGuestList guests={visible} kind="lxc" select={setSelected} />}
          {layout === 'list' ? (
            <div className="table-wrap" ref={listRef}>
              <table className="vm-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Name</th>
                    <th>Node</th>
                    <th>Status</th>
                    <th>CPU</th>
                    <th>Memory</th>
                    <th>Root disk</th>
                    <th>Uptime</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <SelectionBody>
                  {visible.map((ct: any) => (
                    <InspectableRow
                      key={ct.id}
                      className={current?.id === ct.id ? 'selected' : ''}
                      onInspect={() => setSelected(ct.id)}
                      aria-label={`Container ${ct.name}`}
                    >
                      <td>{ct.id}</td>
                      <td>
                        <button
                          type="button"
                          className="vm-row-name resource-name-action"
                          aria-label={`Open CT ${ct.name}`}
                          onClick={event => {
                            event.stopPropagation();
                            setSelected(ct.id);
                          }}
                        >
                          <Box size={15} />
                          <b>{ct.name}</b>
                        </button>
                      </td>
                      <td>{ct.node}</td>
                      <td>
                        <GuestStatus status={ct.status} />
                      </td>
                      <td>{percent(ct.cpu)}</td>
                      <td>
                        <Meter
                          value={ct.memoryPercent}
                          text={
                            ct.memoryTotal != null ? `${bytes(ct.memory)} / ${bytes(ct.memoryTotal)}` : bytes(ct.memory)
                          }
                        />
                      </td>
                      <td>
                        <Meter
                          value={ct.diskPercent}
                          text={
                            ct.diskTotal != null && ct.disk != null
                              ? `${bytes(ct.disk)} used / ${bytes(Math.max(0, ct.diskTotal - ct.disk))} free`
                              : ct.diskTotal > 0
                                ? `${bytes(ct.diskTotal)} root capacity`
                                : bytes(ct.disk)
                          }
                        />
                      </td>
                      <td>{duration(ct.uptime)}</td>
                      <td>
                        <button type="button" className="btn secondary" onClick={() => setSelected(ct.id)}>
                          Details
                        </button>
                      </td>
                    </InspectableRow>
                  ))}
                </SelectionBody>
              </table>
            </div>
          ) : (
            <div className="pve-resource-grid">
              {visible.map((ct: any) => (
                <ProxmoxResourceCard
                  key={ct.id}
                  kind="lxc"
                  resource={ct}
                  onDetails={() => setSelected(ct.id)}
                  onShell={() => openShell(ct)}
                  shellEnabled={['admin', 'owner'].includes(role || '') && !pending}
                />
              ))}
            </div>
          )}
          {!visible.length && <p className="vm-empty">No containers match these filters.</p>}
          <Pagination
            className="vm-pagination"
            label="Containers"
            total={filtered.length}
            page={activePage - 1}
            pageSize={rowsPerPage}
            onPageChange={next => setPage(next + 1)}
            onPageSizeChange={setRowsPerPage}
          />
        </Card>
        {current && (
          <Modal open title={current.name} onClose={() => setSelected('')} closeDisabled={!!pending}>
            {(failure || message) && (
              <p className={noticeFailed ? 'login-error' : 'vm-message'} role={noticeFailed ? 'alert' : 'status'}>
                {failure || message}
              </p>
            )}
            <CtDetails
              key={`${current.node}:${current.id}`}
              ct={current}
              role={role}
              clusterUrl={clusterUrl}
              busy={pending}
              shell={() => openShell(current)}
              run={run}
              console={() => openConsole(current)}
              snapshot={() => {
                setOperationTarget({ ...current });
                setModal('snapshot');
              }}
              backup={() => {
                setOperationTarget({ ...current });
                setModal('backup');
              }}
            />
          </Modal>
        )}
      </div>
      <Modal
        open={!!modal}
        title={
          modal === 'create' ? 'Create LXC Container' : modal === 'snapshot' ? 'Create Snapshot' : 'Back Up Container'
        }
        onClose={() => !pending && setModal(null)}
      >
        {modal === 'create' ? (
          <CtCreateWizard
            nodes={nodes}
            node={destination}
            onNode={setCreateNode}
            storage={eligibleStorage}
            templates={templates}
            templateLoading={templateLoading}
            templateError={templateError}
            templateRevision={templateRevision}
            onRefreshTemplates={() => setTemplateRevision(v => v + 1)}
            role={role}
            clusterUrl={clusterUrl}
            busy={pending}
            error={failure}
            onCancel={() => setModal(null)}
            onSubmit={submit}
          />
        ) : (
          <form className="form-grid vm-form" onSubmit={submit}>
            {
              <p>
                Target: {operationTarget?.name} ({operationTarget?.id}) on {operationTarget?.node}
              </p>
            }
            {modal === 'snapshot' ? (
              <label className="cluster-wide">
                Snapshot name
                <input name="name" pattern="[A-Za-z0-9][A-Za-z0-9_-]*" required placeholder="before-upgrade" />
              </label>
            ) : (
              <label className="cluster-wide">
                Backup storage
                <select name="storage" required key={`${destination}:${modal}`}>
                  <option value="">Select eligible storage</option>
                  {eligibleStorage.map((item: any) => (
                    <option key={item.id} value={item.name}>
                      {item.node} / {item.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {failure && <p className="login-error cluster-wide">{failure}</p>}
            <div className="modal-actions">
              <button
                type="button"
                className="btn secondary"
                aria-busy={!!pending}
                disabled={!!pending}
                onClick={() => setModal(null)}
              >
                Cancel
              </button>
              <button className="btn primary" aria-busy={!!pending} disabled={!!pending}>
                {pending ? 'Submitting…' : 'Submit'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </section>
  );
}

function CtStat({
  icon: Icon,
  label,
  value,
  detail,
  reading,
}: {
  icon: any;
  label: string;
  value: any;
  detail: string;
  reading: any;
}) {
  return (
    <div className="vm-stat">
      <Icon size={25} />
      <div>
        <small>{label}</small>
        <strong>{cardValue(value, reading)}</strong>
        <span>{detail}</span>
      </div>
    </div>
  );
}
function Meter({ value, text }: { value: any; text: string }) {
  return (
    <div className="vm-meter">
      <span>{text}</span>
      {Number.isFinite(value) && (
        <i>
          <b style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
        </i>
      )}
    </div>
  );
}

function CtDetails({
  ct,
  role,
  clusterUrl,
  busy,
  shell,
  run,
  console: openConsole,
  snapshot,
  backup,
}: {
  ct: any;
  role?: string;
  clusterUrl?: string;
  busy: string;
  shell: () => void;
  run: (action: string) => void;
  console: () => void;
  snapshot: () => void;
  backup: () => void;
}) {
  const details = useApi<any>(`/proxmox/lxc/${encodeURIComponent(ct.node)}/${encodeURIComponent(ct.id)}/details`, null),
    [tab, setTab] = useState('Overview');
  const operator = ['operator', 'admin', 'owner'].includes(role || ''),
    config = details.data?.config || {},
    runtime = details.data?.status || {},
    interfaces = Array.isArray(details.data?.interfaces) ? details.data.interfaces : [],
    history = Array.isArray(details.data?.history) ? details.data.history : [];
  const ip = interfaces
    .flatMap((item: any) => [item.inet, item.address, item.ip])
    .find((value: any) => value && !String(value).startsWith('127.'));
  const osLabel = config.ostype || 'Unavailable';
  const free =
    typeof ct.disk === 'number' && typeof ct.diskTotal === 'number' ? Math.max(0, ct.diskTotal - ct.disk) : null;
  const resources = [
    {
      label: 'CPU',
      icon: Cpu,
      value: percent(ct.cpu, 'N/A'),
      detail: `${runtime.cpus || config.cores || ' / '} cores`,
    },
    {
      label: 'Memory',
      icon: MemoryStick,
      value: percent(ct.memoryPercent, 'N/A'),
      detail:
        ct.memory == null && ct.memoryTotal == null
          ? 'Not reported'
          : `${bytes(ct.memory, 'N/A')} / ${bytes(ct.memoryTotal, 'N/A')}`,
    },
    {
      label: 'Disk',
      icon: HardDrive,
      value: percent(ct.diskPercent, 'N/A'),
      detail:
        ct.disk != null
          ? `${bytes(ct.disk)} used  /  ${bytes(free, 'N/A')} free`
          : ct.diskTotal > 0
            ? `${bytes(ct.diskTotal)} root capacity`
            : 'Not reported',
    },
  ];
  const hardware = [
    {
      name: 'Processor',
      icon: Cpu,
      items: [
        ['Cores', config.cores],
        ['CPU limit', config.cpulimit],
        ['CPU units', config.cpuunits],
      ],
    },
    {
      name: 'Memory & Swap',
      icon: MemoryStick,
      items: [
        ['Memory', config.memory != null ? config.memory + ' MiB' : null],
        ['Swap', config.swap != null ? config.swap + ' MiB' : null],
      ],
    },
    {
      name: 'Root Disk & Mount Points',
      icon: HardDrive,
      items: Object.entries(config).filter(([key]) => key === 'rootfs' || /^mp\d+$/.test(key)),
    },
    { name: 'Network Adapters', icon: Network, items: Object.entries(config).filter(([key]) => /^net\d+$/.test(key)) },
    {
      name: 'Container Settings',
      icon: Settings2,
      items: [
        ['Hostname', config.hostname || ct.name],
        ['OS type', osLabel],
        ['Architecture', config.arch],
        ['Unprivileged', config.unprivileged == null ? null : config.unprivileged ? 'Yes' : 'No'],
        ['Features', config.features],
        ['Start at boot', config.onboot == null ? null : config.onboot ? 'Yes' : 'No'],
      ],
    },
  ];
  return (
    <div className="vm-detail-stack">
      <Card className="vm-detail">
        <div className="vm-detail-head">
          <div>
            <Box size={25} />
            <span>
              <b>{ct.name}</b>
              <small>
                CT {ct.id} / Node: {ct.node}
              </small>
            </span>
            <Badge tone={tone(ct.status)}>{ct.status}</Badge>
          </div>
        </div>
        <GuestHardware
          groups={hardware}
          guest={ct}
          ct={true}
          tab={tab}
          setTab={setTab}
          role={role}
          config={config}
          refresh={details.refresh}
        />
        {details.error && <p className="login-error">{details.error}</p>}
        {tab === 'Overview' ? (
          <>
            <div className="vm-summary">
              <div className="vm-os-preview">
                <OSIcon hints={[config.ostype]} kind="ct" size={52} />
                <b>{osLabel}</b>
                <small>{ct.name}</small>
                <span>CT {ct.id}</span>
              </div>
              <dl className="vm-summary-facts">
                {[
                  ['Status', <Badge tone={tone(ct.status)}>{runtime.status || ct.status}</Badge>],
                  ['Uptime', duration(runtime.uptime ?? ct.uptime)],
                  ['OS', osLabel],
                  ['IP Address', ip || 'Unavailable'],
                  ['Hostname', config.hostname || ct.name],
                  ['Unprivileged', config.unprivileged == null ? 'Unavailable' : config.unprivileged ? 'Yes' : 'No'],
                ].map(([label, value]) => (
                  <div key={String(label)}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className="vm-detail-actions">
              <button aria-busy={!!busy} disabled={!operator || !!busy} onClick={snapshot}>
                Snapshot
              </button>
              <button aria-busy={!!busy} disabled={!operator || !!busy} onClick={backup}>
                Backup
              </button>
              <button
                aria-busy={!!busy}
                disabled={!operator || !clusterUrl || !!busy || ct.status !== 'running'}
                onClick={openConsole}
              >
                Console
              </button>
              <button aria-busy={!!busy} disabled={!['admin', 'owner'].includes(role || '') || !!busy} onClick={shell}>
                <Terminal size={15} /> Shell
              </button>
              <button
                aria-busy={!!busy}
                disabled={!operator || ct.status === 'running' || !!busy}
                onClick={() => run('start')}
              >
                <Play size={15} /> Start
              </button>
              <button
                className="danger"
                aria-busy={!!busy}
                disabled={!operator || ct.status !== 'running' || !!busy}
                onClick={() => run('shutdown')}
              >
                <Power size={15} /> Shutdown
              </button>
              <button
                className="vm-reboot"
                aria-busy={!!busy}
                disabled={!operator || ct.status !== 'running' || !!busy}
                onClick={() => run('reboot')}
              >
                <RotateCw size={15} /> Reboot
              </button>
            </div>
          </>
        ) : null}
        {!!details.data?.errors?.length && (
          <details className="permission-help">
            <summary>{details.data.errors.length} container readings unavailable</summary>
            {details.data.errors.map((error: string) => (
              <p key={error}>{error}</p>
            ))}
          </details>
        )}
      </Card>
      <Card className="vm-resource">
        <div className="widget-title">
          <h3>Resource Usage</h3>
          <Link to={'/monitoring?tab=Performance%20Reports&source=' + encodeURIComponent(`lxc:${ct.node}:${ct.id}`)}>
            Performance Reports
          </Link>
        </div>
        <div className="vm-resource-cards">
          {resources.map(r => (
            <div key={r.label}>
              <small>
                <r.icon size={13} /> {r.label}
              </small>
              <strong>{r.value}</strong>
              <span title={r.label === 'Disk' && r.detail === 'Not reported' ? 'Guest usage unavailable' : undefined}>
                {r.detail}
              </span>
            </div>
          ))}
          <div className="vm-network-resource">
            <small>
              <Network size={13} /> Network
            </small>
            <div className="vm-network-rate">
              <span>
                <ArrowDown size={13} />{' '}
                {history.length && history.at(-1).netin != null
                  ? ((history.at(-1).netin * 8) / 1e6).toFixed(2) + ' Mbps'
                  : 'N/A'}
              </span>
              <span>
                <ArrowUp size={13} />{' '}
                {history.length && history.at(-1).netout != null
                  ? ((history.at(-1).netout * 8) / 1e6).toFixed(2) + ' Mbps'
                  : 'N/A'}
              </span>
            </div>
          </div>
        </div>
      </Card>
    </div>
  );
}
