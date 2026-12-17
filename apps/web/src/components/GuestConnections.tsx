import { isActionCancelled } from '../action-cancellation';
import GuestRestartDialog from './GuestRestartDialog';
import ReportLoading from './ReportLoading';
import RefreshButton from './RefreshButton';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Monitor, Container, RefreshCw, ShieldCheck } from 'lucide-react';
import { api, confirmedApi, setDockerHost } from '../api';
import { useApi } from '../hooks';
import { Card, Badge, Modal } from './UI';
import GuestBootstrap from './GuestBootstrap';
import GuestPermissionRepair from './GuestPermissionRepair';
export default function GuestConnections({
  filter = 'all',
  section,
  hasCluster,
  view = 'grid',
  search = '',
  revision = 0,
  onChanged,
}: {
  filter?: string;
  view?: 'grid' | 'list';
  section: string;
  hasCluster: boolean;
  search?: string;
  revision?: number;
  onChanged: () => void;
}) {
  const nodes = useApi<any>('/node-agents', { nodes: [] });
  return (
    <div className="connection-guests" id="connection-guest-setup">
      {filter !== 'docker' && hasCluster && (
        <VMConnections view={view} section={section} search={search} revision={revision} onChanged={onChanged} />
      )}
      {filter !== 'proxmox' && section === 'setup' && (
        <DockerSetup view={view} nodes={nodes} search={search} onChanged={onChanged} />
      )}
    </div>
  );
}
function VMConnections({ section, view, search, revision, onChanged }: any) {
  const live = useApi<any>('/connections/proxmox/guests', { guests: [] }, 0),
    [repair, setRepair] = useState(''),
    [guest, setGuest] = useState<any>(null),
    [busy, setBusy] = useState(false),
    [success, setSuccess] = useState(''),
    [result, setResult] = useState<any>(null),
    [checkError, setCheckError] = useState('');
  useEffect(() => {
    if (revision) void live.refresh();
  }, [revision]);
  const rows = (live.data.guests || []).filter(
    (g: any) =>
      (section === 'connected' ? g.status === 'connected' : g.status !== 'connected') &&
      `${g.name} ${g.node} ${g.id}`.toLowerCase().includes(search.toLowerCase()),
  );
  const close = () => {
    if (busy) return;
    setGuest(null);
    setSuccess('');
    setResult(null);
    void live.refresh();
    onChanged();
  };
  return (
    <Card className="guest-connection-panel">
      <div className="connection-section-heading">
        <div>
          <h3>
            <Monitor size={20} />
            VM guest access
          </h3>
          <p>
            QEMU Guest Agent gives i-Clusters access to guest OS information. Docker is optional and installed
            separately.
          </p>
        </div>
        <RefreshButton
          className="btn secondary small"
          aria-busy={live.loading || busy}
          disabled={live.loading || busy}
          onClick={() => live.refresh()}
        >
          <RefreshCw size={15} />
          Recheck VMs
        </RefreshButton>
      </div>
      {(live.loading || live.data.refreshing) && (
        <p role="status">
          <ReportLoading inline />
          Checking VM guest-agent access…
        </p>
      )}
      {(live.error || live.data.error) && (
        <p className="error" role="alert">
          {live.error || live.data.error}
        </p>
      )}
      {(live.data.errors || []).map((message: string) => (
        <p key={message} className="error" role="alert">
          {message}
        </p>
      ))}
      <div className={`guest-connection-list ${view}`}>
        {rows.map((g: any) => (
          <article key={`${g.node}:${g.id}`} className="guest-connection-row" data-vm-id={g.id}>
            <span className="connection-provider-icon">
              <Monitor size={22} />
            </span>
            <div className="connection-guest-info">
              <div className="guest-title-line">
                <h4 title={g.name}>{g.name}</h4>
                <Badge tone={g.status === 'connected' ? 'green' : g.status === 'stopped' ? 'gray' : 'yellow'}>
                  {(
                    {
                      connected: 'Agent connected',
                      stopped: 'VM stopped',
                      power_unknown: 'Power state unconfirmed',
                      permission: 'Permissions required',
                      disabled: 'Agent disabled',
                      unavailable: 'Agent not verified',
                      unverified: 'Not checked',
                    } as any
                  )[g.status] || 'Not checked'}
                </Badge>
              </div>
              <small>
                VM {g.id} · {g.node}
              </small>
              <p>{g.detail}</p>
            </div>
            <div className="connection-row-actions">
              {g.status === 'permission' ? (
                <button className="btn primary small" onClick={() => setRepair(g.id)}>
                  Fix Permissions
                </button>
              ) : g.status === 'stopped' || g.status === 'power_unknown' ? (
                <Link className="btn secondary small" to="/proxmox?tab=Virtual%20Machines">
                  Open Proxmox
                </Link>
              ) : (
                g.status !== 'connected' && (
                  <button
                    className="btn primary small"
                    onClick={() => {
                      setGuest(g);
                      setResult(null);
                      setCheckError('');
                    }}
                  >
                    {g.status === 'disabled' ? 'Set Up Guest Agent' : 'Install / Start Guest Agent'}
                  </button>
                )
              )}
            </div>
          </article>
        ))}
      </div>
      {!live.loading && !live.data.refreshing && !live.error && !live.data.error && !rows.length && (
        <p className="muted">
          {section === 'connected'
            ? 'No verified VM guest agents in this view yet.'
            : 'No VM guest-agent setup items match this view.'}
        </p>
      )}
      {repair && (
        <GuestPermissionRepair
          initialVmId={repair}
          onClose={() => setRepair('')}
          onRepaired={() => {
            void live.refresh();
            onChanged();
          }}
        />
      )}
      <Modal
        open={!!guest}
        title={guest ? `Set Up QEMU Guest Agent · ${guest.name}` : 'Set Up QEMU Guest Agent'}
        onClose={close}
        success={success}
      >
        {guest && (
          <>
            <GuestBootstrap
              purpose="guest-agent"
              node={{ name: guest.node }}
              guest={{ id: `qemu/${guest.id}`, name: guest.name }}
              onBusy={setBusy}
              onReady={r => {
                setResult(r);
                if (r.agentVerified) setSuccess(r.message);
              }}
            />
            {result && !result.agentVerified && (
              <div className="connection-next-step" role="status">
                <h4>{result.requiresPowerCycle ? 'Shutdown and start required' : 'Verification still required'}</h4>
                <p>{result.message}</p>
                <RefreshButton
                  indicator
                  className="btn secondary"
                  aria-busy={busy || live.loading}
                  disabled={busy || live.loading}
                  onClick={async () => {
                    setBusy(true);
                    setCheckError('');
                    try {
                      let response = await api('/connections/proxmox/guests?refresh=1');
                      const deadline = Date.now() + 60000;
                      while (response.refreshing && Date.now() < deadline) {
                        await new Promise(r => setTimeout(r, 1000));
                        response = await api('/connections/proxmox/guests');
                      }
                      live.setData(response);
                      if (response.error) throw Error(response.error);
                      if (
                        response.guests.some(
                          (g: any) => g.node === guest.node && g.id === guest.id && g.status === 'connected',
                        )
                      )
                        setSuccess('QEMU Guest Agent connected and verified successfully.');
                      else
                        setCheckError(
                          'Guest-agent access is not verified yet. Use Restart & Verify if a shutdown and start is required, or fix API permissions, then recheck.',
                        );
                    } catch (e: any) {
                      if (isActionCancelled(e)) return;
                      setCheckError(e.message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Recheck Guest Agent
                </RefreshButton>
                {checkError && (
                  <p role="alert" className="error">
                    {checkError}
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </Modal>
    </Card>
  );
}
function DockerSetup({ nodes, view, search, onChanged }: any) {
  const [restart, setRestart] = useState(false),
    [target, setTarget] = useState<any>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [success, setSuccess] = useState(''),
    [waiting, setWaiting] = useState('');
  const rows = (nodes.data.nodes || [])
    .flatMap((n: any) =>
      (n.hosts || [])
        .filter((h: any) => h.id !== 'node' && !h.online && (h.setup || h.status === 'guest_access_required'))
        .map((h: any) => ({ node: n, guest: h, id: `${n.id}:${h.id}` })),
    )
    .filter((r: any) => `${r.guest.name} ${r.node.name} ${r.guest.id}`.toLowerCase().includes(search.toLowerCase()));
  const close = () => {
    if (busy || waiting) return;
    const connected = success && target?.id;
    setTarget(null);
    setSuccess('');
    setMessage('');
    setError('');
    void nodes.refresh();
    onChanged();
    if (connected) setDockerHost(connected);
  };
  useEffect(() => {
    if (!waiting) return;
    let stopped = false,
      timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController(),
      deadline = Date.now() + 60000;
    const check = async () => {
      try {
        const inventory = await api('/docker/hosts', { signal: controller.signal });
        if (inventory.hosts?.some((h: any) => h.id === waiting && h.online)) {
          const verified = await api(`/docker/hosts/${encodeURIComponent(waiting)}/verify`, {
            signal: controller.signal,
          });
          if (!verified.host?.version) throw Error('Docker Engine version was not reported');
          if (stopped) return;
          setWaiting('');
          setSuccess('Docker host connected and verified successfully.');
          return;
        }
      } catch (e: any) {
        if (isActionCancelled(e)) return;
        if (!stopped) setMessage(e.message);
      }
      if (stopped) return;
      if (Date.now() >= deadline) {
        setWaiting('');
        setError('Docker is not verified yet. Check guest access or any required shutdown and start, then recheck.');
        return;
      }
      timer = setTimeout(check, 2000);
    };
    void check();
    return () => {
      stopped = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [waiting]);
  const install = async () => {
    if (!target || busy) return;
    setBusy(true);
    setError('');
    try {
      const r = await confirmedApi('/node-agents/guest/setup', {
        method: 'POST',
        body: JSON.stringify({ host: target.id }),
      });
      setMessage(r.result?.message || 'Installation completed. Waiting for discovery.');
      if (r.result?.requiresPowerCycle) setRestart(true);
      else setWaiting(target.id);
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="guest-connection-panel">
      <div className="connection-section-heading">
        <div>
          <h3>
            <Container size={20} />
            Optional Docker guest setup
          </h3>
          <p>
            Choose only VMs or LXC containers that should run Docker. Appliances and application logins do not require
            Docker.
          </p>
        </div>
      </div>
      {nodes.error && (
        <p role="alert" className="error">
          {nodes.error}
        </p>
      )}
      <div className={`guest-connection-list ${view}`}>
        {rows.map((r: any) => (
          <article className="guest-connection-row" key={r.id} data-guest-host={r.id}>
            <span className="connection-provider-icon docker">
              <Container size={22} />
            </span>
            <div className="connection-guest-info">
              <div className="guest-title-line">
                <h4 title={r.guest.name}>{r.guest.name}</h4>
                <Badge tone={r.node.online ? 'gray' : 'red'}>{r.node.online ? 'Optional setup' : 'Node offline'}</Badge>
              </div>
              <small>
                {r.node.name} · {r.guest.id.replace('/', ' ')}
              </small>
              <p>{r.guest.error || 'Docker is not ready. Setup supports Debian and Ubuntu.'}</p>
            </div>
            <button
              className="btn secondary small"
              disabled={!r.node.online || r.node.version < 2}
              onClick={() => {
                setTarget(r);
                setError('');
                setMessage('');
              }}
            >
              Set Up Docker
            </button>
          </article>
        ))}
      </div>
      {!rows.length && !nodes.loading && !nodes.error && (
        <p className="muted">No eligible Docker guest setup candidates match this view.</p>
      )}
      <Modal
        open={!!target}
        title={target ? `Set Up Docker · ${target.guest.name}` : 'Set Up Docker'}
        onClose={close}
        success={success}
      >
        {target && (
          <>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            {message && <p role="status">{message}</p>}
            {target.guest.id.startsWith('qemu/') && !target.guest.setup ? (
              <GuestBootstrap
                node={{ ...target.node, name: target.node.hostname || target.node.name }}
                guest={target.guest}
                onBusy={setBusy}
                onReady={r => {
                  setMessage(r.message);
                  if (!r.requiresPowerCycle) setWaiting(target.id);
                }}
              />
            ) : (
              <>
                <p>
                  This installs and starts Docker in <b>{target.guest.name}</b> through its paired node. For LXC,
                  nesting is enabled. No guest is restarted automatically.
                </p>
                <div className="connection-next-step">
                  <ShieldCheck size={20} />
                  <p>
                    The next prompt requires this guest’s Linux SSH account password with root or sudo access. An
                    application web password or the Proxmox password does not authorize guest installation.
                  </p>
                </div>
                <button
                  className="btn primary"
                  aria-busy={!!(busy || waiting)}
                  disabled={busy || !!waiting}
                  onClick={install}
                >
                  {busy ? 'Installing…' : 'Install Docker & Verify'}
                </button>
              </>
            )}
            {waiting ? (
              <p role="status">
                <ReportLoading inline />
                Waiting for Docker discovery and verification…{' '}
                <button
                  className="btn secondary small"
                  onClick={() => {
                    setWaiting('');
                    setMessage('Verification paused. Recheck when this guest is ready.');
                  }}
                >
                  Pause verification
                </button>
              </p>
            ) : (
              message && (
                <RefreshButton
                  indicator
                  className="btn secondary"
                  aria-busy={busy}
                  disabled={busy}
                  onClick={() => setWaiting(target.id)}
                >
                  Recheck Docker Connection
                </RefreshButton>
              )
            )}
          </>
        )}
      </Modal>
      {restart && target && (
        <GuestRestartDialog
          node={target.node.hostname || target.node.name}
          id={target.guest.id.split('/')[1]}
          kind={target.guest.id.startsWith('lxc/') ? 'lxc' : 'vm'}
          name={target.guest.name}
          onBusy={setBusy}
          onClose={() => setRestart(false)}
          onComplete={() => {
            setRestart(false);
            setWaiting(target.id);
          }}
        />
      )}
    </Card>
  );
}
