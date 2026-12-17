import { useState } from 'react';
import { Pencil, Plus, ChevronDown } from 'lucide-react';
import { confirmedApi } from '../api';
import { Modal } from './UI';
import './guest-hardware.css';

type Group = { name: string; icon: React.ElementType; items: unknown[][] };
type Props = {
  groups: Group[];
  tab: string;
  setTab: (tab: string) => void;
  guest: { node: string; id: string | number };
  ct: boolean;
  config: Record<string, any>;
  role?: string;
  refresh: () => Promise<unknown>;
};
const additions: Record<string, string> = {
  disk: 'Hard Disk',
  import: 'Import Hard Disk',
  cd: 'CD/DVD Drive',
  network: 'Network Device',
  efi: 'EFI Disk',
  tpm: 'TPM State',
  usb: 'USB Device',
  pci: 'PCI Device',
  serial: 'Serial Port',
  cloudinit: 'CloudInit Drive',
  audio: 'Audio Device',
  rng: 'VirtIO RNG',
  virtiofs: 'Virtiofs',
};
const sections = ['cpu', 'memory', 'disk', 'network', 'system'];
type Edit = { group?: string; add?: string; title: string; config: Props['config'] };

export function GuestHardware({ groups, guest, ct, tab, setTab, config, role, refresh }: Props) {
  const [edit, setEdit] = useState<Edit | null>(null),
    [message, setMessage] = useState('');
  const manage = role === 'admin' || role === 'owner';
  const choices = ct ? { disk: 'Mount Point', network: 'Network Device' } : additions;
  const path = '/proxmox/' + (ct ? 'lxc' : 'vm') + '/' + encodeURIComponent(guest.node) + '/' + guest.id + '/hardware';
  return (
    <>
      <div className="vm-detail-tabs guest-tabs">
        {['Overview', 'Hardware'].map(item => (
          <button key={item} className={tab === item ? 'active' : ''} onClick={() => setTab(item)}>
            {item}
          </button>
        ))}
        {manage && tab === 'Hardware' && (
          <label className="hardware-add">
            <Plus size={15} />
            Add
            <ChevronDown size={14} />
            <select
              aria-label="Add hardware"
              value=""
              disabled={!config.digest}
              onChange={e => {
                const add = e.target.value;
                if (add) setEdit({ add, title: choices[add], config });
              }}
            >
              <option value="" disabled>
                Add
              </option>
              {Object.entries(choices).map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {tab === 'Hardware' && (
        <>
          {message && <p role="status">{message}</p>}
          {manage && !config.digest && <small>Refresh the guest to load its configuration before editing.</small>}
          <div className="vm-hardware hardware-grid">
            {groups.map((group, index) => (
              <section key={group.name}>
                <h4>
                  <group.icon size={16} />
                  {group.name}
                  {manage && (
                    <button
                      type="button"
                      aria-label={'Edit ' + group.name}
                      disabled={!config.digest || !group.items.length}
                      onClick={() => setEdit({ group: sections[index], title: group.name, config })}
                    >
                      <Pencil size={13} />
                      Edit
                    </button>
                  )}
                </h4>
                <dl>
                  {group.items.length ? (
                    group.items.map(([label, value]) => (
                      <div key={String(label)}>
                        <dt>{String(label)}</dt>
                        <dd>{value == null ? 'Not reported' : String(value)}</dd>
                      </div>
                    ))
                  ) : (
                    <p className="muted">No devices reported.</p>
                  )}
                </dl>
              </section>
            ))}
          </div>
        </>
      )}
      {edit && (
        <HardwareEditor
          edit={edit}
          ct={ct}
          path={path}
          close={() => setEdit(null)}
          saved={async () => {
            setEdit(null);
            setMessage('Change submitted. Review tasks and pending settings in Proxmox.');
            await refresh();
          }}
        />
      )}
    </>
  );
}

function HardwareEditor({
  edit,
  ct,
  path,
  close,
  saved,
}: {
  edit: Edit;
  ct: boolean;
  path: string;
  close: () => void;
  saved: () => Promise<void>;
}) {
  const { config: c, group, add } = edit;
  const devices = Object.keys(c).filter(k =>
    group === 'network'
      ? /^net\d+$/.test(k)
      : ct
        ? /^(rootfs|mp\d+)$/.test(k)
        : /^(ide|sata|scsi|virtio)\d+$/.test(k) && !String(c[k]).includes('cloudinit'),
  );
  const [device, setDevice] = useState(devices[0] || ''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const current = String(c[device] || '');
  const option = (key: string) =>
    current
      .split(',')
      .find(s => s.startsWith(key + '='))
      ?.slice(key.length + 1) || '';
  const title = (add ? 'Add ' : 'Edit ') + edit.title;
  const fields: Record<string, string> = {};
  function field(
    key: string,
    label: string,
    initial: any = '',
    type: 'text' | 'number' | string[] = 'text',
    placeholder = '',
  ) {
    const value = String(initial ?? '');
    fields[key] = value;
    return (
      <label>
        {label}
        {Array.isArray(type) ? (
          <select name={key} defaultValue={value}>
            {!value && <option value="">Default</option>}
            {Array.from(new Set([value, ...type]))
              .filter(Boolean)
              .map(v => (
                <option key={v} value={v}>
                  {v === '1' ? 'Enabled' : v === '0' ? 'Disabled' : v}
                </option>
              ))}
          </select>
        ) : (
          <input
            name={key}
            defaultValue={value}
            type={type}
            min={type === 'number' ? 0 : undefined}
            placeholder={placeholder}
            required={key !== 'tag' && (!!add || !!value || key === 'grow' || key === 'bridge' || key === 'media')}
          />
        )}
      </label>
    );
  }
  const primary = (key: string) =>
    String(c[key] ?? '')
      .split(',')[0]
      .replace(/^(enabled|type|cputype)=/, '');
  const changesDevice = group === 'disk' || group === 'network';
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const data = new FormData(e.currentTarget);
    const updates = Object.fromEntries(
      Object.entries(fields)
        .filter(([key, value]) => add || group === 'network' || data.get(key) !== value)
        .map(([key]) => [key, data.get(key)]),
    );
    if (!add && !Object.keys(updates).length) {
      setError('Choose a setting to change.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await confirmedApi(
        path,
        {
          method: 'PUT',
          body: JSON.stringify({
            digest: c.digest,
            group,
            add,
            device: changesDevice ? device : undefined,
            ...updates,
          }),
        },
        {
          title,
          description:
            'Apply this hardware change in Proxmox. Some settings take effect after a full shutdown and start.',
        },
      );
      await saved();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open portal title={title} onClose={close} closeDisabled={busy}>
      <form className="hardware-form" onSubmit={submit}>
        <small>
          {path.split('/')[3]} · {ct ? 'CT' : 'VM'} {path.split('/')[4]}
        </small>
        {changesDevice && (
          <label>
            Device
            <select value={device} onChange={e => setDevice(e.target.value)}>
              {devices.map(k => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
        )}
        {group === 'cpu' && (
          <>
            {field('cores', 'Cores', c.cores, 'number')}
            {ct ? (
              <>
                {field('cpulimit', 'CPU limit', c.cpulimit, 'number')}
                {field('cpuunits', 'CPU units', c.cpuunits, 'number')}
              </>
            ) : (
              <>
                {field('sockets', 'Sockets', c.sockets, 'number')}
                {field('cpu', 'CPU model', primary('cpu'))}
              </>
            )}
          </>
        )}
        {group === 'memory' && (
          <>
            {field('memory', 'Memory (MiB)', c.memory, 'number')}
            {ct
              ? field('swap', 'Swap (MiB)', c.swap, 'number')
              : field('balloon', 'Balloon minimum (MiB)', c.balloon, 'number')}
          </>
        )}
        {group === 'system' &&
          (ct ? (
            <>
              {field('hostname', 'Hostname', c.hostname)}
              {field('onboot', 'Start at boot', c.onboot ?? 0, ['0', '1'])}
            </>
          ) : (
            <>
              {field('bios', 'BIOS', c.bios, ['seabios', 'ovmf'])}
              {field('machine', 'Machine', primary('machine'), 'text', 'q35')}
              {field('vga', 'Display', primary('vga'), ['std', 'virtio', 'qxl', 'serial0', 'none'])}
              {field('scsihw', 'SCSI Controller', c.scsihw, [
                'virtio-scsi-single',
                'virtio-scsi-pci',
                'lsi',
                'megasas',
                'pvscsi',
              ])}
              {field('boot', 'Boot order', c.boot, 'text', 'order=scsi0;ide2;net0')}
              {field('ostype', 'OS type', c.ostype)}
              {field(
                'agent',
                'QEMU agent',
                String(c.agent || '')
                  .split(',')
                  .some(s => s === '1' || s === 'enabled=1')
                  ? '1'
                  : '0',
                ['0', '1'],
              )}
            </>
          ))}
        {add &&
          ['disk', 'import', 'tpm', 'efi', 'cloudinit'].includes(add) &&
          field('storage', 'Storage ID', '', 'text', 'local-lvm')}
        {add === 'disk' && (
          <>
            {field('size', 'Size (GiB)', '', 'number')}
            {ct && field('mount', 'Mount path', '', 'text', '/data')}
          </>
        )}
        {add === 'import' && field('source', 'Import volume', '', 'text', 'local:import/disk.qcow2')}
        {add && ['usb', 'pci', 'virtiofs'].includes(add) && field('mapping', 'Proxmox resource mapping ID')}
        {add === 'cd' && field('media', 'ISO volume or none', 'none', 'text', 'local:iso/installer.iso')}
        <div key={device} className="hardware-device">
          {group === 'disk' &&
            device &&
            (current.includes('media=cdrom') ? (
              field('media', 'ISO volume or none', current.split(',')[0])
            ) : (
              <>
                {field('grow', 'Increase by (GiB)', '', 'number')}
                <small>Disk growth cannot be undone. Back up the guest first.</small>
              </>
            ))}
          {(group === 'network' || add === 'network') && (
            <>
              {field('bridge', 'Bridge', add ? 'vmbr0' : option('bridge'))}
              {field('tag', 'VLAN tag', add ? '' : option('tag'), 'number')}
            </>
          )}
        </div>
        {add === 'serial' && <p>Connect a serial port to a socket.</p>}
        {add === 'audio' && <p>Intel HD Audio · driver=none</p>}
        {add === 'rng' && <p>VirtIO RNG · /dev/urandom</p>}
        {changesDevice && !device && <p>No editable devices. Use Add to attach a device.</p>}
        <small>Some settings need a full shutdown and start. No guest will restart automatically.</small>
        {error && (
          <p role="alert" className="login-error">
            {error}
          </p>
        )}
        <button className="btn primary" disabled={busy || (changesDevice && !device)}>
          {busy ? 'Please wait…' : 'Review changes'}
        </button>
      </form>
    </Modal>
  );
}
