import { isActionCancelled } from '../action-cancellation';
import { useState } from 'react';
import { useApi } from '../hooks';
import { api, confirmedApi } from '../api';
export default function ClearAlertHistory({ onCleared }: { onCleared: () => void }) {
  const [mode, setMode] = useState('now'),
    [from, setFrom] = useState(''),
    [to, setTo] = useState(''),
    [runAt, setRunAt] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const jobs = useApi<any>('/alerts/history/cleanups', { jobs: [] });
  const submit = async (event: any) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const start = new Date(`${from}T00:00:00`),
        end = new Date(`${to}T23:59:59.999`);
      if (!from || !to || !Number.isFinite(+start) || !Number.isFinite(+end) || start > end)
        throw Error('Choose a valid From and To date range.');
      const range = { from: start.toISOString(), to: end.toISOString() };
      if (mode === 'schedule' && (!runAt || !Number.isFinite(+new Date(runAt)) || +new Date(runAt) <= Date.now()))
        throw Error('Choose a future cleanup time.');
      const preview = await api<any>('/alerts/history/preview', { method: 'POST', body: JSON.stringify(range) });
      const result = await confirmedApi<any>(
        mode === 'now' ? '/alerts/history/clear' : '/alerts/history/cleanups',
        {
          method: 'POST',
          body: JSON.stringify({ ...range, ...(mode === 'schedule' ? { runAt: new Date(runAt).toISOString() } : {}) }),
        },
        {
          title: mode === 'now' ? 'Clear resolved alert history?' : 'Schedule history clearing?',
          description: `${preview.count} resolved records currently match ${from} through ${to}. Active and acknowledged alerts are preserved. ${mode === 'schedule' ? 'The matching resolved records will be removed at ' + new Date(runAt).toLocaleString() + '.' : 'This cannot be undone.'}`,
        },
      );
      setMessage(
        mode === 'now' ? `${result.result.removed} resolved history records cleared.` : 'History cleanup scheduled.',
      );
      onCleared();
      await jobs.refresh();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <p>
        Clear resolved alerts across all sources and severities by their triggered date. Both dates are included, using
        your browser’s local time. Active and acknowledged alerts are preserved.
      </p>
      <form className="form-grid" onSubmit={submit}>
        <label>
          Action
          <select
            aria-label="History clearing action"
            value={mode}
            disabled={busy}
            onChange={e => setMode(e.target.value)}
          >
            <option value="now">Clear now</option>
            <option value="schedule">Schedule once</option>
          </select>
        </label>
        <label>
          From date
          <input
            aria-label="Clear history from"
            type="date"
            required
            value={from}
            disabled={busy}
            onInput={e => setFrom(e.currentTarget.value)}
            onChange={e => setFrom(e.target.value)}
          />
        </label>
        <label>
          To date
          <input
            aria-label="Clear history to"
            type="date"
            required
            value={to}
            disabled={busy}
            onInput={e => setTo(e.currentTarget.value)}
            onChange={e => setTo(e.target.value)}
          />
        </label>
        {mode === 'schedule' && (
          <label>
            Run at (local time)
            <input
              aria-label="History cleanup time"
              type="datetime-local"
              required
              value={runAt}
              disabled={busy}
              onInput={e => setRunAt(e.currentTarget.value)}
              onChange={e => setRunAt(e.target.value)}
            />
          </label>
        )}
        <button className="btn danger" aria-busy={!!busy} disabled={busy}>
          {busy ? 'Preparing…' : mode === 'now' ? 'Review Clear Now' : 'Review Schedule'}
        </button>
      </form>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      <h3>Scheduled cleanups</h3>
      {jobs.error && <p role="alert">{jobs.error}</p>}
      {jobs.data.jobs.map((job: any) => (
        <div className="list-row" key={job.id}>
          <span>
            {new Date(job.from).toLocaleDateString()} – {new Date(job.to).toLocaleDateString()}
            <small>
              {' '}
              · {new Date(job.runAt).toLocaleString()} · {job.status}
              {job.removed != null ? ` · ${job.removed} cleared` : ''}
            </small>
          </span>
          {job.status === 'scheduled' && (
            <button
              className="btn secondary"
              aria-busy={!!busy}
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError('');
                try {
                  await api(`/alerts/history/cleanups/${encodeURIComponent(job.id)}`, { method: 'DELETE' });
                  await jobs.refresh();
                } catch (e: any) {
                  if (isActionCancelled(e)) return;
                  setError(e.message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Cancel schedule
            </button>
          )}
        </div>
      ))}
      {!jobs.data.jobs.length && !jobs.error && <p className="muted">No scheduled cleanups.</p>}
      <p className="muted">
        Scheduled jobs persist across restarts and run on the next monitoring tick at or after the selected time. Missed
        jobs run after the application restarts.
      </p>
    </>
  );
}
