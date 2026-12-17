import { isActionCancelled } from '../action-cancellation';
import { useEffect, useId, useRef, useState } from 'react';
import { api, confirmedApi } from '../api';
const labels: Record<string, string> = {
  iso: 'ISO images',
  backup: 'Backups',
  import: 'Files / disk-image imports',
  vztmpl: 'Container templates',
  images: 'VM disks',
  rootdir: 'Container volumes',
  snippets: 'Configuration snippets',
};
const shortLabels: Record<string, string> = {
  iso: 'ISO images',
  backup: 'Backups',
  import: 'Disk imports',
  vztmpl: 'Template',
  images: 'VM disks',
  rootdir: 'CT volumes',
  snippets: 'Snippets',
};
export default function DiskConfiguration({
  onSaved,
  onBusy,
}: {
  onSaved: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const [options, setOptions] = useState<any>(null),
    [selection, setSelection] = useState(''),
    [model, setModel] = useState<any>(null),
    [node, setNode] = useState(''),
    [mounts, setMounts] = useState<any[]>([]),
    [mount, setMount] = useState(''),
    [id, setId] = useState(''),
    [uses, setUses] = useState<string[]>([]),
    [nodes, setNodes] = useState<string[]>([]),
    [enabled, setEnabled] = useState(true),
    [shared, setShared] = useState<boolean | null>(null),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState('');
  const nodesId = useId();
  const alive = useRef(true),
    pending = useRef(false),
    operationAbort = useRef<AbortController | null>(null);
  useEffect(() => {
    alive.current = true;
    const abort = new AbortController();
    operationAbort.current = abort;
    void api('/proxmox/storage-options', { signal: abort.signal })
      .then(data => {
        if (!abort.signal.aborted) {
          setOptions(data);
          setNode(data.nodes?.[0]?.node || '');
        }
      })
      .catch(e => {
        if (!abort.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => {
      alive.current = false;
      abort.abort();
    };
  }, []);
  useEffect(() => {
    setModel(null);
    setMount('');
    setError('');
    if (!selection) return;
    const abort = new AbortController();
    if (selection === 'mount') {
      setUses(['iso', 'vztmpl', 'import']);
      setNodes([]);
      setId('');
      setLoading(false);
      return () => abort.abort();
    }
    setLoading(true);
    void api('/proxmox/storage-configure/' + encodeURIComponent(selection), { signal: abort.signal })
      .then(data => {
        if (!abort.signal.aborted) {
          setModel(data);
          setUses(data.content);
          setNodes(data.nodes);
          setEnabled(data.enabled);
          setShared(data.shared);
          setNode(data.nodes[0] || options.nodes?.[0]?.node || '');
        }
      })
      .catch(e => {
        if (!abort.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [selection]);
  useEffect(() => {
    setMounts([]);
    setMount('');
    if (selection !== 'mount' || !node) return;
    const abort = new AbortController();
    setLoading(true);
    void api('/proxmox/storage-mounts/' + encodeURIComponent(node), { signal: abort.signal })
      .then(data => {
        if (!abort.signal.aborted) setMounts(data);
      })
      .catch(e => {
        if (!abort.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [selection, node]);
  const allowed = selection === 'mount' ? Object.keys(labels) : model?.allowedContent || [];
  const submit = async (event: any) => {
    event.preventDefault();
    if (pending.current || !alive.current || loading || !selection || !uses.length || (selection !== 'mount' && !model))
      return;
    pending.current = true;
    setBusy(true);
    onBusy(true);
    setError('');
    try {
      await confirmedApi(
        '/proxmox/storage-configure',
        {
          method: 'POST',
          signal: operationAbort.current?.signal,
          body: JSON.stringify(
            selection === 'mount'
              ? { mode: 'mount', node, mount, id, content: uses, connectionScope: options.connectionScope }
              : {
                  mode: 'existing',
                  node,
                  id: model.id,
                  content: uses,
                  nodes,
                  enabled,
                  shared,
                  revision: model.revision,
                  connectionScope: model.connectionScope,
                },
          ),
        },
        {
          title: 'Configure disk storage',
          description: 'Apply the selected storage uses and node assignments. Existing storage contents are preserved.',
        },
      );
      if (alive.current) onSaved();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      if (alive.current) setError(e.message);
    } finally {
      pending.current = false;
      onBusy(false);
      if (alive.current) setBusy(false);
    }
  };
  return (
    <form className="form-grid disk-configuration" onSubmit={submit}>
      <label>
        Disk / storage
        <select
          aria-label="Disk / storage"
          value={selection}
          disabled={busy || !options}
          required
          onChange={e => setSelection(e.target.value)}
        >
          <option value="">Select a disk or storage</option>
          {options?.resources?.map((r: any) => (
            <option value={r.id} key={r.id}>
              {r.id} · {r.type}
              {r.path ? ' · ' + r.path : ''}
            </option>
          ))}
          <option value="mount">Register a detected mounted disk…</option>
        </select>
      </label>
      {selection && (
        <label>
          Node
          <select aria-label="Disk node" value={node} disabled={busy} required onChange={e => setNode(e.target.value)}>
            {options?.nodes?.map((n: any) => (
              <option key={n.node}>{n.node}</option>
            ))}
          </select>
        </label>
      )}
      {selection === 'mount' && (
        <>
          <label>
            Mounted disk
            <select
              aria-label="Mounted disk"
              value={mount}
              disabled={busy || loading}
              required
              onChange={e => setMount(e.target.value)}
            >
              <option value="">Select a detected mount</option>
              {mounts.map(m => (
                <option value={m.path} key={m.path}>
                  {m.device || m.path} · {m.path}
                </option>
              ))}
            </select>
          </label>
          <label>
            Storage ID
            <input
              value={id}
              required
              pattern="[A-Za-z][A-Za-z0-9_-]*"
              disabled={busy}
              onChange={e => setId(e.target.value)}
            />
          </label>
          {!loading && !mounts.length && (
            <p>No mounted disks were detected on this node. Existing registered storage can be selected above.</p>
          )}
        </>
      )}
      {model && (
        <>
          <div className="disk-storage-summary">
            <p>
              Storage backend: <strong>{model.type}</strong>
              {model.path ? ' · ' + model.path : ''}
            </p>
            <label className="checkbox-option">
              <input type="checkbox" checked={enabled} disabled={busy} onChange={e => setEnabled(e.target.checked)} />
              <span>Enabled</span>
            </label>
          </div>
          <div className="disk-node-assignment">
            <label htmlFor={nodesId}>Assigned nodes</label>
            <div className="disk-node-controls">
              <select
                id={nodesId}
                aria-label="Assigned nodes"
                multiple
                value={nodes}
                disabled={busy || !nodes.length}
                onChange={e => setNodes(Array.from(e.target.selectedOptions, o => o.value))}
              >
                {options.nodes.map((n: any) => (
                  <option key={n.node}>{n.node}</option>
                ))}
              </select>
              <label className="checkbox-option">
                <input
                  type="checkbox"
                  aria-label="All nodes"
                  checked={!nodes.length}
                  disabled={busy}
                  onChange={e => setNodes(e.target.checked ? [] : [node])}
                />
                <span>All nodes</span>
              </label>
            </div>
            <small>Clear All nodes to select individual nodes.</small>
          </div>
          <label className="form-wide">
            Shared storage across nodes
            <select
              aria-label="Shared storage"
              disabled={busy}
              value={shared === null ? 'default' : shared ? 'yes' : 'no'}
              onChange={e => setShared(e.target.value === 'default' ? null : e.target.value === 'yes')}
            >
              {model.shared === null && <option value="default">Keep provider default</option>}
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
            <small>Shared means every assigned node accesses the same backing storage.</small>
          </label>
        </>
      )}
      {!!selection && !loading && (
        <fieldset className="disk-use-fieldset">
          <legend>Disk uses</legend>
          <div className="disk-use-options">
            {allowed.map((use: string) => (
              <label className="checkbox-option" key={use}>
                <input
                  type="checkbox"
                  aria-label={labels[use] || use}
                  checked={uses.includes(use)}
                  disabled={busy}
                  onChange={e =>
                    setUses(current => (e.target.checked ? [...current, use] : current.filter(v => v !== use)))
                  }
                />
                <span>{shortLabels[use] || labels[use] || use}</span>
              </label>
            ))}
          </div>
          {!allowed.length && <p>This backend does not support configuration through this form.</p>}
        </fieldset>
      )}
      {loading && <p role="status">Loading detected storage…</p>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button
        className="btn primary"
        disabled={busy || loading || !selection || !uses.length || !allowed.length}
        type="submit"
      >
        {busy ? 'Configuring…' : 'Save Configuration'}
      </button>
    </form>
  );
}
