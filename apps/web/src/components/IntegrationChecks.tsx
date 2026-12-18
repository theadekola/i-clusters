import { ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { translate } from '../i18n/locale';
import { api } from '../api';
import { useApi } from '../hooks';
import { Card, Badge } from './UI';
export default function IntegrationChecks({ search = '' }: { search?: string }) {
  const hosts = useApi<any>('/docker/hosts', { hosts: [] }),
    [hostId, setHostId] = useState('');
  const [diagnostics, setDiagnostics] = useState<any>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const check = async () => {
    setBusy(true);
    setError('');
    setDiagnostics(null);
    try {
      setDiagnostics(await api('/diagnostics' + (hostId ? '?dockerHost=' + encodeURIComponent(hostId) : '')));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  if (
    !('provider compatibility checks diagnostics read permissions ' + translate('Provider Compatibility Checks'))
      .toLowerCase()
      .includes(search.trim().toLowerCase())
  )
    return null;
  return (
    <div id="provider-compatibility">
      <Card className="settings-overview-card">
        <div className="settings-card-heading">
          <span>
            <ShieldCheck size={23} />
          </span>
          <div>
            <h2>Provider Compatibility Checks</h2>
            <p>Review configured provider access.</p>
          </div>
        </div>
        <p className="muted">
          Check configured API reads and permission access. This does not create guests, change shares or verify write
          compatibility.
        </p>
        <label>
          Diagnostic scope
          <select
            aria-label="Diagnostic scope"
            value={hostId}
            disabled={busy}
            onChange={e => {
              setHostId(e.target.value);
              setDiagnostics(null);
              setError('');
            }}
          >
            <option value="">All configured providers</option>
            {hosts.data?.directEnabled && <option value="direct">Direct Docker Engine</option>}
            {(hosts.data?.hosts || []).map((h: any) => (
              <option key={h.id} value={h.id}>
                {h.node} / {h.name}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn secondary" aria-busy={busy} disabled={busy} onClick={check}>
          {busy ? 'Checking providers…' : 'Run read-only checks'}
        </button>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {diagnostics && (
          <>
            <p>{diagnostics.note}</p>
            {diagnostics.complete === false && (
              <p role="status">
                Some reads were not run before the time budget ended. Select one Docker host and retry.
              </p>
            )}
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Provider</th>
                    <th>API read</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {diagnostics.checks.map((c: any) => (
                    <tr key={c.provider + c.method}>
                      <td>{c.provider}</td>
                      <td>{c.method}</td>
                      <td>
                        <Badge tone={c.status === 'passed' ? 'green' : 'red'}>{c.status}</Badge>
                        {c.message && <small>{c.message}</small>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!diagnostics.checks.length && <p>No configured providers.</p>}
            <pre>{JSON.stringify(diagnostics.versions, null, 2)}</pre>
          </>
        )}
      </Card>
    </div>
  );
}
