import RefreshButton from './RefreshButton';
import AutomaticConnectorUpdates from './AutomaticConnectorUpdates';
import ConnectionActionDialog, { type ConnectionAction } from './ConnectionActionDialog';
import GuestPermissionRepair from './GuestPermissionRepair';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw, ShieldCheck, ArrowRight } from 'lucide-react';
import { Modal } from './UI';
import { serviceGuidance } from '../service-guidance';
export default function ConnectionHealthGuide({
  row,
  busy,
  error,
  message,
  onClose,
  onRecheck,
  onSetup,
  onUpdate,
  onEdit,
  onRemove,
}: {
  row: any;
  busy: boolean;
  error?: string;
  message?: string;
  onClose: () => void;
  onRecheck: () => void;
  onSetup: () => void;
  onUpdate?: () => void;
  onEdit?: () => void;
  onRemove?: () => void;
}) {
  const [repair, setRepair] = useState(false),
    [operation, setOperation] = useState<{
      action: ConnectionAction;
      node: any;
      target: string;
      targetName: string;
    } | null>(null);
  const node = row?.connector || { id: row?.agentId, name: row?.endpoint, hostname: row?.endpoint },
    target = row?.agentId && row.id?.startsWith(row.agentId + ':') ? row.id.slice(row.agentId.length + 1) : 'node';
  const startAction = (action: ConnectionAction) =>
    setOperation({
      action,
      node,
      target: action.startsWith('connector-') ? 'node' : target,
      targetName: action.startsWith('connector-') ? node.hostname || node.name : row.name,
    });
  const codes = new Set((row?.issues || []).map((i: any) => i.code));
  return (
    <>
      {operation && (
        <ConnectionActionDialog
          key={operation.node.id + operation.target + operation.action}
          {...operation}
          onClose={() => setOperation(null)}
          onChanged={onRecheck}
        />
      )}
      {repair && <GuestPermissionRepair onClose={() => setRepair(false)} onRepaired={onRecheck} />}
      <Modal
        open={!!row && !repair && !operation}
        title={row ? `Connection health · ${row.name}` : 'Connection health'}
        onClose={onClose}
      >
        {row && (
          <div className="connection-guide">
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            {message && <p role="status">{message}</p>}
            <p className="muted">
              {row.method} · {row.endpoint}
            </p>
            <div className="health-safety">
              <ShieldCheck size={20} />
              <p>
                Setup checks read connection health. Installing packages, starting services and changing permissions
                require your approval and suitable access. No guest is restarted automatically.
              </p>
            </div>
            {!row.issues?.length && (
              <p>
                {row.status === 'unverified'
                  ? 'This connection has not completed verification. Run Test or Recheck Setup.'
                  : 'No setup issues are currently reported. A passing read check does not verify every management action.'}
              </p>
            )}
            {row.issues?.map((issue: any, i: number) => (
              <div className="health-issue" key={i}>
                <h4>{issue.title}</h4>
                <p>{issue.detail}</p>
                {issue.code === 'docker' && <p>{serviceGuidance({ provider: 'docker', error: issue.detail })}</p>}
              </div>
            ))}
            <div className="header-actions">
              <RefreshButton className="btn primary" aria-busy={busy} disabled={busy} onClick={onRecheck}>
                <RefreshCw size={16} />
                Recheck Setup
              </RefreshButton>
              <Link className="btn secondary" to={row.manage} onClick={onClose}>
                Open {row.kind === 'docker' ? 'Docker' : row.provider === 'proxmox' ? 'Proxmox' : 'provider'}
                <ArrowRight size={16} />
              </Link>
              {onEdit && (
                <button className="btn secondary" aria-busy={busy} disabled={busy} onClick={onEdit}>
                  Edit connection
                </button>
              )}
            </div>
            {row.id === 'proxmox' && (
              <details open={codes.has('proxmox')}>
                <summary>Check Proxmox API access</summary>
                <p>
                  {serviceGuidance({
                    provider: 'proxmox',
                    error: row.issues?.find((i: any) => i.code === 'proxmox')?.detail || 'Proxmox HTTP 403',
                  })}
                </p>
                <p>
                  Verify the configured host, port, token ID, token secret and TLS CA in Edit connection. Test the API
                  before saving. Cluster read access does not itself permit guest command execution.
                </p>
              </details>
            )}
            {codes.has('guest-permission') && (
              <details open>
                <summary>Fix Proxmox guest permissions</summary>
                <button className="btn primary" aria-busy={busy} disabled={busy} onClick={() => setRepair(true)}>
                  Fix Guest Discovery Access
                </button>
                <p>
                  Use a Proxmox administrator account to apply VM.GuestAgent.Unrestricted at the intended /vms/ID paths
                  for the selected VMs.
                </p>
                <p>
                  This privilege permits commands inside the selected VM. The repair button uses a separate
                  administrator login because the connected token cannot grant itself missing access. An ACL change does
                  not require a VM restart.
                </p>
              </details>
            )}
            {(codes.has('guest-agent') || row.setupAvailable) && (
              <details open>
                <summary>Install guest access and Docker</summary>
                <p>
                  Use the existing Install &amp; Connect workflow below. It verifies the SSH host identity and
                  privileged account, requests confirmation and checks readiness afterward. QEMU Guest Agent applies to
                  VMs; LXC uses the paired node.
                </p>
                <button className="btn primary" aria-busy={busy} disabled={busy} onClick={onSetup}>
                  Go to Install &amp; Connect
                </button>
                <p>
                  If enabling a VM guest-agent channel needs a full shutdown and start, schedule it in Proxmox and
                  return to Recheck Setup afterward.
                </p>
              </details>
            )}
            {(codes.has('connector-update') || row.agentId) && (
              <details open={codes.has('connector-update')}>
                <summary>Update paired connector{row.version ? ` · installed protocol ${row.version}` : ''}</summary>
                <p>
                  Update the connector on <b>{node.hostname || node.name}</b> once for this node and its guests.
                  Existing pairings are preserved.
                </p>
                {row.agentId && <AutomaticConnectorUpdates node={{ ...node, version: row.version ?? node.version }} />}
                <div className="header-actions">
                  {onUpdate && (
                    <button className="btn primary" aria-busy={busy} disabled={busy} onClick={onUpdate}>
                      Update Connector
                    </button>
                  )}
                  <button
                    className="btn secondary"
                    aria-busy={!!busy}
                    disabled={busy || !row.agentId}
                    onClick={() => startAction('connector-check')}
                  >
                    Check Installed Connector
                  </button>
                </div>
                {!onUpdate && (
                  <p className="muted">
                    No newer connector is currently reported. Recheck Setup to refresh available updates.
                  </p>
                )}
              </details>
            )}
            {(row.agentId || codes.has('offline')) && (
              <details open={codes.has('offline')}>
                <summary>Check the paired connector</summary>
                <p>
                  Check the service on <b>{node.hostname || node.name}</b>, or start it if it is inactive.
                </p>
                <div className="header-actions">
                  <button
                    className="btn secondary"
                    aria-busy={!!busy}
                    disabled={busy || !row.agentId}
                    onClick={() => startAction('connector-check')}
                  >
                    Check Connector &amp; Logs
                  </button>
                  <button
                    className="btn primary"
                    aria-busy={!!busy}
                    disabled={busy || !row.agentId}
                    onClick={() => startAction('connector-start')}
                  >
                    Start Connector
                  </button>
                </div>
              </details>
            )}
            {row.kind === 'docker' && (
              <details open={codes.has('docker')}>
                <summary>Check Docker on the affected host</summary>
                <p>
                  Check Docker on <b>{row.name}</b> and start its service if it is inactive. Active services are not
                  restarted.
                </p>
                {row.agentId ? (
                  <div className="header-actions">
                    <button
                      className="btn secondary"
                      aria-busy={busy}
                      disabled={busy}
                      onClick={() => startAction('docker-check')}
                    >
                      Check Docker
                    </button>
                    <button
                      className="btn primary"
                      aria-busy={busy}
                      disabled={busy}
                      onClick={() => startAction('docker-start')}
                    >
                      Start Docker
                    </button>
                  </div>
                ) : (
                  <>
                    <button className="btn secondary" aria-busy={busy} disabled={busy} onClick={onRecheck}>
                      Check Docker Connection
                    </button>
                    <p>Pair this Docker host to manage its service from i-Clusters.</p>
                    <Link className="btn secondary" to="/settings?tab=Connections&setup=docker" onClick={onClose}>
                      Pair Docker Host
                    </Link>
                  </>
                )}
                <p>If Docker or guest access is missing, use Install &amp; Connect for supported guests.</p>
              </details>
            )}
            {(row.source === 'environment' || codes.has('provider')) && (
              <details>
                <summary>Integration configuration</summary>
                <p>
                  Open the secure configuration form to update the endpoint, API credentials or trusted CA certificate.
                  Changes apply without editing deployment files.
                </p>
                <Link to="/settings?tab=Connections&setup=other" onClick={onClose}>
                  Configure this integration
                </Link>
              </details>
            )}
            {onRemove && (
              <details>
                <summary>Remove i-Clusters access</summary>
                <p>
                  This removes the saved connection or revokes the pairing; it does not delete hosts or guests.
                  Environment-defined connections must be removed from server configuration.
                </p>
                <button className="btn danger" aria-busy={busy} disabled={busy} onClick={onRemove}>
                  Remove
                </button>
              </details>
            )}
          </div>
        )}
      </Modal>
    </>
  );
}
