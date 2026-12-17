import { isActionCancelled } from '../action-cancellation';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import RefreshButton from './RefreshButton';
import { ArrowLeft, Upload, RefreshCw } from 'lucide-react';
import { api, confirmedApi } from '../api';
import { Card, Modal } from './UI';
const size = (n: any) =>
  typeof n === 'number'
    ? (n / 1024 ** 3).toLocaleString(undefined, { maximumFractionDigits: 2 }) + ' GiB'
    : 'Not reported';
export default function StorageContents({
  storage,
  admin,
  onBack,
}: {
  storage: any;
  admin: boolean;
  onBack: () => void;
}) {
  const [nodes, setNodes] = useState<string[]>([]),
    [node, setNode] = useState(''),
    [data, setData] = useState<any>(null),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(true),
    [importing, setImporting] = useState(false),
    [busy, setBusy] = useState(false),
    [content, setContent] = useState(''),
    [file, setFile] = useState<File | null>(null),
    [message, setMessage] = useState('');
  const alive = useRef(true),
    pending = useRef(false),
    operationAbort = useRef<AbortController | null>(null),
    readVersion = useRef(0);
  useEffect(() => {
    alive.current = true;
    const abort = new AbortController();
    operationAbort.current = abort;
    void api('/proxmox/storage', { signal: abort.signal })
      .then(inventory => {
        if (abort.signal.aborted) return;
        const found = [
          ...new Set<string>(
            (inventory.resources || []).filter((p: any) => p.name === storage.id).map((p: any) => p.node),
          ),
        ];
        const list = found.length ? found : storage.nodes || [];
        setNodes(list);
        setNode(list[0] || '');
        if (!list.length) {
          setError('No assigned nodes could be discovered for this storage.');
          setLoading(false);
        }
      })
      .catch(e => {
        if (!abort.signal.aborted) {
          setError(e.message);
          setLoading(false);
        }
      });
    return () => {
      alive.current = false;
      abort.abort();
    };
  }, [storage.id]);
  const load = async (signal?: AbortSignal) => {
    if (!node) return;
    const version = ++readVersion.current;
    setLoading(true);
    setError('');
    setData(null);
    try {
      const result = await api(`/proxmox/storage-files/${encodeURIComponent(node)}/${encodeURIComponent(storage.id)}`, {
        signal,
      });
      if (!Array.isArray(result?.files))
        throw Error('Storage contents returned an incomplete response. Refresh to retry.');
      if (alive.current && !signal?.aborted && version === readVersion.current) {
        setData(result);
        setContent(result.uploadTypes?.[0] || '');
      }
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      if (alive.current && !signal?.aborted && version === readVersion.current) setError(e.message);
    } finally {
      if (alive.current && !signal?.aborted && version === readVersion.current) setLoading(false);
    }
  };
  useEffect(() => {
    const abort = new AbortController();
    setMessage('');
    void load(abort.signal);
    return () => abort.abort();
  }, [node, storage.id]);
  const upload = async (event: any) => {
    event.preventDefault();
    if (!file || !content || !data || pending.current || !alive.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const prepared: any = await confirmedApi(
        '/proxmox/storage-file-upload',
        {
          method: 'POST',
          signal: operationAbort.current?.signal,
          body: JSON.stringify({
            node,
            id: storage.id,
            content,
            filename: file.name,
            size: file.size,
            connectionScope: data.connectionScope,
          }),
        },
        {
          title: 'Import storage file',
          description: `Import ${file.name} into ${storage.id} on ${node}. A unique destination filename is used to preserve existing files.`,
        },
      );
      if (!alive.current) return;
      const response: any = await api('/proxmox/storage-file-upload/' + prepared.result.uploadId, {
        method: 'PUT',
        signal: operationAbort.current?.signal,
        headers: { 'Content-Type': 'application/octet-stream' },
        body: file,
      });
      if (alive.current) {
        setImporting(false);
        setFile(null);
        await load();
        setMessage(
          response.result?.task
            ? 'File import accepted. Check Proxmox task history, then refresh the contents.'
            : 'File imported as ' + response.result.filename + '. Contents refreshed.',
        );
      }
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      if (alive.current) setError(e.message);
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  };
  return (
    <section className="storage-contents storage-overview">
      <div className="page-header">
        <div>
          <h1>{storage.id} · Storage Contents</h1>
          <p className="muted">Files and volumes reported by Proxmox on the selected node.</p>
        </div>
        <div className="header-actions">
          <button className="btn secondary" disabled={busy} onClick={onBack}>
            <ArrowLeft size={16} />
            Back to Configuration
          </button>
          <RefreshButton className="btn secondary" disabled={busy || loading || !node} onClick={() => load()}>
            <RefreshCw size={16} />
            Refresh
          </RefreshButton>
          {admin && !!data?.uploadTypes?.length && (
            <button
              className="btn primary"
              disabled={busy || loading}
              onClick={() => {
                setError('');
                setImporting(true);
              }}
            >
              <Upload size={16} />
              Import File
            </button>
          )}
        </div>
      </div>
      <label>
        Node
        <select aria-label="Storage contents node" value={node} disabled={busy} onChange={e => setNode(e.target.value)}>
          {nodes.map(n => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {storage.content?.includes('backup') && (
        <Link className="btn secondary" to={'/backups?tab=Restore%20Points&storage=' + encodeURIComponent(storage.id)}>
          Open Backup Datasets
        </Link>
      )}
      <Card>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>File / Volume</th>
                <th>Type</th>
                <th>Size</th>
                <th>VM / CT</th>
              </tr>
            </thead>
            <tbody>
              {(data?.files || []).map((r: any) => (
                <tr key={r.volid}>
                  <td>{r.volid}</td>
                  <td>{r.content}</td>
                  <td>{size(r.size)}</td>
                  <td>{r.vmid ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {loading ? (
          <p role="status">Loading storage contents…</p>
        ) : data && !data.files.length ? (
          <p>This storage contains no reported files or volumes.</p>
        ) : null}
      </Card>
      <Modal
        open={importing}
        closeDisabled={busy}
        title="Import File"
        onClose={() => {
          if (!busy) setImporting(false);
        }}
      >
        <form className="form-grid" onSubmit={upload}>
          <label>
            File type
            <select
              aria-label="Import content type"
              value={content}
              disabled={busy}
              onChange={e => setContent(e.target.value)}
            >
              {(data?.uploadTypes || []).map((t: string) => (
                <option value={t} key={t}>
                  {t === 'iso' ? 'ISO image' : t === 'vztmpl' ? 'Container template' : 'Disk image / appliance file'}
                </option>
              ))}
            </select>
          </label>
          <label>
            File
            <input
              aria-label="File to import"
              type="file"
              required
              disabled={busy}
              accept={
                content === 'iso'
                  ? '.iso'
                  : content === 'vztmpl'
                    ? '.tar.gz,.tar.xz,.tar.zst'
                    : '.qcow2,.raw,.vmdk,.ova'
              }
              onChange={e => setFile(e.target.files?.[0] || null)}
            />
          </label>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <div className="modal-actions">
            <button className="btn primary" type="submit" disabled={busy || !file}>
              {busy ? 'Importing…' : 'Import File'}
            </button>
          </div>
        </form>
      </Modal>
    </section>
  );
}
