import PasswordInput from './PasswordInput';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { ConnectionSuccess } from './UI';
import ReportLoading from './ReportLoading';
export default function ContainerSSHApproval({
  request,
  connection,
  onApproved,
  onCancel,
}: {
  request: any;
  connection?: any;
  onApproved: (token: string) => void;
  onCancel: () => void;
}) {
  const [host, setHost] = useState(connection?.host || ''),
    [port, setPort] = useState(String(connection?.port || 22)),
    [username, setUsername] = useState(connection?.username || 'root'),
    [password, setPassword] = useState(''),
    [fingerprint, setFingerprint] = useState(''),
    [consent, setConsent] = useState(false),
    [checking, setChecking] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [retry, setRetry] = useState(0),
    [token, setToken] = useState('');
  const controller = useRef<AbortController | null>(null),
    secure = window.location.protocol === 'https:';
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    setFingerprint('');
    if (!secure || busy || token) return;
    const abort = new AbortController();
    setChecking(true);
    setError('');
    const timer = setTimeout(
      () =>
        api('/ssh/fingerprint', {
          method: 'POST',
          signal: abort.signal,
          body: JSON.stringify({
            host,
            port,
            target: request.target,
            action: true,
            path: request.path,
            method: request.method,
            body: request.body,
            dockerHost: request.dockerHost,
          }),
        })
          .then(r => {
            if (!abort.signal.aborted) {
              if (!r.fingerprint) throw Error('SSH fingerprint unavailable.');
              if (r.host && r.host !== host) setHost(r.host);
              setFingerprint(r.fingerprint);
            }
          })
          .catch(e => {
            if (!abort.signal.aborted) setError(e.message);
          })
          .finally(() => {
            if (!abort.signal.aborted) setChecking(false);
          }),
      300,
    );
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [host, port, retry, busy, token, secure]);
  if (token)
    return (
      <ConnectionSuccess
        message="SSH approval verified. Continuing the selected container action…"
        onDone={() => onApproved(token)}
      />
    );
  return (
    <form
      className="form-grid connector-update-dialog"
      onSubmit={async e => {
        e.preventDefault();
        if (!secure || busy || controller.current || !fingerprint || !consent || !password) return;
        const abort = new AbortController();
        controller.current = abort;
        setBusy(true);
        setError('');
        const body = JSON.stringify({
          host,
          port: Number(port),
          username,
          password,
          fingerprint,
          target: request.target,
          mode: 'authorize',
          path: request.path,
          method: request.method,
          body: request.body,
          dockerHost: request.dockerHost,
        });
        setPassword('');
        try {
          const result = await api('/ssh/connect', { method: 'POST', signal: abort.signal, body });
          if (!abort.signal.aborted) {
            if (!result.token) throw Error('SSH approval was not verified.');
            setToken(result.token);
          }
        } catch (e: any) {
          if (!abort.signal.aborted) setError(e.message);
        } finally {
          if (!abort.signal.aborted) setBusy(false);
          if (controller.current === abort) controller.current = null;
        }
      }}
    >
      <p className="cluster-wide">{request.description || 'Review the selected container action before continuing.'}</p>
      <p className="cluster-wide muted">
        SSH target: {request.target}. Enter a fresh root or sudo password for this Docker host. Credentials are used for
        this approval and are not saved.
      </p>
      {!secure && (
        <p className="cluster-wide error" role="alert">
          Open the application over HTTPS before entering credentials.
        </p>
      )}
      <div className="ssh-dialog-row ssh-address-row">
        <label>
          SSH host address
          <input
            aria-label="SSH host address"
            required
            value={host}
            disabled={busy || !secure}
            onChange={e => {
              setHost(e.target.value);
              setConsent(false);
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
            value={port}
            disabled={busy || !secure}
            onChange={e => {
              setPort(e.target.value);
              setConsent(false);
            }}
          />
        </label>
      </div>
      <div className="ssh-dialog-row ssh-credentials-row">
        <label>
          SSH username
          <input
            aria-label="SSH username"
            required
            value={username}
            disabled={busy || !secure}
            onChange={e => setUsername(e.target.value)}
            autoComplete="off"
          />
        </label>
        <label>
          SSH / sudo password
          <PasswordInput
            aria-label="SSH / sudo password"
            required
            value={password}
            disabled={busy || !secure}
            onChange={e => setPassword(e.target.value)}
            autoComplete="new-password"
          />
        </label>
      </div>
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
      <label className="cluster-wide">
        <span>
          <input
            type="checkbox"
            checked={consent}
            required
            disabled={busy || !secure}
            onChange={e => setConsent(e.target.checked)}
          />{' '}
          I approve this action for the displayed container and host.
        </span>
      </label>
      {error && (
        <p className="cluster-wide error" role="alert">
          {error}
        </p>
      )}
      <div className="action-row">
        <button
          className="btn primary"
          type="submit"
          aria-busy={!!(busy || checking)}
          disabled={!secure || busy || checking || !fingerprint || !consent || !password || !username}
        >
          {busy ? 'Authenticating…' : 'Confirm Action'}
        </button>
        <button className="btn secondary" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {busy && (
        <div className="cluster-wide">
          <ReportLoading message="Verifying SSH approval…" />
        </div>
      )}
    </form>
  );
}
