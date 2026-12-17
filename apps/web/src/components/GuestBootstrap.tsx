import { isActionCancelled } from '../action-cancellation';
import PasswordInput from './PasswordInput';
import GuestRestartDialog from './GuestRestartDialog';
import { useEffect, useState } from 'react';
import { api, confirmedApi } from '../api';
export default function GuestBootstrap({
  node,
  guest,
  onReady,
  onBusy,
  purpose = 'docker',
}: {
  purpose?: 'docker' | 'guest-agent';
  node: any;
  guest: any;
  onReady: (result: any) => void;
  onBusy: (busy: boolean) => void;
}) {
  const [restart, setRestart] = useState(false),
    [host, setHost] = useState(''),
    [port, setPort] = useState('22'),
    [fingerprint, setFingerprint] = useState(''),
    [checking, setChecking] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [result, setResult] = useState<any>(null),
    [retry, setRetry] = useState(0);
  const secure = window.location.protocol === 'https:';
  const vmid = guest.id.split('/')[1];
  useEffect(() => {
    setFingerprint('');
    setError('');
    if (!host) return;
    const controller = new AbortController();
    setChecking(true);
    const timer = setTimeout(
      () =>
        api('/ssh/fingerprint', {
          method: 'POST',
          signal: controller.signal,
          body: JSON.stringify({ host, port, target: `vm:${node.name}:${vmid}` }),
        })
          .then(r => {
            if (!controller.signal.aborted) setFingerprint(r.fingerprint);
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
      controller.abort();
      clearTimeout(timer);
    };
  }, [host, port, node.name, vmid, retry]);
  return (
    <>
      <form
        className="form-grid"
        onSubmit={async e => {
          e.preventDefault();
          if (busy || checking || !fingerprint) return;
          if (!secure) {
            setError('Open i-Clusters over HTTPS before submitting SSH credentials.');
            return;
          }
          const form = e.currentTarget,
            values = Object.fromEntries(new FormData(form));
          setBusy(true);
          onBusy(true);
          setError('');
          try {
            const response = await confirmedApi(
              purpose === 'guest-agent' ? '/node-agents/guest/agent' : '/node-agents/guest/bootstrap',
              { method: 'POST', body: JSON.stringify({ ...values, node: node.name, vmid, fingerprint, purpose }) },
            );
            setResult(response.result);
            if (response.result.requiresPowerCycle) setRestart(true);
            else onReady(response.result);
          } catch (e: any) {
            if (isActionCancelled(e)) return;
            setError(e.message);
          } finally {
            const field = form.elements.namedItem('password') as HTMLInputElement | null;
            if (field) field.value = '';
            setBusy(false);
            onBusy(false);
          }
        }}
      >
        {!secure && (
          <p role="alert" className="cluster-wide error">
            Open i-Clusters over HTTPS before using SSH installation.
          </p>
        )}
        <p className="cluster-wide">
          {purpose === 'guest-agent'
            ? 'Install or start QEMU Guest Agent on'
            : 'Install QEMU Guest Agent and Docker on'}{' '}
          {node.name} / {guest.name} (VM {vmid}) using SSH.
        </p>
        <p className="cluster-wide muted">
          Use this VM’s Linux SSH account password with root or sudo access on Debian or Ubuntu.
        </p>
        <div className="ssh-dialog-row ssh-address-row">
          <label>
            VM SSH address
            <input name="host" required value={host} onChange={e => setHost(e.target.value)} disabled={busy} />
          </label>
          <label>
            SSH port
            <input
              name="port"
              required
              type="number"
              min="1"
              max="65535"
              value={port}
              onChange={e => setPort(e.target.value)}
              disabled={busy}
            />
          </label>
        </div>
        <div className="ssh-dialog-row ssh-credentials-row">
          <label>
            SSH username
            <input name="username" required defaultValue="root" disabled={busy} />
          </label>
          <label>
            SSH / sudo password
            <PasswordInput
              aria-label="SSH / sudo password"
              name="password"
              required
              autoComplete="off"
              disabled={busy}
            />
          </label>
        </div>
        <p className="cluster-wide muted ssh-host-status" role="status">
          {checking
            ? 'Checking SSH host identity automatically…'
            : !fingerprint
              ? 'SSH host verification is required before continuing.'
              : 'SSH host key checked automatically.'}
          {!fingerprint && !checking && (
            <button
              type="button"
              className="btn secondary small"
              disabled={busy || !secure}
              onClick={() => setRetry(v => v + 1)}
            >
              Retry SSH verification
            </button>
          )}
        </p>
        <details className="cluster-wide dialog-details">
          <summary>Installation details</summary>
          <p>
            {purpose === 'guest-agent'
              ? 'Installs the guest-agent package if missing, starts its service when the channel is available and enables its Proxmox option. Docker is not installed.'
              : 'Installs packages, starts Docker and enables the Proxmox guest-agent option.'}{' '}
            Existing agent options are preserved. No shutdown, restart or whole-OS upgrade is performed. If the agent
            channel is missing, the restart popup lets you confirm a full shutdown and start after setup.
          </p>
        </details>
        {result && (
          <p role="status" className="cluster-wide">
            {result.message}
          </p>
        )}
        {error && (
          <p role="alert" className="cluster-wide error">
            {error}
          </p>
        )}
        <button
          className="btn primary cluster-wide"
          aria-busy={!!(busy || checking)}
          disabled={
            !!(purpose === 'guest-agent' ? result?.agentVerified : result?.dockerVerified) ||
            !secure ||
            busy ||
            checking ||
            !fingerprint
          }
        >
          {busy
            ? 'Installing and verifying…'
            : purpose === 'guest-agent'
              ? 'Install / Start & Verify'
              : 'Install & Connect'}
        </button>
      </form>
      {result?.requiresPowerCycle && !restart && (
        <button type="button" className="btn secondary" onClick={() => setRestart(true)}>
          Restart &amp; Verify
        </button>
      )}
      {restart && (
        <GuestRestartDialog
          node={node.name}
          id={vmid}
          name={guest.name}
          onBusy={onBusy}
          onClose={() => {
            setRestart(false);
            onReady(result);
          }}
          onComplete={() => {
            const verified = {
              ...result,
              requiresPowerCycle: false,
              agentVerified: true,
              message: 'Guest restarted and guest-agent access verified successfully.',
            };
            setResult(verified);
            setRestart(false);
            onReady(verified);
          }}
        />
      )}
    </>
  );
}
