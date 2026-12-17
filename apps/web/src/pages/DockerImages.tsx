import { PageFilter } from '../components/WorkspaceSearch';
import { isActionCancelled } from '../action-cancellation';
import { imageReference } from '../docker-display';
import BrandIcon from '../components/BrandIcon';
import RefreshButton from '../components/RefreshButton';
import { cardValue } from '../components/ReportLoading';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import ReportLoading from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import { ServiceIcon } from '../components/BrandIcon';
import { useEffect, useState } from 'react';
import { Box, Layers, Database, Download, Trash2, Hammer, Search, Eye, RefreshCw, Tag, Play } from 'lucide-react';
import { api, confirmedApi } from '../api';
import { Card, Badge, Modal } from '../components/UI';
const bytes = (n: any) =>
  n == null
    ? 'Unknown'
    : `${(n / (n >= 1024 ** 3 ? 1024 ** 3 : 1024 ** 2)).toFixed(1)} ${n >= 1024 ** 3 ? 'GiB' : 'MiB'}`;
const created = (n: any) => (typeof n === 'number' && n > 0 ? new Date(n * 1000).toLocaleDateString() : 'Not reported');
export default function DockerImages({
  renderActions,
  navigation,
  hostSelector,
  data,
  enabled,
  admin,
  refresh,
}: {
  renderActions?: (actions: React.ReactNode) => React.ReactNode;
  navigation?: import('react').ReactNode;
  hostSelector?: import('react').ReactNode;
  data: any;
  enabled: boolean;
  admin: boolean;
  refresh: () => Promise<any>;
}) {
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const images = data?.images || [],
    containers = data?.containers || [];
  const users = (i: any) => containers.filter((c: any) => (c.imageId ? c.imageId === i.id : i.tags?.includes(c.image)));
  const [search, setSearch] = useState(''),
    [status, setStatus] = useState('all'),
    [page, setPage] = useState(0),
    [id, setId] = useState(''),
    [detail, setDetail] = useState<any>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [modal, setModal] = useState(''),
    [notice, setNotice] = useState('');
  const selected = id ? images.find((i: any) => i.id === id) : undefined;
  useEffect(() => {
    setDetail(null);
    setError('');
    if (modal !== 'Inspect Image' || !selected || !data?.host) return;
    const controller = new AbortController();
    let active = true;
    api(`/docker/image/${encodeURIComponent(selected.id)}`, { signal: controller.signal })
      .then(r => {
        if (active) setDetail(r);
      })
      .catch(e => {
        if (active && e.name !== 'AbortError') setError(e.message);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [selected?.id, modal, data?.host]);
  useEffect(() => {
    if (id && !selected && ['Inspect Image', 'Tag Image', 'Run Container'].includes(modal)) {
      setModal('');
      setId('');
      setDetail(null);
      setNotice('The selected image is no longer reported. Select another image.');
    }
  }, [id, selected, modal]);
  const inspect = (image: any) => {
    setId(image.id);
    setDetail(null);
    setError('');
    setModal('Inspect Image');
  };
  const filtered = images.filter(
    (i: any) =>
      `${i.name} ${(i.tags || []).join(' ')} ${i.id}`.toLowerCase().includes(search.toLowerCase()) &&
      (status === 'all' || (status === 'used' ? users(i).length > 0 : users(i).length === 0)),
  );
  const pages = Math.max(1, Math.ceil(filtered.length / rowsPerPage)),
    current = Math.min(page, pages - 1),
    used = images.filter((i: any) => users(i).length),
    total =
      data?.host && images.every((i: any) => typeof i.size === 'number' && Number.isFinite(i.size) && i.size >= 0)
        ? images.reduce((s: number, i: any) => s + i.size, 0)
        : null;
  const run = async (path: string, method = 'POST', body: any = {}) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await confirmedApi(path, { method, body: method === 'DELETE' ? undefined : JSON.stringify(body) });
      setNotice('Operation completed.');
      setModal('');
      await refresh();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: any) => {
    e.preventDefault();
    const b = Object.fromEntries(new FormData(e.currentTarget));
    if (!enabled || busy) return;
    if (['Tag Image', 'Run Container'].includes(modal) && !selected) {
      setError('Select an available image first.');
      return;
    }
    if (modal === 'Build Image') return run('/docker/image/build', 'POST', b);
    if (modal === 'Pull Image') return run('/docker/image/pull', 'POST', b);
    if (modal === 'Tag Image') return run(`/docker/image/${encodeURIComponent(selected.id)}/tag`, 'POST', b);
    return run('/docker/container', 'POST', { ...b, image: selected.id });
  };
  const headerActions = (
    <>
      <button
        className="btn primary"
        aria-busy={!!busy}
        disabled={!enabled || busy}
        onClick={() => setModal('Pull Image')}
      >
        <Download size={14} />
        Pull Image
      </button>
      <button
        className="btn secondary"
        aria-busy={!!busy}
        disabled={!enabled || !admin || busy}
        onClick={() => run('/docker/prune/images')}
      >
        <Trash2 size={14} />
        Clean Up
      </button>
      <button
        className="btn primary"
        aria-busy={!!busy}
        disabled={!enabled || busy}
        onClick={() => setModal('Build Image')}
      >
        <Hammer size={14} />
        Build Image
      </button>
    </>
  );
  return (
    <div className="docker-images">
      {renderActions ? (
        renderActions(headerActions)
      ) : (
        <div className="vm-toolbar docker-page-header">
          <div>
            <h2>
              <BrandIcon brand="docker" size={24} />
              Docker Images
            </h2>
            <small className="muted">Manage images on this Docker Engine.</small>
          </div>
          {hostSelector}
          <div className="header-actions">{headerActions}</div>
        </div>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}

      <div className="image-summary metric-grid">
        {[
          ['Total Images', data?.host ? images.length : 'Unknown', bytes(total) + ' listed size', Box],
          ['In Use', data?.host ? used.length : 'Unknown', 'Referenced by containers', Layers],
          ['Unused', data?.host ? images.length - used.length : 'Unknown', 'No container references', Database],
        ].map(([label, value, sub, Icon]: any) => (
          <Card className="image-stat" key={label}>
            <span className="image-stat-icon">
              <Icon size={24} />
            </span>
            <div>
              <small>{label}</small>
              <strong>{cardValue(value, { data })}</strong>
              <small className="muted">{sub}</small>
            </div>
          </Card>
        ))}
      </div>
      {navigation}
      <div className="image-workspace">
        <Card>
          <div className="vm-toolbar">
            <PageFilter
              apply={value => {
                setSearch(value);
                setPage(0);
              }}
            >
              <label className="image-search">
                <Search size={14} />
                <input
                  aria-label="Search images"
                  placeholder="Search name, tag or ID..."
                  value={search}
                  onChange={e => {
                    setSearch(e.target.value);
                    setPage(0);
                  }}
                />
              </label>
            </PageFilter>
            <select
              aria-label="Image usage"
              value={status}
              onChange={e => {
                setStatus(e.target.value);
                setPage(0);
              }}
            >
              <option value="all">All Images</option>
              <option value="used">In Use</option>
              <option value="unused">Unused</option>
            </select>
            {!renderActions && (
              <RefreshButton className="btn secondary small" onClick={refresh}>
                <RefreshCw size={14} />
                Refresh
              </RefreshButton>
            )}
          </div>
          <div
            className="table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Images table, scroll horizontally for all columns"
          >
            <table className="single-line-table">
              <thead>
                <tr>
                  {['Repository / Tag', 'Size', 'Created', 'Used By', 'Status', 'Actions'].map(v => (
                    <th key={v}>{v}</th>
                  ))}
                </tr>
              </thead>
              <SelectionBody>
                {filtered.slice(current * rowsPerPage, current * rowsPerPage + rowsPerPage).map((i: any) => (
                  <InspectableRow
                    onInspect={() => inspect(i)}
                    aria-label={`Inspect image ${i.name}`}
                    key={i.id}
                    className={selected?.id === i.id ? 'image-selected' : ''}
                  >
                    <td>
                      <span className="resource-identity image-name">
                        <ServiceIcon image={imageReference(i)} size={19} />
                        {imageReference(i)}
                      </span>
                    </td>
                    <td>{bytes(i.size)}</td>
                    <td>{created(i.created)}</td>
                    <td>{users(i).length} containers</td>
                    <td>
                      <Badge tone={users(i).length ? 'green' : 'gray'}>{users(i).length ? 'In Use' : 'Unused'}</Badge>
                    </td>
                    <td>
                      <button
                        className="btn secondary small"
                        aria-label={`Inspect ${imageReference(i)}`}
                        onClick={() => inspect(i)}
                      >
                        <Eye size={14} />
                        Inspect
                      </button>
                    </td>
                  </InspectableRow>
                ))}
              </SelectionBody>
            </table>
          </div>
          {!filtered.length && (
            <p className="muted">No matching images reported. Connect Docker Engine to load its image inventory.</p>
          )}
          <Pagination
            className="vm-pagination"
            label="Images"
            total={filtered.length}
            page={current}
            pageSize={rowsPerPage}
            onPageChange={setPage}
            onPageSizeChange={setRowsPerPage}
          />
        </Card>
      </div>
      <Modal open={!!modal} title={modal} onClose={() => !busy && setModal('')}>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {modal === 'Inspect Image' ? (
          <div className="image-inspection">
            {selected && (
              <>
                <h3>
                  <ServiceIcon image={imageReference(selected)} size={24} />
                  {imageReference(selected)}
                </h3>
                <Badge tone={users(selected).length ? 'green' : 'gray'}>
                  {users(selected).length ? 'In Use' : 'Unused'}
                </Badge>
                <dl className="task-details">
                  {Object.entries({
                    Size: bytes(selected.size),
                    Created: created(selected.created),
                    Architecture: detail?.Architecture,
                    OS: detail?.Os,
                  }).map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v || 'Not reported'}</dd>
                    </div>
                  ))}
                </dl>
                <h4>Container Usage</h4>
                {users(selected).map((c: any) => (
                  <p key={c.id}>
                    {c.name} <Badge tone={c.status === 'running' ? 'green' : 'gray'}>{c.status}</Badge>
                  </p>
                ))}
                {!users(selected).length && <p className="muted">No container references.</p>}
                <details>
                  <summary>Image layers ({detail?.RootFS?.Layers?.length ?? 0})</summary>
                  {detail?.RootFS?.Layers?.map((layer: string) => (
                    <p className="image-digest" key={layer}>
                      {layer}
                    </p>
                  ))}
                </details>
                {!detail && !error && (
                  <p role="status">
                    <ReportLoading />
                  </p>
                )}
                {detail && (
                  <details>
                    <summary>Technical details</summary>
                    <pre className="task-log">{JSON.stringify(detail, null, 2)}</pre>
                  </details>
                )}
                <div className="image-popup-actions">
                  <button
                    className="btn primary"
                    aria-busy={!!busy}
                    disabled={!enabled || busy}
                    onClick={() => setModal('Run Container')}
                  >
                    <Play size={14} />
                    Run Container
                  </button>
                  <button
                    className="btn secondary"
                    aria-busy={!!busy}
                    disabled={!enabled || busy || !selected.tags?.length}
                    onClick={() => run('/docker/image/pull', 'POST', { image: selected.tags[0] })}
                  >
                    <Download size={14} />
                    Pull
                  </button>
                  <button
                    className="btn secondary"
                    aria-busy={!!busy}
                    disabled={!enabled || busy}
                    onClick={() => setModal('Tag Image')}
                  >
                    <Tag size={14} />
                    Tag
                  </button>
                  <button
                    className="btn danger"
                    aria-busy={!!busy}
                    disabled={!enabled || !admin || busy}
                    onClick={() => run(`/docker/image/${encodeURIComponent(selected.id)}`, 'DELETE')}
                  >
                    <Trash2 size={14} />
                    Delete
                  </button>
                </div>
              </>
            )}
          </div>
        ) : (
          <form className="form-grid" onSubmit={submit}>
            {modal === 'Build Image' ? (
              <>
                <label>
                  Image tag
                  <input name="tag" required placeholder="my-app:latest" />
                </label>
                <label>
                  Dockerfile
                  <textarea name="dockerfile" translate="no" required rows={8} placeholder="FROM nginx:alpine" />
                </label>
                <p className="muted">
                  Build context contains only this Dockerfile. COPY and ADD of local files require an external build
                  context.
                </p>
              </>
            ) : modal === 'Pull Image' ? (
              <label>
                Image reference
                <input name="image" required placeholder="nginx:latest" />
              </label>
            ) : modal === 'Tag Image' ? (
              <>
                <label>
                  Repository
                  <input name="repository" required placeholder="my-app" />
                </label>
                <label>
                  Tag
                  <input name="tag" defaultValue="latest" required />
                </label>
              </>
            ) : (
              <>
                <p>Image: {selected ? imageReference(selected) : 'No image selected'}. Creates a stopped container.</p>
                <label>
                  Container name
                  <input name="name" required />
                </label>
                <label>
                  Port mappings
                  <input name="ports" placeholder="8080:80" />
                </label>
              </>
            )}
            <button
              className="btn primary"
              aria-busy={!!busy}
              disabled={!enabled || busy || (['Tag Image', 'Run Container'].includes(modal) && !selected)}
            >
              {busy ? 'Working...' : 'Submit'}
            </button>
          </form>
        )}
      </Modal>
    </div>
  );
}
