import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createBuildInfo, readBuildInfo } from '../src/build-info.js';
test('build identity is derived from the supplied UTC instant and revision with validated overrides', () => {
  const info = createBuildInfo({ date: '2026-10-16T17:00:00+01:00', revision: 'abcdef1234567890' });
  assert.equal(info.buildDate, '2026-10-16T16:00:00.000Z');
  assert.equal(info.buildNumber, '20261016160000-abcdef123456');
  assert.equal(info.license, 'Apache-2.0');
  assert.equal(createBuildInfo({ date: info.buildDate, number: 'release-3.0.0+42' }).buildNumber, 'release-3.0.0+42');
  for (const input of [
    { date: 'invalid' },
    { revision: 'not-a-sha' },
    { number: '<html>' },
    { number: 'a'.repeat(101) },
  ])
    assert.throws(() => createBuildInfo(input));
});
test('missing or invalid embedded metadata never fabricates a runtime build date', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iclusters-build-')),
    file = path.join(dir, 'build.json');
  try {
    const empty = readBuildInfo(file);
    assert.equal(empty.buildDate, null);
    assert.equal(empty.buildNumber, null);
    for (const value of [
      'invalid',
      JSON.stringify({ version: empty.version }),
      JSON.stringify({ ...createBuildInfo(), version: 'wrong' }),
    ]) {
      fs.writeFileSync(file, value);
      assert.deepEqual(readBuildInfo(file), empty);
    }
    const info = createBuildInfo({ date: '2026-10-16T16:00:00Z', revision: 'abcdef1234567890' });
    fs.writeFileSync(file, JSON.stringify(info));
    assert.deepEqual(readBuildInfo(file), info);
    assert.deepEqual(readBuildInfo(file), info);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test('build script writes stable artifact metadata without database configuration', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iclusters-build-script-'));
  try {
    fs.mkdirSync(path.join(dir, 'src'));
    fs.mkdirSync(path.join(dir, 'scripts'));
    for (const file of ['package.json', 'src/build-info.js', 'scripts/write-build-info.mjs'])
      fs.copyFileSync(new URL('../' + file, import.meta.url), path.join(dir, file));
    const result = spawnSync(process.execPath, [path.join(dir, 'scripts/write-build-info.mjs')], {
      env: {
        ...process.env,
        ICLUSTERS_BUILD_DATE: '2026-10-16T16:00:00Z',
        ICLUSTERS_BUILD_REVISION: 'abcdef1234567890',
        ICLUSTERS_BUILD_NUMBER: '',
      },
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    const file = path.join(dir, 'src/build-info.json'),
      info = readBuildInfo(file);
    assert.equal(info.buildNumber, '20261016160000-abcdef123456');
    assert.equal(info.buildDate, '2026-10-16T16:00:00.000Z');
    assert.equal(info.revision, 'abcdef1234567890');
    assert.deepEqual(readBuildInfo(file), info);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
