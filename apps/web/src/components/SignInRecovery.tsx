import { useEffect, useState } from 'react';
import { CircleCheck, ShieldAlert } from 'lucide-react';
import { api } from '../api';
import { Modal } from './UI';

export function SignInLock({ until, done }: { until: number; done: () => void }) {
  const [seconds, setSeconds] = useState(() => Math.max(0, Math.ceil((until - Date.now()) / 1000)));
  useEffect(() => {
    const timer = window.setInterval(() => {
      const left = Math.ceil((until - Date.now()) / 1000);
      if (left <= 0) done();
      else setSeconds(left);
    }, 500);
    return () => window.clearInterval(timer);
  }, [until, done]);
  return (
    <Modal open closeDisabled title="Sign-in temporarily locked" onClose={() => {}}>
      <div className="lock-notice">
        <ShieldAlert size={38} aria-hidden />
        <p>
          Too many incorrect passwords. Sign-in from this network is paused for five minutes to protect your account.
        </p>
        <strong role="timer">
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
        </strong>
        <p>Sign-in will reopen automatically. If this wasn’t you, contact your administrator.</p>
      </div>
    </Modal>
  );
}

export function SignInRecovery({
  initial,
  close,
  complete,
}: {
  initial: string;
  close: () => void;
  complete: (name: string) => void;
}) {
  const [username, setName] = useState(initial),
    [pin, setPin] = useState(''),
    [ticket, setTicket] = useState('');
  const [password, setPassword] = useState(''),
    [confirm, setConfirm] = useState('');
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (ticket && password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await api('/auth/recovery/' + (ticket ? 'reset' : 'verify'), {
        method: 'POST',
        body: JSON.stringify(ticket ? { username, ticket, newPassword: password } : { username, pin }),
      });
      if (ticket) complete(username.trim());
      else {
        setTicket(result.ticket);
        setPin('');
      }
    } catch (e: any) {
      setError(e.message);
      setPin('');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open title="Reset password" onClose={close} closeDisabled={busy}>
      <form className="recovery-form" onSubmit={submit}>
        {!ticket ? (
          <>
            <p>
              On the VM or CT hosting i-Clusters, run this command as root. If you use a sudo account, prefix it with
              sudo. Enter your i-Clusters username when prompted.
            </p>
            <code dir="ltr">iclusters recovery-pin</code>
            <label>
              Username
              <input
                required
                autoComplete="username"
                value={username}
                maxLength={64}
                onChange={e => setName(e.target.value)}
              />
            </label>
            <label>
              Temporary PIN
              <span className="pin-boxes" dir="ltr">
                <input
                  aria-label="Temporary PIN"
                  autoComplete="one-time-code"
                  autoCapitalize="characters"
                  spellCheck={false}
                  required
                  minLength={6}
                  maxLength={6}
                  value={pin}
                  onChange={e => setPin(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                />
                {Array.from({ length: 6 }, (_, i) => (
                  <b key={i} aria-hidden>
                    {pin[i]}
                  </b>
                ))}
              </span>
            </label>
            <small>
              Enter the six letters and numbers shown on the console. The PIN expires in 10 minutes. Never share it.
            </small>
          </>
        ) : (
          <>
            <strong role="status">
              <CircleCheck size={20} /> PIN verified
            </strong>
            <label>
              New password
              <input
                type="password"
                autoComplete="new-password"
                required
                minLength={12}
                maxLength={72}
                value={password}
                onChange={e => setPassword(e.target.value)}
              />
            </label>
            <small>Use at least 12 characters and no more than 72 UTF-8 bytes.</small>
            <label>
              Confirm password
              <input
                type="password"
                autoComplete="new-password"
                required
                minLength={12}
                maxLength={72}
                value={confirm}
                onChange={e => setConfirm(e.target.value)}
              />
            </label>
          </>
        )}
        {error && (
          <div role="alert" className="login-error">
            {error}
          </div>
        )}
        <button className="btn primary" disabled={busy || (!ticket && pin.length !== 6)}>
          {busy ? 'Please wait…' : ticket ? 'Reset password' : 'Verify PIN'}
        </button>
      </form>
    </Modal>
  );
}
