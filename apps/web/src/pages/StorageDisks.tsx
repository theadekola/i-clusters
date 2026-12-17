import { PageFilter } from '../components/WorkspaceSearch';
import { tabKeys } from '../components/UI';
import RefreshButton from '../components/RefreshButton';
import { cardValue } from '../components/ReportLoading';
import { reportValue } from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import { storageTabs } from '../storage-navigation';
import PageIcon from '../components/PageIcon';
import { InspectableRow, TableAction, SelectionBody } from '../components/TableActions';
import { useState, useRef, useEffect } from 'react';
import {
  HardDrive,
  Database,
  Shield,
  Activity,
  RefreshCw,
  Search,
  Eye,
  CheckCircle,
  AlertTriangle,
  FileText,
} from 'lucide-react';
import { useApi } from '../hooks';
import { api } from '../api';
import { Card, Badge, Modal } from '../components/UI';
const size = (n: any) =>
  typeof n === 'number' && Number.isFinite(n)
    ? n >= 1024 ** 4
      ? `${(n / 1024 ** 4).toFixed(1)} TiB`
      : `${(n / 1024 ** 3).toFixed(1)} GiB`
    : 'Not reported';
const knownHealth = (v: any) => !!v && !/^(unknown|n\/a)$/i.test(v);
const healthy = (v: any) => /^(PASSED|OK|HEALTHY)$/i.test(v || '');
const tabs = storageTabs;
export default function StorageDisks({ onTab }: { onTab: (tab: string) => void }) {
  const [rowsPerPage, setRowsPerPage] = useState(8);
  const live = useApi<any>('/storage/disks', null),
    [search, setSearch] = useState(''),
    [type, setType] = useState('all'),
    [host, setHost] = useState('all'),
    [selected, setSelected] = useState(''),
    [page, setPage] = useState(0),
    [report, setReport] = useState<any>(null),
    [reportDisk, setReportDisk] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [full, setFull] = useState(false),
    [inspected, setInspected] = useState('');
  const disks = live.data?.resources || [],
    filtered = disks.filter(
      (d: any) =>
        (type === 'all' || d.type === type) &&
        (host === 'all' || (d.node || d.provider) === host) &&
        `${d.name} ${d.model || ''} ${d.serial || ''} ${d.node || ''}`.toLowerCase().includes(search.toLowerCase()),
    ),
    disk = filtered.find((d: any) => d.id === selected) || filtered[0],
    pages = Math.max(1, Math.ceil(filtered.length / rowsPerPage)),
    active = Math.min(page, pages - 1),
    shown = filtered.slice(active * rowsPerPage, active * rowsPerPage + rowsPerPage);
  const measured = disks.filter((d: any) => typeof d.size === 'number' && d.size > 0),
    capacity = measured.reduce((n: number, d: any) => n + d.size, 0),
    known = disks.filter((d: any) => knownHealth(d.health)),
    good = known.filter((d: any) => healthy(d.health)),
    currentReport = reportDisk === disk?.id ? report : null;
  const smartRequest = useRef(0),
    smartController = useRef<AbortController | null>(null);
  const diskKey = disk ? JSON.stringify([disk.id, disk.node, disk.name]) : '';
  useEffect(() => {
    smartRequest.current++;
    smartController.current?.abort();
    setReport(null);
    setReportDisk('');
    setError('');
    setBusy(false);
    setFull(false);
    return () => {
      smartRequest.current++;
      smartController.current?.abort();
    };
  }, [diskKey]);
  useEffect(() => {
    if (inspected && inspected !== disk?.id) setInspected('');
  }, [diskKey, inspected]);
  const choose = (d: any, inspect = false) => {
    setSelected(d.id);
    setInspected(inspect ? d.id : '');
    setError('');
  };
  const smart = async () => {
    if (!disk || disk.provider !== 'proxmox') return;
    const id = disk.id,
      version = ++smartRequest.current,
      controller = new AbortController();
    smartController.current?.abort();
    smartController.current = controller;
    setReport(null);
    setReportDisk('');
    setBusy(true);
    setError('');
    try {
      const result = await api(
        `/storage/disks/${encodeURIComponent(disk.node)}/smart?disk=${encodeURIComponent(disk.name)}`,
        { signal: controller.signal },
      );
      if (version === smartRequest.current && !controller.signal.aborted) {
        setReport(result);
        setReportDisk(id);
      }
    } catch (e: any) {
      if (version === smartRequest.current && !controller.signal.aborted) setError(e.message);
    } finally {
      if (version === smartRequest.current) setBusy(false);
    }
  };
  return (
    <section className="storage-overview storage-disks">
      <div className="page-header">
        <div>
          <h1>
            <PageIcon name="storage" className="page-title-icon" />
            Disks
          </h1>
          <p className="muted">Physical disks reported by your Proxmox nodes and TrueNAS server.</p>
        </div>
        <div className="header-actions">
          <RefreshButton
            className="btn secondary"
            aria-busy={live.loading}
            disabled={live.loading}
            onClick={live.refresh}
          >
            <RefreshCw size={14} />
            Scan Disks
          </RefreshButton>
          <button
            className="btn primary"
            aria-busy={!!busy}
            disabled={busy || disk?.provider !== 'proxmox'}
            onClick={smart}
          >
            <Activity size={14} />
            {busy ? 'Reading...' : 'Read S.M.A.R.T.'}
          </button>
        </div>
      </div>
      <div className="disk-stat-grid metric-grid">
        {[
          [
            HardDrive,
            live.data?.errors?.length ? 'Reported Disks' : 'Total Disks',
            live.data ? disks.length : '--',
            live.data ? `${good.length} passed / ${known.length} health readings` : 'Not reported',
          ],
          [
            Database,
            'Reported Capacity',
            measured.length ? size(capacity) : 'Not reported',
            live.data ? `${measured.length} disks with size readings` : 'Not reported',
          ],
          [
            Shield,
            'Health Warnings',
            live.data ? known.length - good.length : 'Unknown',
            'Reported failing or warning statuses',
          ],
          [
            Activity,
            'Hosts',
            live.data ? new Set(disks.map((d: any) => d.node || d.provider)).size : 'Unknown',
            'Hosts with disk inventory',
          ],
        ].map(([Icon, label, value, sub]: any) => (
          <Card key={label}>
            <div>
              <small className="muted">{label}</small>
              <strong>{cardValue(value, live)}</strong>
              <small className="muted">{sub}</small>
            </div>
            <span>
              <Icon size={24} />
            </span>
          </Card>
        ))}
      </div>
      <div className="tabs" role="tablist" onKeyDown={tabKeys}>
        {tabs.map(t => (
          <button
            role="tab"
            tabIndex={t === 'Disks' ? 0 : -1}
            aria-selected={t === 'Disks'}
            className={t === 'Disks' ? 'active' : ''}
            key={t}
            onClick={() => onTab(t)}
          >
            {t}
          </button>
        ))}
      </div>
      {(live.error || error) && (
        <p role="alert" className="error">
          {live.error || error}
        </p>
      )}
      <div className="disk-layout disk-list-full-width">
        <Card className="storage-pool-table">
          <div className="storage-overview-toolbar">
            <h3>Disk List</h3>
            <PageFilter
              apply={value => {
                setSearch(value);
                setPage(0);
              }}
            >
              <label>
                <Search size={14} />
                <input
                  aria-label="Search disks"
                  placeholder="Search name, model, serial..."
                  value={search}
                  onChange={e => {
                    setSearch(e.target.value);
                    setPage(0);
                  }}
                />
              </label>
            </PageFilter>
            <select
              aria-label="Disk type"
              value={type}
              onChange={e => {
                setType(e.target.value);
                setPage(0);
              }}
            >
              <option value="all">All Types</option>
              {[...new Set(disks.map((d: any) => d.type).filter(Boolean))].map((t: any) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <select
              aria-label="Disk host"
              value={host}
              onChange={e => {
                setHost(e.target.value);
                setPage(0);
              }}
            >
              <option value="all">All Hosts</option>
              {[...new Set(disks.map((d: any) => d.node || d.provider))].map((t: any) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {['Name / Host', 'Model', 'Type', 'Size', 'Assignment', 'Health', 'Actions'].map(t => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <SelectionBody>
                {shown.map((d: any) => (
                  <InspectableRow
                    onInspect={() => choose(d)}
                    aria-label={`Inspect ${d.name} on ${d.node || d.provider}`}
                    key={d.id}
                    className={d.id === disk?.id ? 'selected' : ''}
                  >
                    <td>
                      <span className="resource-identity storage-resource-name">
                        <HardDrive size={14} /> {d.name}
                      </span>
                      <small className="docker-image">{d.node || d.provider}</small>
                    </td>
                    <td>{d.model || 'Not reported'}</td>
                    <td>{d.type || 'Unknown'}</td>
                    <td>{size(d.size)}</td>
                    <td>{d.assignment || 'Not reported'}</td>
                    <td>
                      <Badge tone={!knownHealth(d.health) ? 'gray' : healthy(d.health) ? 'green' : 'yellow'}>
                        {d.health || 'Unknown'}
                      </Badge>
                    </td>
                    <td>
                      <TableAction
                        label={`Inspect ${d.name} on ${d.node || d.provider}`}
                        onClick={() => choose(d, true)}
                      >
                        <Eye size={16} />
                      </TableAction>
                    </td>
                  </InspectableRow>
                ))}
              </SelectionBody>
            </table>
          </div>
          {!shown.length && (
            <p className="muted">
              {live.loading
                ? 'Scanning connected hosts...'
                : 'No disks reported. Check the connector permissions and host errors below.'}
            </p>
          )}
          <Pagination
            className="storage-overview-pagination"
            label="Disks"
            total={filtered.length}
            page={active}
            pageSize={rowsPerPage}
            onPageChange={setPage}
            onPageSizeChange={setRowsPerPage}
          />
        </Card>
      </div>
      <div className="disk-bottom">
        <Card>
          <h3>Disk Capacity</h3>
          <div className="disk-capacity-list">
            {measured.map((d: any) => (
              <button key={d.id} onClick={() => choose(d)}>
                <span>
                  {d.name}
                  <small className="docker-image">{d.node || d.provider}</small>
                </span>
                <i>
                  <b style={{ width: `${(d.size / Math.max(...measured.map((r: any) => r.size))) * 100}%` }} />
                </i>
                <b>{size(d.size)}</b>
              </button>
            ))}
          </div>
          <small className="muted">
            Physical capacity; allocated storage and free space are shown in Storage Pools.
          </small>
        </Card>
        <Card className="disk-health-overview">
          <h3>Disk Health Overview</h3>
          {(!live.data || live.error || live.data.errors?.length > 0) && (
            <p role="status">
              {!live.data
                ? live.loading
                  ? 'Scanning connected hosts…'
                  : 'Disk health unavailable.'
                : live.error
                  ? 'Last known disk readings.'
                  : 'Partial inventory. Counts cover reporting hosts only.'}
            </p>
          )}
          {!!live.data && (disks.length > 0 || !live.data.errors?.length) && (
            <div className="disk-health-summary">
              <div
                className="disk-health-ring"
                style={{
                  background: `conic-gradient(#1dd59c ${disks.length ? (good.length / disks.length) * 100 : 0}%,#ffab38 ${disks.length ? (known.length / disks.length) * 100 : 0}%,#294158 0)`,
                }}
              >
                <strong>
                  {disks.length}
                  <small>Disks</small>
                </strong>
              </div>
              <div className="disk-health-counts">
                <p>
                  <CheckCircle size={14} />
                  Passed <b>{good.length}</b>
                </p>
                <p>
                  <AlertTriangle size={14} />
                  Warnings <b>{known.length - good.length}</b>
                </p>
                <p>
                  <Shield size={14} />
                  Unknown <b>{disks.length - known.length}</b>
                </p>
              </div>
            </div>
          )}
          <small className="muted">
            Latest reported health. Used space and I/O are not supplied by this disk inventory.
          </small>
        </Card>
        <Card>
          <div className="widget-title">
            <h3>S.M.A.R.T. Status</h3>
          </div>
          {currentReport ? (
            <>
              <Badge tone={healthy(currentReport.report?.health) ? 'green' : 'gray'}>
                {currentReport.report?.health || 'Status not reported'}
              </Badge>
              <small className="docker-image">Last read: {new Date(currentReport.sampledAt).toLocaleString()}</small>
              <div className="table-wrap disk-smart">
                <table>
                  <thead>
                    <tr>
                      <th>Attribute</th>
                      <th>Raw</th>
                      <th>Threshold</th>
                      <th>Failing</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(currentReport.report?.attributes || []).map((a: any) => (
                      <tr key={a.id || a.name}>
                        <td>{a.name}</td>
                        <td>{a.raw ?? a.value}</td>
                        <td>{a.threshold ?? '--'}</td>
                        <td>{a.fail || '--'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {currentReport.report?.text && <pre>{currentReport.report?.text}</pre>}
              </div>
              <button className="btn secondary small" onClick={() => setFull(true)}>
                View Full S.M.A.R.T. Data
              </button>
            </>
          ) : (
            <p className="muted">Select a Proxmox disk and read its S.M.A.R.T. data. Unreported health is unknown.</p>
          )}
        </Card>
      </div>
      {!!live.data?.errors?.length && (
        <Card>
          <details open>
            <summary>Host discovery limitations</summary>
            {live.data.errors.map((e: string) => (
              <p className="muted" key={e}>
                {e}
              </p>
            ))}
          </details>
        </Card>
      )}
      <small className="muted">
        Last scan: {live.data?.sampledAt ? new Date(live.data.sampledAt).toLocaleString() : 'Not available'}
      </small>
      <Modal open={!!inspected && inspected === disk?.id} title="Disk Details" onClose={() => setInspected('')}>
        <div className="disk-detail-card">
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {disk ? (
            <>
              <div className="disk-title">
                <HardDrive size={35} />
                <div>
                  <h3>{disk.name}</h3>
                  <small className="muted">{disk.model || 'Model not reported'}</small>
                </div>
              </div>
              <dl className="disk-details">
                {[
                  ['Host', disk.node || disk.provider],
                  ['Type', disk.type],
                  ['Size', size(disk.size)],
                  ['Serial', disk.serial],
                  ['Assignment', disk.assignment],
                  ['Health', currentReport?.report?.health || disk.health],
                  ['Wear reading', disk.wearout == null ? null : String(disk.wearout)],
                  ['GPT', disk.gpt == null ? null : disk.gpt ? 'Yes' : 'No'],
                ].map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v || 'Not reported'}</dd>
                  </div>
                ))}
              </dl>
              <div className="header-actions">
                <RefreshButton
                  indicator
                  className="btn secondary small"
                  disabled={busy || disk.provider !== 'proxmox'}
                  onClick={smart}
                >
                  <Activity size={13} />
                  Refresh S.M.A.R.T.
                </RefreshButton>
                <button className="btn secondary small" onClick={() => setFull(true)}>
                  <FileText size={13} />
                  View Details
                </button>
              </div>
              {disk.provider !== 'proxmox' && (
                <p className="muted">
                  This TrueNAS inventory reports disk identity and size. S.M.A.R.T. readings are not supplied by this
                  connector.
                </p>
              )}
            </>
          ) : (
            <p className="muted">Select a detected disk.</p>
          )}
        </div>
      </Modal>
      <Modal open={full} title="Disk Report" onClose={() => setFull(false)}>
        <pre className="disk-report">{JSON.stringify({ disk, smart: currentReport }, null, 2)}</pre>
      </Modal>
    </section>
  );
}
