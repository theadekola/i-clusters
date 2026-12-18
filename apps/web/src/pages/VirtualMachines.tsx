import { PageFilter } from '../components/WorkspaceSearch';
import { GuestHardware } from '../components/GuestHardware';
import { useProxmoxTaskNotice } from '../proxmox-task-notice';
import { vmReadingIssues } from '../vm-reading-issues';
import { Link } from 'react-router-dom';
import { ProxmoxResourceCard, LayoutSwitch } from '../components/ProxmoxResourceCard';
import { MobileGuestList, GuestStatus, useGuestInventory } from '../components/GuestInventory';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import { isActionCancelled } from '../action-cancellation';
import ProxmoxSectionHeader from '../components/ProxmoxSectionHeader';
import BrandIcon from '../components/BrandIcon';
import RefreshButton from '../components/RefreshButton';
import VmCreateWizard from '../components/VmCreateWizard';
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
  Monitor,
  MoreHorizontal,
  Play,
  Power,
  RefreshCw,
  RotateCw,
  Search,
  Tag,
  Network,
  ArrowDown,
  ArrowUp,
  Server,
  Settings2,
  Terminal as ShellIcon,
} from 'lucide-react';
import { api, confirmedApi } from '../api';
import { useApi } from '../hooks';
import { Badge, Card, Modal } from '../components/UI';

const bytes = (value: any, missing = 'Unavailable') =>
  value == null
    ? missing
    : Number(value) >= 1024 ** 4
      ? `${(Number(value) / 1024 ** 4).toFixed(1)} TiB`
      : `${(Number(value) / 1024 ** 3).toFixed(1)} GiB`;
const duration = (value: any) =>
  value == null
    ? 'Unavailable'
    : `${Math.floor(Number(value) / 86400)}d ${Math.floor((Number(value) % 86400) / 3600)}h`;
const percent = (value: any, missing = 'Unavailable') => (value == null ? missing : `${Math.round(Number(value))}%`);
function filesystemUsage(vm: any, unavailable: string) {
  if (vm.disk == null || !(vm.diskTotal > 0)) return unavailable;
  const free = vm.diskFree ?? vm.diskTotal - vm.disk;
  return `${bytes(vm.disk)} used · ${bytes(free)} free`;
}
const tone = (status: string) => (status === 'running' ? 'green' : status === 'stopped' ? 'red' : 'gray');

