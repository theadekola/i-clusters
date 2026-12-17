import ReportLoading from './ReportLoading';
import { Link } from 'react-router-dom';
import { Workflow, Puzzle, ExternalLink } from 'lucide-react';
import { useApi } from '../hooks';
import { Card, Badge } from './UI';
function Block({ title, detail, icon: Icon, children }: any) {
  return (
    <Card className="settings-overview-card integrations-settings-card">
      <div className="settings-card-heading">
        <span>
          <Icon size={23} />
        </span>
        <div>
          <h2>{title}</h2>
          <p>{detail}</p>
        </div>
      </div>
      {children}
    </Card>
  );
}
export default function IntegrationsSettings({ search }: any) {
  const visible = (text: string) => text.toLowerCase().includes(search.toLowerCase());
  return (
    <>
      {visible('Automation & Workflows alert rules CPU memory storage actions triggers') && (
        <Block title="Automation & Workflows" detail="Monitoring rules and available automation scope." icon={Workflow}>
          <Rules />
          <Link className="settings-card-link" to="/alerts?tab=Alert%20Rules">
            Manage Alert Rules
            <ExternalLink size={14} />
          </Link>
          <small className="settings-note">
            VM-start, backup-completion and arbitrary external automation triggers are not currently available.
          </small>
        </Block>
      )}
      {visible(
        'Integration Support compatibility Discord Telegram email SMTP Slack Teams Pushover webhook IFTTT Gotify',
      ) && (
        <Block title="Integration Support" detail="Available adapters and service compatibility." icon={Puzzle}>
          <div className="settings-fact">
            <span>Alert delivery</span>
            <b>Discord, Telegram, SMTP, Slack, Teams, Pushover, Gotify, webhooks and IFTTT</b>
          </div>
          <div className="settings-fact">
            <span>Infrastructure providers</span>
            <b>Proxmox, Docker and TrueNAS</b>
          </div>
          <div className="settings-fact">
            <span>Browser push notifications</span>
            <b>Not implemented</b>
          </div>
          <div className="settings-fact">
            <span>General-purpose user API keys</span>
            <b>Not available</b>
          </div>
          <div className="action-row">
            <Link className="settings-card-link" to="/settings?tab=Connections&section=notifications">
              Configure Notification Delivery
              <ExternalLink size={14} />
            </Link>
            <Link className="settings-card-link" to="/settings?tab=Connections">
              Manage Provider Connections
              <ExternalLink size={14} />
            </Link>
          </div>
          <small className="settings-note">
            Connections contains provider setup, guest access and notification delivery.
          </small>
        </Block>
      )}
    </>
  );
}
function Rules() {
  const live = useApi<any>('/alerts', null),
    rules = live.error ? [] : live.data?.rules || [];
  return (
    <div className="integrations-rule-list">
      {live.error && (
        <p className="error" role="alert">
          Rule readings unavailable: {live.error}
        </p>
      )}
      {live.error && (
        <button type="button" className="btn secondary" onClick={() => live.refresh()}>
          Retry Rule Readings
        </button>
      )}
      {rules.slice(0, 5).map((rule: any, index: number) => (
        <div key={rule.id || index}>
          <span>
            <b>{rule.name || 'Alert rule'}</b>
            <small>
              {rule.provider || 'all'} · {rule.metric || 'Unknown metric'} · threshold {rule.threshold ?? 'Unknown'}
            </small>
          </span>
          <Badge tone={rule.enabled ? 'green' : 'gray'}>{rule.enabled ? 'Enabled' : 'Disabled'}</Badge>
        </div>
      ))}
      {!rules.length && (
        <p>
          {live.error ? (
            'Rule information unavailable.'
          ) : live.loading ? (
            <ReportLoading />
          ) : (
            'No alert rules configured.'
          )}
        </p>
      )}
      {rules.length > 5 && <small className="settings-note">Showing five of {rules.length} configured rules.</small>}
    </div>
  );
}
