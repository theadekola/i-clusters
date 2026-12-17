import { createPortal } from 'react-dom';
import { Modal } from './UI';
import { isSoftwareUpdating, setSoftwareUpdating, updatingMessage } from '../software-update-state';
import { useInstallationWakeLock } from '../installation-wake-lock';
import { Download, LoaderCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { version as bundledVersion } from '../../package.json';
export default function UpdateButton({ showLabel = false }: { showLabel?: boolean }) {
  const [closing, setClosing] = useState('');
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<any>(null),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false),
    [statusError, setStatusError] = useState(''),
    [checking, setChecking] = useState(false),
    [transient, setTransient] = useState(false),
    [requested, setRequested] = useState(false),
    [reconnecting, setReconnecting] = useState(false);
  const detected = useRef(''),
    started = useRef(false),
    previous = useRef(''),
    retry = useRef<() => void>(() => {}),
    check = useRef<{ checkedAt: string; checkId?: string; time: number } | null>(null);
  const notice = (text: string, temporary = false) => {
    setMessage(text);
    setTransient(temporary);
  };
  useEffect(() => {
    if (!message || !transient) return;
    const timer = window.setTimeout(() => setMessage(''), 5000);
    return () => window.clearTimeout(timer);
  }, [message, transient]);
  useEffect(() => {
    let active = true,
      inFlight = false;
    const poll = async () => {
      if (inFlight) return;
      inFlight = true;
      setChecking(true);
      try {
        const result = await api('/updates');
        if (!active) return;
        setStatus(result);
        setStatusError('');
        setReconnecting(false);
        if (result.available && result.enabled && result.state !== 'checking' && !result.checking) {
          const release = result.latest || 'available';
          if (detected.current !== release) {
            detected.current = release;
            if (!check.current && showLabel)
              notice('A new update is available. Open the update button to review it.', true);
            if (
              !check.current &&
              !showLabel &&
              result.state === 'ready' &&
              !result.pending &&
              result.channel === 'stable' &&
              result.latestVersion
            ) {
              try {
                const key = 'iclusters-stable-notice:' + result.latestVersion;
                if (!localStorage.getItem(key)) {
                  localStorage.setItem(key, 'shown');
                  setOpen(true);
                }
              } catch {
                setOpen(true);
              }
            }
            window.dispatchEvent(new Event('iclusters-update-status'));
          }
        } else if (!result.available) detected.current = '';
        if (result.state === 'failed' || (result.state === 'completed' && !result.available)) {
          result.pending = false;
          if (result.state === 'completed')
            setMessage(text => (text === updatingMessage ? 'Update installed and health checks passed.' : text));
          setSoftwareUpdating(false);
        } else if (result.pending || result.state === 'updating') setSoftwareUpdating(true);
        if (started.current && result.current !== previous.current && ['ready', 'completed'].includes(result.state)) {
          started.current = false;
          setBusy(false);
          setSoftwareUpdating(false);
          window.location.reload();
          return;
        }
        if (check.current) {
          if (
            result.state !== 'checking' &&
            !result.checking &&
            (check.current.checkId && result.checkId
              ? result.checkId === check.current.checkId
              : result.checkedAt !== check.current.checkedAt)
          ) {
            check.current = null;
            setRequested(false);
            notice(
              result.state === 'failed'
                ? result.message
                : result.available
                  ? 'A new update is available. Open the update button to review it.'
                  : result.message && result.message !== 'Up to date.'
                    ? result.message
                    : 'No new updates. i-Clusters is up to date.',
              result.state !== 'failed',
            );
          } else if (Date.now() - check.current.time > 150000) {
            check.current = null;
            setRequested(false);
            notice('The update check did not finish. Check the updater service and try again.');
          }
        }
        if (result.state === 'failed') {
          started.current = false;
          setBusy(false);
          if (!check.current) notice(result.message);
        } else if (started.current && !result.pending && result.state !== 'updating') {
          started.current = false;
          setBusy(false);
          setSoftwareUpdating(false);
          notice(result.message, true);
        }
      } catch (e: any) {
        if (active && check.current && Date.now() - check.current.time > 150000) {
          check.current = null;
          setRequested(false);
          notice('The update check did not finish. Check the updater service and try again.');
        }
        if (active && isSoftwareUpdating()) {
          setReconnecting(true);
          setStatusError('');
          notice(updatingMessage);
        } else if (active) {
          if (started.current) {
            started.current = false;
            setBusy(false);
            setStatusError('The server has not reconnected. Check update progress on the host before retrying.');
          } else setStatusError(e.message || 'Update status is unavailable. Retry the connection.');
        }
      } finally {
        inFlight = false;
        if (active) setChecking(false);
      }
    };
    retry.current = () => {
      void poll();
    };
    void poll();
    const timer = window.setInterval(
      () => {
        void poll();
      },
      requested ? 1000 : 10000,
    );
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [requested, showLabel]);
  useEffect(() => {
    if (!open) return;
    const refresh = () => retry.current();
    if (!statusError) refresh();
    window.addEventListener('iclusters-session-closed', refresh);
    return () => window.removeEventListener('iclusters-session-closed', refresh);
  }, [open]);
  const disconnect = async (id: string) => {
    if (!window.confirm('Disconnect this session? This may interrupt commands or file transfers.')) return;
    setClosing(id);
    notice('');
    try {
      // Updates belong to the controller even when reviewing from a cluster page.
      await api(`/ssh/session/${encodeURIComponent(id)}`, { method: 'DELETE', clusterProfile: 'default' });
    } catch (e: any) {
      if (e.status !== 404) notice(e.message);
    } finally {
      setClosing('');
      retry.current();
    }
  };
  const update = async () => {
    notice('');
    setBusy(true);
    try {
      if (!status?.enabled && !status?.configured) {
        notice(status?.message || 'Update service unavailable.');
        setBusy(false);
        return;
      }
      if (!status.available || !status.enabled || ['failed', 'error'].includes(status.state)) {
        const result = await api('/updates/check', { method: 'POST' });
        check.current = { checkedAt: result.checkedAt ?? status.checkedAt, checkId: result.checkId, time: Date.now() };
        notice('Checking GitHub for updates…');
        setRequested(true);
        setBusy(false);
        return;
      }
      previous.current = status.current;
      started.current = true;
      setSoftwareUpdating(true);
      await api('/updates', { method: 'POST', body: JSON.stringify({ revision: status.latest }) });
      notice('Update queued. i-Clusters will reconnect automatically when the server restarts.');
    } catch (e: any) {
      if (e.updating) {
        notice(updatingMessage);
        return;
      }
      started.current = false;
      setSoftwareUpdating(false);
      setBusy(false);
      if (e.status === 409) retry.current?.();
      notice(e.message);
    }
  };
  const scanning = requested || status?.checking || status?.state === 'checking';
  const running = busy || status?.pending || status?.state === 'updating' || isSoftwareUpdating();
  const installable = status?.enabled && status?.available && !['failed', 'error'].includes(status?.state);
  const awake = useInstallationWakeLock(!!running);
  const percent =
    status?.state === 'completed' && !status?.available
      ? 100
      : ['updating', 'failed'].includes(status?.state) &&
          typeof status?.progress?.percent === 'number' &&
          Number.isFinite(status.progress.percent)
        ? Math.max(0, Math.min(100, status.progress.percent))
        : undefined;
  const completed = status?.state === 'completed' && !status?.available;
  const stage = reconnecting
    ? 'Waiting for the server to reconnect'
    : (running && status?.state !== 'updating' ? 'Waiting for the controller updater' : status?.progress?.stage) ||
      (running ? 'Waiting for updater progress' : scanning ? 'Checking for updates' : '');
  if (!open && !showLabel && !running && (!status?.available || !status?.enabled || !!statusError)) return null;
  return (
    <div className="software-update">
      <button
        type="button"
        className="btn secondary update-button"
        onClick={() => setOpen(true)}
        aria-busy={running || scanning}
        disabled={!status && !statusError}
        aria-label={
          statusError
            ? 'Retry update status'
            : running
              ? 'Updating software'
              : scanning
                ? 'Checking for software updates'
                : installable
                  ? 'Review software update'
                  : 'Check for software updates'
        }
        title={status?.message || 'Check for software updates'}
      >
        {running || scanning ? (
          <LoaderCircle size={20} className="update-spinner" aria-hidden="true" />
        ) : (
          <Download size={20} aria-hidden="true" />
        )}
        {showLabel && (
          <span>
            {statusError
              ? 'Retry update status'
              : running
                ? 'Updating…'
                : scanning
                  ? 'Checking…'
                  : installable
                    ? 'Review Update'
                    : 'Check for Updates'}
          </span>
        )}
        {status?.available && <span className="update-dot" aria-label="New update available" />}
      </button>
      {open &&
        createPortal(
          <Modal open title="Software update" onClose={() => setOpen(false)}>
            <div className="software-update-review">
              <p>
                {running
                  ? 'The update is in progress. This page reconnects automatically when the server restarts.'
                  : installable
                    ? 'Review the available i-Clusters update, then install it below.'
                    : 'Check for a published i-Clusters release.'}
              </p>
              {installable && (
                <p aria-live="polite">
                  {status.activeConnections > 0
                    ? 'Close active SSH and SFTP sessions before installing this update. Active connections: ' +
                      status.activeConnections
                    : 'The controller will restart briefly. Finish terminal work and file transfers before installing.'}
                </p>
              )}
              {installable && status.activeConnections > 0 && (
                <>
                  {status.connections?.map(({ id, mode, target }: { id: string; mode: string; target: string }) => (
                    <div
                      key={id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        marginBottom: 8,
                      }}
                    >
                      <span style={{ overflowWrap: 'anywhere' }}>
                        {mode === 'sftp' ? 'SFTP' : 'SSH'} · {target}
                      </span>
                      <button
                        type="button"
                        className="btn secondary"
                        disabled={!!closing || running}
                        onClick={() => disconnect(id)}
                      >
                        Disconnect
                      </button>
                    </div>
                  ))}
                  {status.activeConnections > (status.connections?.length ?? 0) && (
                    <p className="muted">Other connections must finish or be closed from their original session.</p>
                  )}
                  <button
                    type="button"
                    className="btn secondary"
                    disabled={checking || !!closing}
                    onClick={() => retry.current()}
                  >
                    Refresh connections
                  </button>
                </>
              )}
              <dl>
                <dt>Software version</dt>
                <dd>{status?.version || bundledVersion}</dd>
                {status?.buildNumber && (
                  <>
                    <dt>Build number</dt>
                    <dd>{status.buildNumber}</dd>
                  </>
                )}
                <dt>Installed revision</dt>
                <dd>
                  <code>{status?.current || 'Not reported'}</code>
                </dd>
                {status?.channel && (
                  <>
                    <dt>Release channel</dt>
                    <dd>{status.channel === 'stable' ? 'Stable' : 'Development'}</dd>
                  </>
                )}
                {status?.latestVersion && (
                  <>
                    <dt>Available version</dt>
                    <dd>{status.latestVersion}</dd>
                    <dt>Release notes</dt>
                    <dd>
                      <a
                        href={
                          'https://github.com/theadekola/i-clusters/releases/tag/v' +
                          encodeURIComponent(status.latestVersion)
                        }
                        target="_blank"
                        rel="noreferrer"
                      >
                        View published release
                      </a>
                    </dd>
                  </>
                )}
                <dt>Available revision</dt>
                <dd>
                  <code>{status?.latest || 'Not reported'}</code>
                </dd>
                {status?.checkedAt && Number.isFinite(Date.parse(status.checkedAt)) && (
                  <>
                    <dt>Last checked</dt>
                    <dd>{new Date(status.checkedAt).toLocaleString()}</dd>
                  </>
                )}
              </dl>
              {!!status?.changes?.length && (
                <>
                  <h4>Update information</h4>
                  <ul>
                    {status.changes.map((change: string, index: number) => (
                      <li key={index}>{change.replace(/\s+\(#\d+\)\s*$/, '')}</li>
                    ))}
                  </ul>
                </>
              )}
              {!message && status?.message && <p>{status.message}</p>}
              {(running || scanning || completed || status?.state === 'failed') && (
                <section className="software-install-progress" aria-label="Software update progress">
                  <div>
                    <strong>{stage || status?.message}</strong>
                    {!reconnecting && percent != null && <b>{percent}%</b>}
                  </div>
                  <progress
                    aria-label="Software update stage progress"
                    max={100}
                    value={!reconnecting && !scanning ? percent : undefined}
                  />
                  <p role="status">
                    {reconnecting
                      ? 'The dashboard cannot read live progress while services restart. It will reconnect automatically.'
                      : completed
                        ? 'Update installed and health checks passed.'
                        : running
                          ? 'The updater is working on this stage. Downloads and builds can take several minutes.'
                          : scanning
                            ? 'Checking for published releases…'
                            : 'Update stopped. Review the reported error before retrying.'}
                  </p>
                  {status?.progress?.updatedAt && (
                    <small className="muted">
                      Last confirmed stage: {new Date(status.progress.updatedAt).toLocaleTimeString()}
                    </small>
                  )}
                </section>
              )}

              {(statusError || message) && (
                <p
                  role={statusError || status?.state === 'failed' ? 'alert' : 'status'}
                  className={statusError ? 'error' : ''}
                >
                  {statusError || message}
                </p>
              )}
              {awake && <p className="muted">{awake}</p>}
              <div className="modal-actions">
                <button type="button" className="btn secondary" onClick={() => setOpen(false)}>
                  {installable && !running ? 'Remind me later' : 'Close'}
                </button>
                <button
                  type="button"
                  className="btn primary"
                  aria-busy={running || scanning || checking}
                  disabled={
                    running ||
                    scanning ||
                    checking ||
                    (!status && !statusError) ||
                    (!statusError && installable && status.activeConnections > 0)
                  }
                  onClick={statusError ? () => retry.current() : update}
                >
                  {installable ? 'Update Software' : statusError ? 'Retry update status' : 'Check for Updates'}
                </button>
              </div>
            </div>
          </Modal>,
          document.body,
        )}
    </div>
  );
}