export default function VirtualMachines({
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
  const vms = data?.vms || [],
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
  } = useGuestInventory('vm', !!data);
  const [createNode, setCreateNode] = useState(''),
    [iso, setIso] = useState(''),
    [media, setMedia] = useState<any>(null),
    [mediaError, setMediaError] = useState(''),
    [mediaLoading, setMediaLoading] = useState(false),
    [mediaRevision, setMediaRevision] = useState(0);
  const [operationTarget, setOperationTarget] = useState<any>(null);
  const [modal, setModal] = useState<'create' | 'snapshot' | 'backup' | null>(null),
    [pending, setPending] = useState(''),
    [failure, setFailure] = useState('');
  useEffect(() => {
    if (operator && params.get('action') === 'Create VM') {
      setModal('create');
      const next = new URLSearchParams(params);
      next.delete('action');
      next.set('tab', 'Virtual Machines');
      setParams(next, { replace: true });
    }
  }, [params.get('action'), operator]);
  const { notice, report, clear } = useProxmoxTaskNotice(refresh);
  const message = notice?.message;
  const noticeFailed = !!(failure || notice?.failed);
  const filtered = useMemo(
    () =>
      vms
        .filter(
          (vm: any) =>
            (node === 'all' || vm.node === node) &&
            (status === 'all' || (vm.powerStatus || vm.status) === status) &&
            `${vm.id} ${vm.name} ${vm.node}`.toLowerCase().includes(search.toLowerCase()),
        )
        .sort((a: any, b: any) => Number(a.id) - Number(b.id)),
    [vms, node, status, search],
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
    setIso('');
    setMedia(null);
    setMediaError('');
    if (modal !== 'create' || !destination || !operator) return;
    const controller = new AbortController();
    setMediaLoading(true);
    api<any>(`/proxmox/installation-media/${encodeURIComponent(destination)}`, { signal: controller.signal })
      .then(result => {
        if (!controller.signal.aborted) setMedia(result);
      })
      .catch(error => {
        if (!controller.signal.aborted) setMediaError(error.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setMediaLoading(false);
      });
    return () => controller.abort();
  }, [modal, destination, operator, mediaRevision]);
  const eligibleStorage = storage.filter(
    (s: any) =>
      s.node === (modal === 'backup' ? operationTarget?.node : destination) &&
      s.status === 'online' &&
      String(s.content || '')
        .split(',')
        .includes(modal === 'backup' ? 'backup' : 'images') &&
      (modal === 'backup' || !['iscsi', 'iscsidirect'].includes(s.type)),
  );
  const available = guestAvailability(vms),
    usedMemory = available.memory,
    totalMemory = available.memoryTotal,
    usedDisk = available.disk,
    totalDisk = available.diskTotal;
  const measuredCpu = vms.filter(
      (vm: any) =>
        vm.nodeAvailable !== false &&
        vm.status !== 'unknown' &&
        typeof vm.cpu === 'number' &&
        Number.isFinite(vm.cpu) &&
        vm.cpu >= 0,
    ),
    averageCpu = measuredCpu.length
      ? Math.round(measuredCpu.reduce((total: number, vm: any) => total + vm.cpu, 0) / measuredCpu.length)
      : null;
  const run = async (operation: string) => {
    if (!current) return;
    setPending(operation);
    setFailure('');
    clear();
    try {
      const result: any = await confirmedApi(`/actions/proxmox/vm/${encodeURIComponent(current.id)}/${operation}`, {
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
      (!operationTarget || !vms.some((r: any) => r.id === operationTarget.id && r.node === operationTarget.node))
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
        result = await confirmedApi('/proxmox/vm', {
          method: 'POST',
          body: JSON.stringify({ ...values, openConsole: true }),
        });
        const guest = result.result;
        setModal(null);
        openConsole({ id: String(guest.vmid), node: guest.node, name: String(values.name) }, guest);
        return;
      } else if (modal === 'snapshot')
        result = await confirmedApi(`/actions/proxmox/vm/${encodeURIComponent(operationTarget.id)}/snapshot`, {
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
            Virtual Machines
          </>
        }
        description="Create, monitor and manage VMs reported by the connected Proxmox cluster."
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
                + Create VM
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
        <VmStat
          reading={{ loading, data: loading && !data?.sampledAt ? null : data }}
          icon={Box}
          label="Total VMs"
          value={
            data?.resourceInventoryComplete === true || inventoryComplete(data)
              ? vms.length
              : loading || data?.refreshing
                ? 'Loading…'
                : 'Unknown'
          }
          detail={`${vms.filter((vm: any) => (vm.powerStatus || vm.status) === 'running').length} running · ${vms.filter((vm: any) => vm.status === 'stopped').length} stopped`}
        />
        <VmStat
          reading={{ loading, data: loading && !data?.sampledAt ? null : data }}
          icon={Cpu}
          label="Average CPU"
          value={averageCpu == null ? 'Unavailable' : `${averageCpu}%`}
          detail={`${measuredCpu.length}/${vms.length} VMs reporting`}
        />
        <VmStat
          reading={{ loading, data: loading && !data?.sampledAt ? null : data }}
          icon={MemoryStick}
          label="Memory Usage"
          value={bytes(usedMemory)}
          detail={totalMemory == null ? 'Capacity unavailable' : `of ${bytes(totalMemory)}`}
        />
        <VmStat
          reading={{ loading, data: loading && !data?.sampledAt ? null : data }}
          icon={HardDrive}
          label="Disk Usage"
          value={bytes(usedDisk)}
          detail={totalDisk == null ? 'Capacity unavailable' : `of ${bytes(totalDisk)}`}
        />
      </div>
      {navigation}
      <div className="vm-workspace">
        <Card className="vm-list-card">
          <div className="vm-filters">
            <select aria-label="Filter VMs by node" value={node} onChange={e => setNode(e.target.value)}>
              <option value="all">All Nodes</option>
              {nodes.map((item: any) => (
                <option key={item.name}>{item.name}</option>
              ))}
            </select>
            <select aria-label="Filter VMs by status" value={status} onChange={e => setStatus(e.target.value)}>
              <option value="all">All Status</option>
              {[...new Set(vms.map((vm: any) => vm.powerStatus || vm.status).filter(Boolean))].map((value: any) => (
                <option key={value}>{value}</option>
              ))}
            </select>
            <PageFilter apply={setSearch}>
              <label className="vm-search">
                <Search size={14} />
                <input
                  aria-label="Search virtual machines"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Search VMs…"
                />
              </label>
            </PageFilter>
            <LayoutSwitch grid={layout === 'grid'} onChange={grid => setLayout(grid ? 'grid' : 'list')} />
          </div>
          {layout === 'list' && <MobileGuestList guests={visible} kind="vm" select={setSelected} />}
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
                    <th>Disk</th>
                    <th>Uptime</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <SelectionBody>
                  {visible.map((vm: any) => (
                    <InspectableRow
                      key={vm.id}
                      className={current?.id === vm.id ? 'selected' : ''}
                      onInspect={() => setSelected(vm.id)}
                      aria-label={`Virtual machine ${vm.name}`}
                    >
                      <td>{vm.id}</td>
                      <td>
                        <button
                          type="button"
                          className="vm-row-name resource-name-action"
                          aria-label={`Open VM ${vm.name}`}
                          onClick={event => {
                            event.stopPropagation();
                            setSelected(vm.id);
                          }}
                        >
                          <Monitor size={15} />
                          <b>{vm.name}</b>
                        </button>
                      </td>
                      <td>{vm.node}</td>
                      <td>
                        <GuestStatus status={vm.status} />
                      </td>
                      <td>{percent(vm.cpu)}</td>
                      <td>
                        <Meter
                          value={vm.memoryPercent}
                          text={
                            vm.memoryTotal != null ? `${bytes(vm.memory)} / ${bytes(vm.memoryTotal)}` : bytes(vm.memory)
                          }
                        />
                      </td>
                      <td>
                        <Meter value={vm.diskPercent} text={filesystemUsage(vm, 'Usage unavailable')} />
                      </td>
                      <td>{duration(vm.uptime)}</td>
                      <td>
                        <button type="button" className="btn secondary" onClick={() => setSelected(vm.id)}>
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
              {visible.map((vm: any) => (
                <ProxmoxResourceCard
                  key={vm.id}
                  kind="vm"
                  resource={vm}
                  onDetails={() => setSelected(vm.id)}
                  onShell={() => openShell(vm)}
                  shellEnabled={['admin', 'owner'].includes(role || '') && !pending}
                />
              ))}
            </div>
          )}
          {!visible.length && <p className="vm-empty">No virtual machines match these filters.</p>}
          <Pagination
            className="vm-pagination"
            label="VMs"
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
            <VmDetails
              key={`${current.node}:${current.id}`}
              vm={current}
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
          modal === 'create'
            ? 'Create Virtual Machine'
            : modal === 'snapshot'
              ? 'Create Snapshot'
              : 'Back Up Virtual Machine'
        }
        onClose={() => !pending && setModal(null)}
      >
        {modal === 'create' ? (
          <VmCreateWizard
            nodes={nodes}
            node={destination}
            onNode={setCreateNode}
            storage={eligibleStorage}
            iso={iso}
            onIso={setIso}
            media={media}
            mediaLoading={mediaLoading}
            mediaError={mediaError}
            onRefreshMedia={() => setMediaRevision(v => v + 1)}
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

function VmStat({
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

function VmDetails({
  vm,
  role,
  clusterUrl,
  busy,
  shell,
  run,
  console: openConsole,
  snapshot,
  backup,
}: {
  vm: any;
  role?: string;
  clusterUrl?: string;
  busy: string;
  shell: () => void;
  run: (action: string) => void;
  console: () => void;
  snapshot: () => void;
  backup: () => void;
}) {
  const details = useApi<any>(`/proxmox/vm/${encodeURIComponent(vm.node)}/${encodeURIComponent(vm.id)}/details`, null),
    [tab, setTab] = useState('Overview');
  const operator = ['operator', 'admin', 'owner'].includes(role || ''),
    config = details.data?.config || {},
    runtime = details.data?.status || {},
    interfaces = details.data?.interfaces?.result || [],
    history = details.data?.history || [],
    os = details.data?.os?.result || details.data?.os;
  const ip = interfaces
    .flatMap((item: any) => item['ip-addresses'] || [])
    .find((item: any) => item['ip-address-type'] === 'ipv4' && !String(item['ip-address']).startsWith('127.'))?.[
    'ip-address'
  ];
  const osLabel =
    os?.['pretty-name'] ||
    (
      {
        l26: 'Linux',
        win11: 'Windows 11',
        win10: 'Windows 10',
        win2k22: 'Windows Server 2022',
        other: 'Other OS',
      } as any
    )[config.ostype] ||
    config.ostype ||
    'Unavailable';
  const agentOption = String(config.agent ?? '')
    .split(',')
    .find((part: string) => /^(?:[01]|enabled=[01])$/.test(part));
  const agentStatus =
    agentOption == null
      ? details.data?.errors?.some((e: string) => /no qemu guest agent configured/i.test(e))
        ? 'Disabled'
        : 'Unknown'
      : agentOption === '1' || agentOption === 'enabled=1'
        ? 'Enabled'
        : 'Disabled';
  const issues = vmReadingIssues(
    [...(details.error ? [details.error] : []), ...(details.data?.errors || [])],
    runtime.status || vm.status,
  );
  const resources = [
    {
      label: 'CPU',
      icon: Cpu,
      value: percent(vm.cpu, 'N/A'),
      detail: `${runtime.cpus || config.cores || 'Unknown'} vCPUs`,
    },
    {
      label: 'Memory',
      icon: MemoryStick,
      value: percent(vm.memoryPercent, 'N/A'),
      detail:
        vm.memory == null && vm.memoryTotal == null
          ? 'Not reported'
          : `${bytes(vm.memory, 'N/A')} / ${bytes(vm.memoryTotal, 'N/A')}`,
    },
    {
      label: 'Disk',
      icon: HardDrive,
      value: percent(vm.diskPercent, 'N/A'),
      detail: filesystemUsage(vm, 'Not reported'),
    },
  ];
  const hardware = [
    {
      name: 'Processor',
      icon: Cpu,
      items: [
        ['CPU model', config.cpu],
        ['Cores', config.cores],
        ['Sockets', config.sockets],
      ],
    },
    {
      name: 'Memory',
      icon: MemoryStick,
      items: [
        ['Allocated', config.memory ? config.memory + ' MiB' : null],
        ['Balloon minimum', config.balloon != null ? config.balloon + ' MiB' : null],
      ],
    },
    {
      name: 'Disks & Media',
      icon: HardDrive,
      items: Object.entries(config).filter(([k]) => /^(scsi|sata|ide|virtio|efidisk|tpmstate)\d+$/.test(k)),
    },
    { name: 'Network Adapters', icon: Network, items: Object.entries(config).filter(([k]) => /^net\d+$/.test(k)) },
    {
      name: 'System & Boot',
      icon: Settings2,
      items: [
        ['BIOS', config.bios],
        ['Display', config.vga || 'Default'],
        ['Machine', config.machine],
        ['SCSI Controller', config.scsihw || 'Default'],
        ['Boot order', config.boot],
        ['OS type', osLabel],
        ['QEMU agent', agentStatus],
        ...Object.entries(config).filter(([k]) => /^(usb|hostpci|serial|audio|rng|virtiofs)\d+$/.test(k)),
      ],
    },
  ];
  return (
    <div className="vm-detail-stack">
      <Card className="vm-detail">
        <div className="vm-detail-head">
          <div>
            <Server size={25} />
            <span>
              <b>{vm.name}</b>
              <small>
                VM {vm.id} · Node: {vm.node}
              </small>
            </span>
            <Badge tone={tone(vm.powerStatus || vm.status)}>{vm.powerStatus || vm.status}</Badge>
          </div>
        </div>
        <GuestHardware
          groups={hardware}
          guest={vm}
          ct={false}
          tab={tab}
          setTab={setTab}
          role={role}
          config={config}
          refresh={details.refresh}
        />
        {tab !== 'Overview' && details.error && (
          <p className="login-error">{vmReadingIssues([details.error])[0].message}</p>
        )}
        {tab === 'Overview' ? (
          <>
            <div className="vm-summary">
              <div className="vm-os-preview">
                <OSIcon hints={[os?.id, os?.name, os?.['pretty-name'], config.ostype]} size={52} />
                <b>{osLabel}</b>
                <small>{vm.name}</small>
                <span>VM {vm.id}</span>
              </div>
              <dl className="vm-summary-facts">
                {[
                  ['Status', <Badge tone={tone(vm.powerStatus || vm.status)}>{runtime.status || vm.status}</Badge>],
                  ['Uptime', duration(runtime.uptime ?? vm.uptime)],
                  ['OS', osLabel],
                  ['IP Address', ip || 'Unavailable'],
                  ['Guest Tools', os ? 'Responding' : 'Unavailable'],
                  ['QEMU Agent', agentStatus],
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
                disabled={!operator || !clusterUrl || !!busy || vm.status !== 'running'}
                onClick={openConsole}
              >
                Console
              </button>
              <button aria-busy={!!busy} disabled={!['admin', 'owner'].includes(role || '') || !!busy} onClick={shell}>
                <ShellIcon size={15} /> Shell
              </button>
              <button
                aria-busy={!!busy}
                disabled={!operator || vm.status === 'running' || !!busy}
                onClick={() => run('start')}
              >
                <Play size={15} /> Start
              </button>
              <button
                className="danger"
                aria-busy={!!busy}
                disabled={!operator || vm.status !== 'running' || !!busy}
                onClick={() => run('shutdown')}
              >
                <Power size={15} /> Shutdown
              </button>
              <button
                className="vm-reboot"
                aria-busy={!!busy}
                disabled={!operator || vm.status !== 'running' || !!busy}
                onClick={() => run('reboot')}
              >
                <RotateCw size={15} /> Reboot
              </button>
            </div>
          </>
        ) : null}
        {issues.length > 0 && (
          <div className="permission-help" role="status">
            <strong>Unavailable VM readings</strong>
            {issues.map(({ message, fields }) => (
              <div key={message}>
                <small>{fields.join(' / ')}</small>
                <p>{message}</p>
              </div>
            ))}
          </div>
        )}
      </Card>
      <Card className="vm-resource">
        <div className="widget-title">
          <h3>Resource Usage</h3>
          <Link to={'/monitoring?tab=Performance%20Reports&source=' + encodeURIComponent(`qemu:${vm.node}:${vm.id}`)}>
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
