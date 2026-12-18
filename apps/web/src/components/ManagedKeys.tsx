import { useState, useRef } from 'react';
import { api } from '../api';
import { useApi } from '../hooks';
import { confirmChoice } from '../confirm-choice';
import PasswordInput from './PasswordInput';
import './managed-keys.css';

type RecordKey = {
  target: string;
  revision: string;
  host: string;
  port: number;
  username: string;
  fingerprint: string;
  keyFingerprint: string;
  createdAt: number;
  status: 'active' | 'pending' | 'cleanup' | 'disabled';
  publicKey: string;
  previousKey?: string;
  pendingKey?: string;
};
const labels = {
  active: 'Active',
  pending: 'Pending verification',
  cleanup: 'Old key removal pending',
  disabled: 'Disabled',
};
export default function ManagedKeys({ initial = '', onBusy }: { initial?: string; onBusy: (value: boolean) => void }) {
  const secure = window.location.protocol === 'https:';
  const records = useApi<{ keys: RecordKey[] }>(secure ? '/ssh/keys' : null, { keys: [] }, 0);
  const inventory = useApi<any>(secure ? '/proxmox' : null, null, 0);
  const [target, select] = useState(initial);
  const [username, setUsername] = useState('iclusters'),
    [port, setPort] = useState('22');
  const [probe, setProbe] = useState<{ host: string; fingerprint: string } | null>(null);
  const [message, notify] = useState(''),
    [error, fail] = useState(''),
    [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const keys = records.data?.keys || [];
  const row = keys.find(k => k.target === target);
  const guests = new Map<string, string>();
  for (const [kind, items] of [
    ['vm', inventory.data?.vms],
    ['lxc', inventory.data?.lxc],
  ] as const) {
    for (const guest of items || []) {
      const id = kind + ':' + guest.node + ':' + (guest.vmid || guest.id);
      guests.set(id, guest.name + ' · ' + id);
    }
  }
  if (initial && !guests.has(initial)) guests.set(initial, initial);
  for (const key of keys) if (!guests.has(key.target)) guests.set(key.target, key.target);
  if (!secure) return <p role="alert">Open i-Clusters over HTTPS.</p>;
  const request = async (action: string, password?: string) => {
    if (lock.current) return;
    lock.current = true;
    onBusy(true);
    setBusy(true);
    notify('');
    fail('');
    try {
      if (action === 'probe') {
        setProbe(null);
        setProbe(
          await api('/ssh/fingerprint', {
            method: 'POST',
            body: JSON.stringify({ target, managed: true, port: Number(port), mode: 'shell' }),
          }),
        );
        return;
      }
      if (
        action === 'revoke' &&
        !(await confirmChoice('Disable this key, close guest sessions and remove the public key?'))
      )
        return;
      if (
        action === 'rotate' &&
        !(await confirmChoice('Install and verify a replacement before removing the old key?'))
      )
        return;
      if (
        action === 'forget' &&
        !(await confirmChoice('Have you removed every displayed key from the guest? This deletes the local copy.'))
      )
        return;
      await api('/ssh/keys', {
        method: 'POST',
        body: JSON.stringify({
          target,
          action,
          revision: row?.revision,
          ...(action === 'prepare' ? { ...probe, port: Number(port), username } : {}),
          ...(action === 'forget' ? { confirmRemoved: true } : {}),
          ...(password ? { password } : {}),
        }),
      });
      notify(action === 'test' ? 'Key verified.' : action === 'revoke' || action === 'forget' ? 'Key removed.' : '');
      setProbe(null);
    } catch (e: any) {
      fail(e.message);
    } finally {
      try {
        if (action !== 'probe') {
          await records.refresh();
          window.dispatchEvent(new Event('iclusters-ssh-keys'));
        }
      } finally {
        lock.current = false;
        setBusy(false);
        onBusy(false);
      }
    }
  };
  return (
    <div className="managed-keys">
      <p>
        Use a separate encrypted key for each guest in Shell and SFTP. Activation clears saved passwords for that guest.
      </p>
      <label>
        Guest
        <select
          value={target}
          disabled={busy}
          onChange={e => {
            select(e.target.value);
            setProbe(null);
            notify('');
            fail('');
          }}
        >
          <option value="">Select a guest</option>
          {[...guests].map(([id, label]) => (
            <option key={id} value={id}>
              {label}
              {keys.some(k => k.target === id) ? ' •' : ''}
            </option>
          ))}
        </select>
      </label>
      {records.error && <p role="alert">{records.error}</p>}
      {inventory.error && <p role="alert">{inventory.error}</p>}
      {target && !records.error && !records.loading && (
        <fieldset key={target} disabled={busy}>
          {!row ? (
            <>
              <label>
                Linux username
                <input
                  autoComplete="off"
                  value={username}
                  onChange={e => {
                    setUsername(e.target.value);
                    setProbe(null);
                  }}
                />
              </label>
              <label>
                Port
                <input
                  type="number"
                  min="1"
                  max="65535"
                  value={port}
                  onChange={e => {
                    setPort(e.target.value);
                    setProbe(null);
                  }}
                />
              </label>
              <button className="btn secondary" disabled={!username || !port} onClick={() => request('probe')}>
                Check host key
              </button>
              {probe && (
                <>
                  <code>
                    {username}@{probe.host}:{port}
                  </code>
                  <code>{probe.fingerprint}</code>
                  <p>Compare this host fingerprint with the guest console before continuing.</p>
                  <button className="btn primary" onClick={() => request('prepare')}>
                    Confirm and generate key
                  </button>
                </>
              )}
            </>
          ) : (
            <>
              <strong>{labels[row.status]}</strong>
              <code>
                {row.username}@{row.host}:{row.port}
              </code>
              <small>{new Date(row.createdAt).toLocaleString()}</small>
              <b>Host fingerprint</b>
              <code>{row.fingerprint}</code>
              <b>Key fingerprint</b>
              <code>{row.keyFingerprint}</code>
              {row.status === 'pending' && (
                <>
                  <p>Use the Linux account password once, or add the public key through the guest console.</p>
                  <form
                    onSubmit={e => {
                      e.preventDefault();
                      const form = e.currentTarget;
                      const password = String(new FormData(form).get('password') || '');
                      form.reset();
                      void request('install', password);
                    }}
                  >
                    <label>
                      Password
                      <PasswordInput name="password" autoComplete="off" required />
                    </label>
                    <button className="btn primary">Install and verify</button>
                  </form>
                </>
              )}
              <details open={row.status === 'pending' || row.status === 'disabled'}>
                <summary>Public key</summary>
                {[row.publicKey, row.previousKey, row.pendingKey].filter(Boolean).map(line => (
                  <code key={line} translate="no">
                    {line}
                  </code>
                ))}
                {row.status === 'pending' && (
                  <>
                    <p>Run once as the selected Linux user in the guest console. Only the public key is copied.</p>
                    <code translate="no">{`umask 077 && test ! -L ~/.ssh && mkdir -p ~/.ssh && chmod 700 ~/.ssh && test ! -L ~/.ssh/authorized_keys && (grep -Fqx -- '${row.publicKey}' ~/.ssh/authorized_keys 2>/dev/null || printf '\\n%s\\n' '${row.publicKey}' >> ~/.ssh/authorized_keys) && chmod 600 ~/.ssh/authorized_keys`}</code>
                    <button className="btn secondary" onClick={() => request('verify')}>
                      Verify installed key
                    </button>
                  </>
                )}
              </details>
              {row.status === 'disabled' && (
                <p>
                  Remote removal is unconfirmed. Retry or remove the displayed lines from authorized_keys before
                  forgetting this key.
                </p>
              )}
              <div className="key-actions">
                {['active', 'cleanup'].includes(row.status) && (
                  <>
                    <button className="btn secondary" onClick={() => request('test')}>
                      Test connection
                    </button>
                    <button className="btn secondary" onClick={() => request('rotate')}>
                      {row.status === 'cleanup' ? 'Retry cleanup' : 'Rotate key'}
                    </button>
                  </>
                )}
                <button className="btn danger" onClick={() => request('revoke')}>
                  {row.status === 'disabled' ? 'Retry removal' : 'Revoke key'}
                </button>
                {row.status === 'disabled' && (
                  <button className="btn secondary" onClick={() => request('forget')}>
                    Confirm manual removal
                  </button>
                )}
              </div>
            </>
          )}
        </fieldset>
      )}
      {busy && <p role="status">Working…</p>}
      {message && <p role="status">{message}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
