import path from 'node:path';
import { createHmac, randomUUID } from 'node:crypto';
import ssh2 from 'ssh2';
import { createClusterStore } from './cluster-config.js';
import { existingSSHHostPins, verifySSHHostKey, sshKeyFingerprint } from './ssh-host-trust.js';
import { parseSSHPrivateKey, sshAuthentication } from './ssh-password.js';
import { deleteSavedSSH } from './ssh-credentials.js';

const failure = (message, status = 409) => Object.assign(Error(message), { status, managed: true });
const busy = new Set();
function vaultSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) throw Error('SSH key storage unavailable.');
  return createHmac('sha256', secret)
    .update('iclusters-managed-ssh-v1\0' + (process.env.ICLUSTERS_CLUSTER_PROFILE || 'default'))
    .digest('hex');
}
const vault = () =>
  createClusterStore(path.join(process.env.DATA_DIR || 'runtime', 'managed-ssh.json'), vaultSecret, v => v);
const read = () => vault().read() || {};
function write(id, value) {
  const entries = read();
  if (value) entries[id] = value;
  else delete entries[id];
  vault().save(entries);
}
function generate() {
  const pair = ssh2.utils.generateKeyPairSync('ed25519');
  return {
    privateKey: pair.private,
    publicKey: pair.public,
    createdAt: Date.now(),
    keyId: randomUUID(),
    keyFingerprint: sshKeyFingerprint(Buffer.from(pair.public.split(' ')[1], 'base64')),
  };
}
const publicLine = key =>
  'no-agent-forwarding,no-port-forwarding,no-X11-forwarding,no-user-rc ' + key.publicKey + ' iclusters-' + key.keyId;
function describe({ target, host, port, username, fingerprint, active, pending, previous, disabled }) {
  const key = active || pending;
  return {
    target,
    host,
    port,
    username,
    fingerprint,
    createdAt: key.createdAt,
    keyFingerprint: key.keyFingerprint,
    revision: key.keyId,
    status: disabled ? 'disabled' : previous ? 'cleanup' : active ? 'active' : 'pending',
    publicKey: publicLine(key),
    ...(previous ? { previousKey: publicLine(previous) } : {}),
    ...(pending && active ? { pendingKey: publicLine(pending) } : {}),
  };
}
export function listManaged(user) {
  return Object.values(read())
    .filter(r => r.user === user)
    .map(describe);
}
function assertPin(entry) {
  const pins = existingSSHHostPins(entry.host, entry.port);
  if (!pins.length || pins.some(pin => pin !== entry.fingerprint))
    throw failure('Verify the SSH host fingerprint again.');
}

// Only generated public keys go over stdin. Never interpolate guest input into commands.
// Lock the directory across concurrent controllers. Refuse links and custom key files.
export const editAuthorizedKeys = `set -eu
umask 077
cd "$HOME"
test ! -L .ssh
mkdir -p .ssh
cd .ssh
test "$(id -u)" = "$(stat -c %u .)"
chmod 700 .
exec 9<.
flock -w 5 9
file=authorized_keys
test ! -L "$file"
if test -e "$file"; then
 test -f "$file"
 test "$(id -u)" = "$(stat -c %u "$file")"
 test "$(stat -c %h "$file")" = 1
else
 touch "$file"
fi
tmp=$(mktemp .iclusters.XXXXXXXX)
trap 'rm -f "$tmp" "$tmp.next"' EXIT
complete=0
cat "$file" > "$tmp"
while IFS= read -r line; do
 case "$line" in
 .) complete=1; break ;;
 +*) key=\${line#+}
     if ! grep -Fqx -- "$key" "$tmp"; then printf '\\n%s\\n' "$key" >> "$tmp"; fi ;;
 -*) key=\${line#-}
     awk -v key="$key" '$0 != key' "$tmp" > "$tmp.next"
     mv "$tmp.next" "$tmp"
     blob=$(printf '%s' "$key" | cut -d ' ' -f 3)
     if grep -Fq -- "$blob" "$tmp"; then exit 2; fi ;;
 *) exit 2 ;;
 esac
done
test "$complete" = 1
chmod 600 "$tmp"
mv -f "$tmp" "$file"`;

