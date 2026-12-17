import { PageFilter } from '../components/WorkspaceSearch';
import { confirmChoice } from '../confirm-choice';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import { isActionCancelled } from '../action-cancellation';
import RefreshButton from '../components/RefreshButton';
import { cardValue } from '../components/ReportLoading';
import ReportLoading from '../components/ReportLoading';
import { reportValue } from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import NotificationChannelIcon from '../components/NotificationChannelIcon';
import { notificationChannels, notificationNames } from '../notification-channels';
import PageIcon from '../components/PageIcon';
import BrandIcon from '../components/BrandIcon';
import { useNavigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import {
  Bell,
  Mail,
  MessageCircle,
  Send,
  Clock,
  Search,
  RefreshCw,
  Play,
  Settings,
  Eye,
  Info,
  ArrowRight,
} from 'lucide-react';
import { useApi } from '../hooks';
import { confirmedApi } from '../api';
import { Card, Badge, Modal } from '../components/UI';
const channelNames = notificationNames;
const icon = (channel: string) => (channel === 'discord' ? MessageCircle : channel === 'telegram' ? Send : Mail);
const state = (r: any) => (r.sentAt ? 'sent' : r.error ? 'failed' : 'pending');
const severity = (r: any) =>
  r.event === 'resolved' ? 'resolved' : r.alert?.severity || (r.event === 'test' ? 'info' : 'unknown');
const rowTime = (r: any) => {
  const t = Date.parse(r.sentAt || r.createdAt);
  return Number.isFinite(t) ? t : null;
};
const date = (value: any) => {
  const t = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(t) ? new Date(t).toLocaleString() : 'Not reported';
};
const title = (r: any) =>
  r.alert?.title ||
  (r.event === 'test' ? 'Test notification' : r.event === 'resolved' ? 'Alert recovery' : 'Alert notification');
const colors: any = {
  critical: '#ff536b',
  warning: '#ffad24',
  info: '#398dff',
  resolved: '#1dd59c',
  unknown: '#98a9bf',
  email: '#398dff',
  discord: '#9c70ff',
  telegram: '#23bfdd',
  slack: '#36c5f0',
  teams: '#818cf8',
  pushover: '#2496ed',
  gotify: '#22c55e',
  webhook: '#c084fc',
  ifttt: '#f97316',
};
export default function AlertNotifications({
  owner,
  navigation,
  embedded = false,
}: {
  owner: boolean;
  navigation?: import('react').ReactNode;
  embedded?: boolean;
}) {
  return owner ? (
    <NotificationPanel navigation={navigation} embedded={embedded} />
  ) : (
    <section className="notification-redesign">
      <div className="page-header">
        <div>
          <h1>
            <PageIcon name="alerts" className="page-title-icon" />
            Notifications
          </h1>
          <p>Channel configuration and delivery records are available to the owner.</p>
        </div>
      </div>
      {navigation}
      <Card>
        <Bell size={26} />
        <p>Your role cannot access notification delivery diagnostics.</p>
      </Card>
    </section>
  );
}
function NotificationPanel({
  navigation,
  embedded = false,
}: {
  navigation?: import('react').ReactNode;
  embedded?: boolean;
}) {
  const navigate = useNavigate();
  const live = useApi<any>('/notifications', null),
    [search, setSearch] = useState(''),
    [channel, setChannel] = useState('all'),
    [status, setStatus] = useState('all'),
    [level, setLevel] = useState('all'),
    [period, setPeriod] = useState('all'),
    [size, setSize] = useState(10),
    [page, setPage] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [results, setResults] = useState<any[]>([]),
    [selected, setSelected] = useState<any>(null),
    [help, setHelp] = useState(false),
    [helpChannel, setHelpChannel] = useState('email'),
    [chartType, setChartType] = useState('severity');
  const data = live.data,
    channels = data?.channels || [],
    history = data?.history || [],
    available = !!data && !live.error;
  const rows = [...history]
    .reverse()
    .filter(
      (r: any) =>
        (channel === 'all' || r.channel === channel) &&
        (status === 'all' || state(r) === status) &&
        (level === 'all' || severity(r) === level) &&
        (period === 'all' || (rowTime(r) !== null && rowTime(r)! >= Date.now() - Number(period) * 86400000)) &&
        [
          title(r),
          r.alert?.details,
          r.alert?.source,
          r.error,
          channelNames[r.channel],
          severity(r),
          state(r),
          r.event,
          r.event === 'test' ? 'Manual channel test' : '',
        ]
          .join(' ')
          .toLowerCase()
          .includes(search.trim().toLowerCase()),
    )
    .sort((a: any, b: any) => (rowTime(b) || 0) - (rowTime(a) || 0));
  const pages = Math.max(1, Math.ceil(rows.length / size)),
    actual = Math.min(page, pages - 1),
    shown = rows.slice(actual * size, actual * size + size);
  useEffect(() => setPage(0), [search, channel, status, level, period, size]);
  const test = async (list: string[]) => {
    if (
      busy ||
      !list.length ||
      !(await confirmChoice(
        'Send real tests to the selected configured channels? Webhook and IFTTT tests can trigger receiver actions.',
      ))
    )
      return;
    setBusy(true);
    setError('');
    setResults([]);
    for (const c of list) {
      try {
        await confirmedApi('/notifications/test', { method: 'POST', body: JSON.stringify({ channel: c }) });
        setResults(old => [...old, { channel: c, success: true, message: 'Test delivered' }]);
      } catch (e: any) {
        if (isActionCancelled(e)) return;
        setResults(old => [...old, { channel: c, success: false, message: e.message }]);
      }
    }
    await live.refresh();
    setBusy(false);
  };
  const configure = (c = '') =>
    navigate('/settings?tab=Connections&section=notifications' + (c ? '&channel=' + encodeURIComponent(c) : ''));
  const stats = [
    [Bell, 'Total Notifications', history.length, 'Recorded delivery entries'],
    [Mail, 'Email', history.filter((r: any) => r.channel === 'email').length, 'Recorded email entries'],
    [MessageCircle, 'Discord', history.filter((r: any) => r.channel === 'discord').length, 'Recorded Discord entries'],
    [Send, 'Telegram', history.filter((r: any) => r.channel === 'telegram').length, 'Recorded Telegram entries'],
    [Clock, 'Pending Alerts', data?.pending ?? 'Unknown', 'Queued automatic deliveries'],
  ];
  const grouped = new Map<string, any>();
  for (const r of rows) {
    const t = rowTime(r);
    if (t === null) continue;
    const d = new Date(t),
      key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const row = grouped.get(key) || {
      day: key,
      critical: 0,
      warning: 0,
      info: 0,
      resolved: 0,
      unknown: 0,
      ...Object.fromEntries(notificationChannels.map(id => [id, 0])),
    };
    const keyName = chartType === 'severity' ? severity(r) : r.channel;
    if (row[keyName] !== undefined) row[keyName]++;
    grouped.set(key, row);
  }
  const chart = [...grouped.values()].sort((a, b) => a.day.localeCompare(b.day)),
    series = chartType === 'severity' ? ['critical', 'warning', 'info', 'resolved', 'unknown'] : notificationChannels;
  return (
    <section className={`notification-overview notification-redesign ${embedded ? 'notification-embedded' : ''}`}>
      {!embedded && (
        <>
          <div className="page-header">
            <div>
              <h1>
                <PageIcon name="alerts" className="page-title-icon" />
                Notifications
              </h1>
              <p>Inspect notification channels, delivery records and alert updates across your homelab.</p>
            </div>
            <div className="header-actions">
              <button
                type="button"
                className="btn secondary"
                aria-busy={!!(busy || live.loading)}
                disabled={busy || live.loading || !available || !channels.length}
                onClick={() => test(channels)}
              >
                <Play size={14} /> {busy ? 'Testing Channels...' : 'Test All Channels'}
              </button>
              <button type="button" className="btn primary" onClick={() => configure()}>
                <Settings size={14} /> Configure Channels
              </button>
            </div>
          </div>
          <div className="notification-stats metric-grid">
            {stats.map(([Icon, label, value, sub]: any) => (
              <Card key={label}>
                <span className="notification-stat-icon">
                  <Icon size={24} />
                </span>
                <div>
                  <small>{label}</small>
                  <strong>{cardValue(available ? value : 'Unknown', live)}</strong>
                  <small className="muted">{sub}</small>
                </div>
              </Card>
            ))}
          </div>
          {navigation}
        </>
      )}
      {(error || live.error) && (
        <div className="notification-error" role="alert">
          <span>{error || `Unable to load notifications: ${live.error}`}</span>
          <button
            type="button"
            className="btn secondary"
            aria-busy={live.loading}
            disabled={live.loading}
            onClick={() => {
              setError('');
              live.refresh();
            }}
          >
            Retry
          </button>
        </div>
      )}
      {!!results.length && (
        <div className="notification-test-results" role="status">
          {results.map(r => (
            <p key={r.channel} className={r.success ? 'positive' : 'error'}>
              {channelNames[r.channel] || r.channel}: {r.message}
            </p>
          ))}
        </div>
      )}
      <div className="notification-workspace">
        <div className="notification-main">
          <Card className="notification-list">
            <div className="notification-toolbar">
              <PageFilter apply={setSearch}>
                <label>
                  <Search size={14} />
                  <input
                    aria-label="Search notifications"
                    placeholder="Search notifications, message or source..."
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                  />
                </label>
              </PageFilter>
              <select aria-label="Notification severity" value={level} onChange={e => setLevel(e.target.value)}>
                <option value="all">All Severities</option>
                {['critical', 'warning', 'info', 'resolved', 'unknown'].map(s => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              <select aria-label="Notification channel" value={channel} onChange={e => setChannel(e.target.value)}>
                <option value="all">All Channels</option>
                {notificationChannels.map(c => (
                  <option value={c} key={c}>
                    {channelNames[c]}
                  </option>
                ))}
              </select>
              <select aria-label="Delivery status" value={status} onChange={e => setStatus(e.target.value)}>
                <option value="all">All Status</option>
                <option value="sent">Sent</option>
                <option value="failed">Failed</option>
                <option value="pending">Pending</option>
              </select>
              <select aria-label="Notification period" value={period} onChange={e => setPeriod(e.target.value)}>
                <option value="all">All Stored</option>
                <option value="7">Last 7 days</option>
                <option value="30">Last 30 days</option>
              </select>
              <RefreshButton
                type="button"
                className="notification-icon-button"
                aria-label="Refresh notifications"
                title="Refresh notifications"
                aria-busy={busy || live.loading}
                disabled={busy || live.loading}
                onClick={() => live.refresh()}
              >
                <RefreshCw size={15} />
              </RefreshButton>
            </div>
            <div
              className="table-wrap"
              tabIndex={0}
              role="region"
              aria-label="AlertNotifications table, scroll horizontally for all columns"
            >
              <table className="notification-table single-line-table">
                <thead>
                  <tr>
                    {[
                      'Date & Time',
                      'Severity / Event',
                      'Title',
                      'Message',
                      'Source',
                      'Channel',
                      'Status',
                      'Actions',
                    ].map(t => (
                      <th key={t}>{t}</th>
                    ))}
                  </tr>
                </thead>
                <SelectionBody>
                  {shown.map((r: any, i: number) => {
                    const Icon = icon(r.channel);
                    return (
                      <InspectableRow
                        key={r.id || i}
                        onInspect={() => setSelected(r)}
                        aria-label={`Notification ${r.id || i}`}
                      >
                        <td>
                          {date(r.sentAt || r.createdAt)}
                          {!r.sentAt && r.error && r.nextAttempt && <small>Retry: {date(r.nextAttempt)}</small>}
                        </td>
                        <td>
                          <Badge
                            tone={
                              severity(r) === 'critical'
                                ? 'red'
                                : severity(r) === 'warning'
                                  ? 'yellow'
                                  : severity(r) === 'resolved'
                                    ? 'green'
                                    : severity(r) === 'unknown'
                                      ? 'gray'
                                      : 'blue'
                            }
                          >
                            {severity(r)}
                          </Badge>
                        </td>
                        <td>
                          <button type="button" className="notification-title" onClick={() => setSelected(r)}>
                            {title(r)}
                          </button>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="notification-message"
                            title={r.error || r.alert?.details || ''}
                            onClick={() => setSelected(r)}
                          >
                            {r.error ||
                              r.alert?.details ||
                              (r.event === 'test' ? 'Manual channel test' : 'Message not reported')}
                          </button>
                        </td>
                        <td>{r.alert?.source || (r.event === 'test' ? 'Channel test' : 'Not reported')}</td>
                        <td>
                          <span className={`notification-channel-pill ${r.channel}`}>
                            <NotificationChannelIcon channel={r.channel} size={15} />
                            {channelNames[r.channel] || r.channel}
                          </span>
                        </td>
                        <td>
                          <Badge tone={state(r) === 'sent' ? 'green' : state(r) === 'failed' ? 'red' : 'yellow'}>
                            {state(r)}
                          </Badge>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="notification-icon-button"
                            aria-label={`Notification details ${r.id || i}`}
                            title="Delivery details"
                            onClick={() => setSelected(r)}
                          >
                            <Eye size={15} />
                          </button>
                        </td>
                      </InspectableRow>
                    );
                  })}
                </SelectionBody>
              </table>
            </div>
            {!rows.length && (
              <div className="notification-empty">
                <Bell size={28} />
                <b>
                  {live.loading ? (
                    <ReportLoading inline />
                  ) : live.error ? (
                    'Notification inventory unavailable'
                  ) : (
                    'No matching delivery records'
                  )}
                </b>
                <small>
                  {live.error
                    ? 'Use Retry to request delivery diagnostics again.'
                    : 'Try another filter or send a test to a configured channel.'}
                </small>
              </div>
            )}
            <Pagination
              className="notification-pagination"
              label="Notifications"
              total={rows.length}
              page={actual}
              pageSize={size}
              onPageChange={setPage}
              onPageSizeChange={setSize}
            />
          </Card>
          {!embedded && (
            <Card className="notification-footer">
              <Info size={25} />
              <div>
                <b>Stay Connected</b>
                <p>
                  Review recorded deliveries and configure channels to receive important alert updates. History contains
                  up to 200 retained queue entries.
                </p>
              </div>
              <button type="button" className="btn secondary" onClick={() => configure()}>
                Configuration Help <ArrowRight size={12} />
              </button>
            </Card>
          )}
        </div>
        {!embedded && (
          <aside className="notification-side">
            <Card>
              <div className="widget-title">
                <h3>Notification Channels</h3>
                <button type="button" onClick={() => configure()}>
                  Setup Help <ArrowRight size={12} />
                </button>
              </div>
              {notificationChannels.map(c => {
                const Icon = icon(c);
                return (
                  <div className="notification-channel-row" key={c}>
                    <span className={`notification-channel-icon ${c}`}>
                      <NotificationChannelIcon channel={c} size={20} />
                    </span>
                    <span>
                      <b>{channelNames[c]}</b>
                      <small>{`Deliver to ${channelNames[c]}`}</small>
                    </span>
                    <Badge tone={available && channels.includes(c) ? 'green' : 'gray'}>
                      {!available ? 'Unknown' : channels.includes(c) ? 'Configured' : 'Not configured'}
                    </Badge>
                    <button
                      type="button"
                      className="notification-icon-button"
                      aria-label={`Configure ${c}`}
                      title="Channel setup"
                      onClick={() => configure(c)}
                    >
                      <Settings size={14} />
                    </button>
                  </div>
                );
              })}
              <button type="button" className="btn secondary notification-wide" onClick={() => configure()}>
                <Settings size={14} /> Configure Channels
              </button>
            </Card>
            <Card className="notification-settings">
              <h3>Delivery Settings</h3>
              <div>
                <span>
                  <Bell size={17} /> Configured Channels
                </span>
                <b>{available ? `${channels.length} / ${notificationChannels.length}` : 'Unknown'}</b>
              </div>
              <div>
                <span>
                  <Clock size={17} /> Pending Alerts
                </span>
                <b>{available ? (data.pending ?? 'Unknown') : 'Unknown'}</b>
              </div>
              <div>
                <span>
                  <Mail size={17} /> Last Sent
                </span>
                <small>{available ? date(data.lastSent) : 'Unknown'}</small>
              </div>
              <label>
                Test Channel
                <select
                  aria-label="Test notification channel"
                  value={helpChannel}
                  onChange={e => setHelpChannel(e.target.value)}
                >
                  {notificationChannels.map(c => (
                    <option key={c} value={c}>
                      {channelNames[c]}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="btn secondary notification-wide"
                aria-busy={!!busy}
                disabled={busy || !available || !channels.includes(helpChannel)}
                onClick={() => test([helpChannel])}
              >
                <Play size={14} /> Send Test
              </button>
              {data?.incomplete?.map((r: string, i: number) => (
                <p className="error" key={i}>
                  {r}
                </p>
              ))}
            </Card>
            <Card className="notification-statistics">
              <div className="widget-title">
                <h3>Notification Statistics</h3>
                <select
                  aria-label="Notification chart grouping"
                  value={chartType}
                  onChange={e => setChartType(e.target.value)}
                >
                  <option value="severity">By Severity</option>
                  <option value="channel">By Channel</option>
                </select>
              </div>
              {chart.length ? (
                <ResponsiveContainer width="100%" height={155}>
                  <BarChart data={chart}>
                    <CartesianGrid stroke="#22384b" vertical={false} />
                    <XAxis
                      dataKey="day"
                      tickFormatter={v =>
                        new Date(v + 'T00:00:00').toLocaleDateString([], { month: 'short', day: 'numeric' })
                      }
                      minTickGap={28}
                      tick={{ fontSize: 8 }}
                    />
                    <YAxis width={25} allowDecimals={false} tick={{ fontSize: 9 }} />
                    <Tooltip contentStyle={{ background: '#0e1c2b', border: '1px solid #294158' }} />
                    {series.map(s => (
                      <Bar key={s} dataKey={s} stackId="delivery" fill={colors[s]} isAnimationActive={false} />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <div className="notification-empty">
                  <small>No dated delivery records for this view.</small>
                </div>
              )}
              <div className="notification-chart-legend">
                {series.map(s => (
                  <span key={s}>
                    <i style={{ background: colors[s] }} />
                    {s}
                  </span>
                ))}
              </div>
            </Card>
          </aside>
        )}
      </div>

      <Modal open={!!selected} title="Notification Delivery Details" onClose={() => setSelected(null)}>
        {selected && (
          <div className="notification-detail">
            <h3>{title(selected)}</h3>
            <p>{selected.error || selected.alert?.details || 'No message details reported.'}</p>
            <dl>
              {Object.entries({
                Channel: channelNames[selected.channel] || selected.channel,
                Status: state(selected),
                Event: selected.event,
                Severity: severity(selected),
                Source: selected.alert?.source || 'Not reported',
                Created: date(selected.createdAt),
                Delivered: date(selected.sentAt),
                'Next Retry': date(selected.nextAttempt),
                Metadata:
                  selected.metadataSource === 'current-alert'
                    ? 'Current linked alert'
                    : selected.metadataSource === 'delivery-snapshot'
                      ? 'Captured at queue time'
                      : 'Not reported',
              }).map(([key, value]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{String(value ?? 'Not reported')}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
      </Modal>
    </section>
  );
}
