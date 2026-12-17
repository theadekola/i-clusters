import { useState } from 'react';
import { api } from '../api';
import { useApi } from '../hooks';
import { confirmChoice } from '../confirm-choice';
import { Card, Button } from './UI';
type Device = {
  id: string;
  registeredAt: number;
  lastSent: number | null;
  deliveryStatus: string;
  receiptAt: number | null;
  severity: string;
  history: { id: string; at: number; event: string; status: string; receiptAt?: number }[];
};
export default function MobileDevices() {
  const live = useApi<{ devices: Device[] } | null>('/mobile/push/devices', null, 30000),
    [busy, setBusy] = useState(''),
    [error, setError] = useState('');
  const date = (v: number | null | undefined) => (v ? new Date(v).toLocaleString() : 'Not reported');
  async function revoke(id: string) {
    if (busy || !(await confirmChoice('Confirm account change'))) return;
    setBusy(id);
    setError('');
    try {
      await api('/mobile/push/devices/' + encodeURIComponent(id), { method: 'DELETE' });
      await live.refresh();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }
  return (
    <Card>
      <div className="widget-title">
        <h3>i-Clusters Mobile</h3>
        <Button variant="secondary" onClick={() => void live.refresh()} disabled={live.loading}>
          Refresh
        </Button>
      </div>
      <h4>Devices</h4>
      {(error || live.error) && <p role="alert">{error || live.error}</p>}
      {live.loading && !live.data ? (
        <p>Loading</p>
      ) : !live.error && !live.data?.devices.length ? (
        <p>No devices reported.</p>
      ) : null}
      {!live.error &&
        live.data?.devices.map(d => (
          <section key={d.id} className="mobile-device-record">
            <div className="widget-title">
              <strong>{d.id.slice(0, 12)}</strong>
              <Button variant="secondary" disabled={!!busy} onClick={() => void revoke(d.id)}>
                Revoke
              </Button>
            </div>
            <dl>
              <dt>Device status</dt>
              <dd>{d.deliveryStatus}</dd>
              <dt>Last Sent</dt>
              <dd>{date(d.lastSent)}</dd>
              <dt>Last checked</dt>
              <dd>{date(d.receiptAt)}</dd>
              <dt>Notification severity</dt>
              <dd>{d.severity}</dd>
            </dl>
            <details>
              <summary>Delivery History</summary>
              {d.history.map(row => (
                <p key={row.id}>
                  {date(row.at)} · {row.status}
                </p>
              ))}
            </details>
          </section>
        ))}
    </Card>
  );
}
