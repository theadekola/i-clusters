import { PageFilter } from '../components/WorkspaceSearch';
import { isActionCancelled } from '../action-cancellation';
import { volumeLabel } from '../docker-display';
import BrandIcon from '../components/BrandIcon';
import RefreshButton from '../components/RefreshButton';
import { cardValue } from '../components/ReportLoading';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import ReportLoading from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import { useEffect, useState } from 'react';
import { Database, HardDrive, Archive, Trash2, Eye, RefreshCw, Search } from 'lucide-react';
import { useApi } from '../hooks';
import { api, confirmedApi } from '../api';
import { Card, Badge, Modal } from '../components/UI';
const bytes = (n: any) =>
  n == null
    ? 'Unknown'
    : `${(n / (n >= 1024 ** 3 ? 1024 ** 3 : 1024 ** 2)).toFixed(1)} ${n >= 1024 ** 3 ? 'GiB' : 'MiB'}`;
export default function DockerVolumes({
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
  const usage = useApi<any>('/docker/volumes/usage', null),
    volumes = data?.volumes || [],
    containers = data?.containers || [];
  const [search, setSearch] = useState(''),
    [filter, setFilter] = useState('all'),
    [sort, setSort] = useState('name'),
    [page, setPage] = useState(0),
    [id, setId] = useState(''),
    [detail, setDetail] = useState<any>(null),
    [modal, setModal] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const refs = (v: any) =>
    containers.filter((c: any) => c.mounts?.some((m: any) => m.Type === 'volume' && m.Name === v.name));
  const measure = (v: any) => (!usage.error ? usage.data : null)?.volumes?.find((r: any) => r.name === v.name);
  const referenceCount = (v: any) => measure(v)?.references ?? (data?.host ? refs(v).length : null);
  const size = (v: any) => measure(v)?.size ?? null;
  const unused = volumes.filter((v: any) => referenceCount(v) === 0),
    known = volumes.filter((v: any) => size(v) != null),
    total =
      !usage.error && known.length === volumes.length && !!data?.host
        ? known.reduce((s: number, v: any) => s + size(v), 0)
        : null;
  const reclaimable =
    !usage.error && !!data?.host && usage.data && unused.every((v: any) => size(v) != null)
      ? unused.reduce((s: number, v: any) => s + size(v), 0)
      : null;
  const filtered = volumes
    .filter(
      (v: any) =>
        `${v.name} ${v.mountpoint} ${refs(v)
          .map((c: any) => c.name)
          .join(' ')}`
          .toLowerCase()
          .includes(search.toLowerCase()) &&
        (filter === 'all' || (filter === 'unused' ? referenceCount(v) === 0 : referenceCount(v) > 0)),
    )
    .sort((a: any, b: any) =>
      sort === 'size'
        ? (size(b) ?? -1) - (size(a) ?? -1)
        : volumeLabel(a, containers).localeCompare(volumeLabel(b, containers)),
    );
  const pages = Math.max(1, Math.ceil(filtered.length / rowsPerPage)),
    current = Math.min(page, pages - 1),
    selected = id ? volumes.find((v: any) => v.id === id) : undefined;
  useEffect(() => {
    setDetail(null);
    setError('');
    if (modal !== 'Inspect Volume' || !selected || !data?.host) return;
    let active = true;
    const controller = new AbortController();
    api(`/docker/volume/${encodeURIComponent(selected.id)}`, { signal: controller.signal })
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
    if (id && !selected && modal === 'Inspect Volume') {
      setModal('');
      setId('');
      setDetail(null);
      setNotice('The selected volume is no longer reported. Select another volume.');
    }
  }, [id, selected, modal]);
  const inspect = (volume: any) => {
    setId(volume.id);
    setDetail(null);
    setError('');
    setModal('Inspect Volume');
  };
  const reload = async () => {
    await Promise.all([refresh(), usage.refresh()]);
  };
  const run = async (path: string, method = 'POST', body: any = {}) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await confirmedApi(path, { method, body: method === 'DELETE' ? undefined : JSON.stringify(body) });
      setNotice(
        result.result?.SpaceReclaimed != null
          ? `Completed. Docker reclaimed ${bytes(result.result.SpaceReclaimed)}.`
          : 'Operation completed.',
      );
      setModal('');
      await reload();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const headerActions = (
    <>
      <button
        className="btn secondary"
        aria-busy={!!busy}
        disabled={!enabled || !admin || busy}
        onClick={() => run('/docker/prune/volumes')}
      >
        <Trash2 size={14} />
        Prune Unused Anonymous Volumes
      </button>
    </>
  );
  return (
    <div className="docker-volumes">
      {renderActions ? (
        renderActions(headerActions)
      ) : (
        <div className="volume-header docker-page-header">
          <div>
            <h2>
              <BrandIcon brand="docker" size={24} />
              Docker Volumes
            </h2>
            <p className="muted">Manage persistent storage for your containers.</p>
          </div>
          {hostSelector}
          <div className="header-actions">{headerActions}</div>
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}

      <div className="volume-summary metric-grid">
        {[
          [Database, 'Total Volumes', data?.host ? volumes.length : 'Unknown', 'Engine inventory'],
          [HardDrive, 'Used Space', bytes(total), `${known.length} measured volumes`],
          [Archive, 'Unused Volumes', data?.host ? unused.length : 'Unknown', 'No container references'],
          [Trash2, 'Unused Data Size', bytes(reclaimable), 'Pruning may remove only a subset'],
        ].map(([Icon, label, value, sub]: any) => (
          <Card className="volume-stat" key={label}>
            <span className="volume-stat-icon">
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
      {usage.error && data?.host && (
        <p className="muted">
          Volume sizes unavailable: {usage.error}. Inventory and container references remain available.
        </p>
      )}
      <div className="volume-workspace">
        <Card>
          <div className="volume-toolbar">
            <PageFilter
              apply={value => {
                setSearch(value);
                setPage(0);
              }}
            >
              <label className="volume-search">
                <Search size={14} />
                <input
                  aria-label="Search volumes"
                  placeholder="Search volume, container or path..."
                  value={search}
                  onChange={e => {
                    setSearch(e.target.value);
                    setPage(0);
                  }}
                />
              </label>
            </PageFilter>
            <select
              aria-label="Volume usage"
              value={filter}
              onChange={e => {
                setFilter(e.target.value);
                setPage(0);
              }}
            >
              <option value="all">All Volumes</option>
              <option value="used">In Use</option>
              <option value="unused">Unused</option>
            </select>
            <select aria-label="Sort volumes" value={sort} onChange={e => setSort(e.target.value)}>
              <option value="name">Sort by Name</option>
              <option value="size">Sort by Size</option>
            </select>
            {!renderActions && (
              <RefreshButton className="btn secondary small" aria-busy={busy} disabled={busy} onClick={reload}>
                <RefreshCw size={14} />
                Refresh
              </RefreshButton>
            )}
          </div>
          <div
            className="table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Volumes table, scroll horizontally for all columns"
          >
            <table className="single-line-table">
              <thead>
                <tr>
                  {['Volume', 'Containers', 'Container folder', 'Size', 'Status', 'Created', 'Actions'].map(t => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <SelectionBody>
                {filtered.slice(current * rowsPerPage, current * rowsPerPage + rowsPerPage).map((v: any) => (
                  <InspectableRow
                    onInspect={() => inspect(v)}
                    aria-label={`Inspect volume ${v.name}`}
                    key={v.id}
                    className={selected?.id === v.id ? 'image-selected' : ''}
                  >
                    <td>
                      <span className="resource-identity image-name">
                        <Database size={15} />
                        <span>{volumeLabel(v, containers)}</span>
                      </span>
                    </td>
                    <td>
                      {refs(v)
                        .map((c: any) => c.name)
                        .join(', ') || '—'}
                    </td>
                    <td>
                      <span className="volume-path">
                        {refs(v)
                          .flatMap((c: any) =>
                            c.mounts
                              .filter((m: any) => m.Type === 'volume' && m.Name === v.name)
                              .map((m: any) => m.Destination),
                          )
                          .join(', ') || 'Not attached'}
                      </span>
                    </td>
                    <td>{bytes(size(v))}</td>
                    <td>
                      <Badge tone={referenceCount(v) > 0 ? 'green' : 'gray'}>
                        {referenceCount(v) == null ? 'Unknown' : referenceCount(v) > 0 ? 'In Use' : 'Unused'}
                      </Badge>
                    </td>
                    <td>{v.created ? new Date(v.created).toLocaleDateString() : 'Not reported'}</td>
                    <td>
                      <button
                        className="btn secondary small"
                        aria-label={`Inspect ${volumeLabel(v, containers)}`}
                        onClick={() => inspect(v)}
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
            <p className="muted">No matching volumes reported. Connect Docker Engine to load its volumes.</p>
          )}
          <Pagination
            className="vm-pagination"
            label="Volumes"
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
        {modal === 'Inspect Volume' ? (
          <div className="volume-inspection">
            {selected && (
              <>
                <h3>
                  <Database size={20} />
                  {volumeLabel(selected, containers)}
                </h3>
                <Badge tone={referenceCount(selected) > 0 ? 'green' : 'gray'}>
                  {referenceCount(selected) == null ? 'Unknown' : referenceCount(selected) > 0 ? 'In Use' : 'Unused'}
                </Badge>
                <dl className="task-details">
                  {Object.entries({
                    Volume: volumeLabel(selected, containers),
                    Size: bytes(size(selected)),
                    Created:
                      detail?.CreatedAt || selected.created
                        ? new Date(detail?.CreatedAt || selected.created).toLocaleString()
                        : 'Not reported',
                    Driver: detail?.Driver || selected.driver,
                    Scope: detail?.Scope || selected.scope,
                  }).map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v || 'Not reported'}</dd>
                    </div>
                  ))}
                </dl>
                <h4>Container Mounts</h4>
                {refs(selected).map((c: any) => (
                  <div key={c.id}>
                    <b>{c.name}</b> <Badge tone={c.status === 'running' ? 'green' : 'gray'}>{c.status}</Badge>
                    {c.mounts
                      .filter((m: any) => m.Type === 'volume' && m.Name === selected.name)
                      .map((m: any) => (
                        <p className="muted" key={m.Destination}>
                          {m.Destination} · {m.RW ? 'Read/write' : 'Read-only'}
                        </p>
                      ))}
                  </div>
                ))}
                {!refs(selected).length && <p className="muted">No container mounts reported.</p>}
                {!detail && !error && (
                  <p role="status">
                    <ReportLoading />
                  </p>
                )}
                {detail && (
                  <details>
                    <summary>Technical details (volume ID and host path)</summary>
                    <pre className="task-log">{JSON.stringify(detail, null, 2)}</pre>
                  </details>
                )}
                <button
                  className="btn danger"
                  aria-busy={!!busy}
                  disabled={!enabled || !admin || busy || referenceCount(selected) !== 0}
                  onClick={() => run(`/docker/volume/${encodeURIComponent(selected.id)}`, 'DELETE')}
                >
                  <Trash2 size={14} />
                  Remove
                </button>
              </>
            )}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
