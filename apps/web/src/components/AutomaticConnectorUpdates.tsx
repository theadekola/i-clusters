import ReportLoading from './ReportLoading';
import { useState } from 'react';
import { useApi } from '../hooks';
import { api } from '../api';
export default function AutomaticConnectorUpdates({ node }: { node: any }) {
  const live = useApi<any>(`/node-agents/${encodeURIComponent(node.id)}/automatic-updates`, null),
    [busy, setBusy] = useState(false),
    [approved, setApproved] = useState(false),
    [error, setError] = useState('');
  const save = async (enabled: boolean, retry = false) => {
    setBusy(true);
    setError('');
    try {
      await api(`/node-agents/${encodeURIComponent(node.id)}/automatic-updates`, {
        method: 'PUT',
        body: JSON.stringify({ enabled, confirm: approved, retry }),
      });
      setApproved(false);
      await live.refresh();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section>
      <h4>Automatic connector updates</h4>
      <p>
        Opt in for this node only. Updates wait for idle work, run one node at a time, preserve pairing and verify a
        fresh heartbeat. A failed update pauses rollout. Only the connector process reloads; node, VM, container and
        Docker services are not restarted. A brief monitoring delay is possible. Disabling stops future offers; an
        update already offered finishes verification.
      </p>
      {(node.version || 0) < 9 && (
        <p>
          One manual connector update is required to install protocol 9 support. Future routine updates then use the
          pairing without SSH credentials.
        </p>
      )}
      {(live.error || error) && (
        <p role="alert" className="error">
          {error || live.error}
        </p>
      )}
      {live.data && (
        <>
          <p>
            {['offered', 'verifying'].includes(live.data.state) && <ReportLoading inline />}Status:{' '}
            {live.data.enabled ? 'Enabled' : 'Disabled'} · {live.data.state || 'waiting'} {live.data.message}
          </p>
          {!live.data.enabled || ['failed', 'unverified'].includes(live.data.state) ? (
            <>
              <label>
                <input
                  type="checkbox"
                  checked={approved}
                  disabled={busy}
                  onChange={e => setApproved(e.target.checked)}
                />{' '}
                I authorize automatic connector-only updates on this paired node.
              </label>
              <button
                className="btn secondary"
                aria-busy={!!busy}
                disabled={!approved || busy}
                onClick={() => save(true, ['failed', 'unverified'].includes(live.data.state))}
              >
                {live.data.enabled ? 'Authorize retry' : 'Enable automatic updates'}
              </button>
            </>
          ) : (
            <button className="btn secondary" aria-busy={!!busy} disabled={busy} onClick={() => save(false)}>
              Disable automatic updates
            </button>
          )}
        </>
      )}
      {live.data?.enabled && ['failed', 'unverified'].includes(live.data.state) && (
        <button className="btn secondary" aria-busy={!!busy} disabled={busy} onClick={() => save(false)}>
          Disable automatic updates
        </button>
      )}
    </section>
  );
}
