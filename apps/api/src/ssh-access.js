import { appendShellOutput } from './ssh-stream.js';
import { guestUpdateCommand, assertGuestUpdateSession, completedGuestUpdate } from './guest-package-update.js';
import { brokerCall, brokerEnabled } from './shell-broker-client.js';
import { sshKeyFingerprint, verifySSHHostKey, existingSSHHostPins, trustSSHHost } from './ssh-host-trust.js';
import {
  passwordAuthentication,
  parseSSHPrivateKey,
  sshAuthentication,
  sshAuthenticationMessages,
  lxcRootLoginMessage,
} from './ssh-password.js';
import { approvalTargetForPath, resolveActionApproval } from './action-approval.js';
export { approvalTargetForPath } from './action-approval.js';
import { shellDeadline, shellExpired } from './ssh-idle.js';
import { StringDecoder } from 'node:string_decoder';
import path from 'node:path';

import { Client } from 'ssh2';
import { explainSSHUnavailable } from './ssh-reachability.js';
import crypto from 'node:crypto';
import { savedSSH, publicSavedSSH, deleteSavedSSH, saveSSH, purgeSavedSSH } from './ssh-credentials.js';
export { savedSSH, publicSavedSSH, deleteSavedSSH } from './ssh-credentials.js';
const sessions = new Map(),
  grants = new Map();
const failure = (message, status = 400) => Object.assign(new Error(message), { status });
export function actionTarget(req) {
  if (req.params.node && /^proxmox\.(node\.power|service|guest\.hardware)$/.test(req.sshLabel || ''))
    return `node:${req.params.node}`;
  if (req.params.provider === 'proxmox' && ['vm', 'lxc'].includes(req.params.resourceType))
    return `node:${req.body.node}`;
  return null;
}
const binding = (user, method, path, body, scope) =>
  crypto
    .createHash('sha256')
    .update(JSON.stringify([user, method, path, body, scope]))
    .digest('hex');
