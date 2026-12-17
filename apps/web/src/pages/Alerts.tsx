import { isActionCancelled } from '../action-cancellation';
import RefreshButton from '../components/RefreshButton';
import { reportValue } from '../components/ReportLoading';
import PageIcon from '../components/PageIcon';
import AlertRules from './AlertRules';
import AlertHistory from './AlertHistory';
import ActiveAlerts from './ActiveAlerts';
import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Bell, CheckCircle, Info, RefreshCw, Settings, Plus } from 'lucide-react';
import { useApi, useResourceRefresh } from '../hooks';
import { confirmedApi } from '../api';
import { Card, Tabs, Badge, Modal } from '../components/UI';
const tabs = ['Active Alerts', 'Alert History', 'Alert Rules'];
export default function Alerts() {
  const reports = useResourceRefresh(['/alerts', '/notifications']);
  const navigate = useNavigate(),
    [params, setParams] = useSearchParams(),
    live = useApi<any>('/alerts', null),
    session = useApi<any>('/auth/me', null);
  const tab = tabs.includes(params.get('tab') || '') ? params.get('tab')! : 'Active Alerts';
  const [selected, setSelected] = useState<any>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const alerts = live.data?.alerts || [],
    rules = live.data?.rules || [],
    role = session.data?.user?.role,
    admin = ['admin', 'owner'].includes(role),
    operator = admin || role === 'operator',
    active = alerts.filter((r: any) => ['active', 'acknowledged'].includes(r.status)),
    available = !!live.data && !live.error;
  useEffect(() => {
    const id = params.get('alert');
    if (id && live.data) {
      const row = alerts.find((a: any) => a.id === id);
      if (row) setSelected(row);
      else {
        setSelected(null);
        setError('This alert is no longer in retained history. Refresh the alert list.');
      }
    }
  }, [params.get('alert'), live.data]);
  const changeTab = (value: string) => {
    const next = new URLSearchParams(params);
    next.set('tab', value);
    setParams(next);
  };
  const run = async (path: string, method = 'POST', body: any = {}) => {
    setBusy(true);
    setError('');
    try {
      const result = await confirmedApi(path, {
        method,
        ...(method === 'DELETE' ? {} : { body: JSON.stringify(body) }),
      });
      setMessage(
        path.endsWith('/resolve')
          ? 'Alert resolved manually. Monitoring can raise a new alert if the condition is detected again.'
          : path.endsWith('/acknowledge')
            ? 'Alert acknowledged. Use Resolve after the issue has been addressed.'
            : 'Alert rule created.',
      );
      await live.refresh();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const openCreate = () => {
    setError('');
    setParams({ tab: 'Alert Rules', action: 'create' });
  };
  const current = selected ? alerts.find((r: any) => r.id === selected.id) || selected : null;
  if (params.get('tab') === 'Notifications')
    return <Navigate replace to="/settings?tab=Connections&section=notifications" />;
  return (
    <section
      className={`alerts-overview ${tab === 'Active Alerts' ? 'alerts-active' : tab === 'Alert History' ? 'alerts-history-page' : tab === 'Alert Rules' ? 'alerts-rules-page' : ''}`}
    >
      {!['Alert History', 'Alert Rules'].includes(tab) && (
        <>
          <div className="page-header">
            <div>
              <h1>
                <PageIcon name="alerts" className="page-title-icon" />
                Alerts
              </h1>
              <p>Monitor and manage measured conditions and connection failures.</p>
            </div>
            <div className="header-actions">
              <RefreshButton
                className="btn secondary"
                aria-busy={live.loading || busy || reports.refreshing}
                disabled={live.loading || busy || reports.refreshing}
                onClick={reports.refresh}
              >
                <RefreshCw size={14} /> Refresh
              </RefreshButton>
              <button className="btn secondary" onClick={() => changeTab('Alert Rules')}>
                <Settings size={14} /> Alert Rules
              </button>
              {admin && (
                <button className="btn primary" onClick={openCreate}>
                  <Plus size={14} /> Create Alert Rule
                </button>
              )}
            </div>
          </div>
          <div className="active-alert-stats metric-grid">
            {[
              [
                AlertTriangle,
                'Critical',
                active.filter((r: any) => r.severity === 'critical').length,
                'Require immediate attention',
              ],
              [
                AlertTriangle,
                'Warning',
                active.filter((r: any) => r.severity === 'warning').length,
                'Need attention soon',
              ],
              [Info, 'Info', active.filter((r: any) => r.severity === 'info').length, 'Active informational alerts'],
              [
                CheckCircle,
                'Resolved',
                alerts.filter((r: any) => r.status === 'resolved').length,
                'Stored resolved conditions',
              ],
              [Bell, 'Stored Alerts', alerts.length, 'All stored alert records'],
            ].map(([Icon, label, value, sub]: any) => (
              <Card key={label}>
                <span className="active-alert-stat-icon">
                  <Icon size={24} />
                </span>
                <div>
                  <small>{label}</small>
                  <strong>{reportValue(available ? value : 'Unknown', live)}</strong>
                  <small className="muted">{sub}</small>
                </div>
              </Card>
            ))}
          </div>
        </>
      )}
      {(error || live.error) && (
        <div role="alert" className="active-alert-error">
          <span>{error || `Unable to load alerts: ${live.error}`}</span>
          <button
            className="btn secondary"
            aria-busy={live.loading}
            disabled={live.loading}
            onClick={() => {
              setError('');
              live.refresh();
            }}
          >
            Retry
          </button>
        </div>
      )}
      {message && (
        <p role="status" className="active-alert-message">
          {message}
        </p>
      )}
      {!['Alert History', 'Alert Rules'].includes(tab) && <Tabs items={tabs} active={tab} onChange={changeTab} />}
      {tab === 'Alert Rules' ? (
        <AlertRules
          rules={rules}
          alerts={alerts}
          admin={admin}
          owner={role === 'owner'}
          refresh={reports.refresh}
          onHistory={() => changeTab('Alert History')}
          onNotifications={() => navigate('/settings?tab=Connections&section=notifications')}
          loading={live.loading}
          unavailable={!available}
          navigation={<Tabs items={tabs} active={tab} onChange={changeTab} />}
        />
      ) : tab === 'Alert History' ? (
        <AlertHistory
          admin={admin}
          alerts={alerts}
          onDetails={setSelected}
          loading={live.loading}
          unavailable={!available}
          refresh={reports.refresh}
          navigation={<Tabs items={tabs} active={tab} onChange={changeTab} />}
        />
      ) : (
        <ActiveAlerts
          alerts={alerts}
          loading={live.loading}
          unavailable={!!live.error || !live.data}
          operator={operator}
          owner={role === 'owner'}
          admin={admin}
          busy={busy}
          onDetails={setSelected}
          acknowledge={(r: any) => run(`/alerts/${encodeURIComponent(r.id)}/acknowledge`)}
          resolve={(r: any) => run(`/alerts/${encodeURIComponent(r.id)}/resolve`)}
          onCreate={openCreate}
          onNotifications={() => navigate('/settings?tab=Connections&section=notifications')}
        />
      )}
      <Modal
        open={!!current}
        title={current?.title || 'Alert Details'}
        onClose={() => {
          setSelected(null);
          const next = new URLSearchParams(params);
          next.delete('alert');
          setParams(next, { replace: true });
        }}
      >
        {current && (
          <div className="active-alert-full">
            <div className="active-alert-detail-status">
              <Badge
                tone={current.severity === 'critical' ? 'red' : current.severity === 'warning' ? 'yellow' : 'blue'}
              >
                {current.severity || 'Unknown'}
              </Badge>
              <Badge
                tone={current.status === 'resolved' ? 'green' : current.status === 'acknowledged' ? 'gray' : 'red'}
              >
                {current.status || 'Unknown'}
              </Badge>
            </div>
            <p className="alert-full-details">{current.details || 'No additional details reported.'}</p>
            <dl>
              {Object.entries({
                Source: current.source || current.provider || 'Not reported',
                Provider: current.provider || 'Not reported',
                Triggered: current.triggered ? new Date(current.triggered).toLocaleString() : 'Not reported',
                'Acknowledged By': current.acknowledgedBy || 'Not reported',
                'Resolved By': current.resolvedBy || (current.status === 'resolved' ? 'Monitoring' : 'Not reported'),
                Resolution:
                  current.status !== 'resolved'
                    ? 'Not resolved'
                    : current.resolution === 'manual'
                      ? 'Manually resolved'
                      : 'Monitoring',
                Resolved: current.resolvedAt ? new Date(current.resolvedAt).toLocaleString() : 'Not reported',
              }).map(([key, value]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{String(value)}</dd>
                </div>
              ))}
            </dl>
            {operator && current.status !== 'resolved' && (
              <div className="header-actions">
                <button
                  className="btn secondary"
                  aria-busy={!!busy}
                  disabled={busy || !!live.error || current.status !== 'active'}
                  onClick={() => run(`/alerts/${encodeURIComponent(current.id)}/acknowledge`)}
                >
                  {current.status === 'acknowledged' ? 'Acknowledged' : 'Acknowledge'}
                </button>
                <button
                  className="btn primary"
                  aria-busy={!!busy}
                  disabled={busy || !!live.error || current.status !== 'acknowledged'}
                  onClick={() => run(`/alerts/${encodeURIComponent(current.id)}/resolve`)}
                >
                  Resolve
                </button>
              </div>
            )}
            <p className="muted">
              {current.resolution === 'manual'
                ? 'Manually closed by a user. This does not verify that the underlying problem was repaired.'
                : 'Acknowledge the alert first, then use Resolve to close it. If monitoring detects the condition again, a new alert will appear.'}
            </p>
            <details>
              <summary>Reported alert fields</summary>
              <pre className="live-output">{JSON.stringify(current, null, 2)}</pre>
            </details>
          </div>
        )}
      </Modal>
    </section>
  );
}
