import { clusterStorageKey } from '../cluster-context';
import { isActionCancelled } from '../action-cancellation';
import RefreshButton from './RefreshButton';
import './docker-updates.css';
import { useInstallationWakeLock } from '../installation-wake-lock';
import { useEffect, useRef, useState } from 'react';
import { Download, RefreshCw, AlertCircle } from 'lucide-react';
import { useApi } from '../hooks';
import { api, confirmedApi } from '../api';
import { Card, Badge, Modal, PageHeader } from './UI';
const updateRefresh = (data: any) => (data?.checking ? 2000 : 30000);
export default function DockerUpdates({
  renderActions,
  owner,
  onUpdated,
  userId,
  hostSelector,
  navigation,
  onTrackingChange,
}: {
  onTrackingChange?: (tracking: boolean) => void;
  renderActions?: (actions: React.ReactNode) => React.ReactNode;
  owner: boolean;
  onUpdated: () => void;
  userId?: string;
  hostSelector?: React.ReactNode;
  navigation?: React.ReactNode;
}) {
  const live = useApi<any>(
      '/docker/updates',
      { rows: [], settings: { enabled: true, intervalHours: 6 } },
      updateRefresh,
    ),
    [busy, setBusy] = useState(false),
    [reviewing, setReviewing] = useState(''),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [review, setReview] = useState<any>(null),
    [success, setSuccess] = useState(''),
    [accepted, setAccepted] = useState(false),
    [operation, setOperation] = useState<any>(null),
    [progress, setProgress] = useState<any>(null),
    [progressError, setProgressError] = useState(''),
    [elapsed, setElapsed] = useState(0);
  const tracking = !!operation;
  useEffect(() => {
    onTrackingChange?.(tracking);
    return () => onTrackingChange?.(false);
  }, [tracking, onTrackingChange]);
  const automaticRequested = useRef(false);
  useEffect(() => {
    if (!owner || live.loading || live.data.settings.enabled || automaticRequested.current) return;
    automaticRequested.current = true;
    void configure({ ...live.data.settings, enabled: true });
  }, [owner, live.loading, live.data.settings.enabled]);
  const awake = useInstallationWakeLock(!!operation && busy);
  const installationKey = userId
    ? clusterStorageKey(
        'iclusters-docker-install:' +
          JSON.stringify([userId, localStorage.getItem(clusterStorageKey('iclusters_docker_host')) || '']),
      )
    : '';
  const finish = (result: any) => {
    setProgress({ percent: 100, stage: 'Update installed and verified', status: 'completed' });
    setSuccess('100% · ' + result.message + (result.warning ? ' ' + result.warning : ''));
    setError('');
    setBusy(false);
  };
  useEffect(() => {
    if (operation || !owner || !installationKey) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(installationKey) || 'null');
      if (
        saved?.operation?.queued &&
        saved.operation.host === (localStorage.getItem(clusterStorageKey('iclusters_docker_host')) || '') &&
        /^[a-zA-Z0-9-]{16,80}$/.test(saved.operation.id) &&
        saved.review?.containerId === saved.operation.containerId &&
        Date.now() - saved.operation.started < 3600000
      ) {
        setReview(saved.review);
        setOperation(saved.operation);
        setAccepted(true);
        setBusy(true);
        setProgress({ percent: 0, stage: 'Reconnecting to installation progress', status: 'running' });
      }
    } catch {}
  }, [owner, installationKey]);
  useEffect(() => {
    if (installationKey && operation?.queued && review)
      try {
        sessionStorage.setItem(installationKey, JSON.stringify({ operation, review }));
      } catch {}
  }, [installationKey, operation, review]);
  useEffect(() => {
    if (!operation || !busy) return;
    let active = true,
      pending = false,
      controller: AbortController | undefined;
    const poll = async () => {
      if (pending) return;
      pending = true;
      controller = new AbortController();
      const timeout = window.setTimeout(() => controller?.abort(), 10000);
      try {
        const result = await api(
          `/docker/updates/${encodeURIComponent(operation.containerId)}/progress?operation=${encodeURIComponent(operation.id)}`,
          { signal: controller.signal, headers: { 'X-IClusters-Docker-Host': operation.host } },
        );
        if (active) {
          const current = result.progress;
          if (current) {
            setProgress(current);
            setProgressError('');
            if (current.status === 'completed' && current.result) finish(current.result);
            else if (current.status === 'interrupted') {
              setError(
                'The controller restarted during this update. Review the container, then recover this attempt before starting another update.',
              );
              setBusy(false);
            } else if (current.status === 'failed') {
              setError(
                current.error ||
                  'Installation failed. The original container may have been restored; review its state before retrying.',
              );
              setBusy(false);
            }
          } else if (operation.queued) {
            setProgress({ percent: 0, status: 'unknown', stage: 'Installation tracking is unavailable' });
            setError(
              'The server no longer has this installation result, possibly after a restart. Inspect the container before starting another update.',
            );
            setBusy(false);
          }
        }
      } catch (e: any) {
        if (isActionCancelled(e)) return;
        if (active) {
          if ([401, 403, 404].includes(e.status)) {
            setProgress((p: any) => ({
              ...p,
              status: 'unknown',
              stage: 'Installation progress is no longer accessible',
            }));
            setError(
              'The installation result is unavailable with this session or server version. The background job may still be running. Ask an owner to inspect the container before retrying.',
            );
            setBusy(false);
          } else
            setProgressError(
              'Progress connection interrupted. The background installation can continue; reconnecting…',
            );
        }
      } finally {
        window.clearTimeout(timeout);
        pending = false;
      }
    };
    void poll();
    const timer = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - operation.started) / 1000));
      void poll();
    }, 1500);
    return () => {
      active = false;
      controller?.abort();
      window.clearInterval(timer);
    };
  }, [operation, busy]);
  const progressPanel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (operation) progressPanel.current?.scrollIntoView?.({ block: 'nearest' });
  }, [operation]);
  const check = async () => {
    setBusy(true);
    setError('');
    try {
      await api('/docker/updates/check', { method: 'POST', body: '{}' });
      await live.refresh();
      setMessage('Checking the selected Docker host directly. Results appear as each image check completes.');
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const configure = async (next: any) => {
    setBusy(true);
    setError('');
    try {
      await api('/docker/updates/settings', { method: 'PUT', body: JSON.stringify(next) });
      await live.refresh();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const open = async (row: any) => {
    if (busy) return;
    setReviewing(row.containerId);
    setBusy(true);
    setError('');
    setAccepted(false);
    setSuccess('');
    try {
      const host = localStorage.getItem(clusterStorageKey('iclusters_docker_host')) || '';
      setReview({ ...(await api('/docker/updates/' + encodeURIComponent(row.containerId) + '/plan')), hostId: host });
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setReviewing('');
      setBusy(false);
    }
  };
  const install = async () => {
    if (!review || busy || !accepted) return;
    if (review.hostId !== (localStorage.getItem(clusterStorageKey('iclusters_docker_host')) || '')) {
      setError('The selected Docker host changed. Reopen this update on its original host.');
      return;
    }
    const id =
        globalThis.crypto?.randomUUID?.() ||
        `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`,
      job = { id, host: review.hostId, containerId: review.containerId, started: Date.now(), queued: false };
    let queued = false;
    setOperation(job);
    setProgress({ percent: 0, stage: 'Waiting for approval and installation to start', status: 'running' });
    setProgressError('');
    setElapsed(0);
    setBusy(true);
    setError('');
    try {
      const r = await confirmedApi('/docker/updates/' + encodeURIComponent(review.containerId) + '/install', {
        method: 'POST',
        body: JSON.stringify({
          imageId: review.imageId,
          remoteDigest: review.remoteDigest,
          configDigest: review.configDigest,
          operationId: id,
          background: true,
        }),
      });
      if (r.result?.jobId) {
        queued = true;
        setOperation({ ...job, queued: true });
      } else if (r.result?.message) finish(r.result);
      else throw Error('The installation response did not contain a verified result.');
    } catch (e: any) {
      if (isActionCancelled(e)) {
        setOperation(null);
        setProgress(null);
        setProgressError('');
        setAccepted(false);
        return;
      }
      if (!e.status) {
        queued = true;
        setOperation({ ...job, queued: true });
        setProgressError(
          'Installation acknowledgement was interrupted. Checking the existing attempt; no duplicate update will be started.',
        );
      } else {
        setError(e.message);
        setProgress((p: any) => ({
          ...p,
          status: 'failed',
          stage: 'Installation did not complete. Review the result below.',
        }));
      }
    } finally {
      if (!queued) setBusy(false);
    }
  };
  const recover = async () => {
    if (!operation || busy) return;
    setBusy(true);
    setError('');
    try {
      const r = await confirmedApi('/docker/updates/' + encodeURIComponent(operation.containerId) + '/recover', {
        method: 'POST',
        headers: { 'X-IClusters-Docker-Host': operation.host },
        body: JSON.stringify({ operationId: operation.id }),
      });
      if (r.result?.reconciled) finish(r.result);
      else {
        setProgress((p: any) => ({ ...p, status: 'failed', stage: r.result?.message || 'Original state recovered' }));
        setMessage(r.result?.message || 'Recovery verified. Recheck updates before retrying.');
      }
      onUpdated();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    if (busy) return;
    const installed = !!success;
    if (installationKey) sessionStorage.removeItem(installationKey);
    if (installed) setMessage(success);
    setReview(null);
    setSuccess('');
    setAccepted(false);
    setOperation(null);
    setProgress(null);
    setProgressError('');
    if (installed) {
      void live.refresh();
      onUpdated();
    }
  };
  const headerActions = (
    <>
      {owner && (
        <RefreshButton
          local
          className="btn primary"
          aria-busy={(!reviewing && !operation && busy) || live.data.manualChecking}
          disabled={busy || live.data.manualChecking}
          onClick={check}
        >
          <RefreshCw size={16} />
          {live.data.manualChecking ? 'Checking…' : 'Check for Updates'}
        </RefreshButton>
      )}
    </>
  );
  return (
    <div className="docker-updates">
      {renderActions ? (
        renderActions(headerActions)
      ) : (
        <PageHeader
          className="docker-page-header"
          middle={hostSelector}
          title="Docker Updates"
          subtitle="Automatically checks the registry tags used by your containers."
          actions={headerActions}
        />
      )}
      {navigation}
      <small className="muted docker-update-status">
        {live.data.settings.enabled
          ? `Checks automatically every ${live.data.settings.intervalHours} hours.`
          : 'Enabling automatic update checks…'}{' '}
        Last completed check:{' '}
        {live.data.lastChecked ? new Date(live.data.lastChecked).toLocaleString() : 'Not checked yet'}. Images are
        installed only after your approval.
      </small>

      {(error || live.error || live.data.error) && (
        <p className="error" role="alert">
          {error || live.error || live.data.error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {live.data.checking && (
        <p role="status">
          {live.data.progress?.stage === 'inventory'
            ? 'Reading the selected Docker guest inventory…'
            : live.data.progress?.total != null
              ? `Checking images: ${live.data.progress.completed} of ${live.data.progress.total} completed…`
              : 'Checking registry digests in the background…'}
        </p>
      )}
      <div className="docker-update-grid">
        {live.data.rows.map((r: any) => (
          <Card className="docker-update-card" key={r.containerId}>
            <div className="volume-toolbar">
              <div>
                <div className="docker-update-title">
                  <h3>{r.name}</h3>
                  <Badge tone={r.status === 'available' ? 'yellow' : r.status === 'current' ? 'green' : 'gray'}>
                    {(
                      {
                        available: 'Update available',
                        current: 'Current',
                        unknown: 'Unable to check',
                        unsupported: 'Not tracked',
                      } as any
                    )[r.status] || 'Not checked'}
                  </Badge>
                </div>
                <code>{r.image}</code>
                <p className="muted">{r.detail}</p>
              </div>
              {owner && r.status === 'available' && (
                <button
                  className="btn primary docker-review-button"
                  aria-busy={reviewing === r.containerId || (busy && operation?.containerId === r.containerId)}
                  disabled={busy}
                  onClick={() => open(r)}
                >
                  {reviewing === r.containerId ? (
                    <span className="docker-review-loading" role="status" aria-label="Loading update review">
                      <RefreshCw size={16} className="spin" aria-hidden="true" />
                      <span>Loading</span>
                    </span>
                  ) : (
                    <span className="docker-review-label">
                      <Download size={16} />
                      Review & Install
                    </span>
                  )}
                </button>
              )}
            </div>
            {r.remoteDigest && (
              <small className="muted" style={{ overflowWrap: 'anywhere' }}>
                Registry digest: {r.remoteDigest}
              </small>
            )}
          </Card>
        ))}
      </div>
      {!live.loading && !live.data.checking && !live.data.rows.length && (
        <Card>
          <p>Automatic image checks will appear when the selected Docker host inventory is ready.</p>
        </Card>
      )}
      <Modal
        open={!!review}
        title={review ? `Install image update · ${review.name}` : 'Install image update'}
        onClose={close}
        success={success}
      >
        {review && (
          <div className="docker-update-review">
            <p>
              <b>{review.image}</b>
            </p>
            <p>
              i-Clusters will reuse the reviewed image if it is already downloaded, or pull it first. Then this
              container will be recreated with its configuration, ports, mounts and networks. A running container will
              be stopped briefly. A stopped container will remain stopped.
            </p>
            <details className="dialog-details">
              <summary>Update details</summary>
              <p>
                After successful verification, the old container and its unused image are removed automatically. Images
                still used by other containers or tags are kept, and cleanup results are reported. Startup or
                health-check failure triggers an attempt to restore the original container. Mounted volumes are never
                deleted. Restoration does not undo application changes to mounted data, and files stored only in the
                container’s writable layer are not copied into the replacement. Image updates can change application
                data; use an application backup before updating important services.
              </p>
            </details>
            {review.compose && (
              <p className="connection-next-step">
                <AlertCircle size={18} />
                This updates one Compose-managed container. Its Compose file and other services are unchanged. Use your
                deployment tool for coordinated stack upgrades.
              </p>
            )}
            <p>
              {review.mounts.length} preserved mounts · {review.networks.length} networks · {review.environmentCount}{' '}
              environment entries. Secret values are not displayed.
            </p>
            <code style={{ overflowWrap: 'anywhere' }}>{review.remoteDigest}</code>
            <label className="ssh-save">
              <input
                type="checkbox"
                aria-label="Approve Docker image installation"
                checked={accepted}
                disabled={busy}
                onChange={e => setAccepted(e.target.checked)}
              />{' '}
              I approve updating this container and any brief interruption.
            </label>
            {progress && (
              <section
                ref={progressPanel}
                className={`docker-install-progress ${progress.status}`}
                aria-label="Installation progress"
              >
                <div className="docker-install-progress-heading">
                  <b>{progress.stage}</b>
                  <strong>{progress.percent}%</strong>
                </div>
                <progress aria-label="Overall installation stage progress" value={progress.percent} max={100} />
                <p role="status">
                  {busy && <RefreshCw size={15} className="spin" />}
                  {progress.status === 'failed'
                    ? 'Update stopped'
                    : progress.status === 'completed'
                      ? 'Completed'
                      : progress.status === 'unknown'
                        ? 'Result unavailable'
                        : `Elapsed ${Math.floor(elapsed / 60)}m ${elapsed % 60}s`}
                </p>
                {busy && progress.updatedAt && progress.percent >= 20 && progress.percent < 65 && (
                  <small className="muted">
                    Last progress update:{' '}
                    {Math.max(0, Math.floor((Date.now() - Date.parse(progress.updatedAt)) / 1000))}s ago.
                    {Date.now() - Date.parse(progress.updatedAt) > 60000
                      ? ' No new layer progress has reached i-Clusters for over a minute. The download may be waiting on the registry, or progress may be delayed through the connector.'
                      : ''}
                  </small>
                )}
                <small className="muted" role="status">
                  {awake}
                </small>
                <small className="muted">
                  Installation runs on the i-Clusters server. You can reopen Docker Updates after a page reload to
                  recover its progress. Downloading alone does not update the running container; completion requires
                  replacement and verification. Large images can take several minutes.
                </small>
                {progressError && busy && <p role="status">{progressError}</p>}
              </section>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <div className="action-row">
              {progress?.status === 'interrupted' && (
                <button className="btn secondary" aria-busy={busy} disabled={busy} onClick={recover}>
                  Recover Interrupted Update
                </button>
              )}
              <button
                className="btn primary"
                aria-busy={!!busy}
                disabled={busy || !accepted || ['unknown', 'interrupted'].includes(progress?.status)}
                onClick={install}
              >
                {busy ? `Installing · ${progress?.percent || 0}%` : 'Pull & Install Update'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
