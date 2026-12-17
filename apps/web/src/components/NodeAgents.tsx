import { confirmChoice } from '../confirm-choice';
import { clusterStorageKey } from '../cluster-context';
import { isActionCancelled } from '../action-cancellation';
import GuestRestartDialog from './GuestRestartDialog';
import ReportLoading from './ReportLoading';
import RefreshButton from './RefreshButton';
import { Link } from 'react-router-dom';
import PairConnector from './PairConnector';
import GuestBootstrap from './GuestBootstrap';
import { useState, useEffect } from 'react';
import { useApi } from '../hooks';
import { api, confirmedApi, setDockerHost } from '../api';
import { Modal, Badge, Card } from './UI';
export default function NodeAgents({
  owner,
  expandedInitially = false,
  pairRequest = 0,
  hidePair = false,
  focusHost = '',
  focusRequest = 0,
}: {
  owner: boolean;
  expandedInitially?: boolean;
  pairRequest?: number;
  hidePair?: boolean;
  focusHost?: string;
  focusRequest?: number;
}) {
  const hosts = useApi<any>('/docker/hosts', { hosts: [] }),
    nodes = useApi<any>(owner ? '/node-agents' : '/docker/hosts', { nodes: [] });
  const [restart, setRestart] = useState<any>(null),
    [open, setOpen] = useState(false),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [bootstrap, setBootstrap] = useState<any>(null),
    [bootstrapSuccess, setBootstrapSuccess] = useState(''),
    [waiting, setWaiting] = useState<string>(''),
    [direct, setDirect] = useState<any>(null),
    [pendingConnection, setPendingConnection] = useState('');
  const working = busy || !!waiting;
  const startWaiting = (id: string) => {
    setPendingConnection(id);
    setWaiting(id);
  };
  const revoke = async (n: any) => {
    if (!(await confirmChoice(`Revoke node agent ${n.name}?`))) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api('/node-agents/' + encodeURIComponent(n.id), { method: 'DELETE' });
      setMessage(`Agent ${n.name} revoked.`);
      await Promise.all([nodes.refresh(), hosts.refresh()]);
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const install = async (n: any, h: any) => {
    setBusy(true);
    setError('');
    setMessage(`Waiting for confirmed Docker installation on ${n.name} / ${h.name}. This can take several minutes.`);
    try {
      const result = await confirmedApi('/node-agents/guest/setup', {
        method: 'POST',
        body: JSON.stringify({ host: n.id + ':' + h.id }),
      });
      setMessage(result.result?.message || 'Docker installation completed. Verifying this host before connecting…');
      if (result.result?.requiresPowerCycle) setRestart({ node: n, guest: h });
      else startWaiting(n.id + ':' + h.id);
      await Promise.all([nodes.refresh(), hosts.refresh()]);
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
      setMessage('');
    } finally {
      setBusy(false);
    }
  };
  const pair = () => setOpen(true);
  useEffect(() => {
    if (owner && pairRequest > 0) setOpen(true);
  }, [pairRequest, owner]);
  useEffect(() => {
    if (!waiting) return;
    let lastError = '';
    let cancelled = false,
      timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController(),
      deadline = setTimeout(() => controller.abort(), 60000);
    const check = async () => {
      try {
        const inventory = await api('/docker/hosts', { signal: controller.signal });
        const target = inventory.hosts.find((h: any) => h.id === waiting);
        if (target?.online) {
          await api(`/docker/hosts/${encodeURIComponent(waiting)}/verify`, { signal: controller.signal });
          if (cancelled) return;
          setDockerHost(waiting);
          setMessage('Selected Docker host verified and connected.');
          setPendingConnection('');
          setWaiting('');
          if (bootstrap) setBootstrapSuccess('Docker host verified and connected successfully.');
          await Promise.all([nodes.refresh(), hosts.refresh()]);
          return;
        }
        lastError = target?.error || 'The selected guest has not reported a ready Docker Engine yet.';
      } catch (e: any) {
        if (isActionCancelled(e)) return;
        if (!controller.signal.aborted) lastError = e.message || 'Host verification failed.';
      }
      if (cancelled) return;
      if (controller.signal.aborted) {
        setError(
          `This host did not become ready within one minute. ${lastError} Check its connector and guest access, then recheck.`,
        );
        setWaiting('');
        return;
      }
      timer = setTimeout(check, 2000);
    };
    check();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearTimeout(deadline);
      controller.abort();
    };
  }, [waiting]);
  const verifyDirect = async () => {
    setBusy(true);
    setError('');
    try {
      setDirect(await api('/connections/docker/verify'));
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const choose = async (id: string) => {
    setBusy(true);
    setError('');
    try {
      const result = await api(`/docker/hosts/${encodeURIComponent(id || 'direct')}/verify`);
      if (!result.host?.version) throw Error('The selected host did not report a Docker Engine version.');
      if (!id) setDirect({ status: 'reachable', host: result.host });
      setDockerHost(id);
      setPendingConnection('');
      setMessage('Docker host verified and connected.');
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const [expanded, setExpanded] = useState(expandedInitially);
  useEffect(() => {
    if (!focusHost) return;
    setExpanded(true);
    const timer = setTimeout(() => {
      const target = Array.from(document.querySelectorAll<HTMLElement>('[data-guest-host]')).find(
        element => element.dataset.guestHost === focusHost,
      );
      target?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    }, 0);
    return () => clearTimeout(timer);
  }, [focusHost, focusRequest]);
  const selected = localStorage.getItem(clusterStorageKey('iclusters_docker_host')) || '';
  const dockerHosts = hosts.data.hosts.filter((h: any) => h.online || h.status === 'connected');
  const guestRows = (
    <>
      {owner &&
        nodes.data.nodes?.map((n: any) => {
          const guests = n.hosts.filter(
            (h: any) =>
              h.id !== 'node' &&
              (h.online || h.status === 'connected' || h.setup || h.status === 'guest_access_required'),
          );
          return guests.length > 0 ? (
            <Card key={n.id}>
              <h3>{n.name}: Docker Guests</h3>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Guest</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {guests.map((h: any) => (
                      <tr
                        key={h.id}
                        data-guest-host={n.id + ':' + h.id}
                        className={focusHost === n.id + ':' + h.id ? 'connection-target-guest' : ''}
                      >
                        <td>{h.name}</td>
                        <td>
                          {n.online && h.online
                            ? selected === n.id + ':' + h.id
                              ? 'Connected'
                              : 'Ready to connect'
                            : h.setup
                              ? 'Docker setup available'
                              : h.status === 'guest_access_required'
                                ? 'Guest access required'
                                : 'Offline'}
                          {h.error && <small className="muted">{h.error}</small>}
                        </td>
                        <td>
                          <div className="table-actions">
                            {h.id.startsWith('qemu/') && !h.online && !h.setup && (
                              <button
                                className="btn primary small"
                                aria-busy={!!working}
                                disabled={working || !n.online}
                                onClick={() => {
                                  setError('');
                                  setBootstrap({ node: { ...n, name: n.hostname || n.name }, guest: h });
                                }}
                              >
                                Install &amp; Connect
                              </button>
                            )}
                            {h.setup && !h.online && (
                              <button
                                className="btn primary small"
                                aria-busy={!!working}
                                disabled={working || !n.online || n.version < 2}
                                onClick={() => install(n, h)}
                              >
                                Install &amp; Connect
                              </button>
                            )}
                            <button
                              className="btn secondary small"
                              aria-busy={!!working}
                              disabled={working || !n.online || !h.online}
                              onClick={() => choose(n.id + ':' + h.id)}
                            >
                              Connect
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : null;
        })}
    </>
  );
  return (
    <Card className="docker-host-picker">
      <div className="volume-toolbar">
        <h3>Docker Hosts</h3>
        <Link className="btn secondary small" to="/settings?tab=Connections#connection-health">
          Connection Health
        </Link>
        <select
          disabled={working}
          aria-label="Docker host"
          value={localStorage.getItem(clusterStorageKey('iclusters_docker_host')) || ''}
          onChange={e => choose(e.target.value)}
        >
          <option value="" disabled={!hosts.data.directEnabled}>
            {hosts.data.directEnabled ? 'Direct Engine' : 'Select a Docker host'}
          </option>
          {selected && !dockerHosts.some((h: any) => h.id === selected) && (
            <option value={selected} disabled>
              Selected host unavailable
            </option>
          )}
          {dockerHosts.map((h: any) => (
            <option key={h.id} value={h.id} disabled={!h.online}>
              {h.node} › {h.name} ({h.id.split(':')[1]}){h.online ? '' : ' · Unavailable'}
            </option>
          ))}
        </select>
        <div className="header-actions">
          {pendingConnection && (
            <RefreshButton
              local
              indicator
              className="btn secondary"
              disabled={working}
              onClick={() => startWaiting(pendingConnection)}
            >
              Recheck Setup
            </RefreshButton>
          )}
          <RefreshButton
            indicator
            className="btn secondary"
            disabled={working}
            onClick={async () => {
              setBusy(true);
              try {
                await Promise.all([nodes.refresh(), hosts.refresh()]);
              } finally {
                setBusy(false);
              }
            }}
          >
            Refresh Hosts
          </RefreshButton>
          {owner && hosts.data.directEnabled && (
            <button className="btn secondary" onClick={verifyDirect} aria-busy={!!working} disabled={working}>
              Verify Direct Engine
            </button>
          )}
          {owner && !hidePair && (
            <button className="btn primary" onClick={pair} aria-busy={!!working} disabled={working}>
              Pair Proxmox Server
            </button>
          )}
          <button
            className="btn secondary"
            aria-expanded={expanded}
            aria-controls="automatic-docker-host-details"
            onClick={() => setExpanded(value => !value)}
          >
            {expanded ? 'Collapse' : 'Expand'}
          </button>
        </div>
      </div>
      {(error || hosts.error || nodes.error) && (
        <p className="error" role="alert">
          {error || hosts.error || nodes.error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {direct && (
        <p role={direct.status === 'error' ? 'alert' : 'status'}>
          Direct Engine:{' '}
          {direct.status === 'reachable'
            ? `Verified · ${direct.host.hostname} · Docker ${direct.host.version}`
            : direct.message}
        </p>
      )}
      {selected && (
        <p className="muted">
          {!dockerHosts.some((h: any) => h.id === selected && h.online)
            ? 'Selected Docker host is unavailable'
            : dockerHosts.find((h: any) => h.id === selected)?.kind === 'docker'
              ? 'Connected through host connector'
              : 'Connected through paired node'}
        </p>
      )}
      {owner && nodes.data.nodes?.some((n: any) => n.version < 5) && (
        <p className="muted" role="status">
          Update your paired connectors to version 5 for batched container statistics and reliable larger-host loading.
          Existing pairings remain valid.
        </p>
      )}
      {waiting && (
        <p role="status">
          <ReportLoading inline />
          Waiting for selected-host discovery and verification…{' '}
          <button
            type="button"
            className="btn secondary small"
            onClick={() => {
              setWaiting('');
              setMessage('Connection verification cancelled.');
            }}
          >
            Cancel Verification
          </button>
        </p>
      )}
      {expanded && (
        <div id="automatic-docker-host-details">
          {owner &&
            nodes.data.nodes?.map((n: any) => (
              <details key={n.id}>
                <summary>
                  {n.name} <Badge tone={n.online ? 'green' : 'gray'}>{n.online ? 'Agent Online' : 'Offline'}</Badge> ·{' '}
                  {n.hosts.filter((h: any) => h.online).length} Docker hosts
                </summary>
                {n.hosts
                  .filter((h: any) => h.id === 'node' && h.online)
                  .map((h: any) => (
                    <p key={h.id}>
                      {n.kind === 'docker' ? 'Docker host connector is online.' : 'Node Docker is available.'}
                    </p>
                  ))}
                <button className="btn danger small" aria-busy={!!working} disabled={working} onClick={() => revoke(n)}>
                  Revoke Agent
                </button>
              </details>
            ))}
          {guestRows}
          <small className="muted">
            Install once on each Proxmox node. Running guests are scanned automatically every minute. Linux guests
            require curl and a local Docker socket; VMs with missing guest access can use verified SSH installation.
            Connected Engines and eligible Debian/Ubuntu setup candidates appear here. Expand this panel to install
            Docker after explicit confirmation. No per-guest Docker port or certificate setup.
          </small>
        </div>
      )}
      <Modal
        open={!!bootstrap}
        title="Install Guest Agent & Docker"
        success={bootstrapSuccess}
        onClose={() => {
          if (!working) {
            setBootstrap(null);
            setBootstrapSuccess('');
          }
        }}
      >
        {bootstrap && (
          <>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            {message && <p role="status">{message}</p>}
            <GuestBootstrap
              node={bootstrap.node}
              guest={bootstrap.guest}
              onBusy={setBusy}
              onReady={result => {
                setMessage(result.message);
                setPendingConnection(bootstrap.node.id + ':' + bootstrap.guest.id);
                if (!result.requiresPowerCycle) startWaiting(bootstrap.node.id + ':' + bootstrap.guest.id);
              }}
            />
            <RefreshButton
              indicator
              className="btn secondary"
              disabled={!!waiting}
              onClick={() => startWaiting(bootstrap.node.id + ':' + bootstrap.guest.id)}
            >
              Recheck and Connect
            </RefreshButton>
            <p className="muted">
              If setup requires a shutdown and start, use the restart popup to continue, or choose Later and recheck
              after restarting in Proxmox.
            </p>
          </>
        )}
      </Modal>
      {restart && (
        <GuestRestartDialog
          node={restart.node.hostname || restart.node.name}
          id={restart.guest.id.split('/')[1]}
          kind={restart.guest.id.startsWith('lxc/') ? 'lxc' : 'vm'}
          name={restart.guest.name}
          onBusy={setBusy}
          onClose={() => setRestart(null)}
          onComplete={() => {
            startWaiting(restart.node.id + ':' + restart.guest.id);
            setRestart(null);
          }}
        />
      )}
      <Modal open={open} title="Pair Proxmox Server" onClose={() => setOpen(false)}>
        <PairConnector
          kind="proxmox"
          onPaired={() => {
            nodes.refresh();
            hosts.refresh();
          }}
          onComplete={() => setOpen(false)}
        />
      </Modal>
    </Card>
  );
}
