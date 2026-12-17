import { Client } from 'ssh2';
import { sshKeyFingerprint } from './ssh-host-trust.js';
export function classifySSHIdentity(observed, pins) {
  if (!observed) return 'unavailable';
  if (!pins.length) return 'unverified';
  return pins.every(pin => pin === observed) ? 'verified' : 'changed';
}
// Stop key exchange before authentication. Never enroll a fingerprint or send credentials.
export function probeSSHIdentity(host, port, { clientFactory = () => new Client(), timeout = 8000 } = {}) {
  return new Promise(resolve => {
    const client = clientFactory();
    let settled = false,
      timer,
      observed = null;
    const finish = fingerprint => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      client.end();
      resolve(fingerprint);
    };
    client.on('error', () => finish(observed));
    client.once('close', () => finish(observed));
    timer = setTimeout(() => finish(null), timeout);
    try {
      client.connect({
        host,
        port,
        username: 'iclusters-host-probe',
        readyTimeout: timeout,
        hostVerifier: key => {
          observed = sshKeyFingerprint(key);
          queueMicrotask(() => finish(observed));
          return false;
        },
      });
    } catch {
      finish(null);
    }
  });
}
