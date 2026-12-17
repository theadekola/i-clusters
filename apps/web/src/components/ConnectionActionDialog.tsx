import PasswordInput from './PasswordInput';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Modal } from './UI';
import ReportLoading from './ReportLoading';
export type ConnectionAction =
  'connector-check' | 'connector-start' | 'docker-check' | 'docker-start' | 'monitoring-tools' | 'sensor-drivers';
const names: Record<ConnectionAction, string> = {
  'connector-check': 'Check Connector',
  'connector-start': 'Start Connector',
  'docker-check': 'Check Docker',
  'docker-start': 'Start Docker',
  'monitoring-tools': 'Install Monitoring Tools',
  'sensor-drivers': 'Enable CPU Temperature Sensor',
};
export default function ConnectionActionDialog({
  node,
  target,
  targetName,
  action,
  onClose,
  onChanged,
}: {
  node: any;
  target: string;
  targetName: string;
  action: ConnectionAction;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [host, setHost] = useState(''),
    [port, setPort] = useState('22'),
    [username, setUsername] = useState('root'),
    [password, setPassword] = useState(''),
    [fingerprint, setFingerprint] = useState(''),
    [consent, setConsent] = useState(false),
    [resolving, setResolving] = useState(true),
    [checking, setChecking] = useState(false),
    [retry, setRetry] = useState(0),
    [submitted, setSubmitted] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [result, setResult] = useState<any>(null),
    [note, setNote] = useState('Finding the paired host address…');
  const edited = useRef(false),
    request = useRef<AbortController | null>(null),
    starting = action.endsWith('-start'),
    connector = action.startsWith('connector-'),
    driver = action === 'sensor-drivers',
    tools = action === 'monitoring-tools' || driver,
    secure = window.location.protocol === 'https:';
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    api('/node-agents/' + encodeURIComponent(node.id) + '/ssh-target', { signal: controller.signal })
      .then(r => {
        if (!controller.signal.aborted && !edited.current) {
          setHost(r.host || '');
          setNote(r.message || 'Enter the paired host’s SSH IP address.');
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setNote('Enter the paired host IP address reachable from i-Clusters.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setResolving(false);
      });
    return () => controller.abort();
  }, [node.id]);
  useEffect(() => {
    if (busy || result) return;
    setFingerprint('');
    setChecking(false);
    if (!host || resolving || !secure) return;
    const controller = new AbortController();
    setChecking(true);
    const timer = setTimeout(
      () =>
        api('/ssh/fingerprint', {
          method: 'POST',
          signal: controller.signal,
          body: JSON.stringify({ host, port, target: 'node:' + (node.hostname || node.name) }),
        })
          .then(r => {
            if (!controller.signal.aborted) {
              if (!r.fingerprint) throw Error('The SSH host did not return a fingerprint.');
              setFingerprint(r.fingerprint);
            }
          })
          .catch(e => {
            if (!controller.signal.aborted) setError(e.message);
          })
          .finally(() => {
            if (!controller.signal.aborted) setChecking(false);
          }),
      300,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [host, port, resolving, retry, secure, !!result]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!secure || busy || request.current || !fingerprint || ((starting || tools) && !consent)) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    setResult(null);
    const body = JSON.stringify({
      action,
      target,
      host,
      port: Number(port),
      username,
      password,
      fingerprint,
      confirm: true,
    });
    setPassword('');
    setSubmitted(true);
    try {
      const r = await api(
        tools && !driver
          ? '/operations/' + encodeURIComponent(node.id) + '/tools'
          : '/node-agents/' + encodeURIComponent(node.id) + '/maintenance',
        { method: 'POST', signal: controller.signal, body },
      );
      if (!controller.signal.aborted) {
        setResult(r.result);
        onChanged();
      }
    } catch (e: any) {
      if (!controller.signal.aborted) setError(e.message);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      if (request.current === controller) request.current = null;
    }
  };
  return (
    <Modal
      open
      title={`${names[action]} · ${targetName}`}
      onClose={onClose}
      success={(tools ? result?.installed : starting && result?.active) ? result.message : undefined}
    >
      <form className="form-grid connector-update-dialog" onSubmit={submit}>
        <p className="cluster-wide">
          {driver
            ? 'Load only the supported CPU sensor driver for this boot. No persistent boot configuration will be changed.'
            : tools
              ? `Install smartmontools and nut-client on ${targetName}. This changes host packages and may take several minutes. UPS measurements require an existing local NUT server.`
              : connector
                ? `Manage the connector on ${node.hostname || node.name}.`
                : `Manage Docker on ${targetName}${target === 'node' ? '' : ` (${target})`}, through ${node.hostname || node.name}.`}{' '}
          {!tools &&
            (starting
              ? 'This starts the service only when it is inactive. It does not restart an active service or reboot a guest.'
              : 'This reads service status and diagnostics without changing the host.')}
        </p>
        {!result && (
          <>
            <p className="cluster-wide muted">Use a Linux root or sudo account. The password is used once.</p>
            {!secure && (
              <p className="cluster-wide error" role="alert">
                Open i-Clusters over HTTPS before entering credentials.
              </p>
            )}
            <div className="ssh-dialog-row ssh-address-row">
              <label>
                Paired host SSH address
                <input
                  aria-label="Paired host SSH address"
                  required
                  placeholder="192.0.2.10"
                  spellCheck={false}
                  disabled={busy || !secure}
                  value={host}
                  onChange={e => {
                    edited.current = true;
                    setHost(e.target.value);
                    setResolving(false);
                    setFingerprint('');
                    setNote('');
                    setError('');
                  }}
                  autoComplete="off"
                />
              </label>
              <label>
                SSH port
                <input
                  aria-label="SSH port"
                  type="number"
                  min="1"
                  max="65535"
                  required
                  disabled={busy || !secure}
                  value={port}
                  onChange={e => {
                    setPort(e.target.value);
                    setFingerprint('');
                  }}
                />
              </label>
            </div>
            {note && (
              <p className="cluster-wide muted" role="status">
                {note}
              </p>
            )}
            <div className="ssh-dialog-row ssh-credentials-row">
              <label>
                SSH username
                <input
                  aria-label="SSH username"
                  required
                  disabled={busy || !secure}
                  value={username}
                  onChange={e => setUsername(e.target.value)}
                  autoComplete="off"
                />
              </label>
              <label>
                SSH / sudo password
                <PasswordInput
                  aria-label="SSH / sudo password"
                  required
                  disabled={busy || !secure}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  autoComplete="new-password"
                />
              </label>
            </div>
            {submitted && !password && (
              <p className="cluster-wide muted">
                The password was cleared after submission for security. Re-enter it to retry; clearing it does not mean
                it was rejected.
              </p>
            )}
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
                disabled={busy || !secure || !host.trim() || resolving}
                onClick={() => setRetry(v => v + 1)}
                aria-label="Retry SSH verification"
              >
                Retry SSH verification
              </button>
            )}
            {(starting || tools) && (
              <label className="cluster-wide">
                <span>
                  <input
                    type="checkbox"
                    required
                    checked={consent}
                    onChange={e => setConsent(e.target.checked)}
                    disabled={busy || !secure}
                  />{' '}
                  {driver
                    ? 'Approve loading the CPU sensor driver.'
                    : tools
                      ? `Install monitoring packages only on ${targetName}.`
                      : `Start only the ${connector ? 'connector' : 'Docker'} service on ${targetName} if it is inactive.`}
                </span>
              </label>
            )}
          </>
        )}
        {error && (
          <p className="cluster-wide error" role="alert">
            {error}
          </p>
        )}
        {result && !starting && !tools && (
          <div className="cluster-wide connection-action-results" role="status">
            <h4>{result.message}</h4>
            <dl>
              <dt>Service</dt>
              <dd>
                {result.service?.ActiveState || 'Not reported'} · {result.service?.SubState || 'Not reported'}
              </dd>
              <dt>Installed</dt>
              <dd>{result.service?.LoadState === 'loaded' ? 'Yes' : result.service?.LoadState || 'Not reported'}</dd>
              {connector ? (
                <>
                  <dt>Connector protocol</dt>
                  <dd>{result.version ?? 'Not reported'}</dd>
                </>
              ) : (
                <>
                  <dt>Docker Engine</dt>
                  <dd>{result.docker?.ready ? `Ready · ${result.docker.version}` : 'Unavailable'}</dd>
                  <dt>Containers</dt>
                  <dd>
                    {result.docker?.ready && result.docker.total !== null
                      ? `${result.docker.total} total · ${result.docker.containers?.running || 0} running`
                      : 'Not measured'}
                  </dd>
                </>
              )}
            </dl>
            {result.docker?.statistics?.length > 0 && (
              <details>
                <summary>Container resource readings</summary>
                <ul>
                  {result.docker.statistics.map((line: string, index: number) => (
                    <li key={index}>{line.replace('|', ' CPU · ')}</li>
                  ))}
                </ul>
              </details>
            )}
            {result.logs?.length > 0 && (
              <details>
                <summary>Recent connector service logs</summary>
                <ul>
                  {result.logs.map((line: any, index: number) => (
                    <li key={index}>{line.message}</li>
                  ))}
                </ul>
              </details>
            )}
            {result.logsUnavailable && <p className="muted">Service logs were unavailable.</p>}
            <button
              type="button"
              className="btn secondary"
              onClick={() => {
                setResult(null);
                setConsent(false);
              }}
            >
              Run Again
            </button>
          </div>
        )}
        <div className="action-row">
          <button type="button" className="btn secondary" onClick={onClose}>
            Close
          </button>
          {!result && (
            <button
              type="submit"
              className="btn primary"
              aria-busy={!!(busy || resolving || checking)}
              disabled={
                !secure ||
                busy ||
                resolving ||
                checking ||
                !fingerprint ||
                !password ||
                !username ||
                ((starting || tools) && !consent)
              }
            >
              {busy ? 'Running action…' : names[action]}
            </button>
          )}
        </div>
        {busy && (
          <div className="cluster-wide">
            <ReportLoading message="Waiting for the selected host…" />
            <p className="muted">
              Closing this dialog does not stop an action already running. Inspect the host before retrying an
              interrupted installation.
            </p>
          </div>
        )}
      </form>
    </Modal>
  );
}
