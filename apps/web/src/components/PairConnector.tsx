import { connectorBase } from '../cluster-context';
import RefreshButton from './RefreshButton';
import AutomaticNodePairing from './AutomaticNodePairing';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ConnectionSuccess, Modal } from './UI';
import { createPortal } from 'react-dom';
import { api, setDockerHost } from '../api';

export default function PairConnector({
  kind,
  onPaired,
  onComplete,
}: {
  kind: 'proxmox' | 'docker';
  onPaired?: () => void;
  onComplete?: () => void;
}) {
  const navigate = useNavigate(),
    secure = window.location.protocol === 'https:',
    origin = window.location.origin + connectorBase;
  const [automatic, setAutomatic] = useState(false),
    [installing, setInstalling] = useState(false);
  const automaticTrigger = useRef<HTMLButtonElement>(null),
    previousAutomatic = useRef(false);
  useEffect(() => {
    if (previousAutomatic.current && !automatic) automaticTrigger.current?.focus({ preventScroll: true });
    previousAutomatic.current = automatic;
  }, [automatic]);
  const [selection, setSelection] = useState(''),
    [targets, setTargets] = useState<any[]>([]),
    [loading, setLoading] = useState(true),
    [discoveryError, setDiscoveryError] = useState(''),
    [retry, setRetry] = useState(0),
    [pairing, setPairing] = useState<any>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [connected, setConnected] = useState('');
  const standalone = kind === 'docker';
  useEffect(() => {
    if (!secure) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setSelection('');
    api('/node-agents/pairing-targets?kind=' + kind, { signal: controller.signal })
      .then(r => {
        if (!controller.signal.aborted) {
          setTargets(r.targets || []);
          setDiscoveryError(r.discoveryError || '');
        }
      })
      .catch(e => {
        if (!controller.signal.aborted) {
          setTargets([]);
          setDiscoveryError(e.message);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [kind, retry, secure]);
  const [address, setAddress] = useState('');
  const host = address.trim().toLowerCase();
  const alreadyPaired = (t: any) => t.paired || t.id.startsWith('agent:');
  const addressPaired =
    !!host && targets.some(t => alreadyPaired(t) && [t.name, ...(t.aliases || [])].some(n => n.toLowerCase() === host));
  const selected =
    selection === '__standalone'
      ? host && !addressPaired
        ? { id: 'standalone:' + host, name: host }
        : undefined
      : targets.find(t => t.id === selection && !alreadyPaired(t));
  const name = selection === '__standalone' && !addressPaired ? '' : selected?.name;
  const automaticSupported =
    !standalone || !selection || selection === '__standalone' || !selected || /:(qemu|lxc)\//.test(selected.id);
  const command = `curl --fail --show-error --proto '=https' '${origin}/api/${standalone ? 'docker-agent' : 'node-agent'}/install' -o /tmp/iclusters-connector-install.sh &&\n${standalone ? 'if [ "$(id -u)" -eq 0 ]; then bash /tmp/iclusters-connector-install.sh; else sudo bash /tmp/iclusters-connector-install.sh; fi' : 'bash /tmp/iclusters-connector-install.sh'}`;
  const closeAutomatic = () => {
    if (!installing) setAutomatic(false);
  };
  const generate = async (e: any) => {
    e.preventDefault();
    if (!secure || loading || busy || name === undefined) {
      setError('Select a host before generating a pairing code.');
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    setPairing(null);
    try {
      setPairing(await api('/node-agents/pairing', { method: 'POST', body: JSON.stringify({ kind, name }) }));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setMessage('Copied.');
    } catch {
      setMessage('Select the text and copy it manually.');
    }
  };
  const verify = async () => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await api('/node-agents/pairing/status', {
        method: 'POST',
        body: JSON.stringify({ code: pairing.code }),
      });
      if (!result.paired)
        throw Error('Installation has not paired yet. Finish the installer, then retry verification.');
      const inventory = await api('/node-agents'),
        node = inventory.nodes.find((n: any) => n.id === result.id);
      if (!node?.online) throw Error('Connector paired but is not online yet. Check its service, then retry.');
      if (standalone) {
        const id = node.id + ':node';
        await api(`/docker/hosts/${encodeURIComponent(id)}/verify`);
        setConnected(id);
      } else {
        setConnected(node.id);
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  if (connected)
    return (
      <ConnectionSuccess
        message={
          standalone
            ? 'Docker host paired and connection verified successfully.'
            : 'Proxmox node paired and connection verified successfully.'
        }
        onDone={() => {
          onPaired?.();
          onComplete?.();
          if (standalone && !onComplete) {
            setDockerHost(connected);
            navigate('/docker');
          } else if (!onComplete) {
            setConnected('');
            setPairing(null);
          }
        }}
      />
    );
  return (
    <div className="node-pairing pairing-picker">
      <p>
        {standalone
          ? 'Select the Linux host that runs Docker.'
          : 'Select the Proxmox server where the connector will run.'}
      </p>

      {!secure && (
        <p role="alert" className="error">
          Open i-Clusters at its working HTTPS address before connecting a host.
        </p>
      )}
      <form
        onSubmit={e => {
          if (automaticSupported) {
            e.preventDefault();
            if (secure && !busy && !loading && selected) {
              setAutomatic(true);
              setPairing(null);
            }
          } else void generate(e);
        }}
        className="form-grid"
      >
        <label>
          {standalone ? 'Docker host' : 'Proxmox node'}
          <select
            aria-label={standalone ? 'Docker host' : 'Proxmox node'}
            value={selection}
            onChange={e => {
              setSelection(e.target.value);
              setAutomatic(false);
              setPairing(null);
              setError('');
            }}
            required
            disabled={loading || busy || installing || automatic}
          >
            <option value="" disabled>
              {loading ? 'Loading hosts…' : 'Select a host'}
            </option>
            {targets.map(t => (
              <option key={t.id} value={t.id} disabled={alreadyPaired(t)}>
                {t.paired ? `${t.label} · Paired` : t.label}
              </option>
            ))}
            {standalone && <option value="__standalone">New standalone Docker host</option>}
          </select>
        </label>
        {selection === '__standalone' && (
          <label>
            SSH host address
            <input
              required
              value={address}
              disabled={automatic}
              onChange={e => {
                setAddress(e.target.value);
                setPairing(null);
              }}
            />
          </label>
        )}
        {selection === '__standalone' && addressPaired && (
          <p role="status" className="cluster-wide">
            This Docker host is already paired.
          </p>
        )}
        {discoveryError && (
          <p role="alert" className="error">
            {discoveryError}
          </p>
        )}
        {!loading && !targets.length && !standalone && (
          <p>No nodes are available. Connect the Proxmox cluster first, then refresh this list.</p>
        )}
        <div className="action-row">
          <RefreshButton
            local
            indicator
            type="button"
            className="btn secondary"
            aria-busy={loading}
            disabled={busy || loading || !secure || installing || automatic}
            onClick={() => {
              setPairing(null);
              setRetry(v => v + 1);
            }}
          >
            Refresh Hosts
          </RefreshButton>
          {!automaticSupported && (
            <button
              className="btn primary"
              aria-busy={!!(busy || loading)}
              disabled={!secure || busy || loading || name === undefined || automatic}
            >
              {pairing ? 'Prepare New Installer' : 'Prepare Manual Installer'}
            </button>
          )}
          {automaticSupported && (
            <button
              ref={automaticTrigger}
              type="button"
              className="btn primary"
              aria-busy={!!(busy || loading)}
              disabled={!secure || busy || loading || !selected || automatic}
              onClick={() => {
                setAutomatic(true);
                setPairing(null);
              }}
            >
              Connect Automatically with SSH
            </button>
          )}
        </div>
      </form>

      {automatic &&
        selected &&
        createPortal(
          <Modal
            open
            title={standalone ? 'Connect Docker host with SSH' : 'Connect Proxmox node with SSH'}
            onClose={closeAutomatic}
            closeDisabled={installing}
          >
            <div className="node-pairing ssh-pairing-popup">
              <AutomaticNodePairing
                key={selected.id}
                kind={kind}
                node={standalone ? selected.id : selected.name}
                onBusy={setInstalling}
                onBack={closeAutomatic}
                onComplete={() => {
                  onPaired?.();
                  onComplete?.();
                  setAutomatic(false);
                }}
              />
            </div>
          </Modal>,
          document.body,
        )}
      {selection === '__standalone' && (
        <details>
          <summary>Manual installer</summary>
          <button className="btn secondary" disabled={!secure || busy || automatic || addressPaired} onClick={generate}>
            Prepare Manual Installer
          </button>
        </details>
      )}
      {pairing && (
        <>
          <p>
            The connector runs as root and permits authorized Docker management. Use a trusted i-Clusters server.
            Removing the connection revokes access; uninstall its service separately on the host.
          </p>
          <h4>1. Download and run the installer</h4>
          <pre className="node-command">{command}</pre>
          <button className="btn secondary" onClick={() => copy(command)}>
            Copy Installer Command
          </button>
          <p>
            Requires Python 3, curl and systemd.{' '}
            {standalone
              ? 'Existing Docker is verified first. If Docker is missing on Debian or Ubuntu, the installer asks you to type INSTALL before installing and starting it. Other systems need Docker installed manually.'
              : 'The node needs qm and pct.'}{' '}
            No full operating-system upgrade or guest power action is performed.
          </p>
          <details>
            <summary>i-Clusters uses a private HTTPS certificate?</summary>
            <p>
              Install the issuing public CA certificate in the host trust store before downloading. For Debian/Ubuntu,
              save it under /usr/local/share/ca-certificates with a .crt extension and run update-ca-certificates as
              root. Obtain the certificate from your i-Clusters administrator and verify it. Keep TLS verification
              enabled.
            </p>
          </details>
          <h4>2. Enter the i-Clusters address when prompted</h4>
          <pre className="node-command">{origin}</pre>
          <button className="btn secondary" onClick={() => copy(origin)}>
            Copy Address
          </button>
          <h4>3. Enter this one-time code when prompted</h4>
          <pre className="node-command node-pair-code">{pairing.code}</pre>
          <button className="btn secondary" onClick={() => copy(pairing.code)}>
            Copy Pairing Code
          </button>
          <p>
            Expires {new Date(pairing.expiresAt).toLocaleString()}. This code pairs one{' '}
            {standalone ? 'Docker host' : 'Proxmox node'}.
          </p>
          <h4>4. Verify the connection</h4>
          <pre className="node-command">systemctl status iclusters-node-agent --no-pager</pre>
          <button
            className="btn primary"
            aria-busy={!!busy}
            disabled={busy || Date.now() >= Date.parse(pairing.expiresAt)}
            onClick={verify}
          >
            {busy ? 'Verifying…' : standalone ? 'Verify & Connect' : 'Verify Node'}
          </button>
          {!standalone && (
            <button className="btn secondary" onClick={() => navigate('/docker')}>
              Open Docker Hosts
            </button>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
    </div>
  );
}
