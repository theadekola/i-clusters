import { useId, useState, type FormEvent } from 'react';
import { Bell, CalendarClock, HardDrive, Search } from 'lucide-react';
import { Tabs } from './UI';
import { useApi } from '../hooks';
import { backupTargets, guestTargets } from '../backup-selection';
import './backup-schedule-form.css';

const retentionFields = [
  ['last', 'Keep last'],
  ['hourly', 'Keep hourly'],
  ['daily', 'Keep daily'],
  ['weekly', 'Keep weekly'],
  ['monthly', 'Keep monthly'],
  ['yearly', 'Keep yearly'],
];
const tabs = ['General', 'Notifications', 'Retention'];
const icons = [CalendarClock, Bell, HardDrive];

type Props = {
  draft: any;
  scope: string;
  nodes: { name: string }[];
  guests: any[];
  resources: any[];
  targetError: string;
  retry: () => void;
  pending: boolean;
  onCancel: () => void;
  onSave: (body: Record<string, string>) => void;
};

export default function BackupScheduleForm({
  draft,
  scope,
  nodes,
  guests,
  resources,
  targetError,
  retry,
  pending,
  onCancel,
  onSave,
}: Props) {
  const panelId = useId();
  const [tab, setTab] = useState(tabs[0]);
  const [node, setNode] = useState(draft.node || (scope !== 'all' ? scope : ''));
  const [storage, setStorage] = useState(draft.storage || '');
  const [selection, setSelection] = useState(draft.selection || 'include');
  const [selected, setSelected] = useState<string[]>(
    String(draft.vmid || '')
      .split(/[,\s]+/)
      .filter(Boolean),
  );
  const [pool, setPool] = useState(draft.pool || '');
  const [search, setSearch] = useState('');
  const [notification, setNotification] = useState(draft.notification || 'notification-system');
  const [keepAll, setKeepAll] = useState(draft.retention === 'keep-all=1');
  const [error, setError] = useState('');
  const rules = new URLSearchParams(String(draft.retention || '').replaceAll(',', '&'));
  const pools = useApi<{ pools: { poolid: string }[] } | null>(selection === 'pool' ? '/schedules/pools' : null, null);
  const formNode = node || nodes[0]?.name || '';
  const firstNode = formNode === 'all' ? nodes[0]?.name : formNode;
  const stores = [...new Set(backupTargets(resources, firstNode || '').map(store => String(store.name)))].filter(
    name => formNode !== 'all' || nodes.every(n => backupTargets(resources, n.name).some(store => store.name === name)),
  );
  const selectable = selection === 'include' || selection === 'exclude';
  const candidates = formNode === 'all' ? guests : guestTargets(guests, formNode);
  const visible = candidates.filter(guest =>
    [guest.id, guest.name, guest.node, guest.status, guest.backupType].some(value =>
      String(value ?? '')
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
    ),
  );
  const ids = selected.filter(id => candidates.some(guest => String(guest.id) === id));

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || targetError || !stores.includes(storage)) return;
    setError('');
    const body: Record<string, string> = {};
    for (const [key, value] of new FormData(event.currentTarget)) body[key] = String(value);
    if (
      !body.name.trim() ||
      !body.schedule.trim() ||
      !formNode ||
      (selectable && !ids.length) ||
      (selection === 'pool' && (!pools.data?.pools?.some(entry => entry.poolid === body.pool) || !!pools.error))
    ) {
      setTab('General');
      setError(selectable && !ids.length ? 'Select at least one guest.' : 'Complete the required backup settings.');
      return;
    }
    if (notification === 'legacy-sendmail') {
      const emails = body.mailto.split(/[,;\s]+/).filter(Boolean);
      if (!emails.length || emails.some(email => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))) {
        setTab('Notifications');
        setError('Enter valid recipient email addresses.');
        return;
      }
    }
    const retention = retentionFields.map(([interval]) => {
      const key = `keep-${interval}`;
      const count = Number(body[key] || 0);
      delete body[key];
      return { key, count };
    });
    if (retention.some(({ count }) => !Number.isSafeInteger(count) || count < 0)) {
      setTab('Retention');
      setError('Enter whole numbers of zero or greater.');
      return;
    }
    body.retention = keepAll
      ? 'keep-all=1'
      : retention
          .filter(({ count }) => count > 0)
          .map(({ key, count }) => `${key}=${count}`)
          .join(',');
    body.node = formNode;
    body.enabled = body.enabled ? '1' : '0';
    if (!selectable) delete body.vmid;
    onSave(body);
  }

  return (
    <form className="backup-job-form" noValidate onSubmit={submit}>
      <Tabs items={tabs} active={tab} onChange={setTab} label="Backup job settings" controls={panelId} />
      {error && (
        <p className="error backup-job-error" role="alert">
          {error}
        </p>
      )}
      <div id={panelId} role="tabpanel" aria-label={tab}>
        {tabs.map((section, index) => {
          const Icon = icons[index];
          return (
            <section className="backup-job-panel" key={section} hidden={tab !== section}>
              <h4>
                <Icon size={18} aria-hidden="true" />
                {['Schedule and destination', 'Backup notifications', 'Backup retention'][index]}
              </h4>
              {section === 'General' && (
                <>
                  <div className="backup-job-grid">
                    <label>
                      Node
                      <select
                        value={formNode}
                        onChange={e => {
                          setNode(e.target.value);
                          setStorage('');
                          setSelected([]);
                          setSearch('');
                        }}
                      >
                        {!formNode && <option value="">Select a node</option>}
                        <option value="all">All nodes</option>
                        {nodes.map(n => (
                          <option key={n.name}>{n.name}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Backup destination
                      <select name="storage" value={storage} onChange={e => setStorage(e.target.value)} required>
                        <option value="">Select backup storage</option>
                        {stores.map(name => (
                          <option key={name}>{name}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Proxmox calendar schedule
                      <input
                        name="schedule"
                        list={panelId + '-schedules'}
                        defaultValue={draft.schedule || ''}
                        placeholder="daily or sun 03:00"
                        required
                      />
                      <datalist id={panelId + '-schedules'}>
                        {['00:00', 'daily', 'sun 03:00', 'mon..fri 02:00'].map(value => (
                          <option key={value} value={value} />
                        ))}
                      </datalist>
                    </label>
                    <label>
                      Selection mode
                      <select
                        name="selection"
                        value={selection}
                        onChange={e => {
                          setSelection(e.target.value);
                          setSelected([]);
                          setSearch('');
                        }}
                      >
                        <option value="include">Include selected guests</option>
                        <option value="all">All guests</option>
                        <option value="exclude">Exclude selected guests</option>
                        <option value="pool">Resource pool</option>
                      </select>
                    </label>
                    <label>
                      Compression
                      <select name="compress" defaultValue={String(draft.compress ?? 'zstd')}>
                        <option value="zstd">ZSTD (fast and good)</option>
                        <option value="lzo">LZO (fast)</option>
                        <option value="gzip">GZIP (good)</option>
                        <option value="0">None</option>
                      </select>
                    </label>
                    <label>
                      Backup mode
                      <select name="mode" defaultValue={draft.mode || 'snapshot'}>
                        <option value="snapshot">Snapshot</option>
                        <option value="suspend">Suspend</option>
                        <option value="stop">Stop</option>
                      </select>
                    </label>
                    <label>
                      Name / job comment
                      <input name="name" defaultValue={draft.name || ''} required />
                    </label>
                    <label className="backup-job-check">
                      <input
                        type="checkbox"
                        name="enabled"
                        defaultChecked={![false, 0, '0', 'false'].includes(draft.enabled)}
                      />
                      Enable schedule
                    </label>
                  </div>
                  {targetError && (
                    <p className="error" role="alert">
                      Unable to load schedule targets.{' '}
                      <button type="button" className="schedule-link-button" onClick={retry}>
                        Retry targets
                      </button>
                    </p>
                  )}
                  {!targetError && !stores.length && (
                    <p className="muted">No active backup destination is available for the selected node scope.</p>
                  )}
                  {selection === 'pool' && (
                    <label>
                      Resource pool
                      <select name="pool" value={pool} onChange={e => setPool(e.target.value)} required>
                        <option value="">{pools.loading ? 'Loading pools…' : 'Select a pool'}</option>
                        {(pools.data?.pools || []).map(pool => (
                          <option key={pool.poolid}>{pool.poolid}</option>
                        ))}
                      </select>
                      {pools.error && (
                        <button type="button" className="schedule-link-button" onClick={() => pools.refresh()}>
                          Retry pools
                        </button>
                      )}
                    </label>
                  )}
                  {selection === 'all' && (
                    <p className="muted">The schedule includes every VM and container in the selected node scope.</p>
                  )}
                  {selectable && (
                    <div className="backup-job-guests">
                      <div className="backup-job-guest-head">
                        <strong>{selection === 'exclude' ? 'Guests to exclude' : 'Guests to include'}</strong>
                        <label>
                          <Search size={16} aria-hidden="true" />
                          <input
                            aria-label="Search guests"
                            value={search}
                            onChange={e => setSearch(e.target.value)}
                            placeholder="Search guests"
                          />
                        </label>
                      </div>
                      <input type="hidden" name="vmid" value={ids.join(',')} />
                      <div className="backup-job-table">
                        <table>
                          <thead>
                            <tr>
                              <th aria-label="Selection" />
                              <th>ID</th>
                              <th>Name</th>
                              <th>Node</th>
                              <th>Status</th>
                              <th>Type</th>
                            </tr>
                          </thead>
                          <tbody>
                            {visible.map(guest => {
                              const id = String(guest.id);
                              return (
                                <tr key={id}>
                                  <td>
                                    <input
                                      type="checkbox"
                                      aria-label={`Select guest ${id}`}
                                      checked={ids.includes(id)}
                                      onChange={e =>
                                        setSelected(e.target.checked ? [...ids, id] : ids.filter(value => value !== id))
                                      }
                                    />
                                  </td>
                                  <td>{id}</td>
                                  <td>{guest.name || '—'}</td>
                                  <td>{guest.node}</td>
                                  <td>{guest.status || 'Unknown'}</td>
                                  <td>{guest.backupType}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                        {!visible.length && <p className="muted">No matching guests.</p>}
                      </div>
                      <small>{ids.length} selected</small>
                    </div>
                  )}
                </>
              )}
              {section === 'Notifications' && (
                <>
                  <label className="backup-job-check">
                    <input
                      type="radio"
                      name="notification"
                      value="notification-system"
                      checked={notification === 'notification-system'}
                      onChange={e => setNotification(e.target.value)}
                    />
                    Use global notification settings
                  </label>
                  <label className="backup-job-check">
                    <input
                      type="radio"
                      name="notification"
                      value="legacy-sendmail"
                      checked={notification === 'legacy-sendmail'}
                      onChange={e => setNotification(e.target.value)}
                    />
                    Send email using sendmail (legacy)
                  </label>
                  <div className="backup-job-grid">
                    <label>
                      Recipients
                      <input
                        name="mailto"
                        defaultValue={draft.mailto || ''}
                        disabled={notification !== 'legacy-sendmail'}
                        placeholder="admin@example.com"
                      />
                    </label>
                    <label>
                      When
                      <select
                        name="mailnotification"
                        defaultValue={draft.mailnotification || 'always'}
                        disabled={notification !== 'legacy-sendmail'}
                      >
                        <option value="always">Always</option>
                        <option value="failure">On failure</option>
                      </select>
                    </label>
                  </div>
                </>
              )}
              {section === 'Retention' && (
                <>
                  <label className="backup-job-check">
                    <input type="checkbox" checked={keepAll} onChange={e => setKeepAll(e.target.checked)} />
                    Keep all backups
                  </label>
                  <div className="backup-job-grid">
                    {retentionFields.map(([interval, label]) => (
                      <label key={interval}>
                        {label}
                        <input
                          name={`keep-${interval}`}
                          type="number"
                          min="0"
                          step="1"
                          disabled={keepAll}
                          defaultValue={rules.get(`keep-${interval}`) || ''}
                        />
                      </label>
                    ))}
                  </div>
                  <p className="muted">Leave the counts blank to use the destination’s retention policy.</p>
                </>
              )}
            </section>
          );
        })}
      </div>
      <div className="backup-job-footer">
        <button className="btn secondary" type="button" disabled={pending} onClick={onCancel}>
          Cancel
        </button>
        <button
          className="btn primary"
          disabled={pending || !!targetError || !stores.includes(storage)}
          aria-busy={pending}
        >
          {pending ? 'Saving…' : 'Save Schedule'}
        </button>
      </div>
    </form>
  );
}
