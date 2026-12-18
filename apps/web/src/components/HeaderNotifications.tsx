import RefreshButton from './RefreshButton';
import ReportLoading from './ReportLoading';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Bell, AlertTriangle, Check, RefreshCw, X, Activity } from 'lucide-react';
import { api } from '../api';
import { useApi } from '../hooks';
const stamp = (value: string) =>
  value && !Number.isNaN(Date.parse(value)) ? new Date(value).toLocaleString() : 'Time not reported';
export default function HeaderNotifications() {
  const live = useApi<any>('/header-notifications', null, 10000),
    [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const box = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLDivElement>(null),
    location = useLocation(),
    data = live.data;
  const close = () => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    setOpen(false);
  }, [location.pathname, location.search]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
        if (!box.current?.contains(e.target as Node)) setOpen(false);
      },
      key = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          close();
        }
        if (e.key === 'Tab') {
          const controls = Array.from(
              panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),a[href]') || [],
            ),
            first = controls[0],
            last = controls.at(-1);
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last?.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first?.focus();
          }
        }
      };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', key);
    panel.current?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  useEffect(() => {
    const update = () => {
        void live.refresh();
      },
      visible = () => {
        if (document.visibilityState === 'visible') update();
      };
    window.addEventListener('iclusters-api-write', update);
    window.addEventListener('iclusters-update-status', update);
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', visible);
    return () => {
      window.removeEventListener('iclusters-api-write', update);
      window.removeEventListener('iclusters-update-status', update);
      window.removeEventListener('focus', update);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [live.refresh]);
  const read = async () => {
    if (busy || !data || live.error) return;
    setBusy(true);
    setError('');
    try {
      await api('/header-notifications/read', {
        method: 'POST',
        body: JSON.stringify({ sequence: data.latestSequence }),
      });
      await live.refresh();
    } catch (e: any) {
      setError(e.message || 'Activity could not be marked read.');
    } finally {
      setBusy(false);
    }
  };
  const attention = data?.attentionCount || 0,
    acknowledged =
      data?.acknowledgedCount ?? data?.attention?.filter((row: any) => row.status === 'acknowledged').length ?? 0,
    unread = data?.unreadCount || 0,
    count = Math.max(0, attention - acknowledged),
    label = live.error
      ? 'Notifications unavailable'
      : data
        ? `${count} items need attention, ${acknowledged} acknowledged alerts, ${unread} unread activities`
        : 'Loading notifications';
  return (
    <div className="header-notifications" ref={box}>
      <button
        type="button"
        className={`icon-btn notification-bell ${count ? 'needs-attention' : ''}`}
        ref={trigger}
        aria-label={`Notifications: ${label}`}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="header-notification-panel"
        onClick={() => setOpen(v => !v)}
      >
        <Bell size={19} />
        {!live.error && count > 0 && (
          <span className="notification-bell-count" aria-hidden="true">
            {count > 99 ? '99+' : count}
          </span>
        )}
        {live.error && (
          <span className="notification-bell-error" aria-hidden="true">
            !
          </span>
        )}
      </button>
      <span className="notification-announcement" role="status" aria-live="polite" aria-atomic="true">
        {label}
      </span>
      {open && (
        <div
          id="header-notification-panel"
          className="header-notification-panel"
          role="dialog"
          aria-modal="false"
          aria-label="Notifications"
          tabIndex={-1}
          ref={panel}
        >
          <div className="header-notification-title">
            <h2>Notifications</h2>
            <button type="button" className="icon-btn" aria-label="Close notifications" onClick={close}>
              <X size={17} />
            </button>
          </div>
          <p className="header-notification-summary">
            {live.error ? (
              'Notification status unavailable. Previous observations are shown below.'
            ) : data ? (
              `${count} need attention · ${acknowledged} acknowledged · ${unread} unread activities`
            ) : (
              <ReportLoading />
            )}
          </p>
          <p className="header-notification-note">
            Acknowledged alerts do not count toward the bell badge. They remain listed until monitoring confirms
            recovery or their monitoring configuration is removed. Reading recent activity does not acknowledge alerts.
          </p>
          {(error || live.error) && (
            <p role="alert" className="error">
              {error || live.error}
            </p>
          )}
          <div className="header-notification-actions">
            <RefreshButton
              type="button"
              className="btn secondary"
              aria-busy={busy || live.loading}
              disabled={busy || live.loading}
              onClick={() => live.refresh()}
            >
              <RefreshCw size={14} />
              Refresh
            </RefreshButton>
            <button
              type="button"
              className="btn secondary"
              aria-busy={!!busy}
              disabled={busy || !data || !unread || !!live.error}
              onClick={read}
            >
              <Check size={14} />
              {busy ? 'Saving…' : 'Mark activity read'}
            </button>
          </div>
          <div className="header-notification-scroll">
            <section aria-label="Unresolved alerts">
              <h3>
                <AlertTriangle size={15} />
                Unresolved alerts
              </h3>
              {data?.attention?.map((row: any) => (
                <Link key={row.id} className={`header-notification-item ${row.severity}`} to={row.link}>
                  <span>
                    <b>{row.title}</b>
                    <small>{row.status === 'acknowledged' ? 'Acknowledged · still unresolved' : 'Unresolved'}</small>
                  </span>
                  <p>{row.message}</p>
                  {row.details && <p>{row.details}</p>}
                  {(row.verification === 'unverified' || live.error) && (
                    <small>Current condition unverified. Open the related page to check.</small>
                  )}
                  <time>First reported: {stamp(row.time)}</time>
                  {row.lastVerified && <small>Last confirmed: {stamp(row.lastVerified)}</small>}
                </Link>
              ))}
              {data && !attention && <p className="header-notification-empty">No unresolved alerts.</p>}
              {attention > (data?.attention?.length || 0) && (
                <p className="header-notification-note">
                  Showing the first {data.attention.length} of {attention} unresolved items.
                </p>
              )}
            </section>
            <section aria-label="Recent activity">
              <h3>
                <Activity size={15} />
                Recent activity
              </h3>
              {data?.activity?.map((row: any) => (
                <Link
                  key={row.id}
                  className={`header-notification-item ${row.unread ? 'unread' : ''} ${row.status === 'failed' ? 'warning' : ''}`}
                  to={row.link}
                >
                  <span>
                    <b>{row.title}</b>
                    <small>
                      {row.unread
                        ? 'Unread'
                        : row.status === 'resolved'
                          ? 'Recovered'
                          : row.status === 'closed'
                            ? 'Closed'
                            : 'Read'}
                    </small>
                  </span>
                  <p>{row.message}</p>
                  <time>{stamp(row.time)}</time>
                </Link>
              ))}
              {data && !data.activity?.length && <p className="header-notification-empty">No recorded activity yet.</p>}
            </section>
          </div>
          <div className="header-notification-footer">
            <Link to="/alerts">View all alerts</Link>
            <Link to="/alerts?tab=Alert%20History">Alert history</Link>
          </div>
          <small className="header-notification-note">
            Updates every 10 seconds while signed in. Monitoring observations follow the scan interval. Showing recent
            retained activity; this is not a complete audit log.
          </small>
        </div>
      )}
    </div>
  );
}