async function remote(entry, credential, changes = []) {
  assertPin(entry);
  const client = new ssh2.Client();
  const key = credential.privateKey !== undefined ? parseSSHPrivateKey(credential) : undefined;
  if (!key && (typeof credential.password !== 'string' || !credential.password))
    throw failure('Enter the guest account password.', 400);
  const auth = sshAuthentication(client, { username: entry.username, password: credential.password, key });
  let timer;
  try {
    await new Promise((resolve, reject) => {
      const fail = () =>
        reject(failure('SSH verification failed. Check the host fingerprint and Linux account access.', 422));
      timer = setTimeout(fail, 22000);
      client
        .on('error', fail)
        .once('close', fail)
        .once('ready', () => {
          if (!changes.length) return resolve();
          const editFailed = () =>
            reject(failure('Could not update authorized_keys. Check account permissions and flock availability.', 422));
          client.exec(editAuthorizedKeys, (err, stream) => {
            if (err) return editFailed();
            stream.on('error', editFailed).once('close', code => (code === 0 ? resolve() : editFailed()));
            stream.resume();
            stream.stderr.resume();
            stream.end(changes.join('\n') + '\n.\n');
          });
        });
      client.connect({
        host: entry.host,
        port: entry.port,
        username: entry.username,
        ...auth.options,
        ...(key
          ? {
              authHandler: (methods, partial) =>
                !methods && !partial ? { type: 'publickey', username: entry.username, key } : false,
            }
          : {}),
        readyTimeout: 12000,
        hostVerifier: raw => verifySSHHostKey(entry, raw),
      });
    });
  } finally {
    clearTimeout(timer);
    client.end();
  }
}

export function createKeyManager({ resolveHost, run = remote, closeTarget, connect }) {
  async function validate(entry) {
    assertPin(entry);
    if ((await resolveHost(entry.target)) !== entry.host)
      throw failure('The current guest address differs from this SSH connection.');
  }
  return async function manage(user, input, sessionId) {
    const { target, action } = input;
    if (typeof target !== 'string' || !/^(vm|lxc):[a-zA-Z0-9_.-]+:[0-9]+$/.test(target))
      throw failure('Select a VM or LXC container.', 400);
    const id = JSON.stringify([user, target]);
    if (busy.has(id)) throw failure('A key operation is already running.');
    busy.add(id);
    try {
      let entry = read()[id];
      if (action === 'prepare') {
        if (entry) throw failure('An SSH key already exists for this guest.');
        const { username, host, fingerprint } = input,
          port = Number(input.port);
        if (
          typeof username !== 'string' ||
          !/^[_a-zA-Z][\w.-]{0,63}$/.test(username) ||
          typeof host !== 'string' ||
          !host ||
          !Number.isInteger(port) ||
          port < 1 ||
          port > 65535
        )
          throw failure('Enter a valid Linux account, host and port.', 400);
        entry = { user, target, username, host, port, fingerprint };
        await validate(entry);
        entry.pending = generate();
        write(id, entry);
        return describe(entry);
      }
      if (!entry) throw failure('No managed key for this guest.', 404);
      if (input.revision !== describe(entry).revision) throw failure('The key changed. Refresh and try again.');
      if (action === 'revoke') {
        entry.disabled = true;
        write(id, entry);
        await closeTarget(user, target);
        if (entry.active) {
          deleteSavedSSH(user, target, 'shell');
          deleteSavedSSH(user, target, 'sftp');
        }
        // Revoke even if inventory disappeared. The original host key must still match.
        const keys = [entry.active, entry.pending, entry.previous].filter(Boolean);
        const credential = input.password || input.privateKey ? input : keys[0];
        await run(
          entry,
          credential,
          keys.map(key => '-' + publicLine(key)),
        );
        write(id, null);
        return { removed: true };
      }
      if (action === 'forget' && entry.disabled && input.confirmRemoved === true) {
        await closeTarget(user, target);
        write(id, null);
        return { removed: true, manual: true };
      }
      if (entry.disabled) throw failure('Key disabled. Finish removing it from the guest.');
      await validate(entry);
      if (action === 'connect') {
        if (!entry.active || !['shell', 'sftp'].includes(input.mode))
          throw failure('Activate the key before connecting.');
        const { host, port, username, fingerprint } = entry;
        return await connect(
          { host, port, username, fingerprint, target, mode: input.mode, privateKey: entry.active.privateKey },
          user,
          sessionId,
        );
      }
      if (action === 'test' && entry.active) {
        await run(entry, entry.active);
        return describe(entry);
      }
      if (action === 'rotate' && entry.active) {
        if (!entry.previous) {
          // Checkpoint before writing to the guest. A retry reuses the staged key.
          entry.pending ??= generate();
          write(id, entry);
          await run(entry, entry.active, ['+' + publicLine(entry.pending)]);
        }
      } else if (['install', 'verify'].includes(action) && !entry.active && entry.pending) {
        if (action === 'install') await run(entry, input, ['+' + publicLine(entry.pending)]);
      } else throw failure('Invalid key operation.', 400);
      if (entry.pending) {
        await run(entry, entry.pending);
        entry.previous = entry.active;
        entry.active = entry.pending;
        delete entry.pending;
        deleteSavedSSH(user, target, 'shell');
        deleteSavedSSH(user, target, 'sftp');
        write(id, entry);
      }
      if (entry.previous) {
        await run(entry, entry.active, ['-' + publicLine(entry.previous)]);
        delete entry.previous;
        write(id, entry);
      }
      return describe(entry);
    } finally {
      busy.delete(id);
    }
  };
}
