import './VmCreateWizard.css';
import ReportLoading from './ReportLoading';
import RefreshButton from './RefreshButton';
import { useId, useRef, useState } from 'react';
import { useApi } from '../hooks';
const tabs = ['General', 'OS', 'System', 'Disks', 'CPU', 'Memory', 'Network', 'Confirm'];
export default function VmCreateWizard({
  nodes,
  node,
  onNode,
  storage,
  iso,
  onIso,
  media,
  mediaLoading,
  mediaError,
  onRefreshMedia,
  role,
  busy,
  error,
  onCancel,
  onSubmit,
}: any) {
  const id = useId(),
    form = useRef<HTMLFormElement>(null),
    [step, setStep] = useState(0),
    [review, setReview] = useState<Record<string, string>>({}),
    [noNetwork, setNoNetwork] = useState(false),
    [bios, setBios] = useState('seabios'),
    [bus, setBus] = useState('scsi'),
    [controller, setController] = useState('virtio-scsi-pci');
  const options = useApi<any>(
    `/proxmox/create-options/${encodeURIComponent(node)}`,
    { pools: [], bridges: [], errors: [] },
    0,
  );
  const values = () =>
    Object.fromEntries(Array.from(new FormData(form.current!).entries()).map(([key, value]) => [key, String(value)]));
  const go = (next: number) => {
    if (busy) return;
    if (next === 7) setReview(values());
    setStep(next);
  };
  const validate = (all = false) => {
    const f = form.current!,
      cores = f.elements.namedItem('cores') as HTMLInputElement,
      memory = f.elements.namedItem('memory') as HTMLInputElement,
      balloon = f.elements.namedItem('balloon') as HTMLInputElement,
      sockets = f.elements.namedItem('sockets') as HTMLInputElement;
    cores.setCustomValidity(Number(cores.value) * Number(sockets.value) > 128 ? 'Total vCPUs cannot exceed 128.' : '');
    balloon.setCustomValidity(
      Number(balloon.value) > Number(memory.value) ? 'Balloon minimum cannot exceed allocated memory.' : '',
    );
    const panels = Array.from(form.current!.querySelectorAll<HTMLElement>('[role=tabpanel]'));
    for (let i = 0; i < 7; i++) {
      if (!all && i !== step) continue;
      const invalid = Array.from(panels[i].querySelectorAll<HTMLInputElement>('input,select,textarea')).find(
        el => !el.disabled && !el.checkValidity(),
      );
      if (invalid) {
        setStep(i);
        requestAnimationFrame(() => {
          invalid.focus();
          invalid.reportValidity();
        });
        return false;
      }
    }
    return true;
  };
  const panel = (index: number, children: any) => (
    <section
      key={index}
      id={`${id}-panel-${index}`}
      role="tabpanel"
      aria-labelledby={`${id}-tab-${index}`}
      hidden={step !== index}
      className="vm-create-panel form-grid"
    >
      {children}
    </section>
  );
  const check = (name: string, label: string, checked = false, disabled = false) => (
    <label className="settings-switch">
      <input type="hidden" name={name} value="0" disabled={disabled} />
      <input type="checkbox" name={name} value="1" defaultChecked={checked} disabled={disabled} />
      {label}
    </label>
  );
  return (
    <form
      ref={form}
      className="vm-create-wizard"
      noValidate
      onSubmit={event => {
        event.preventDefault();
        if (busy) return;
        if (!validate(true)) return;
        if (step !== 7) {
          go(7);
          return;
        }
        onSubmit(event);
      }}
    >
      <div role="tablist" aria-label="Create VM steps" className="vm-create-tabs">
        {tabs.map((tab, i) => (
          <button
            type="button"
            key={tab}
            id={`${id}-tab-${i}`}
            role="tab"
            aria-selected={step === i}
            aria-controls={`${id}-panel-${i}`}
            tabIndex={step === i ? 0 : -1}
            aria-busy={!!busy}
            disabled={!!busy}
            onClick={() => go(i)}
            onKeyDown={event => {
              const next =
                event.key === 'ArrowRight'
                  ? (i + 1) % 8
                  : event.key === 'ArrowLeft'
                    ? (i + 7) % 8
                    : event.key === 'Home'
                      ? 0
                      : event.key === 'End'
                        ? 7
                        : null;
              if (next !== null) {
                event.preventDefault();
                go(next);
                document.getElementById(`${id}-tab-${next}`)?.focus();
              }
            }}
          >
            {tab}
          </button>
        ))}
      </div>
      <fieldset disabled={!!busy} className="vm-create-fields">
        {panel(
          0,
          <>
            <label>
              Node
              <select name="node" required value={node} onChange={e => onNode(e.target.value)}>
                {nodes.map((n: any) => (
                  <option key={n.name}>{n.name}</option>
                ))}
              </select>
            </label>
            <label>
              VM ID
              <input
                name="guestId"
                type="number"
                min="100"
                max="999999999"
                placeholder={options.data.nextId ? `Automatic (${options.data.nextId} suggested)` : 'Automatic'}
              />
              <small>Leave blank to allocate an available ID. Existing guests cannot be replaced.</small>
            </label>
            <label>
              VM name
              <input name="name" required maxLength={63} pattern="[A-Za-z0-9](?:[A-Za-z0-9.]|-)*" />
            </label>
            <label>
              Resource pool
              <select key={node} name="pool">
                <option value="">No resource pool</option>
                {(options.data.pools || []).map((p: any) => (
                  <option key={p.id}>{p.id}</option>
                ))}
              </select>
            </label>
            {check('addHa', 'Add to HA', false, !['owner', 'admin'].includes(role))}
            <p className="cluster-wide muted">
              HA requires admin access and a configured Proxmox HA cluster. After creation completes, use Recheck &amp;
              Add to HA. The guest remains stopped.
            </p>
            {options.loading && (
              <p role="status">
                <ReportLoading inline />
                Loading node options…
              </p>
            )}
            {options.error && <p role="alert">{options.error}</p>}
            {(options.data.errors || []).map((e: string) => (
              <p role="alert" key={e}>
                {e}
              </p>
            ))}
          </>,
        )}
        {panel(
          1,
          <>
            <label className="cluster-wide">
              Installation ISO
              <select
                name="iso"
                value={iso}
                onChange={e => onIso(e.target.value)}
                disabled={mediaLoading || !!mediaError}
              >
                <option value="">No ISO (empty VM)</option>
                {(media?.isos || []).map((m: any) => (
                  <option key={m.volid} value={m.volid}>
                    {m.storage} / {m.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Guest OS
              <select name="ostype" defaultValue="l26">
                {[
                  ['l26', 'Linux'],
                  ['win11', 'Windows 11'],
                  ['win10', 'Windows 10 / Server 2016–2025'],
                  ['other', 'Other OS'],
                ].map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Boot order
              <select name="bootOrder" key={iso} defaultValue={iso ? 'cdrom-first' : 'disk-first'}>
                <option value="disk-first">Disk first{iso ? ', then CD-ROM' : ''}</option>
                {iso && <option value="cdrom-first">CD-ROM first, then disk</option>}
              </select>
            </label>
            <p className="cluster-wide">
              Upload an ISO to the selected node using Proxmox. Creation attaches existing media; it does not install an
              operating system. Android images must support x86 virtual machines.
            </p>
            <div className="cluster-wide">
              {mediaLoading && (
                <p role="status">
                  <ReportLoading inline />
                  Loading installation media…
                </p>
              )}
              {mediaError && <p role="alert">{mediaError}</p>}
              {media?.errors?.map((e: string) => (
                <p role="alert" key={e}>
                  {e}
                </p>
              ))}
              <RefreshButton
                local
                indicator
                type="button"
                className="btn secondary"
                disabled={mediaLoading}
                onClick={onRefreshMedia}
              >
                Refresh ISO list
              </RefreshButton>
            </div>
          </>,
        )}
        {panel(
          2,
          <>
            <label>
              Graphic card
              <select name="vga" defaultValue="std">
                <option value="std">Standard VGA</option>
                <option value="virtio">VirtIO GPU</option>
                <option value="qxl">SPICE (QXL)</option>
                <option value="serial0">Serial terminal</option>
              </select>
            </label>
            <label>
              Machine
              <select name="machine" defaultValue="pc">
                <option value="pc">i440fx</option>
                <option value="q35">q35</option>
              </select>
            </label>
            <label>
              BIOS
              <select name="bios" value={bios} onChange={e => setBios(e.target.value)}>
                <option value="seabios">SeaBIOS</option>
                <option value="ovmf">OVMF (UEFI)</option>
              </select>
            </label>
            <label>
              SCSI controller
              <select
                name="scsihw"
                value={controller}
                onChange={e => setController(e.target.value)}
                disabled={bus !== 'scsi'}
              >
                <option value="virtio-scsi-pci">VirtIO SCSI</option>
                <option value="virtio-scsi-single">VirtIO SCSI Single</option>
              </select>
            </label>
            {check('qemuAgent', 'QEMU Guest Agent', true)}
            {check('tpm', 'Add TPM 2.0', false, bios !== 'ovmf')}
            <p className="cluster-wide muted">
              UEFI allocates an EFI disk on the selected disk storage. TPM requires UEFI. Enabling guest-agent access
              does not install the agent inside the VM.
            </p>
          </>,
        )}
        {panel(
          3,
          <>
            <label>
              Disk storage
              <select name="storage" required key={node}>
                <option value="">Select eligible storage</option>
                {storage.map((s: any) => (
                  <option key={s.id} value={s.name}>
                    {s.node} / {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Disk size (GiB)
              <input name="disk" type="number" min="1" max="65536" defaultValue="40" required />
            </label>
            <label>
              Bus / Device
              <select name="diskBus" value={bus} onChange={e => setBus(e.target.value)}>
                <option value="scsi">SCSI 0</option>
                <option value="sata">SATA 0</option>
              </select>
            </label>
            <label>
              Cache
              <select name="diskCache" defaultValue="none">
                <option value="none">No cache</option>
                <option value="writethrough">Write through</option>
                <option value="writeback">Write back</option>
                <option value="directsync">Direct sync</option>
              </select>
            </label>
            {check('discard', 'Discard')}
            {check('ioThread', 'IO thread', false, bus !== 'scsi' || controller !== 'virtio-scsi-single')}
            <p className="cluster-wide muted">
              Creates one primary disk. IO thread requires SCSI and VirtIO SCSI Single. SATA can help guests without
              VirtIO drivers. Additional disks and imports can be managed in Proxmox after creation.
            </p>
          </>,
        )}
        {panel(
          4,
          <>
            <label>
              Sockets
              <input name="sockets" type="number" min="1" max="16" defaultValue="1" required />
            </label>
            <label>
              CPU cores per socket
              <input name="cores" type="number" min="1" max="128" defaultValue="2" required />
            </label>
            <label>
              CPU type
              <select name="cpuType" defaultValue="x86-64-v2-AES">
                <option value="x86-64-v2-AES">x86-64-v2-AES</option>
                <option value="host">Host</option>
                <option value="kvm64">KVM64 (compatibility)</option>
              </select>
            </label>
            <p className="cluster-wide muted">
              Total vCPUs = sockets × cores, up to 128. Host CPU exposes this node’s features and can restrict migration
              to different hardware.
            </p>
          </>,
        )}
        {panel(
          5,
          <>
            <label>
              Memory (MiB)
              <input name="memory" type="number" min="128" max="1048576" defaultValue="4096" required />
            </label>
            <label>
              Minimum balloon memory (MiB)
              <input name="balloon" type="number" min="0" max="1048576" defaultValue="0" required />
              <small>0 disables ballooning. Otherwise this must not exceed allocated memory.</small>
            </label>
          </>,
        )}
        {panel(
          6,
          <>
            <label className="settings-switch cluster-wide">
              <input
                name="noNetwork"
                type="checkbox"
                value="1"
                checked={noNetwork}
                onChange={e => setNoNetwork(e.target.checked)}
              />
              No network device
            </label>
            <fieldset disabled={noNetwork} className="vm-create-network form-grid cluster-wide">
              <label>
                Network bridge
                <input
                  name="bridge"
                  defaultValue="vmbr0"
                  required
                  list={`${id}-bridges`}
                  pattern="[A-Za-z0-9](?:[A-Za-z0-9_.]|-)*"
                />
                <datalist id={`${id}-bridges`}>
                  {(options.data.bridges || []).map((b: any) => (
                    <option key={b.name} value={b.name} />
                  ))}
                </datalist>
              </label>
              <label>
                Network model
                <select name="networkModel" defaultValue="virtio">
                  {['virtio', 'e1000', 'e1000e', 'rtl8139', 'vmxnet3'].map(m => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </label>
              <label>
                VLAN tag
                <input name="vlan" type="number" min="1" max="4094" placeholder="No VLAN" />
              </label>
              <label>
                MAC address
                <input name="mac" placeholder="Automatic" pattern="([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}" />
              </label>
              {check('firewall', 'Firewall', true)}
            </fieldset>
            <p className="cluster-wide muted">
              Select a bridge available on this node. Guest IP addresses are configured in the installed operating
              system. Firewall rules remain managed in Proxmox.
            </p>
          </>,
        )}
        {panel(
          7,
          <>
            <h4 className="cluster-wide">Review virtual machine configuration</h4>
            <dl className="vm-create-review cluster-wide">
              {Object.entries(review).map(([key, value]) => (
                <div key={key}>
                  <dt>
                    {(
                      {
                        guestId: 'VM ID',
                        name: 'Name',
                        node: 'Node',
                        storage: 'Disk storage',
                        iso: 'Installation ISO',
                        cores: 'Cores per socket',
                        memory: 'Memory (MiB)',
                        disk: 'Disk (GiB)',
                        cpuType: 'CPU type',
                        balloon: 'Balloon minimum (MiB)',
                        addHa: 'Add to HA',
                        qemuAgent: 'QEMU agent',
                        ioThread: 'IO thread',
                        noNetwork: 'No network device',
                      } as any
                    )[key] || key}
                  </dt>
                  <dd>
                    {value ||
                      (
                        {
                          guestId: 'Automatic',
                          iso: 'No ISO (empty VM)',
                          pool: 'No resource pool',
                          vlan: 'No VLAN',
                          mac: 'Automatic',
                        } as any
                      )[key] ||
                      'Not set'}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="cluster-wide">
              {review.addHa === '1'
                ? 'Finish creates the guest stopped for HA setup and opens its console.'
                : 'Finish creates the guest, starts it when permitted, and opens its console.'}
            </p>
          </>,
        )}
      </fieldset>
      {error && (
        <p role="alert" className="login-error">
          {error}
        </p>
      )}
      <div className="vm-create-footer">
        <button type="button" className="btn secondary" aria-busy={!!busy} disabled={!!busy} onClick={onCancel}>
          Cancel
        </button>
        <span>
          Step {step + 1} of {tabs.length}
        </span>
        <button
          type="button"
          className="btn secondary"
          aria-busy={!!busy}
          disabled={!!busy || step === 0}
          onClick={() => go(step - 1)}
        >
          Back
        </button>
        {step < 7 ? (
          <button
            type="button"
            className="btn primary"
            aria-busy={!!busy}
            disabled={!!busy}
            onClick={() => {
              if (validate()) go(step + 1);
            }}
          >
            Next
          </button>
        ) : (
          <button
            type="submit"
            className="btn primary"
            aria-busy={!!busy}
            disabled={!!busy || !node || !storage.length || mediaLoading}
          >
            {busy ? 'Submitting…' : 'Finish'}
          </button>
        )}
      </div>
    </form>
  );
}
