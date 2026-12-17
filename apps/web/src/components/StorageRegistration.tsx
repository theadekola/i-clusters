import { isActionCancelled } from '../action-cancellation';
import { useState } from 'react';
import { ConnectionSuccess } from './UI';
import { confirmedApi } from '../api';
const fields: Record<string, string[]> = {
  dir: ['path'],
  lvm: ['vgname'],
  lvmthin: ['vgname', 'thinpool'],
  nfs: ['server', 'export'],
  iscsi: ['portal', 'target'],
  rbd: ['pool'],
  cephfs: [],
};
const labels: Record<string, string> = {
  path: 'Absolute directory path',
  vgname: 'Existing volume group',
  thinpool: 'Existing thin pool',
  server: 'NFS server',
  export: 'NFS export path',
  portal: 'iSCSI portal',
  target: 'iSCSI target IQN',
  pool: 'Existing Ceph pool',
};
export default function StorageRegistration({
  backup = false,
  initialType = 'dir',
  onSaved,
  onBusy,
}: {
  backup?: boolean;
  initialType?: string;
  onSaved: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const [type, setType] = useState(Object.hasOwn(fields, initialType) ? initialType : 'dir'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [success, setSuccess] = useState(false);
  const submit = async (e: any) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    onBusy(true);
    setError('');
    try {
      const body = Object.fromEntries(new FormData(e.currentTarget));
      if (type === 'dir' && !String(body.path).startsWith('/')) throw Error('Enter an absolute directory path.');
      await confirmedApi('/proxmox/storage', {
        method: 'POST',
        body: JSON.stringify({ ...body, type, ...(backup ? { content: 'backup' } : {}) }),
      });
      setSuccess(true);
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
      onBusy(false);
    }
  };
  if (success)
    return (
      <ConnectionSuccess
        message={backup ? 'Backup destination configured successfully.' : 'Storage configured successfully.'}
        onDone={onSaved}
      />
    );
  return (
    <form className="form-grid" onSubmit={submit}>
      <label>
        Storage Type
        <select aria-label="Storage type" value={type} disabled={busy} onChange={e => setType(e.target.value)}>
          {Object.keys(fields)
            .filter(t => !backup || ['dir', 'nfs', 'cephfs'].includes(t))
            .map(t => (
              <option key={t}>{t}</option>
            ))}
        </select>
      </label>
      <label>
        Storage ID
        <input name="storage" pattern="[A-Za-z][A-Za-z0-9_-]*" required disabled={busy} />
      </label>
      {fields[type].map(key => (
        <label key={`${type}:${key}`}>
          {labels[key]}
          <input name={key} required disabled={busy} />
        </label>
      ))}
      <label>
        Restrict to nodes (optional)
        <input name="nodes" placeholder="node01,node02" disabled={busy} />
      </label>
      <p className="muted">
        Registers existing storage in Proxmox. Storage resources must already exist.
        {backup ? ' Content is restricted to backups.' : ''}
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button className="btn primary" aria-busy={busy} disabled={busy}>
        {busy ? 'Saving…' : backup ? 'Add Destination' : 'Add Storage'}
      </button>
    </form>
  );
}