export function issueGrant(
  user,
  method,
  path,
  body,
  scope = approvalTargetForPath(path, body, method) || '',
  sessionId,
) {
  const token = crypto.randomBytes(32).toString('hex');
  grants.set(token, {
    user,
    sessionId,
    binding: binding(user, method, path, body, scope),
    expires: Date.now() + 60000,
  });
  return token;
}
export function consumeGrant(token, user, method, path, body, scope = approvalTargetForPath(path, body, method) || '') {
  const g = grants.get(token);
  grants.delete(token);
  return !!g && g.expires > Date.now() && g.binding === binding(user, method, path, body, scope);
}
export async function verifyApprovalPrivilege(client, password) {
  const probe = (command, stdin) =>
    new Promise((resolve, reject) => {
      let output = '',
        settled = false;
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        error ? reject(error) : resolve(value);
      };
      const timer = setTimeout(() => {
        client.end();
        finish(failure('SSH permission verification timed out', 422));
      }, 12000);
      client.exec(command, (error, stream) => {
        if (error) return finish(failure('SSH permission verification failed', 422));
        stream.on('data', chunk => {
          output = (output + chunk.toString()).slice(-256);
        });
        stream.stderr?.on('data', () => {});
        stream.on('error', () => finish(failure('SSH permission verification failed', 422)));
        stream.on('close', code => finish(null, code === 0 ? output.trim() : ''));
        stream.end(stdin || '');
      });
    });
  if ((await probe('/usr/bin/id -u')) === '0') return;
  if (typeof password !== 'string' || password.length > 2048 || /[\r\n]/.test(password))
    throw failure('Enter a valid fresh SSH and sudo password');
  if ((await probe("/usr/bin/sudo -k -S -p '' -- /usr/bin/id -u", password + '\n')) !== '0')
    throw failure('Protected actions require root or verified sudo access on this target', 403);
}
let explainUnavailable = explainSSHUnavailable;
export function setSSHUnavailableExplainer(fn) {
  explainUnavailable = fn || explainSSHUnavailable;
}
export async function connectSSH(input, user, sessionId, verifyKey = verifySSHHostKey, managed = false) {
  const mode = input.mode === 'sftp' ? 'sftp' : 'shell';
  let retained;
  const useKey = input.privateKey !== undefined;
  if (
    useKey &&
    ((input.mode !== 'shell' && !(managed && mode === 'sftp')) ||
      input.saved ||
      input.useSavedPassword ||
      input.save ||
      input.password !== undefined)
  )
    throw failure('SSH keys can only be used for an unsaved Shell login.');

  if (input.mode === 'authorize' && (input.saved || input.useSavedPassword))
    throw failure('Action approval requires a freshly entered target password', 403);
  if (input.saved) {
    const saved = savedSSH(user, input.target, mode);
    if (!saved) throw failure('No saved connection', 404);
    retained = saved;
    input = { ...saved, target: input.target, mode: input.mode === 'sftp' ? 'sftp' : 'shell' };
  }
  if (input.useSavedPassword) {
    const existing = savedSSH(user, input.target, mode);
    if (
      !existing ||
      existing.host !== input.host ||
      existing.port !== Number(input.port || 22) ||
      existing.username !== input.username
    )
      throw failure('Enter a password for the changed connection');
    if (existing.fingerprint !== input.fingerprint) throw failure('Enter a password for the changed connection', 409);
    retained = existing;
    input = { ...input, password: existing.password };
  }
  if (typeof input.host !== 'string' || !input.host || input.host.length > 253 || /[\s/]/.test(input.host))
    throw failure('Enter the target SSH hostname or IP address');
  if (!/^(node|vm|lxc):/.test(input.target || '') && !/^docker:[a-f0-9-]{36}$/.test(input.target || ''))
    throw failure('Invalid target');
  const port = Number(input.port || 22);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw failure('Invalid SSH port');
  if (typeof input.username !== 'string' || !input.username) throw failure('SSH username is required');
  const key = useKey ? parseSSHPrivateKey(input) : undefined;
  if (!key && (typeof input.password !== 'string' || !input.password))
    throw failure('SSH username and password are required');

  const shell = mode === 'shell' && input.mode !== 'authorize';
  const saveConnection = () => {
    if (input.save === false) deleteSavedSSH(user, input.target, mode);
    if (input.save === true && (mode === 'sftp' || !retained))
      retained = saveSSH(
        user,
        input.target,
        mode,
        { host: input.host, port, username: input.username, password: input.password, fingerprint: input.fingerprint },
        retained,
      );
  };
  if (shell && input.fingerprint && brokerEnabled()) {
    const { host, target, username, password, privateKey, keyPassphrase, fingerprint } = input;
    // Enrolment happens through the existing fingerprint probe. Never send a
    // credential to the broker on the strength of a client-supplied pin alone.
    if (!existingSSHHostPins(host, port).includes(fingerprint))
      throw failure('Verify the target SSH host fingerprint before connecting', 409);
    trustSSHHost(host, port, fingerprint);
    const result = await brokerCall('open', user, sessionId, {
      host,
      target,
      port,
      username,
      password,
      privateKey,
      keyPassphrase,
      fingerprint,
    });
    try {
      saveConnection();
    } catch (error) {
      await brokerCall('close', user, sessionId, { id: result.id }).catch(() => {});
      throw error;
    }
    return result;
  }
  const client = new Client();
  const authentication =
    shell || key ? sshAuthentication(client, { username: input.username, password: input.password, key }) : null;
  const authenticationError = () => {
    const message =
      sshAuthenticationMessages[authentication?.reason()] ||
      (input.target.startsWith('lxc:') && shell && input.username === 'root'
        ? lxcRootLoginMessage
        : 'SSH login failed. Check the username and password for this target. Use a Linux SSH account on the displayed host, such as root or a sudo user. An i-Clusters login or a Proxmox @pve account does not automatically grant SSH access.');
    return Object.assign(failure(message, 422), { code: 'ssh_authentication_failed' });
  };
  let fingerprint = '';
  await new Promise((resolve, reject) => {
    client.once('ready', resolve);
    client.once('error', error => {
      client.end();
      if (fingerprint && input.fingerprint !== fingerprint) {
        reject(
          Object.assign(failure('Verify the target SSH host fingerprint before connecting', 409), { fingerprint }),
        );
        return;
      }
      if (error.level === 'client-authentication') return reject(authenticationError());
      const unavailable = message =>
        Object.assign(failure(message, 422), { code: 'ssh_connection_unavailable', cause: error.message });
      // A bare "Timed out while waiting for handshake" hides the real cause; probe the port once to explain it.
      explainUnavailable(input.host, port)
        .then(explanation => reject(unavailable(explanation || 'SSH connection failed: ' + error.message)))
        .catch(() => reject(unavailable('SSH connection failed: ' + error.message)));
    });
    client.connect({
      host: input.host,
      port,
      username: input.username,
      ...(authentication?.options || passwordAuthentication(client, input.password)),
      readyTimeout: 12000,
      keepaliveInterval: 10000,
      hostVerifier: key => {
        fingerprint = sshKeyFingerprint(key);
        return verifyKey(input, key);
      },
    });
  });
  if (input.mode === 'authorize') {
    try {
      await verifyApprovalPrivilege(client, input.password);
      const approval = await resolveActionApproval(input.path, input.body, input.method, {
        dockerHost: input.dockerHost,
      });
      if (!approval) throw failure('Invalid action path');
      if (approval.target !== input.target) throw failure('SSH target does not match this action');
      return { token: issueGrant(user, input.method, input.path, input.body, approval.scope, sessionId) };
    } finally {
      client.end();
    }
  }
  if (retained?.expiresAt != null && retained.expiresAt <= Date.now()) {
    client.end();
    throw failure('Saved credentials expired. Enter the SSH password again.', 401);
  }
  let stream;
  try {
    stream = await new Promise((resolve, reject) =>
      input.mode === 'sftp'
        ? client.sftp((e, s) => (e ? reject(e) : resolve(s)))
        : client.shell({ term: 'xterm-256color', cols: 100, rows: 28 }, (e, s) => (e ? reject(e) : resolve(s))),
    );
  } catch (e) {
    client.end();
    throw e;
  }
  try {
    saveConnection();
  } catch (error) {
    client.end();
    throw error;
  }
  const openedAt = Date.now();
  const id = crypto.randomUUID(),
    s = {
      user,
      sessionId,
      target: input.target,
      host: input.host,
      expiresAt: shellDeadline(mode, openedAt),
      credentialsExpireAt: mode === 'sftp' ? retained?.expiresAt : undefined,
      client,
      stream,
      mode,
      output: '',
      lastContact: openedAt,
      touched: openedAt,
      closed: false,
    };
  sessions.set(id, s);
  const decoder = new StringDecoder('utf8'),
    closed = () => {
      if (s.closed) return;
      s.closed = true;
      appendShellOutput(s, decoder.end());
    };
  if (s.mode === 'shell')
    stream.on('data', d => {
      appendShellOutput(s, decoder.write(d));
    });
  stream.on('error', () => {
    closed();
    client.end();
  });
  stream.on('close', () => {
    closed();
    client.end();
  });
  client.on('error', closed);
  client.on('close', closed);
  return { id, host: s.host };
}
export function sessionOS(id, user) {
  const session = shellSession(id, user);
  if (session.closed || session.mode !== 'shell' || !/^(vm|lxc):/.test(session.target || '')) return null;
  if (!session.osId)
    session.osId = new Promise(resolve => {
      let channel,
        done = false,
        output = '';
      const finish = value => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(value);
      };
      const timer = setTimeout(() => {
        finish(null);
        channel?.close();
      }, 4000);
      session.client.exec('cat /etc/os-release 2>/dev/null || cat /usr/lib/os-release 2>/dev/null', (error, stream) => {
        if (error) return finish(null);
        if (done) {
          stream.close();
          return;
        }
        channel = stream;
        stream.on('data', chunk => {
          if (output.length < 8192) output += chunk.toString().slice(0, 8192 - output.length);
        });
        stream.on('error', () => finish(null));
        stream.on('close', code =>
          finish(code === 0 ? output.match(/^ID=["']?([a-z0-9._-]+)["']?\s*$/im)?.[1] || null : null),
        );
      });
    });
  return session.osId;
}
export async function openGuestUpdate(id, user, loginId, resolveHost) {
  const parent = shellSession(id, user);
  assertGuestUpdateSession(parent, loginId);
  if (parent.host !== (await resolveHost(parent.target)))
    throw failure('Reconnect using the guest SSH address reported by Proxmox before updating.', 409);
  assertGuestUpdateSession(parent, loginId);
  if (parent.updating) throw failure('An update check is already open for this shell.', 409);
  parent.updating = true;
  try {
    const stream = await new Promise((resolve, reject) =>
      parent.client.exec(guestUpdateCommand, { pty: { term: 'xterm-256color', cols: 100, rows: 28 } }, (err, ch) =>
        err ? reject(err) : resolve(ch),
      ),
    );
    const childId = crypto.randomUUID(),
      decoder = new StringDecoder('utf8');
    // Releasing this tab must close only its channel, never the original terminal.
    const child = {
      user,
      sessionId: loginId,
      mode: 'shell',
      updateChannel: true,
      client: { end: () => stream.close() },
      stream,
      output: '',
      closed: false,
      lastContact: Date.now(),
      touched: Date.now(),
    };
    const append = text => appendShellOutput(child, text);
    let tail = '';
    stream.on('data', chunk => {
      const text = decoder.write(chunk);
      tail = (tail + text).slice(-512);
      append(text);
    });
    const finish = message => {
      if (child.closed) return;
      child.closed = true;
      parent.updating = false;
      append(decoder.end() + message);
    };
    stream.on('error', () => finish('\r\nUpdate channel interrupted.'));
    stream.on('close', code => {
      if (child.closed) return;
      child.updateResult = completedGuestUpdate(code, tail);
      finish(code === 0 ? '\r\nUpdate session finished.' : '\r\nUpdate session ended without a successful exit.');
    });
    sessions.set(childId, child);
    return { id: childId };
  } catch (error) {
    parent.updating = false;
    throw error;
  }
}
// Used only to assign transport rate limits. The route still checks the current user and role.
export const localSession = id => sessions.has(id);
// Counting must not touch a session or extend its idle deadline. Keep the
// global install guard, but only expose handles usable by this login.
export function activeShellStatus(user, login) {
  let count = 0;
  const connections = [];
  for (const [id, s] of sessions) {
    if (s.closed || shellExpired(s)) continue;
    count++;
    if (user && login && s.user === user && s.sessionId === login && !s.updateChannel) {
      connections.push({ id, mode: s.mode, target: s.target });
    }
  }
  return { count, connections };
}
export function openShellOwner(id) {
  const session = sessions.get(id);
  return session?.mode === 'shell' && !session.closed && !shellExpired(session) ? session.user : undefined;
}
export function shellSession(id, user) {
  const s = sessions.get(id);
  if (!s || s.user !== user) throw failure('SSH session unavailable. Reconnect to continue.', 404);
  if (shellExpired(s)) {
    sessions.delete(id);
    endSession(s);
    throw failure('SSH session expired. Enter the password to reconnect.', 404);
  }
  if (s.mode === 'sftp' && !s.closed) s.touched = Date.now();
  return s;
}
function endSession(session) {
  session.releaseOutput?.();
  const finish = () => {
    if (session.mode === 'sftp') session.stream.end();
    else if (!session.updateChannel) session.stream.close();
    session.client.end();
  };
  const uploads = [...(session.uploads?.values() || [])];
  if (!uploads.length) {
    finish();
    return;
  }
  session.uploads.clear();
  // On a clean disconnect remove staged files while the SFTP channel is still open.
  const deadline = setTimeout(() => session.client.end(), 1500);
  deadline.unref();
  void Promise.allSettled(
    uploads.filter(row => row.created).map(row => call(session.stream, 'unlink', row.temp)),
  ).finally(() => {
    clearTimeout(deadline);
    finish();
  });
}
export function closeShell(id, user) {
  const s = shellSession(id, user);
  sessions.delete(id);
  endSession(s);
}
const timer = setInterval(() => {
  try {
    purgeSavedSSH('shell');
    purgeSavedSSH('sftp');
  } catch {
    console.error('Saved SSH credential cleanup failed.');
  }

  for (const [id, s] of sessions) {
    if (shellExpired(s) || (s.closed && Date.now() - s.lastContact > 60000)) {
      sessions.delete(id);
      endSession(s);
      continue;
    }
    for (const [key, row] of s.uploads || [])
      if (!row.busy && Date.now() - row.touched > 60000) {
        s.uploads.delete(key);
        void call(s.stream, 'unlink', row.temp).catch(() => {});
      }
  }
  for (const [id, g] of grants) if (g.expires < Date.now()) grants.delete(id);
}, 15000);
timer.unref();

const remotePath = value => {
  if (typeof value !== 'string' || !value.startsWith('/') || value.includes('\0') || value.length > 4096)
    throw failure('Enter an absolute remote path');
  return path.posix.normalize(value);
};
const call = (s, method, ...args) =>
  new Promise((resolve, reject) =>
    s[method](...args, (e, result) =>
      e ? reject(Object.assign(failure(e.message, 422), { sftpCode: e.code })) : resolve(result),
    ),
  );
// Each upload owns one exclusively created sibling until the final chunk is verified.
async function stagedWrite(session, destination, input, buffer, offset) {
  const stream = session.stream;
  const transfers = (session.uploads ??= new Map());
  const { transfer, size, replace } = input;
  if (
    typeof transfer !== 'string' ||
    !/^[a-zA-Z0-9-]{16,80}$/.test(transfer) ||
    !Number.isSafeInteger(size) ||
    size < 0 ||
    offset + buffer.length > size
  )
    throw failure('Invalid upload size or identifier');
  let row = transfers.get(transfer);
  if (!row) {
    if (offset || transfers.size >= 16) throw failure('Upload expired or too many unfinished uploads', 409);
    row = {
      destination,
      size,
      replace: replace === true,
      temp: path.posix.join(path.posix.dirname(destination), '.iclusters-' + crypto.randomUUID() + '.part'),
      offset: 0,
    };
    transfers.set(transfer, row);
  }
  if (
    row.busy ||
    row.destination !== destination ||
    row.size !== size ||
    row.offset !== offset ||
    row.replace !== (replace === true)
  )
    throw failure('Upload state changed', 409);
  row.busy = true;
  try {
    const handle = await call(stream, 'open', row.temp, row.created ? 'r+' : 'wx', 0o600);
    row.created = true;
    try {
      if (buffer.length) await call(stream, 'write', handle, buffer, 0, buffer.length, offset);
    } finally {
      await call(stream, 'close', handle);
    }
    row.offset += buffer.length;
    if (row.offset === size) {
      const stat = await call(stream, 'lstat', row.temp);
      if (!stat.isFile() || stat.size !== size) throw failure('Uploaded file size could not be verified');
      if (row.replace) {
        let original;
        try {
          original = await call(stream, 'lstat', destination);
        } catch (e) {
          if (e.sftpCode !== 2) throw e;
        }
        if (original) {
          if (!original.isFile() || original.isSymbolicLink()) throw failure('Only regular files can be replaced');
          await call(stream, 'chmod', row.temp, original.mode & 0o777);
          await call(stream, 'ext_openssh_rename', row.temp, destination);
        } else await call(stream, 'rename', row.temp, destination);
      } else await call(stream, 'rename', row.temp, destination);
      transfers.delete(transfer);
    }
    return { ok: true, bytes: row.offset };
  } catch (error) {
    transfers.delete(transfer);
    if (row.created) await call(stream, 'unlink', row.temp).catch(() => {});
    throw error;
  } finally {
    row.busy = false;
    row.touched = Date.now();
  }
}
export async function sftpOperation(id, user, input) {
  const session = shellSession(id, user);
  if (session.mode !== 'sftp') throw failure('Not an SFTP session');
  if (session.closed) throw failure('SSH session unavailable. Reconnect to continue.', 404);
  if (input.action === 'keepalive') return { ok: true };
  const s = session.stream,
    p = remotePath(input.path || '/');
  if (input.action === 'list') {
    const entries = await call(s, 'readdir', p);
    return {
      path: p,
      entries: entries
        .map(e => ({
          name: e.filename,
          directory: e.attrs.isDirectory(),
          link: e.attrs.isSymbolicLink(),
          size: e.attrs.size,
          modified: e.attrs.mtime,
          mode: e.attrs.mode,
        }))
        .sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name)),
    };
  }
  if (input.action === 'stat') {
    const stat = await call(s, 'lstat', p);
    return { size: stat.size, file: stat.isFile(), link: stat.isSymbolicLink() };
  }
  if (input.action === 'mkdir') {
    await call(s, 'mkdir', p);
    return { ok: true };
  }
  if (input.action === 'rename') {
    await call(s, 'rename', p, remotePath(input.destination));
    return { ok: true };
  }
  if (input.action === 'delete') {
    const stat = await call(s, 'lstat', p);
    await call(s, stat.isDirectory() ? 'rmdir' : 'unlink', p);
    return { ok: true };
  }
  if (input.action === 'read') {
    const offset = Number(input.offset || 0);
    if (!Number.isSafeInteger(offset) || offset < 0) throw failure('Invalid offset');
    const handle = await call(s, 'open', p, 'r');
    try {
      const buffer = Buffer.alloc(262144);
      const bytes = await new Promise((resolve, reject) =>
        s.read(handle, buffer, 0, buffer.length, offset, (e, n) => (e ? reject(e) : resolve(n))),
      );
      return { data: buffer.subarray(0, bytes).toString('base64'), done: bytes === 0 };
    } finally {
      await call(s, 'close', handle);
    }
  }
  if (input.action === 'write') {
    const offset = Number(input.offset || 0);
    if (!Number.isSafeInteger(offset) || offset < 0 || typeof input.data !== 'string' || input.data.length > 350000)
      throw failure('Invalid upload chunk');
    const buffer = Buffer.from(input.data, 'base64');
    if (input.transfer) return stagedWrite(session, p, input, buffer, offset);
    if (input.replace === true) throw failure('Start a verified replacement upload');
    const handle = await call(s, 'open', p, offset === 0 ? 'wx' : 'r+');
    try {
      await call(s, 'write', handle, buffer, 0, buffer.length, offset);
      return { ok: true };
    } finally {
      await call(s, 'close', handle);
    }
  }
  throw failure('Unsupported file operation');
}

export function writeShellInput(session, input) {
  if (session.closed) throw failure('SSH session is closed', 409);
  if (input !== undefined && (typeof input !== 'string' || input.length > 8192))
    throw failure('Shell input must be text of at most 8192 characters');
  if (typeof input === 'string') session.stream.write(input);
}

export function closeSessionAccess(user, sessionId) {
  if (brokerEnabled())
    void brokerCall('revoke', user, sessionId).catch(() => console.error('Terminal service revocation interrupted.'));
  for (const [id, s] of sessions)
    if (s.user === user && (!sessionId || s.sessionId === sessionId)) {
      sessions.delete(id);
      endSession(s);
    }
  for (const [id, g] of grants) if (g.user === user && (!sessionId || g.sessionId === sessionId)) grants.delete(id);
}

export async function closeTargetSessions(user, target) {
  for (const [id, s] of sessions)
    if (s.user === user && s.target === target) {
      sessions.delete(id);
      endSession(s);
    }
  if (brokerEnabled()) await brokerCall('revoke-target', user, undefined, { target });
}
