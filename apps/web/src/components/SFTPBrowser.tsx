import RefreshButton from './RefreshButton';
import ReportLoading from './ReportLoading';
import Pagination from './Pagination';
import { useSSHSession } from '../ssh-session';
import { collectSFTPDownload, uploadSFTPFiles, saveSFTPDownload } from '../ssh-transfer';
import { useEffect, useRef, useState } from 'react';
import {
  Folder,
  File,
  Upload,
  Download,
  Plus,
  Pencil,
  Trash2,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  RefreshCw,
} from 'lucide-react';
import { api } from '../api';
import { Modal } from './UI';
const join = (base: string, name: string) => (base === '/' ? '' : base) + '/' + name;
const parent = (p: string) => p.slice(0, p.lastIndexOf('/')) || '/';
const permissions = (mode: number) =>
  ((mode & 0o170000) === 0o040000 ? 'd' : '-') +
  [256, 128, 64, 32, 16, 8, 4, 2, 1].map((bit, i) => (mode & bit ? 'rwx'[i % 3] : '-')).join('');
export default function SFTPBrowser({
  sessionId,
  name,
  active,
  onDisconnect,
}: {
  sessionId: string;
  name: string;
  active: boolean;
  onDisconnect: (message?: string) => void;
}) {
  const [directory, setDirectory] = useState('/'),
    [path, setPath] = useState('/'),
    [entries, setEntries] = useState<any[]>([]),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [history, setHistory] = useState(['/']),
    [index, setIndex] = useState(0),
    [selected, setSelected] = useState<string[]>([]),
    [page, setPage] = useState(0),
    [size, setSize] = useState(50),
    [dialog, setDialog] = useState<any>(null),
    [settings, setSettings] = useState(false),
    [retryFiles, setRetryFiles] = useState<File[]>([]),
    [retryDirectory, setRetryDirectory] = useState('/'),
    [dialogError, setDialogError] = useState('');
  const upload = useRef<HTMLInputElement>(null),
    generation = useRef(0);
  const [transferStatus, setTransferStatus] = useState('');
  const progress = (path: string, bytes: number, total: number) =>
    setTransferStatus(`${path} · ${bytes.toLocaleString()} / ${total.toLocaleString()} bytes`);
  const operation = (body: any) => api(`/ssh/sftp/${sessionId}`, { method: 'POST', body: JSON.stringify(body) });
  const load = async (p: string) => {
    const version = ++generation.current;
    setBusy(true);
    setError('');
    try {
      const r = await operation({ action: 'list', path: p });
      if (version !== generation.current) return;
      setDirectory(r.path);
      setPath(r.path);
      setEntries(r.entries);
      setSelected([]);
      setPage(0);
      return r.path;
    } catch (e: any) {
      if (version === generation.current) setError(e.message);
    } finally {
      if (version === generation.current) setBusy(false);
    }
  };
  useSSHSession(sessionId);
  useEffect(() => setDialogError(''), [dialog?.action]);
  useEffect(() => {
    load('/');
    return () => {
      generation.current++;
    };
  }, [sessionId]);
  const disconnect = useRef(onDisconnect);
  disconnect.current = onDisconnect;
  useEffect(() => {
    const controller = new AbortController();
    const timer = setInterval(() => {
      api(`/ssh/sftp/${sessionId}`, {
        method: 'POST',
        body: JSON.stringify({ action: 'keepalive' }),
        signal: controller.signal,
      }).catch(error => {
        if (!controller.signal.aborted && error.status === 404) disconnect.current(error.message);
      });
    }, 20000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [sessionId]);
  const navigate = async (p: string) => {
    if (busy) return;
    const loaded = await load(p);
    if (loaded !== undefined) {
      setHistory(h => [...h.slice(0, index + 1), loaded]);
      setIndex(index + 1);
    }
  };
  const download = async (e: any) => {
    setBusy(true);
    setError('');
    try {
      const blob = await collectSFTPDownload(operation, join(directory, e.name), progress);
      await saveSFTPDownload(blob, e.name);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const uploadFiles = async (files: FileList | File[] | null, replace = false, destination = directory) => {
    if (!files) return;
    setBusy(true);
    setError('');
    try {
      await uploadSFTPFiles(Array.from(files), destination, replace, operation, progress);
      setRetryFiles([]);
      await load(directory);
    } catch (e: any) {
      setError(e.message + ' Only failed and unfinished uploads will be retried. Replacement needs confirmation.');
      setRetryFiles(e.remainingFiles || []);
      setRetryDirectory(destination);
    } finally {
      setBusy(false);
      if (upload.current) upload.current.value = '';
    }
  };
  const currentPage = Math.min(page, Math.max(0, Math.ceil(entries.length / size) - 1)),
    visible = entries.slice(currentPage * size, (currentPage + 1) * size);
  return (
    <div className="sftp-browser">
      <div className="sftp-heading">
        <div>
          <b>{name}</b>
          <small className="muted">SFTP · Remote filesystem · Browser downloads up to 32 MiB</small>
        </div>
        <button className="btn secondary" onClick={() => onDisconnect()}>
          Disconnect
        </button>
      </div>
      {transferStatus && <small role="status">{transferStatus}</small>}
      <div className="sftp-section-tabs">
        <button className={!settings ? 'active' : ''} onClick={() => setSettings(false)}>
          SFTP Files
        </button>
        <button className={settings ? 'active' : ''} onClick={() => setSettings(true)}>
          Connection Info
        </button>
      </div>
      {settings ? (
        <p>
          Connected to {name}. An open SFTP session lasts up to 24 hours. Transfers use the permissions of the
          authenticated SSH account.
        </p>
      ) : (
        <>
          <div className="sftp-toolbar">
            <div className="header-actions">
              <button
                className="icon-btn"
                aria-label="Back"
                aria-busy={!!busy}
                disabled={busy || index === 0}
                onClick={async () => {
                  if ((await load(history[index - 1])) !== undefined) setIndex(index - 1);
                }}
              >
                <ArrowLeft size={16} />
              </button>
              <button
                className="icon-btn"
                aria-label="Forward"
                aria-busy={!!busy}
                disabled={busy || index >= history.length - 1}
                onClick={async () => {
                  if ((await load(history[index + 1])) !== undefined) setIndex(index + 1);
                }}
              >
                <ArrowRight size={16} />
              </button>
              <button
                className="icon-btn"
                aria-label="Parent folder"
                aria-busy={!!busy}
                disabled={busy || directory === '/'}
                onClick={() => navigate(parent(directory))}
              >
                <ArrowUp size={16} />
              </button>
            </div>
            <form
              onSubmit={e => {
                e.preventDefault();
                navigate(path);
              }}
            >
              <input aria-label="Remote directory" value={path} onChange={e => setPath(e.target.value)} />
            </form>
            <div className="action-row">
              <RefreshButton
                className="icon-btn"
                aria-label="Refresh files"
                aria-busy={busy}
                disabled={busy || !active}
                onClick={() => load(directory)}
              >
                <RefreshCw size={16} />
              </RefreshButton>
              <input ref={upload} hidden type="file" multiple onChange={e => uploadFiles(e.target.files)} />
              <button className="btn primary" aria-busy={busy} disabled={busy} onClick={() => upload.current?.click()}>
                <Upload size={15} /> Upload
              </button>
              <button
                className="btn secondary"
                aria-busy={busy}
                disabled={busy}
                onClick={() => setDialog({ action: 'mkdir', title: 'New Folder' })}
              >
                <Plus size={15} /> New Folder
              </button>
              <button
                className="btn secondary"
                aria-busy={busy}
                disabled={busy}
                onClick={() => setDialog({ action: 'write', title: 'New File' })}
              >
                <Plus size={15} /> New File
              </button>
              <button
                className="btn danger"
                aria-label="Delete selected items"
                aria-busy={!!busy}
                disabled={busy || !selected.length}
                onClick={() => setDialog({ action: 'delete', names: selected, title: 'Delete selected items' })}
                data-icon-control
              >
                <Trash2 size={15} />
              </button>
            </div>
          </div>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {retryFiles.length > 0 && (
            <button
              className="btn secondary"
              aria-busy={busy}
              disabled={busy}
              onClick={() =>
                setDialog({
                  action: 'replace-upload',
                  names: retryFiles.map(f => f.name),
                  title: 'Replace uploaded files?',
                })
              }
            >
              Retry and replace conflicting or partial files
            </button>
          )}
          <div className="sftp-table-wrap">
            <table className="sftp-table">
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label="Select visible files"
                      checked={visible.length > 0 && visible.every(e => selected.includes(e.name))}
                      onChange={e => setSelected(e.target.checked ? visible.map(e => e.name) : [])}
                    />
                  </th>
                  <th>Name</th>
                  <th>Size</th>
                  <th>Type</th>
                  <th>Modified</th>
                  <th>Permissions</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {directory !== '/' && (
                  <tr>
                    <td />
                    <td>
                      <button
                        className="sftp-entry"
                        aria-busy={busy}
                        disabled={busy}
                        onClick={() => navigate(parent(directory))}
                      >
                        <Folder size={21} /> ..
                      </button>
                    </td>
                    <td colSpan={5} />
                  </tr>
                )}
                {visible.map(e => (
                  <tr key={e.name}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Select ${e.name}`}
                        checked={selected.includes(e.name)}
                        onChange={event =>
                          setSelected(s => (event.target.checked ? [...s, e.name] : s.filter(n => n !== e.name)))
                        }
                      />
                    </td>
                    <td>
                      <button
                        className="sftp-entry"
                        aria-busy={!!busy}
                        disabled={busy || !e.directory}
                        onClick={() => navigate(join(directory, e.name))}
                      >
                        {e.directory ? <Folder size={21} /> : <File size={19} />}
                        <span>{e.name}</span>
                      </button>
                    </td>
                    <td>{e.directory ? '—' : e.size < 1024 ? e.size + ' B' : (e.size / 1024).toFixed(1) + ' KB'}</td>
                    <td>{e.directory ? 'Folder' : e.link ? 'Link' : 'File'}</td>
                    <td>{new Date(e.modified * 1000).toLocaleString()}</td>
                    <td>
                      <code>{permissions(e.mode)}</code>
                    </td>
                    <td>
                      <div className="header-actions">
                        <button
                          className="icon-btn"
                          aria-label={`Download ${e.name}`}
                          aria-busy={!!busy}
                          disabled={busy || e.directory || e.link}
                          onClick={() => download(e)}
                        >
                          <Download size={15} />
                        </button>
                        <button
                          className="icon-btn"
                          aria-label={`Rename ${e.name}`}
                          aria-busy={busy}
                          disabled={busy}
                          onClick={() => setDialog({ action: 'rename', name: e.name, title: 'Rename item' })}
                        >
                          <Pencil size={15} />
                        </button>
                        <button
                          className="icon-btn"
                          aria-label={`Delete ${e.name}`}
                          aria-busy={busy}
                          disabled={busy}
                          onClick={() => setDialog({ action: 'delete', names: [e.name], title: 'Delete item' })}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!entries.length && <p className="muted">{busy ? <ReportLoading /> : 'This directory is empty.'}</p>}
          </div>
          <Pagination
            className="sftp-footer"
            label="Files"
            total={entries.length}
            page={currentPage}
            pageSize={size}
            onPageChange={setPage}
            onPageSizeChange={setSize}
            previousLabel="Previous page"
            nextLabel="Next page"
            disabled={busy}
          />
        </>
      )}
      <Modal
        open={!!dialog}
        title={dialog?.title || ''}
        onClose={() => {
          if (!busy) setDialog(null);
        }}
      >
        {dialog && (
          <form
            onSubmit={async event => {
              event.preventDefault();
              const data = new FormData(event.currentTarget),
                filename = String(data.get('name') || '');
              if (
                !['delete', 'replace-upload'].includes(dialog.action) &&
                (!filename || filename === '.' || filename === '..' || filename.includes('/'))
              ) {
                setDialogError('Enter a filename without a slash');
                return;
              }
              setDialogError('');
              setBusy(true);
              try {
                if (dialog.action === 'replace-upload') {
                  setDialog(null);
                  await uploadFiles(retryFiles, true, retryDirectory);
                  return;
                }
                if (dialog.action === 'delete') {
                  const failed: string[] = [],
                    outcomes: string[] = [];
                  for (const name of dialog.names) {
                    try {
                      await operation({ action: 'delete', path: join(directory, name) });
                      outcomes.push(name + ' · deleted');
                    } catch (e: any) {
                      failed.push(name);
                      outcomes.push(name + ' · ' + e.message);
                    }
                  }
                  await load(directory);
                  setTransferStatus(outcomes.join(' · '));
                  if (failed.length) {
                    setSelected(failed);
                    setDialog({ ...dialog, names: failed });
                    setDialogError(outcomes.join(' · '));
                    return;
                  }
                  setDialog(null);
                  return;
                } else
                  await operation({
                    action: dialog.action,
                    path: join(directory, dialog.name || filename),
                    destination: join(directory, filename),
                    data: '',
                    offset: 0,
                  });
                setDialog(null);
                await load(directory);
              } catch (e: any) {
                setDialogError(e.message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {dialog.action === 'replace-upload' ? (
              <p>
                Replace unfinished uploads in {retryDirectory}: {dialog.names.join(', ')}? Existing file contents will
                be overwritten.
              </p>
            ) : dialog.action === 'delete' ? (
              <p>Delete {dialog.names.join(', ')}? Directories must be empty.</p>
            ) : (
              <label>
                Name
                <input name="name" required defaultValue={dialog.name || ''} />
              </label>
            )}
            {dialogError && (
              <p role="alert" className="error">
                {dialogError}
              </p>
            )}
            <button className="btn primary" aria-busy={busy} disabled={busy}>
              {busy
                ? 'Working…'
                : dialog.action === 'replace-upload'
                  ? 'Replace and Retry'
                  : dialog.action === 'delete'
                    ? 'Delete'
                    : 'Save'}
            </button>
          </form>
        )}
      </Modal>
    </div>
  );
}
