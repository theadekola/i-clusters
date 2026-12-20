import test from 'node:test';
import assert from 'node:assert/strict';
import { addCertificateLinks } from '../src/components/mobile-invitation.ts';
const server = 'https://192.168.20.130:6002/clusters/office/';
const profile = 'https://pki.example.com/i-clusters.mobileconfig';
const ca = 'https://pki.example.com/root.crt';
const mobileInvitation = (address, apple, android) =>
  addCertificateLinks('iclusters://connect?server=' + encodeURIComponent(address), apple, android);
test('mobile QR includes only controller address and optional direct certificate URLs', () => {
  const old = new URL(mobileInvitation(server, '', ''));
  assert.deepEqual([...old.searchParams.keys()], ['server']);
  const invite = new URL(mobileInvitation(server, profile, ca));
  assert.equal(invite.protocol, 'iclusters:');
  assert.equal(invite.hostname, 'connect');
  assert.equal(invite.searchParams.get('server'), server);
  assert.equal(invite.searchParams.get('profile'), profile);
  assert.equal(invite.searchParams.get('ca'), ca);
});
test('mobile QR rejects insecure and credential-bearing certificate links', () => {
  for (const url of [
    'http://pki.example.com/x.mobileconfig',
    'https://a:b@pki.example.com/x.mobileconfig',
    'https://@pki.example.com/x.mobileconfig',
    'https:////pki.example.com/x.mobileconfig',
    'https://pki.example.com/x.mobileconfig?token=secret',
    'https://pki.example.com/x.mobileconfig#fragment',
    'https://pki.example.com/x.html',
  ])
    assert.throws(() => mobileInvitation(server, url, ''));
  assert.throws(() => mobileInvitation(server, '', profile));
  assert.throws(() => mobileInvitation('http://local.example.com', '', ''));
});
