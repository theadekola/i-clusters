import { isActionCancelled } from '../action-cancellation';
import RefreshButton from './RefreshButton';
import './operations.css';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi } from '../hooks';
import { api, confirmedApi } from '../api';
import { Card } from './UI';
export default function RecoveryTests() {
  const live = useApi<any>('/recovery-tests', null, 15000),
    archives = useApi<any>('/restore', null),
    [archiveId, setArchive] = useState(''),
    [vmid, setVmid] = useState(''),
    [node, setNode] = useState(''),
    [storage, setStorage] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [details, setDetails] = useState<any>(null),
    [files, setFiles] = useState(false),
    [services, setServices] = useState(false),
    [notes, setNotes] = useState('');
  const points = (archives.data?.points || []).filter((p: any) => ['qemu', 'lxc'].includes(p.type));
  const run = async (path: string, body: any) => {
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await confirmedApi(path, { method: 'POST', body: JSON.stringify(body) });
      setMessage(result.result?.message || 'Task accepted. Refresh status before continuing.');
      setDetails(null);
      setFiles(false);
      setServices(false);
      setNotes('');
      await live.refresh();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const inspect = async (id: string) => {
    setBusy(true);
    setError('');
    try {
      setDetails(await api('/recovery-tests/' + encodeURIComponent(id)));
      setFiles(false);
      setServices(false);
      setNotes('');
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="operational-panel">
      <h2>Guided Recovery Tests</h2>
      <RefreshButton
        indicator
        className="btn secondary"
        aria-busy={busy || live.loading || archives.loading}
        disabled={busy || live.loading || archives.loading}
        onClick={() => Promise.all([live.refresh(), archives.refresh()])}
      >
        Refresh Recovery Tests
      </RefreshButton>
      <p>
        Restore a VM or container archive to a new, unused VM ID without starting it. Then remove network connections,
        passthrough devices and host scripts before a separately approved boot. Verify files and services using the
        Proxmox console. Original guests and backup archives are preserved.
      </p>
      <p>
        Restore needs spare storage and memory. Container drills require an unprivileged guest, managed root storage and
        no custom LXC settings. Do not reconnect the test guest to production networks.
      </p>
      {(live.error || archives.error || error) && (
        <p role="alert" className="error">
          {error || live.error || archives.error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      <label>
        Guest archive
        <select
          aria-label="Recovery test archive"
          value={archiveId}
          disabled={busy}
          onChange={e => {
            setArchive(e.target.value);
            setNode(points.find((p: any) => p.id === e.target.value)?.node || '');
          }}
        >
          <option value="">Select an archive</option>
          {points.map((p: any) => (
            <option value={p.id} key={p.id}>
              {p.node} · {p.volid}
            </option>
          ))}
        </select>
      </label>
      <label>
        Unused test VM ID
        <input
          aria-label="Recovery test VM ID"
          type="number"
          min="100"
          value={vmid}
          disabled={busy}
          onChange={e => setVmid(e.target.value)}
        />
      </label>
      <label>
        Destination node
        <input
          aria-label="Recovery destination node"
          value={node}
          disabled={busy}
          onChange={e => setNode(e.target.value)}
        />
      </label>
      <label>
        Destination storage
        <input
          aria-label="Recovery destination storage"
          value={storage}
          disabled={busy}
          onChange={e => setStorage(e.target.value)}
        />
      </label>
      <button
        className="btn primary"
        aria-busy={!!busy}
        disabled={busy || !archiveId || !vmid || !node || !storage}
        onClick={() => run('/recovery-tests', { archiveId, vmid: Number(vmid), node, storage })}
      >
        Restore Stopped Test VM
      </button>
      <h3>Recovery test history</h3>
      {(live.data?.tests || []).map((r: any) => (
        <div key={r.id} style={{ marginBlock: 20 }}>
          <h3>
            {r.node} · {r.type === 'lxc' ? 'CT' : 'VM'} {r.vmid}
          </h3>
          <p>
            {r.status} · Data verification: {r.dataVerified ? 'User confirmed' : 'Not verified'}
          </p>
          {r.error && <p>{r.error}</p>}
          <div className="action-row">
            {['restoring', 'isolating'].includes(r.status) && (
              <button
                className="btn secondary"
                aria-busy={busy}
                disabled={busy}
                onClick={() => run(`/recovery-tests/${r.id}/isolate`, {})}
              >
                Check Restore & Isolate
              </button>
            )}
            {r.status === 'isolated' && (
              <button
                className="btn secondary"
                aria-busy={busy}
                disabled={busy}
                onClick={() => run(`/recovery-tests/${r.id}/boot`, {})}
              >
                Boot Isolated Test VM
              </button>
            )}
            {['isolated', 'boot-requested', 'verified'].includes(r.status) && (
              <button className="btn secondary" aria-busy={busy} disabled={busy} onClick={() => inspect(r.id)}>
                View Verification
              </button>
            )}
            <Link className="btn ghost" to="/proxmox?tab=Tasks%20%26%20Logs">
              Provider Tasks
            </Link>
          </div>
        </div>
      ))}
      {details && (
        <section aria-label="Recovery verification">
          <button className="btn ghost" onClick={() => setDetails(null)}>
            Close
          </button>
          <h3>VM {details.test.vmid} verification</h3>
          <p>
            Guest: {details.guestStatus} · Isolation: {details.isolated ? 'Verified' : 'Changed or unavailable'}
          </p>
          <p>{details.note}</p>
          {details.test.status === 'boot-requested' && (
            <>
              <label>
                <input type="checkbox" checked={files} onChange={e => setFiles(e.target.checked)} /> I inspected
                important files and data in the guest console.
              </label>
              <label>
                <input type="checkbox" checked={services} onChange={e => setServices(e.target.checked)} /> I checked the
                required application and database services.
              </label>
              <label>
                Verification evidence
                <textarea
                  aria-label="Recovery verification notes"
                  value={notes}
                  maxLength={2000}
                  onChange={e => setNotes(e.target.value)}
                  placeholder="Record checks and results without passwords or private data."
                />
              </label>
              <button
                className="btn primary"
                aria-busy={!!busy}
                disabled={
                  busy ||
                  !files ||
                  !services ||
                  notes.trim().length < 10 ||
                  !details.isolated ||
                  details.guestStatus !== 'running'
                }
                onClick={() => run(`/recovery-tests/${details.test.id}/verify`, { files, services, notes })}
              >
                Record Verified Recovery
              </button>
            </>
          )}
          <p>
            Retain the evidence, then stop and remove the test VM explicitly through Proxmox. This page never deletes a
            guest automatically.
          </p>
        </section>
      )}
    </Card>
  );
}
