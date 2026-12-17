import PasswordInput from './PasswordInput';
import ReportLoading from './ReportLoading';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { useApi } from '../hooks';
import { Modal } from './UI';
export default function ConnectorUpdateDialog({
  node,
  onClose,
  onUpdated,
}: {
  node: any;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const [host, setHost] = useState(''),
    [port, setPort] = useState('22'),
    [fingerprint, setFingerprint] = useState(''),
    [checking, setChecking] = useState(false),
    [error, setError] = useState(''),
    [submitting, setSubmitting] = useState(false),
    [password, setPassword] = useState(''),
    [username, setUsername] = useState('root'),
    [resolving, setResolving] = useState(true),
    [addressNote, setAddressNote] = useState('Finding the paired host address…'),
    [retry, setRetry] = useState(0),
    [consent, setConsent] = useState(false);
  const edited = useRef(false);
  const status = useApi<any>('/node-agents/' + encodeURIComponent(node.id) + '/update', { update: null }, 2000),
    job = status.data?.update?.revision === node.update?.revision ? status.data.update : null,
    busy = submitting || ['connecting', 'installing', 'verifying'].includes(job?.state),
    secure = window.location.protocol === 'https:';
  useEffect(() => {
    const controller = new AbortController();
    api('/node-agents/' + encodeURIComponent(node.id) + '/ssh-target', { signal: controller.signal })
      .then(result => {
        if (!controller.signal.aborted && !edited.current) {
          setHost(result.host || '');
          setAddressNote(result.message || 'Enter the paired host’s SSH IP address.');
        }
      })
      .catch(() => {
        if (!controller.signal.aborted && !edited.current)
          setAddressNote('Could not look up the node IP. Enter its SSH IP address reachable from i-Clusters.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setResolving(false);
      });
    return () => controller.abort();
  }, [node.id]);
  useEffect(() => {
    setFingerprint('');
    setChecking(false);
    if (!host || busy || resolving || !secure) return;
    const controller = new AbortController();
    setChecking(true);
    setError('');
    const timer = setTimeout(
      () =>
        api('/ssh/fingerprint', {
          method: 'POST',
          signal: controller.signal,
          body: JSON.stringify({ host, port, target: 'node:' + (node.hostname || node.name) }),
        })
          .then(r => {
            if (!controller.signal.aborted) {
              if (!r.fingerprint) throw Error('The host did not return an SSH fingerprint.');
              setFingerprint(r.fingerprint);
            }
          })
          .catch(e => {
            if (!controller.signal.aborted)
              setError(
                /EAI_AGAIN|ENOTFOUND|getaddrinfo/i.test(e.message)
                  ? `i-Clusters cannot resolve ${host}. Enter the paired host’s IP address, then retry the fingerprint check.`
                  : /ECONNREFUSED/i.test(e.message)
                    ? `SSH refused the connection to ${host} on port ${port}. Check the SSH service and port, then retry.`
                    : e.message,
              );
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
  }, [host, port, node.id, busy, resolving, retry, secure]);
  useEffect(() => {
    if (job?.state === 'completed') {
      window.dispatchEvent(new Event('iclusters-api-write'));
      onUpdated();
    }
  }, [job?.state]);
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!secure || busy || !fingerprint || !consent) return;
    setError('');
    setSubmitting(true);
    try {
      const r = await api('/node-agents/' + encodeURIComponent(node.id) + '/update', {
        method: 'POST',
        body: JSON.stringify({
          host,
          port: Number(port),
          username,
          password,
          fingerprint,
          revision: node.update.revision,
          confirm: true,
        }),
      });
      status.setData(r);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setPassword('');
      setSubmitting(false);
    }
  };
  return (
    <Modal
      open
      title={'Update connector · ' + node.name}
      onClose={onClose}
      success={job?.state === 'completed' ? job.message : undefined}
    >
      <form className="form-grid connector-update-dialog" onSubmit={submit}>
        <p className="cluster-wide">
          Update only the connector on <b>{node.hostname || node.name}</b> to the release bundled with i-Clusters
          (protocol {node.update?.version}). Pairing credentials are preserved. Docker, VMs and containers are not
          restarted. The connector briefly reconnects.
        </p>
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
                setAddressNote('Using the SSH address you entered. The connector pairing will also be checked.');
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
        <p className="cluster-wide muted" role="status">
          {addressNote}
        </p>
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
        <label className="cluster-wide">
          <span>
            <input
              type="checkbox"
              required
              checked={consent}
              onChange={e => setConsent(e.target.checked)}
              disabled={busy || !secure}
            />{' '}
            Update this paired connector and restart only its connector service.
          </span>
        </label>
        {(error || status.error) && (
          <p className="cluster-wide error" role="alert">
            {error || status.error}
          </p>
        )}
        {job && (
          <p className={'cluster-wide ' + (['failed', 'unverified'].includes(job.state) ? 'error' : '')} role="status">
            {!['completed', 'failed', 'unverified'].includes(job.state) && <ReportLoading inline />}
            {job.message}
          </p>
        )}
        <div className="action-row">
          <button
            type="submit"
            className="btn primary"
            aria-busy={!!(busy || checking || resolving)}
            disabled={
              !secure ||
              busy ||
              checking ||
              resolving ||
              !fingerprint ||
              !consent ||
              !password ||
              !username ||
              job?.state === 'completed'
            }
          >
            {busy ? 'Updating connector…' : 'Update Connector'}
          </button>
          <button type="button" className="btn secondary" onClick={onClose}>
            Close
          </button>
        </div>
        <details className="cluster-wide dialog-details">
          <summary>Update details</summary>
          <small>
            You can close this window while the update runs. Completion requires a fresh heartbeat from the new
            connector. If verification fails, inspect the host service before retrying.
          </small>
        </details>
      </form>
    </Modal>
  );
}
