import { isActionCancelled } from '../action-cancellation';
import RefreshButton from './RefreshButton';
import { useState } from 'react';
import { useApi } from '../hooks';
import { confirmedApi } from '../api';

export default function GuestCreateFields({ kind, node, role }: { kind: 'vm' | 'ct'; node: string; role?: string }) {
  const options = useApi<any>(
      `/proxmox/create-options/${encodeURIComponent(node)}`,
      { pools: [], bridges: [], nextId: null, errors: [] },
      0,
    ),
    admin = ['admin', 'owner'].includes(role || '');
  const [unprivileged, setUnprivileged] = useState(true),
    [noNetwork, setNoNetwork] = useState(false),
    [ipv4, setIpv4] = useState('dhcp'),
    [ipv6, setIpv6] = useState('none'),
    [sshKey, setSshKey] = useState(''),
    [error, setError] = useState('');
  const loadKey = async (e: any) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      if (file.size > 65536) throw Error('Public key file must be at most 64 KiB.');
      const key = await file.text();
      if (
        key.includes('PRIVATE KEY') ||
        !key
          .trim()
          .split('\n')
          .every((line: string) => /^(ssh-|ecdsa-|sk-)/.test(line.trim()))
      )
        throw Error('Select a public SSH key file, not a private key.');
      setSshKey(key.trim());
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      e.target.value = '';
    }
  };
  return (
    <>
      <h4 className="cluster-wide">General options</h4>
      <label>
        {kind === 'vm' ? 'VM' : 'CT'} ID
        <input
          name="guestId"
          type="number"
          min={100}
          max={999999999}
          placeholder={options.data.nextId ? `Automatic (${options.data.nextId} suggested)` : 'Automatic'}
        />
        <small>Leave blank to allocate an available ID. Existing guests cannot be replaced.</small>
      </label>
      <label>
        Resource pool
        <select name="pool">
          <option value="">No resource pool</option>
          {(options.data.pools || []).map((p: any) => (
            <option key={p.id} value={p.id}>
              {p.id}
            </option>
          ))}
        </select>
      </label>
      <label className="settings-switch cluster-wide">
        <input name="addHa" type="checkbox" value="1" disabled={!admin} /> Add to HA
      </label>
      <small className="muted cluster-wide">
        Admin access and configured Proxmox HA are required. After creation completes, use Recheck &amp; Add to HA. The
        initial HA desired state is stopped; this does not start the guest.
      </small>
      {kind === 'ct' && (
        <>
          <input type="hidden" name="unprivileged" value={unprivileged ? '1' : '0'} />
          <label className="settings-switch">
            <input
              type="checkbox"
              checked={unprivileged}
              disabled={!admin}
              onChange={e => setUnprivileged(e.target.checked)}
            />{' '}
            Unprivileged container
          </label>
          <label className="settings-switch">
            <input name="nesting" type="checkbox" value="1" /> Nesting
          </label>
          <small className="cluster-wide muted">
            Unprivileged is recommended. Privileged containers require admin access and explicit confirmation. Enable
            nesting only when required by your workload.
          </small>
          <label className="cluster-wide">
            Initial root password
            <input name="password" type="password" autoComplete="new-password" required />
            <small>Set the initial console password. SSH login depends on the template configuration.</small>
          </label>
          <label className="cluster-wide">
            Confirm root password
            <input name="confirmPassword" type="password" autoComplete="new-password" required />
          </label>
          <label className="cluster-wide">
            Public SSH key(s)
            <textarea name="sshKey" rows={3} value={sshKey} onChange={e => setSshKey(e.target.value)} />
          </label>
          <label className="cluster-wide">
            Load SSH Key File
            <input type="file" accept=".pub,text/plain" onChange={loadKey} />
          </label>
        </>
      )}
      <h4 className="cluster-wide">Network options</h4>
      {kind === 'vm' && (
        <label className="settings-switch cluster-wide">
          <input
            name="noNetwork"
            type="checkbox"
            value="1"
            checked={noNetwork}
            onChange={e => setNoNetwork(e.target.checked)}
          />{' '}
          No network device
        </label>
      )}
      {!noNetwork && (
        <>
          <label>
            Network bridge
            <input name="bridge" defaultValue="vmbr0" required list={`guest-bridges-${kind}`} />
            <datalist id={`guest-bridges-${kind}`}>
              {(options.data.bridges || []).map((b: any) => (
                <option key={b.name} value={b.name} />
              ))}
            </datalist>
            <small>Choose a bridge available on the selected node.</small>
          </label>
          {kind === 'vm' ? (
            <label>
              Network model
              <select name="networkModel" defaultValue="virtio">
                {[
                  ['virtio', 'VirtIO'],
                  ['e1000', 'Intel E1000'],
                  ['e1000e', 'Intel E1000E'],
                  ['rtl8139', 'Realtek RTL8139'],
                  ['vmxnet3', 'VMware VMXNET3'],
                ].map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label>
              Interface name
              <input name="interfaceName" defaultValue="eth0" required maxLength={15} />
            </label>
          )}
          <label>
            VLAN tag
            <input name="vlan" type="number" min={1} max={4094} placeholder="No VLAN" />
          </label>
          <label>
            MAC address
            <input name="mac" placeholder="Automatic" pattern="([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}" />
          </label>
          <label className="settings-switch">
            <input type="hidden" name="firewall" value="0" />
            <input name="firewall" type="checkbox" value="1" defaultChecked /> Firewall
          </label>
          <small className="muted">
            Enables the NIC firewall option. Firewall rules and datacenter/node settings remain managed in Proxmox.
          </small>
          {kind === 'ct' && (
            <>
              <label>
                IPv4 assignment
                <select name="ipv4Mode" value={ipv4} onChange={e => setIpv4(e.target.value)}>
                  <option value="dhcp">DHCP</option>
                  <option value="static">Static</option>
                  <option value="none">None</option>
                </select>
              </label>
              {ipv4 === 'static' && (
                <>
                  <label>
                    IPv4/CIDR
                    <input name="ipv4" required placeholder="192.168.10.50/24" />
                  </label>
                  <label>
                    Gateway (IPv4)
                    <input name="gateway4" placeholder="192.168.10.1" />
                  </label>
                </>
              )}
              <label>
                IPv6 assignment
                <select name="ipv6Mode" value={ipv6} onChange={e => setIpv6(e.target.value)}>
                  <option value="none">None</option>
                  <option value="static">Static</option>
                  <option value="dhcp">DHCP</option>
                  <option value="slaac">SLAAC</option>
                </select>
              </label>
              {ipv6 === 'static' && (
                <>
                  <label>
                    IPv6/CIDR
                    <input name="ipv6" required placeholder="2001:db8::50/64" />
                  </label>
                  <label>
                    Gateway (IPv6)
                    <input name="gateway6" placeholder="2001:db8::1" />
                  </label>
                </>
              )}
              <h4 className="cluster-wide">DNS options</h4>
              <label>
                DNS servers
                <input name="nameserver" placeholder="Use node settings" />
                <small>Up to three IP addresses, separated by spaces.</small>
              </label>
              <label>
                DNS search domain
                <input name="searchdomain" placeholder="Use node settings" />
              </label>
            </>
          )}
        </>
      )}
      {(error || options.error) && (
        <p role="alert" className="login-error cluster-wide">
          {error || options.error}
        </p>
      )}
      {(options.data.errors || []).map((message: string) => (
        <p key={message} role="alert" className="cluster-wide">
          {message}
        </p>
      ))}
    </>
  );
}

export function CreationHa({ created, onUpdate }: { created: any; onUpdate: (value: any) => void }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  if (!created?.ha) return null;
  const complete = async () => {
    setBusy(true);
    setError('');
    try {
      const response = await confirmedApi(`/proxmox/creation/${encodeURIComponent(created.ha.receipt)}/ha`, {
        method: 'POST',
        body: '{}',
      });
      onUpdate({ ...created, ha: { ...created.ha, ...response.result } });
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <p role="status">{created.ha.message}</p>
      {created.ha.state === 'pending' && (
        <RefreshButton local indicator className="btn secondary" aria-busy={busy} disabled={busy} onClick={complete}>
          {busy ? 'Checking creation…' : 'Recheck & Add to HA'}
        </RefreshButton>
      )}
      {error && (
        <p role="alert" className="login-error">
          {error}
        </p>
      )}
    </div>
  );
}
