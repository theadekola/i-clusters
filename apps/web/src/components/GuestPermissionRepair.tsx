import RefreshButton from './RefreshButton';
import ReportLoading from './ReportLoading';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Modal } from './UI';
export default function GuestPermissionRepair({
  onClose,
  onRepaired,
  initialVmId,
  mode = 'discovery',
}: {
  mode?: 'discovery' | 'power';
  onClose: () => void;
  onRepaired: () => void;
  initialVmId?: string;
}) {
  const power = mode === 'power',
    endpoint = '/connections/proxmox/' + (power ? 'power-permissions' : 'guest-permissions');
  const [data, setData] = useState<any>(null),
    [error, setError] = useState(''),
    [selected, setSelected] = useState<string[]>([]),
    [username, setUsername] = useState('root@pam'),
    [password, setPassword] = useState(''),
    [otp, setOtp] = useState(''),
    [consent, setConsent] = useState(false),
    [busy, setBusy] = useState(false),
    [success, setSuccess] = useState(''),
    [reload, setReload] = useState(0);
  const running = useRef(false),
    reported = useRef(false),
    active = useRef(true),
    secure = window.location.protocol === 'https:';
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError('');
    api(endpoint, { signal: controller.signal })
      .then(r => {
        if (!controller.signal.aborted) {
          setData(r);
          if (initialVmId) setSelected(r.guests.some((g: any) => g.id === initialVmId) ? [initialVmId] : []);
          else if (power) setSelected(r.guests.slice(0, 20).map((g: any) => g.id));
        }
      })
      .catch(e => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [reload, initialVmId, endpoint]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (running.current || !secure || !selected.length || !consent || !password || !username || success) return;
    running.current = true;
    setBusy(true);
    setError('');
    const credentials = { username, password, otp, vmids: selected, confirm: true, connectionId: data.connectionId };
    setPassword('');
    setOtp('');
    try {
      const result = await api(endpoint, { method: 'POST', body: JSON.stringify(credentials) });
      if (active.current) {
        if (
          !result.verified ||
          !Array.isArray(result.vmids) ||
          result.vmids.length !== selected.length ||
          selected.some(id => !result.vmids.includes(id))
        )
          throw Error('Proxmox did not verify access for every selected VM. Recheck the VM list.');
        const verified = new Set<string>(result.vmids);
        setData((previous: any) => ({
          ...previous,
          guests: previous.guests.filter((g: any) => !verified.has(g.id)),
          verifiedCount: (previous.verifiedCount || 0) + verified.size,
        }));
        setSelected([]);
        setConsent(false);
        setSuccess(
          power
            ? `Power management access successfully verified for ${result.vmids.join(', ')}.`
            : `Guest discovery access successfully verified for VM${verified.size === 1 ? '' : 's'} ${result.vmids.join(', ')}.`,
        );
      }
    } catch (e: any) {
      if (active.current) setError(e.message);
    } finally {
      credentials.password = '';
      credentials.otp = '';
      running.current = false;
      if (active.current) setBusy(false);
    }
  };
  const close = () => {
    if (running.current) return;
    if ((success || (power && data?.totalCount > 0 && !data?.guests.length)) && !reported.current) {
      reported.current = true;
      onRepaired();
    }
    onClose();
  };
  return (
    <Modal
      open
      title={power ? 'Set Up VM / CT Power Access' : 'Fix Guest Discovery Access'}
      onClose={close}
      success={success || undefined}
    >
      <form className="form-grid guest-permission-form" onSubmit={submit}>
        <p className="cluster-wide">
          {power
            ? 'Enable start, shutdown and reboot for the VMs and CTs you select.'
            : 'Grant guest command access only to the VMs you select.'}{' '}
          Existing effective permissions are preserved. No VM restart is required.
        </p>
        {!secure && (
          <p role="alert" className="cluster-wide error">
            Open i-Clusters over HTTPS before entering administrator credentials.
          </p>
        )}
        {data && (
          <>
            <p className="cluster-wide">
              Proxmox: <b>{data.endpoint}</b>
              <br />
              Connected user: <b>{data.user}</b>
              <br />
              API token: <b>{data.tokenId}</b>
            </p>
            {!data.trustedTls && (
              <p className="cluster-wide muted">
                This connection accepts self-signed certificates without verifying server identity. Permission setup
                uses the same certificate setting.
              </p>
            )}
            <fieldset className="cluster-wide" disabled={busy || !!success}>
              <legend>
                {power ? 'VMs and CTs needing power management access' : 'VMs needing guest discovery access'} (maximum
                20)
              </legend>
              {data.guests.map((g: any) => (
                <label key={g.id} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                  <input
                    aria-label={`${power ? 'Allow power control' : 'Allow discovery'} for ${g.name} (${g.id})`}
                    type="checkbox"
                    checked={selected.includes(g.id)}
                    disabled={!selected.includes(g.id) && selected.length >= 20}
                    onChange={e => {
                      setConsent(false);
                      setSelected(ids => (e.target.checked ? [...ids, g.id] : ids.filter(id => id !== g.id)));
                    }}
                  />
                  <span>
                    {g.name} · {g.kind || 'VM'} {g.id} · {g.node}
                    {g.permissionError && (
                      <small className="error" style={{ display: 'block' }}>
                        {g.permissionError}
                      </small>
                    )}
                  </span>
                </label>
              ))}
              {!data.guests.length && (
                <p>
                  {data.totalCount > 0
                    ? power
                      ? 'All visible VMs and CTs already have verified power management permissions.'
                      : 'All visible VMs already have verified guest discovery permissions.'
                    : 'No virtual machines are visible to the configured token.'}
                </p>
              )}
            </fieldset>
            {data.verifiedCount > 0 && (
              <p role="status" className="cluster-wide muted">
                {data.verifiedCount} VM{data.verifiedCount === 1 ? ' already has' : 's already have'} verified access
                and {data.verifiedCount === 1 ? 'is' : 'are'} excluded from this list.
              </p>
            )}
            <RefreshButton
              local
              indicator
              className="btn secondary"
              type="button"
              disabled={busy || !!success}
              onClick={() => {
                setSelected([]);
                setConsent(false);
                setPassword('');
                setOtp('');
                setReload(n => n + 1);
              }}
            >
              {power ? 'Recheck Power Access' : 'Recheck VM Access'}
            </RefreshButton>
            {data.guests.length > 0 && (
              <>
                <label>
                  Proxmox administrator
                  <input
                    aria-label="Proxmox administrator"
                    value={username}
                    onChange={e => setUsername(e.target.value)}
                    onInput={e => setUsername(e.currentTarget.value)}
                    required
                    disabled={busy || !secure || !!success}
                    placeholder="user@realm"
                    autoComplete="username"
                  />
                </label>
                <label>
                  Administrator password
                  <input
                    aria-label="Proxmox administrator password"
                    type="password"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    onInput={e => setPassword(e.currentTarget.value)}
                    required
                    disabled={busy || !secure || !!success}
                    autoComplete="new-password"
                  />
                </label>
                <label>
                  One-time code (if required)
                  <input
                    aria-label="Proxmox one-time code"
                    value={otp}
                    onChange={e => setOtp(e.target.value)}
                    onInput={e => setOtp(e.currentTarget.value)}
                    disabled={busy || !secure || !!success}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6,8}"
                  />
                </label>
                <details className="cluster-wide dialog-details">
                  <summary>Action details</summary>
                  <p>
                    These credentials are used for this repair only and are not saved. The administrator must be allowed
                    to manage Proxmox roles and permissions. Automatic setup requires Proxmox VE 9 or newer.{' '}
                    {power
                      ? 'This grants only VM.PowerMgmt for guest power actions. It does not grant guest command execution or full administrator access.'
                      : 'This grants VM.GuestAgent.Unrestricted, which permits commands inside the selected guests.'}
                  </p>
                </details>
                <label className="cluster-wide">
                  <span>
                    <input
                      aria-label="Approve selected guest permissions"
                      type="checkbox"
                      checked={consent}
                      onChange={e => setConsent(e.target.checked)}
                      required
                      disabled={busy || !selected.length || !!success}
                    />{' '}
                    {power
                      ? 'Allow the connected user and API token to manage power for'
                      : 'Allow the connected user and API token to run guest-agent commands in'}{' '}
                    these {selected.length} selected {power ? 'VMs / CTs' : 'VMs'}.
                  </span>
                </label>
              </>
            )}
          </>
        )}
        {error && (
          <p className="cluster-wide error" role="alert">
            {error}
          </p>
        )}
        {!data && !error && (
          <p role="status">
            <ReportLoading />
          </p>
        )}
        <div className="action-row">
          {!data && error && (
            <button className="btn secondary" type="button" onClick={() => setReload(n => n + 1)}>
              Retry connection
            </button>
          )}
          {data && (
            <button
              className="btn primary"
              aria-busy={!!busy}
              disabled={busy || !secure || !selected.length || !consent || !password || !username || !!success}
            >
              {busy ? 'Applying and verifying…' : 'Apply & Verify Access'}
            </button>
          )}
          <button className="btn secondary" type="button" aria-busy={busy} disabled={busy} onClick={close}>
            Close
          </button>
        </div>
      </form>
    </Modal>
  );
}
