import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const source = fs.readFileSync(new URL('../src/permissions.ts', import.meta.url), 'utf8');
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
const { canAccessPage, canToggleAccount } = await import(
  'data:text/javascript;base64,' + Buffer.from(code).toString('base64')
);
test('navigation and direct-link policies cover every account role', () => {
  for (const role of ['viewer', 'auditor', 'operator', 'admin', 'owner']) {
    assert.equal(canAccessPage('/tools/sftp', role), ['admin', 'owner'].includes(role));
    assert.equal(canAccessPage('/users', role), role !== 'viewer');
    assert.equal(canAccessPage('/audit', role), role !== 'viewer');
  }
});
test('account toggles protect self owners and peer admins', () => {
  for (const role of ['viewer', 'auditor', 'operator', 'admin', 'owner']) {
    const user = { sub: 'self', role };
    assert.equal(canToggleAccount({ id: 'self', role }, user), false);
    assert.equal(canToggleAccount({ id: 'other', role: 'owner' }, user), false);
    assert.equal(canToggleAccount({ id: 'other', role: 'admin' }, user), role === 'owner');
    assert.equal(canToggleAccount({ id: 'other', role: 'viewer' }, user), ['admin', 'owner'].includes(role));
  }
});
