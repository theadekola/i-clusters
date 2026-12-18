import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
function fixture({ invalid = false, restartFails = false, downloadVersion = 9 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'node-agent-update-')),
    bin = path.join(dir, 'bin'),
    local = path.join(dir, 'local');
  fs.mkdirSync(bin);
  fs.mkdirSync(local);
  const config = path.join(dir, 'config.json'),
    installed = path.join(local, 'iclusters-node-agent.py');
  fs.writeFileSync(config, '{"url":"https://iclusters.test","token":"fixture-pairing-secret","kind":"proxmox"}', {
    mode: 0o600,
  });
  fs.writeFileSync(installed, 'VERSION=2\n# original\n', { mode: 0o600 });
  fs.writeFileSync(
    path.join(dir, 'download.py'),
    invalid ? 'this is invalid python !!!' : `VERSION=${downloadVersion}\n# updated\n`,
  );
  const command = (name, body) =>
    fs.writeFileSync(path.join(bin, name), '#!/bin/bash\nset -eu\n' + body, { mode: 0o755 });
  command('curl', 'cp "$FIXTURE/download.py" "${@: -1}"');
  command('systemctl', `printf '%s\\n' "$*" >> "$FIXTURE/calls"\n${restartFails ? 'exit 1' : 'exit 0'}`);
  const script = fs
      .readFileSync(new URL('../src/agent-assets/install-node-agent.sh', import.meta.url), 'utf8')
      .replace('[[ $EUID == 0 ]]', '[[ 0 == 0 ]]')
      .replaceAll('/etc/iclusters-node-agent.json', config)
      .replaceAll('/usr/local/sbin', local),
    file = path.join(dir, 'install.sh');
  fs.writeFileSync(file, script);
  const original = fs.readFileSync(config, 'utf8');
  const result = spawnSync('bash', [file, '--update'], {
    encoding: 'utf8',
    env: { ...process.env, PATH: bin + ':/usr/bin:/bin', FIXTURE: dir },
  });
  const output = {
    ...result,
    config: fs.readFileSync(config, 'utf8'),
    original,
    mode: fs.statSync(config).mode & 0o777,
    installed: fs.readFileSync(installed, 'utf8'),
    calls: fs.existsSync(path.join(dir, 'calls')) ? fs.readFileSync(path.join(dir, 'calls'), 'utf8') : '',
  };
  fs.rmSync(dir, { recursive: true, force: true });
  return output;
}
test('connector update preserves pairing and credentials and restarts only its own service', () => {
  const r = fixture();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.config, r.original);
  assert.equal(r.mode, 0o600);
  assert.ok(r.installed.startsWith('VERSION=9'));
  assert.equal(r.calls, 'restart iclusters-node-agent.service\n');
  assert.ok(!(r.stdout + r.stderr).includes('fixture-pairing-secret'));
});
test('invalid connector downloads leave the installed script and service untouched', () => {
  const r = fixture({ invalid: true });
  assert.notEqual(r.status, 0);
  assert.ok(r.installed.startsWith('VERSION=2'));
  assert.equal(r.config, r.original);
  assert.equal(r.calls, '');
});
test('failed connector restart restores the old script and preserves its configuration', () => {
  const r = fixture({ restartFails: true });
  assert.notEqual(r.status, 0);
  assert.ok(r.installed.startsWith('VERSION=2'));
  assert.equal(r.config, r.original);
  assert.equal(r.calls, 'restart iclusters-node-agent.service\nrestart iclusters-node-agent.service\n');
});

test('connector update rejects an older protocol download before replacing the installed script', () => {
  for (const downloadVersion of [3, 4]) {
    const r = fixture({ downloadVersion });
    assert.notEqual(r.status, 0);
    assert.ok(r.installed.startsWith('VERSION=2'));
    assert.equal(r.config, r.original);
    assert.equal(r.calls, '');
  }
});
