import { Link } from 'react-router-dom';
import GuestBootstrap from './GuestBootstrap';
import PasswordInput from './PasswordInput';
import ReportLoading from './ReportLoading';
import RefreshButton from './RefreshButton';
import { useEffect, useRef, useState } from 'react';
import { api, setDockerHost } from '../api';
import { ConnectionSuccess } from './UI';
export default function AutomaticNodePairing({
  node,
  onComplete,
  onBusy,
  onBack,
  kind = 'proxmox',
  temperature = false,
  recoveryId,
}: {
  kind?: 'proxmox' | 'docker';
  node: string;
  onComplete: () => void;
  onBusy: (busy: boolean) => void;
  onBack?: () => void;
  temperature?: boolean;
  recoveryId?: string;
}) {
  const [target, setTarget] = useState<any>(null),
    [port, setPort] = useState('22'),
    [username, setUsername] = useState('root'),
    [password, setPassword] = useState(''),
    [fingerprint, setFingerprint] = useState(''),
    [consent, setConsent] = useState(false),
    [checking, setChecking] = useState(false),
    [error, setError] = useState(''),
    [job, setJob] = useState<any>(null),
    [submitting, setSubmitting] = useState(false),
    [retry, setRetry] = useState(0),
    [reading, setReading] = useState(false);
  const [authMethod, setAuthMethod] = useState('password'),
    [keyFile, setKeyFile] = useState<File | null>(null),
    [keyPassphrase, setKeyPassphrase] = useState('');
  const keyInput = useRef<HTMLInputElement>(null);
  const useKey = kind === 'docker' && authMethod === 'key';
  const needsPassword = !useKey || username !== 'root';
  const clearCredentials = () => {
    setPassword('');
    setKeyFile(null);
    setKeyPassphrase('');
    if (keyInput.current) keyInput.current.value = '';
  };
  const [resumeJob, setResumeJob] = useState('');
  const [replaceJob, setReplaceJob] = useState(''),
    [oldController, setOldController] = useState(''),
    [replacePin, setReplacePin] = useState('');
  const replacementReady = !replaceJob || (!!fingerprint && replacePin.trim() === fingerprint);
  const [freshCredentials, setFreshCredentials] = useState(false);
  const [identityStatus, setIdentityStatus] = useState(''),
    [verifiedPin, setVerifiedPin] = useState('');
  const identityReady =
    !temperature ||
    kind !== 'proxmox' ||
    identityStatus === 'verified' ||
    (identityStatus === 'unverified' && verifiedPin.trim() === fingerprint && !!fingerprint);
  const useSavedAccess =
    temperature && kind === 'proxmox' && target?.hasSavedAccess && !freshCredentials && !resumeJob && !replaceJob;
  const [installDocker, setInstallDocker] = useState(false);
  const [installMonitoringTools, setInstallMonitoringTools] = useState(false);
  const [monitoringOnly, setMonitoringOnly] = useState(temperature);
  const [agentSetupOpen, setAgentSetupOpen] = useState(false),
    [agentBusy, setAgentBusy] = useState(false);
  const endpoint = '/node-agents/' + (kind === 'docker' ? 'automatic-docker-pairing' : 'automatic-pairing');
  const secure = window.location.protocol === 'https:',
    busy = submitting || ['connecting', 'checking', 'installing', 'verifying'].includes(job?.state),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    onBusy(busy || agentBusy);
    return () => onBusy(false);
  }, [busy, agentBusy, onBusy]);
  useEffect(() => {
    const controller = new AbortController();
    setReading(true);
    setTarget((previous: any) => (previous?.guestAgentSetup ? previous : null));
    setFingerprint('');
    setConsent(false);
    setError('');
    api(
      endpoint +
        '/target?node=' +
        encodeURIComponent(node) +
        (temperature ? '&temperature=1' : '') +
        (recoveryId ? '&recovery=1' : ''),
      { signal: controller.signal },
    )
      .then(r => {
        if (!controller.signal.aborted) {
          setTarget(r);
          if (!r.guestAgentSetup) setAgentSetupOpen(false);
          if (r.job?.id !== resumeJob || r.job?.state !== 'interrupted') setJob(r.job || null);
        }
      })
      .catch(e => {
        if (!controller.signal.aborted) {
          setTarget(null);
          setError(e.message);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setReading(false);
      });
    return () => controller.abort();
  }, [node, retry, resumeJob]);
  useEffect(() => {
    setFingerprint('');
    setIdentityStatus('');
    setVerifiedPin('');
    setReplacePin('');
    setChecking(false);
    if (!target?.host || !secure || busy || job?.id || useSavedAccess) return;
    const controller = new AbortController();
    setChecking(true);
    const timer = setTimeout(
      () =>
        (temperature && kind === 'proxmox'
          ? api('/monitoring/temperatures/ssh-identity?' + new URLSearchParams({ node, port }), {
              signal: controller.signal,
            })
          : api('/ssh/fingerprint', {
              method: 'POST',
              signal: controller.signal,
              body: JSON.stringify({ host: target.host, port, target: target.sshTarget || 'node:' + node }),
            })
        )
          .then(r => {
            if (!controller.signal.aborted) {
              if (temperature && kind === 'proxmox') {
                setIdentityStatus(r.status);
                if (r.status === 'changed')
                  throw Error(
                    'SSH host identity changed. Existing trust is preserved. Verify the new host before requesting a trust change.',
                  );
                if (!r.observed) throw Error('No SSH fingerprint was returned.');
                setFingerprint(r.observed);
              } else {
                if (!r.fingerprint) throw Error('No SSH fingerprint was returned.');
                setFingerprint(r.fingerprint);
              }
            }
          })
          .catch(e => {
            if (!controller.signal.aborted) setError(e.message);
          })
          .finally(() => {
            if (!controller.signal.aborted) setChecking(false);
          }),
      250,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [target, port, node, secure, busy, job?.id, useSavedAccess]);
  useEffect(() => {
    if (
      !job?.id ||
      !['connecting', 'checking', 'installing', 'verifying', 'unverified', 'interrupted'].includes(job.state)
    )
      return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const result = await api(endpoint + '/' + encodeURIComponent(job.id), { signal: controller.signal });
        if (!controller.signal.aborted) {
          setJob(result.job);
          setError('');
          if (
            ['connecting', 'checking', 'installing', 'verifying', 'unverified', 'interrupted'].includes(
              result.job.state,
            )
          )
            timer = setTimeout(poll, 2000);
        }
      } catch (e: any) {
        if (!controller.signal.aborted) {
          setError(e.message + ' Installation may still be running; this page will recheck.');
          timer = setTimeout(poll, 3000);
        }
      }
    };
    timer = setTimeout(poll, 1000);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [job?.id]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !secure ||
      busy ||
      !target?.host ||
      !consent ||
      !replacementReady ||
      job ||
      (!useSavedAccess &&
        (!identityReady || !fingerprint || !username || (needsPassword && !password) || (useKey && !keyFile)))
    )
      return;
    setSubmitting(true);
    setError('');
    try {
      if (keyFile && (!keyFile.size || keyFile.size > 65536))
        throw Error('Choose an SSH private key file up to 64 KiB.');
      const key =
        useKey && keyFile ? { privateKey: await keyFile.text(), keyPassphrase: keyPassphrase || undefined } : undefined;
      if (!alive.current) return;
      clearCredentials();
      const body = JSON.stringify(
        useSavedAccess
          ? {
              node,
              connectionId: target.connectionId,
              confirm: true,
              useSavedAccess: true,
              installMonitoringTools,
              monitoringOnly,
              recoveryId,
            }
          : {
              resumeJob,
              ...(replaceJob ? { replaceJob, replaceConfirmed: true, replaceFingerprint: replacePin.trim() } : {}),
              installDocker,
              installMonitoringTools,
              monitoringOnly,
              recoveryId,
              node,
              host: target.host,
              port: Number(port),
              username,
              ...(needsPassword ? { password } : {}),
              ...key,
              fingerprint,
              connectionId: target.connectionId,
              confirm: true,
              verified: true,
            },
      );
      const result = await api(endpoint, { method: 'POST', cache: 'no-store', body });
      if (alive.current) setJob(result.job);
    } catch (e: any) {
      if (alive.current) setError(e.message);
    } finally {
      if (alive.current) setSubmitting(false);
    }
  };
  const back = onBack && (
    <button type="button" className="btn secondary" disabled={busy || agentBusy} onClick={onBack}>
      Back to host selection
    </button>
  );
  if (job?.state === 'completed')
    return (
      <ConnectionSuccess
        message={job.message}
        onDone={() => {
          if (kind === 'docker') setDockerHost(job.agentId + ':node');
          onComplete();
        }}
      />
    );
  const guest = target?.guestAgentSetup;
  if (kind === 'docker' && guest && !job) {
    const recheck = () => {
      clearCredentials();
      setRetry(value => value + 1);
    };
    return (
      <section className="node-pairing">
        <h4>
          {guest.name} · VM {guest.vmid} · {guest.node}
        </h4>
        <p>Set up QEMU Guest Agent so Proxmox can find this VM’s Docker host address.</p>
        {!secure && (
          <p className="cluster-wide error" role="alert">
            Open i-Clusters over HTTPS before using SSH installation.
          </p>
        )}
        {agentSetupOpen && (
          <fieldset className="guest-agent-installer" disabled={reading}>
            <GuestBootstrap
              purpose="guest-agent"
              node={{ name: guest.node }}
              guest={{ id: 'qemu/' + guest.vmid, name: guest.name }}
              onBusy={setAgentBusy}
              onReady={result => {
                if (result.agentVerified && !result.requiresPowerCycle) recheck();
              }}
            />
          </fieldset>
        )}
        <div className="connection-setup-actions">
          {!agentSetupOpen && (
            <button
              type="button"
              className="btn primary"
              disabled={!secure || reading}
              onClick={() => setAgentSetupOpen(true)}
            >
              Install QEMU Guest Agent
            </button>
          )}
          <RefreshButton
            local
            indicator
            className="btn secondary"
            aria-busy={reading}
            disabled={agentBusy || reading}
            onClick={recheck}
          >
            Recheck Guest Agent
          </RefreshButton>
          {back}
        </div>
        {!agentBusy && (
          <p className="muted">
            Automatic agent installation supports Debian and Ubuntu. For ZimaOS or another appliance with a configured
            Docker HTTPS endpoint, use <Link to="/settings?tab=Connections&amp;setup=direct">Direct Docker API</Link>.
          </p>
        )}
      </section>
    );
  }
  if (kind === 'docker' && reading && !job)
    return (
      <>
        <p role="status">
          <ReportLoading inline />
          Checking Docker host access…
        </p>
        {back && <div className="modal-actions">{back}</div>}
      </>
    );
  return (
    <form className="form-grid automatic-node-pairing" onSubmit={submit}>
      <p className="cluster-wide">
        {recoveryId ? (
          <>
            Recover the offline connector on <b>{node}</b> using its existing ID and monitoring history. A replacement
            credential is activated when the connector authenticates. Existing files are never overwritten.
          </>
        ) : (
          <>
            Install the connector on <b>{node}</b>. It runs as root to read physical sensors.{' '}
            {monitoringOnly
              ? 'Monitoring-only mode blocks guest and Docker management jobs.'
              : 'Full mode also grants Docker management access.'}
          </>
        )}
      </p>
      {temperature && !recoveryId && (
        <label className="cluster-wide">
          <span>
            <input
              type="checkbox"
              checked={monitoringOnly}
              disabled={busy || !!job}
              onChange={e => {
                setMonitoringOnly(e.target.checked);
                setConsent(false);
              }}
            />{' '}
            Monitoring only (no Docker or guest management)
          </span>
        </label>
      )}
      {temperature && target?.hasSavedAccess && !job && (
        <label className="cluster-wide">
          <span>
            <input
              type="checkbox"
              checked={!freshCredentials}
              disabled={busy}
              onChange={e => {
                setFreshCredentials(!e.target.checked);
                setConsent(false);
                setError('');
              }}
            />{' '}
            Use saved SSH access
          </span>
        </label>
      )}
      {!useSavedAccess && (
        <p className="cluster-wide muted">
          {useKey
            ? 'Use a key authorized for this Linux account. A non-root account also needs its sudo password.'
            : 'Use a Linux root or sudo account. The password is used once.'}
        </p>
      )}
      {!secure && (
        <p className="cluster-wide error" role="alert">
          Open i-Clusters over HTTPS before entering SSH credentials.
        </p>
      )}
      {target?.host && (
        <>
          {!useSavedAccess && (
            <>
              <div className="ssh-dialog-row ssh-address-row">
                <label>
                  Node SSH address
                  <input aria-label="Node SSH address" value={target.host} readOnly />
                </label>
                <label>
                  SSH port
                  <input
                    aria-label="SSH port"
                    type="number"
                    min="1"
                    max="65535"
                    required
                    value={port}
                    disabled={busy || !!job}
                    onChange={e => setPort(e.target.value)}
                  />
                </label>
              </div>
              <details className="cluster-wide dialog-details">
                <summary>Connector callback address</summary>
                <p>The connector contacts this controller over HTTPS after SSH login succeeds.</p>
                <p>Controller: {target.controller}</p>
                <p>Removing the connection revokes access. Uninstall the service separately on the host.</p>
              </details>
              {kind === 'docker' && (
                <label className="ssh-auth-method">
                  Authentication method
                  <select
                    aria-label="Authentication method"
                    value={authMethod}
                    disabled={busy || !!job || !secure}
                    onChange={e => {
                      clearCredentials();
                      setError('');
                      setAuthMethod(e.target.value);
                    }}
                  >
                    <option value="password">Password</option>
                    <option value="key">SSH key</option>
                  </select>
                </label>
              )}
              <div className="ssh-dialog-row ssh-credentials-row">
                <label>
                  SSH username
                  <input
                    aria-label="SSH username"
                    required
                    value={username}
                    disabled={busy || !!job || !secure}
                    onChange={e => setUsername(e.target.value)}
                    autoComplete="username"
                  />
                </label>
                {useKey && (
                  <label>
                    Private key file
                    <input
                      ref={keyInput}
                      type="file"
                      required
                      disabled={busy || !!job || !secure}
                      onChange={e => setKeyFile(e.target.files?.[0] || null)}
                    />
                  </label>
                )}
                {useKey && (
                  <label>
                    Key passphrase (optional)
                    <PasswordInput
                      value={keyPassphrase}
                      disabled={busy || !!job || !secure}
                      onChange={e => setKeyPassphrase(e.target.value)}
                      autoComplete="off"
                    />
                  </label>
                )}
                {needsPassword && (
                  <label>
                    {useKey ? 'Sudo password' : 'SSH / sudo password'}
                    <PasswordInput
                      aria-label={useKey ? 'Sudo password' : 'SSH / sudo password'}
                      required
                      value={password}
                      disabled={busy || !!job || !secure}
                      onChange={e => setPassword(e.target.value)}
                      autoComplete="new-password"
                    />
                  </label>
                )}
              </div>
              {!job && (
                <>
                  <p className="cluster-wide muted ssh-host-status" role="status">
                    {checking
                      ? 'Checking SSH host identity automatically…'
                      : !fingerprint
                        ? 'SSH host verification is required before continuing.'
                        : 'SSH host key checked automatically.'}
                  </p>
                  {!fingerprint && !checking && (
                    <button
                      type="button"
                      className="btn secondary small"
                      disabled={busy || !secure}
                      onClick={() => setRetry(v => v + 1)}
                      aria-label="Retry SSH verification"
                    >
                      Retry SSH verification
                    </button>
                  )}
                </>
              )}
            </>
          )}
          {!job && (
            <>
              {temperature && kind === 'proxmox' && (
                <label className="cluster-wide">
                  <span>
                    <input
                      type="checkbox"
                      checked={installMonitoringTools}
                      disabled={busy}
                      onChange={e => {
                        setInstallMonitoringTools(e.target.checked);
                        setConsent(false);
                      }}
                    />{' '}
                    Install smartmontools if missing (optional, requires package manager access).
                  </span>
                </label>
              )}
              {kind === 'docker' && (
                <label className="cluster-wide">
                  <span>
                    <input type="checkbox" checked={installDocker} onChange={e => setInstallDocker(e.target.checked)} />{' '}
                    Install Docker if missing on Debian or Ubuntu and start its service if needed.
                  </span>
                </label>
              )}
              {temperature && kind === 'proxmox' && !useSavedAccess && fingerprint && (
                <div className="cluster-wide">
                  <p>Observed SSH fingerprint: {fingerprint}</p>
                  {identityStatus === 'unverified' && (
                    <label>
                      Independently verified SSH fingerprint
                      <input
                        value={verifiedPin}
                        autoComplete="off"
                        onChange={e => {
                          setVerifiedPin(e.target.value);
                          setConsent(false);
                        }}
                        placeholder="SHA256:…"
                      />
                      <small>
                        Compare using the trusted server console or an existing trusted record. The network probe does
                        not establish trust by itself.
                      </small>
                    </label>
                  )}
                </div>
              )}
              {replaceJob && (
                <div className="cluster-wide">
                  <p>Previous controller: {oldController}</p>
                  <p>
                    The old connector will be stopped and backed up before installing the new one. Its registration on
                    another controller must be revoked there. VMs, containers and Docker will not be stopped.
                  </p>
                  <p>Finish outstanding connector actions before proceeding.</p>
                  <p>Observed SSH fingerprint: {fingerprint}</p>
                  <label>
                    Independently verified SSH fingerprint
                    <input
                      value={replacePin}
                      autoComplete="off"
                      onChange={e => {
                        setReplacePin(e.target.value);
                        setConsent(false);
                      }}
                      placeholder="SHA256:…"
                      required
                    />
                    <small>
                      Compare using the trusted server console or an existing trusted record. The network probe does not
                      establish trust by itself.
                    </small>
                  </label>
                </div>
              )}
              <label className="cluster-wide">
                <span>
                  <input
                    aria-label="Approve automatic node pairing"
                    type="checkbox"
                    required
                    checked={consent}
                    disabled={busy || !!job}
                    onChange={e => setConsent(e.target.checked)}
                  />{' '}
                  {replaceJob
                    ? 'Revoke the old connector and pair again'
                    : recoveryId
                      ? 'Recover the existing offline connector'
                      : 'Install the connector'}{' '}
                  and start its service on {node}.
                </span>
              </label>
            </>
          )}
        </>
      )}
      {job && (
        <p
          role={job.state === 'failed' ? 'alert' : 'status'}
          className={job.state === 'failed' ? 'cluster-wide error' : 'cluster-wide'}
        >
          {!['completed', 'failed', 'unverified', 'interrupted'].includes(job.state) && <ReportLoading inline />}
          {job.message}
        </p>
      )}
      {error && (
        <p role="alert" className="cluster-wide error">
          {error}
        </p>
      )}
      <div className="action-row pairing-actions">
        {!job && (
          <>
            <button
              type="submit"
              className="btn primary"
              aria-busy={!!(busy || checking)}
              disabled={
                !secure ||
                busy ||
                checking ||
                !target?.host ||
                !consent ||
                !replacementReady ||
                (!useSavedAccess &&
                  (!identityReady || !fingerprint || !username || (needsPassword && !password) || (useKey && !keyFile)))
              }
            >
              {busy
                ? 'Starting setup…'
                : replaceJob
                  ? 'Revoke Old Connector & Pair Again'
                  : 'Install, Pair & Verify Automatically'}
            </button>
            <RefreshButton
              local
              indicator
              type="button"
              className="btn secondary"
              aria-busy={reading || checking}
              disabled={busy}
              onClick={() => {
                setRetry(r => r + 1);
                clearCredentials();
              }}
            >
              Recheck Node
            </RefreshButton>
          </>
        )}
        {kind === 'proxmox' &&
          !temperature &&
          !recoveryId &&
          job?.state === 'failed' &&
          job.action === 'replace-connector' && (
            <button
              type="button"
              className="btn danger"
              onClick={() => {
                setReplaceJob(job.id);
                setOldController(job.oldController);
                setFreshCredentials(true);
                setResumeJob('');
                clearCredentials();
                setConsent(false);
                setFingerprint('');
                setTarget(null);
                setJob(null);
                setRetry(value => value + 1);
              }}
            >
              Revoke Old Connector &amp; Pair Again
            </button>
          )}
        {(job?.state === 'failed' || job?.state === 'interrupted') && (
          <button
            type="button"
            className="btn secondary"
            onClick={() => {
              setResumeJob(job.state === 'interrupted' ? job.id : '');
              setReplaceJob('');
              setOldController('');
              setReplacePin('');
              if (job.action === 'docker-missing' || job.action === 'docker-start') setInstallDocker(true);
              clearCredentials();
              setConsent(false);
              setFingerprint('');
              setTarget(null);
              setJob(null);
              setRetry(value => value + 1);
            }}
          >
            {job.state === 'interrupted'
              ? 'Resume setup'
              : job.action === 'docker-missing'
                ? 'Install Docker and retry'
                : job.action === 'docker-start'
                  ? 'Start Docker and retry'
                  : 'Retry pairing'}
          </button>
        )}
        {back}
      </div>
      {job?.state === 'unverified' && (
        <p className="cluster-wide muted">
          Inspect the connector service on the node before retrying. Existing installations are protected from
          overwriting.
        </p>
      )}
    </form>
  );
}
