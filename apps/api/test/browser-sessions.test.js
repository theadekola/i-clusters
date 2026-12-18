import test from 'node:test';
import assert from 'node:assert/strict';
import { browserSession, sessionResponse, refreshCredential, clearSessionCookie } from '../src/browser-sessions.js';
const req = (headers = {}, body = {}) => ({ headers, body, get: k => headers[k.toLowerCase()] });
test('browser refresh credentials are HttpOnly secure same-site cookies, never JSON', () => {
  const headers = {},
    r = req({ 'x-iclusters-browser': '1', origin: 'https://controller.test:6002', host: 'controller.test:6002' });
  let body;
  const response = { setHeader: (k, v) => (headers[k] = v), set: (k, v) => (headers[k] = v), json: b => (body = b) };
  sessionResponse(r, response, {
    accessToken: 'short-lived',
    refreshToken: 'private',
    rememberUntil: Date.now() + 100000,
  });
  assert.equal(body.refreshToken, undefined);
  assert.equal(body.cookieSession, true);
  assert.match(headers['Set-Cookie'], /^__Host-.*Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=/);
  clearSessionCookie(response);
  assert.equal(headers['Set-Cookie'].length, 2);
  assert.ok(headers['Set-Cookie'].every(cookie => /Max-Age=0$/.test(cookie)));
});
test('cross-origin browser sessions are rejected and unflagged cookie-only refresh cannot authenticate', () => {
  assert.throws(
    () => browserSession(req({ 'x-iclusters-browser': '1', origin: 'https://other.test', host: 'controller.test' })),
    e => e.status === 403,
  );
  assert.equal(refreshCredential(req({ cookie: '__Host-iclusters-refresh=hidden' })), '');
  assert.equal(
    refreshCredential(req({ 'x-iclusters-browser': '1', cookie: '__Host-iclusters-refresh=hidden' })),
    'hidden',
  );
  assert.equal(refreshCredential(req({}, { refreshToken: 'native-client' })), 'native-client');
});
test('existing browser cookies remain usable during the brand migration', () => {
  assert.equal(
    refreshCredential(req({ 'x-homecloud-browser': '1', cookie: '__Host-homecloud-refresh=existing' })),
    'existing',
  );
  assert.equal(
    refreshCredential(
      req({
        'x-iclusters-browser': '1',
        cookie: '__Host-homecloud-refresh=obsolete; __Host-iclusters-refresh=current',
      }),
    ),
    'current',
  );
  assert.throws(
    () => browserSession(req({ 'x-homecloud-browser': '1', origin: 'https://other.test', host: 'controller.test' })),
    { status: 403 },
  );
});
