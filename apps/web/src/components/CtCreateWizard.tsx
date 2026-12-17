import './VmCreateWizard.css';
import ReportLoading from './ReportLoading';
import RefreshButton from './RefreshButton';
import { useEffect, useId, useRef, useState } from 'react';
import { useApi } from '../hooks';
const tabs = ['General', 'Template', 'Disks', 'CPU', 'Memory', 'Network', 'DNS', 'Confirm'];
const isAddress = (value: string, family?: number) => {
  if (
    family !== 6 &&
    /^(?:0|[1-9][0-9]{0,2})(?:\.(?:0|[1-9][0-9]{0,2})){3}$/.test(value) &&
    value.split('.').every(v => Number(v) <= 255)
  )
    return true;
  if (family === 4 || !value.includes(':') || !/^[0-9a-f:.]+$/i.test(value)) return false;
  try {
    return new URL(`http://[${value}]/`).hostname.startsWith('[');
  } catch {
    return false;
  }
};
const validCidr = (value: string, family: number) => {
  const parts = value.split('/');
  return (
    parts.length === 2 &&
    isAddress(parts[0], family) &&
    /^\d+$/.test(parts[1]) &&
    Number(parts[1]) <= (family === 4 ? 32 : 128)
  );
};
export default function CtCreateWizard({
  nodes,
  node,
  onNode,
  storage,
  templates,
  templateLoading,
  templateError,
  templateRevision,
  onRefreshTemplates,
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
    [unprivileged, setUnprivileged] = useState(true),
    [ipv4, setIpv4] = useState('dhcp'),
    [ipv6, setIpv6] = useState('none'),
    [sshKey, setSshKey] = useState(''),
    [keyError, setKeyError] = useState(''),
    [templateStore, setTemplateStore] = useState('');
  const admin = ['admin', 'owner'].includes(role),
    options = useApi<any>(
      `/proxmox/create-options/${encodeURIComponent(node)}`,
      { pools: [], bridges: [], errors: [] },
      0,
    );
  useEffect(() => setTemplateStore(''), [node]);
  const values = () =>
    Object.fromEntries(
      Array.from(new FormData(form.current!).entries())
        .filter(([key]) => !['password', 'confirmPassword'].includes(key))
        .map(([key, value]) => [key, String(value)]),
    );
  const go = (next: number) => {
    if (busy) return;
    if (next === 7) setReview(values());
    setStep(next);
  };
  const validate = (all = false) => {
    const field = (name: string) => form.current!.elements.namedItem(name) as HTMLInputElement;
    field('confirmPassword').setCustomValidity(
      field('password').value !== field('confirmPassword').value ? 'Passwords do not match.' : '',
    );
    field('sshKey').setCustomValidity(
      sshKey.trim() &&
        (sshKey.includes('PRIVATE KEY') ||
          !sshKey
            .trim()
            .split('\n')
            .every(line => /^(ssh-|ecdsa-|sk-)/.test(line.trim())))
        ? 'Enter public SSH keys only.'
        : '',
    );
    for (const family of [4, 6]) {
      const mode = family === 4 ? ipv4 : ipv6;
      field('ipv' + family).setCustomValidity(
        mode === 'static' && !validCidr(field('ipv' + family).value, family) ? `Enter a valid IPv${family} CIDR.` : '',
      );
      field('gateway' + family).setCustomValidity(
        mode === 'static' && field('gateway' + family).value && !isAddress(field('gateway' + family).value, family)
          ? `Enter a valid IPv${family} gateway.`
          : '',
      );
    }
    const dns = field('nameserver')
      .value.trim()
      .split(/[\s,]+/)
      .filter(Boolean);
    field('nameserver').setCustomValidity(
      dns.length > 3 || dns.some(ip => !isAddress(ip)) ? 'Enter up to three DNS server IP addresses.' : '',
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
      <input name={name} type="checkbox" value="1" defaultChecked={checked} disabled={disabled} />
      {label}
    </label>
  );
  const loadKey = async (event: any) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setKeyError('');
    try {
      if (file.size > 65536) throw Error('Public key file must be at most 64 KiB.');
      const key = await file.text();
      if (
        !key.trim() ||
        key.includes('PRIVATE KEY') ||
        !key
          .trim()
          .split('\n')
          .every((line: string) => /^(ssh-|ecdsa-|sk-)/.test(line.trim()))
      )
        throw Error('Select a public SSH key file, not a private key.');
      setSshKey(key.trim());
    } catch (e: any) {
      setKeyError(e.message);
    } finally {
      event.target.value = '';
    }
  };
  const list = templates?.templates || [],
    stores = [...new Set<string>(list.map((t: any) => t.storage))];
  return (
    <form
      ref={form}
      className="vm-create-wizard ct-create-wizard"
      noValidate
      onSubmit={event => {
        event.preventDefault();
        if (busy || !validate(true)) return;
        if (step !== 7) {
          go(7);
          return;
        }
        if (templateLoading || templateError || !list.length) return;
        onSubmit(event);
      }}
    >
      <div role="tablist" aria-label="Create CT steps" className="vm-create-tabs">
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
              CT ID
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
              Hostname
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
            <input name="unprivileged" type="hidden" value={unprivileged ? '1' : '0'} />
            <div className="ct-create-options cluster-wide">
              <label className="settings-switch">
                <input
                  type="checkbox"
                  checked={unprivileged}
                  disabled={!admin}
                  onChange={e => setUnprivileged(e.target.checked)}
                />
                Unprivileged container
              </label>
              {check('nesting', 'Nesting')}
              {check('addHa', 'Add to HA', false, !admin)}
            </div>
            <p className="cluster-wide muted">
              Unprivileged is recommended. Privileged containers and HA require admin access and confirmation. Complete
              HA setup after creation before starting the container.
            </p>
            <label>
              Initial root password
              <input name="password" type="password" autoComplete="new-password" required />
            </label>
            <label>
              Confirm root password
              <input name="confirmPassword" type="password" autoComplete="new-password" required />
            </label>
            <label className="cluster-wide">
              Public SSH key(s)
              <textarea
                name="sshKey"
                rows={3}
                maxLength={65536}
                value={sshKey}
                onChange={e => setSshKey(e.target.value)}
              />
            </label>
            <label className="cluster-wide">
              Load SSH Key File
              <input type="file" accept=".pub,text/plain" onChange={loadKey} />
            </label>
            {keyError && (
              <p role="alert" className="cluster-wide">
                {keyError}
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
            <label>
              Template storage
              <select
                aria-label="Template storage"
                value={templateStore}
                onChange={e => setTemplateStore(e.target.value)}
              >
                <option value="">All template storage</option>
                {stores.map(store => (
                  <option key={store}>{store}</option>
                ))}
              </select>
            </label>
            <label>
              OS template
              <select
                name="ostemplate"
                key={`${node}:${templateRevision}:${templateStore}`}
                required
                disabled={templateLoading || !!templateError}
              >
                <option value="">Select a template on this node</option>
                {list
                  .filter((t: any) => !templateStore || t.storage === templateStore)
                  .map((t: any) => (
                    <option key={t.volid} value={t.volid}>
                      {t.storage} / {t.name}
                    </option>
                  ))}
              </select>
            </label>
            <p className="cluster-wide">
              Choose an existing LXC template on the selected node. Download new templates through Proxmox, then refresh
              this list.
            </p>
            <div className="cluster-wide">
              {templateLoading && (
                <p role="status">
                  <ReportLoading inline />
                  Loading templates…
                </p>
              )}
              {templateError && <p role="alert">{templateError}</p>}
              {templates?.errors?.map((e: string) => (
                <p role="alert" key={e}>
                  {e}
                </p>
              ))}
              {templates && !list.length && !templateLoading && <p>No templates reported on this node.</p>}
              <RefreshButton
                local
                indicator
                type="button"
                className="btn secondary"
                disabled={templateLoading}
                onClick={onRefreshTemplates}
              >
                Refresh Templates
              </RefreshButton>
            </div>
          </>,
        )}
        {panel(
          2,
          <>
            <label>
              Root storage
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
              Root disk size (GiB)
              <input name="disk" type="number" min="1" max="65536" defaultValue="8" required />
            </label>
            <p className="cluster-wide muted">
              Creates the container root filesystem. Additional mount points can be managed in Proxmox after creation.
            </p>
          </>,
        )}
        {panel(
          3,
          <label>
            CPU cores
            <input name="cores" type="number" min="1" max="128" defaultValue="2" required />
          </label>,
        )}
        {panel(
          4,
          <>
            <label>
              Memory (MiB)
              <input name="memory" type="number" min="128" max="1048576" defaultValue="1024" required />
            </label>
            <label>
              Swap (MiB)
              <input name="swap" type="number" min="0" max="1048576" defaultValue="512" required />
              <small>0 disables container swap.</small>
            </label>
          </>,
        )}
        {panel(
          5,
          <>
            <label>
              Interface name
              <input
                name="interfaceName"
                defaultValue="eth0"
                required
                maxLength={15}
                pattern="[A-Za-z](?:[A-Za-z0-9_.]|-)*"
              />
            </label>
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
              VLAN tag
              <input name="vlan" type="number" min="1" max="4094" placeholder="No VLAN" />
            </label>
            <label>
              MAC address
              <input name="mac" placeholder="Automatic" pattern="([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}" />
            </label>
            {check('firewall', 'Firewall', true)}
            <label>
              IPv4 assignment
              <select name="ipv4Mode" value={ipv4} onChange={e => setIpv4(e.target.value)}>
                <option value="dhcp">DHCP</option>
                <option value="static">Static</option>
                <option value="none">None</option>
              </select>
            </label>
            <fieldset className="vm-create-network form-grid cluster-wide" disabled={ipv4 !== 'static'}>
              <label>
                IPv4/CIDR
                <input name="ipv4" required placeholder="192.168.10.50/24" />
              </label>
              <label>
                Gateway (IPv4)
                <input name="gateway4" placeholder="192.168.10.1" />
              </label>
            </fieldset>
            <label>
              IPv6 assignment
              <select name="ipv6Mode" value={ipv6} onChange={e => setIpv6(e.target.value)}>
                <option value="none">None</option>
                <option value="static">Static</option>
                <option value="dhcp">DHCP</option>
                <option value="slaac">SLAAC</option>
              </select>
            </label>
            <fieldset className="vm-create-network form-grid cluster-wide" disabled={ipv6 !== 'static'}>
              <label>
                IPv6/CIDR
                <input name="ipv6" required placeholder="2001:db8::50/64" />
              </label>
              <label>
                Gateway (IPv6)
                <input name="gateway6" placeholder="2001:db8::1" />
              </label>
            </fieldset>
            <p className="cluster-wide muted">
              Choose a bridge available on this node. VLAN tags must match your network. Firewall rules remain managed
              in Proxmox.
            </p>
          </>,
        )}
        {panel(
          6,
          <>
            <label>
              DNS search domain
              <input
                name="searchdomain"
                placeholder="Use node settings"
                maxLength={253}
                pattern="[A-Za-z0-9](?:(?:[A-Za-z0-9.]|-)*[A-Za-z0-9])?"
              />
            </label>
            <label>
              DNS servers
              <input name="nameserver" placeholder="Use node settings" />
              <small>Up to three IP addresses, separated by spaces or commas. Leave blank to use node settings.</small>
            </label>
          </>,
        )}
        {panel(
          7,
          <>
            <h4 className="cluster-wide">Review container configuration</h4>
            <dl className="vm-create-review cluster-wide">
              {Object.entries(review).map(([key, value]) => (
                <div key={key}>
                  <dt>
                    {(
                      {
                        guestId: 'CT ID',
                        name: 'Hostname',
                        ostemplate: 'OS template',
                        storage: 'Root storage',
                        disk: 'Root disk (GiB)',
                        memory: 'Memory (MiB)',
                        swap: 'Swap (MiB)',
                        sshKey: 'Public SSH keys',
                        unprivileged: 'Unprivileged',
                        addHa: 'Add to HA',
                      } as any
                    )[key] || key}
                  </dt>
                  <dd>
                    {key === 'sshKey'
                      ? value
                        ? 'Public keys provided'
                        : 'None provided'
                      : value ||
                        (
                          {
                            guestId: 'Automatic',
                            pool: 'No resource pool',
                            vlan: 'No VLAN',
                            mac: 'Automatic',
                            nameserver: 'Use node settings',
                            searchdomain: 'Use node settings',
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
            disabled={!!busy || (step === 1 && (templateLoading || !!templateError || !list.length))}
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
            disabled={!!busy || !node || !storage.length || templateLoading || !!templateError || !list.length}
          >
            {busy ? 'Submitting…' : 'Finish'}
          </button>
        )}
      </div>
    </form>
  );
}
