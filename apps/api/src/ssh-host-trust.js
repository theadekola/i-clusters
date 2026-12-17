import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createClusterStore } from './cluster-config.js';

export const sshKeyFingerprint = key =>
  'SHA256:' + crypto.createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
const fail = message => Object.assign(Error(message), { status: 409 });
// Known-host records contain public fingerprints only, never credentials.
// First contact enrolls a key; subsequent contacts must match the persisted key.
export function createSSHHostTrust(filename) {
  return (host, port, fingerprint, expected) => {
    if (
      typeof host !== 'string' ||
      !host ||
      /[\s/]/.test(host) ||
      !Number.isInteger(Number(port)) ||
      Number(port) < 1 ||
      Number(port) > 65535 ||
      !/^SHA256:[A-Za-z0-9+/]{43}$/.test(fingerprint || '')
    )
      throw fail('A valid SSH host and fingerprint are required.');
    if (expected && expected !== fingerprint)
      throw fail(
        'SSH host key changed. Connection blocked; verify the host through its trusted console before updating its known-host record.',
      );
    const endpoint = JSON.stringify([host.toLowerCase().replace(/^\[|\]$/g, ''), Number(port)]);
    let records = {};
    try {
      if (fs.existsSync(filename)) records = JSON.parse(fs.readFileSync(filename, 'utf8'));
      if (!records || Array.isArray(records) || typeof records !== 'object') throw Error();
    } catch {
      throw fail('SSH known-host records could not be read. Connection blocked.');
    }
    const saved = records[endpoint];
    if (saved?.revoked?.length) throw fail('SSH host key changed. Connection blocked.');
    if (saved) {
      if (saved.fingerprint !== fingerprint)
        throw fail(
          'SSH host key changed. Connection blocked; verify the host through its trusted console before updating its known-host record.',
        );
      return { source: 'known-host', fingerprint };
    }
    records[endpoint] = { host, port: Number(port), fingerprint, enrolledAt: new Date().toISOString() };
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    const temporary = filename + '.' + crypto.randomUUID() + '.tmp';
    try {
      fs.writeFileSync(temporary, JSON.stringify(records) + '\n', { mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, filename);
    } finally {
      if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
    return { source: expected ? 'saved-connection' : 'first-use', fingerprint };
  };
}
export function trustSSHHost(host, port, fingerprint, expected) {
  const directory = process.env.DATA_DIR || 'runtime',
    savedFile = path.join(directory, 'ssh-connections.json');
  if (fs.existsSync(savedFile)) {
    const pins = existingSSHHostPins(host, port, directory);
    const record = knownHostRecord(host, port, directory);
    if (record?.fingerprint === fingerprint && record.superseded?.includes(expected)) expected = undefined;
    if (pins.some(pin => pin !== fingerprint))
      throw fail('SSH host key changed from a saved verified connection. Connection blocked.');
    expected = expected || pins[0];
  }
  return createSSHHostTrust(path.join(directory, 'ssh-known-hosts.json'))(
    host,
    Number(port || 22),
    fingerprint,
    expected,
  );
}
export function verifySSHHostKey(input, key) {
  const fingerprint = sshKeyFingerprint(key);
  if (fingerprint !== input.fingerprint) return false;
  try {
    trustSSHHost(input.host, input.port || 22, fingerprint);
    return true;
  } catch {
    return false;
  }
}

export function existingSSHHostPins(host, port, directory = process.env.DATA_DIR || 'runtime') {
  const pins = new Set(),
    record = knownHostRecord(host, port, directory);
  if (record?.fingerprint) pins.add(record.fingerprint);
  const savedFile = path.join(directory, 'ssh-connections.json');
  if (fs.existsSync(savedFile)) {
    const saved = createClusterStore(
      savedFile,
      () => process.env.JWT_SECRET,
      v => v,
    ).read();
    for (const value of Object.values(saved || {}))
      if (
        typeof value.host === 'string' &&
        hostEndpoint(value.host, port) === hostEndpoint(host, port) &&
        Number(value.port || 22) === Number(port) &&
        value.fingerprint &&
        !record?.superseded?.includes(value.fingerprint)
      )
        pins.add(value.fingerprint);
  }
  return [...pins];
}

function hostEndpoint(host, port) {
  return JSON.stringify([host.toLowerCase().replace(/^\[|\]$/g, ''), Number(port)]);
}
function readKnownHosts(directory) {
  const file = path.join(directory, 'ssh-known-hosts.json');
  if (!fs.existsSync(file)) return {};
  const records = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!records || Array.isArray(records) || typeof records !== 'object')
    throw fail('SSH known-host records could not be read.');
  return records;
}
function knownHostRecord(host, port, directory) {
  return readKnownHosts(directory)[hostEndpoint(host, port)];
}
// Owner approval and independent fingerprint confirmation must be checked by the caller.
// Preserve saved credential records unchanged; a fresh login is required after a key change.
export function replaceSSHHostTrust(host, port, observed, expected, directory = process.env.DATA_DIR || 'runtime') {
  const valid = v => typeof v === 'string' && /^SHA256:[A-Za-z0-9+/]{43}$/.test(v);
  if (!valid(observed) || !Array.isArray(expected) || !expected.length || expected.some(v => !valid(v)))
    throw fail('Confirm the existing and independently verified SSH fingerprints.');
  const revoked = revokedSSHHostPins(host, port, directory),
    pins = revoked.length ? revoked : existingSSHHostPins(host, port, directory);
  if (
    revoked.includes(observed) ||
    JSON.stringify([...pins].sort()) !== JSON.stringify([...new Set(expected)].sort()) ||
    pins.every(v => v === observed)
  )
    throw fail('SSH trust changed since review. Recheck the selected node.');
  const records = readKnownHosts(directory),
    endpoint = hostEndpoint(host, port),
    previous = records[endpoint];
  if (previous?.superseded?.includes(observed)) throw fail('A previously revoked SSH key cannot be reused.');
  records[endpoint] = {
    host,
    port: Number(port),
    fingerprint: observed,
    enrolledAt: new Date().toISOString(),
    superseded: [...new Set([...(previous?.superseded || []), ...pins])].filter(v => v !== observed),
  };
  writeKnownHosts(directory, records);
  return { fingerprint: observed };
}

function writeKnownHosts(directory, records) {
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, 'ssh-known-hosts.json'),
    temporary = file + '.' + crypto.randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temporary, JSON.stringify(records) + '\n', { mode: 0o600, flag: 'wx' });
    fs.renameSync(temporary, file);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}
export function revokedSSHHostPins(host, port, directory = process.env.DATA_DIR || 'runtime') {
  return knownHostRecord(host, port, directory)?.revoked || [];
}
export function revokeSSHHostTrust(host, port, expected, directory = process.env.DATA_DIR || 'runtime') {
  const pins = existingSSHHostPins(host, port, directory);
  if (
    !Array.isArray(expected) ||
    !pins.length ||
    pins.length !== expected.length ||
    !pins.every(pin => expected.includes(pin))
  )
    throw fail('SSH trust changed. Recheck the endpoint.');
  const records = readKnownHosts(directory),
    endpoint = hostEndpoint(host, port);
  records[endpoint] = {
    host,
    port,
    revoked: pins,
    superseded: [...new Set([...(records[endpoint]?.superseded || []), ...pins])],
  };
  writeKnownHosts(directory, records);
  return { revoked: true };
}
