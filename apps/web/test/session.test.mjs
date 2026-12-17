import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { JSDOM } from 'jsdom';
const compiled = ts.transpileModule(
  fs.readFileSync(new URL('../src/brand-storage.ts', import.meta.url), 'utf8') +
    '\n' +
    fs.readFileSync(new URL('../src/session.ts', import.meta.url), 'utf8').replace("import './brand-storage';", ''),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } },
).outputText;
async function fixture() {
  const dom = new JSDOM('', { url: 'https://iclusters.test' }),
    original = {};
  for (const key of ['window', 'document', 'localStorage', 'sessionStorage', 'Event']) {
    original[key] = globalThis[key];
    globalThis[key] = dom.window[key];
  }
  const session = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
  return {
    ...session,
    dom,
    close() {
      dom.window.close();
      Object.assign(globalThis, original);
    },
  };
}
test('remembered sign-ins persist while unchecked sign-ins use tab storage; refresh preserves the choice', async () => {
  const s = await fixture();
  try {
    s.setTokens('tab', 'refresh-tab', false);
    assert.equal(localStorage.getItem('iclusters_access_token'), null);
    assert.equal(sessionStorage.getItem('iclusters_access_token'), 'tab');
    s.setTokens('new-tab', 'rotated');
    assert.equal(s.getAccessToken(), 'new-tab');
    assert.equal(s.getRefreshToken(), 'rotated');
    assert.equal(localStorage.getItem('iclusters_access_token'), null);
    s.setTokens('saved', 'saved-refresh', true);
    assert.equal(sessionStorage.getItem('iclusters_access_token'), null);
    assert.equal(localStorage.getItem('iclusters_access_token'), 'saved');
    s.clearTokens();
    assert.equal(s.getAccessToken(), '');
    assert.equal(s.getRefreshToken(), '');
  } finally {
    s.close();
  }
});
test('idle deadline survives reloads; token refresh and polling do not reset it', async () => {
  const s = await fixture();
  try {
    s.setTokens('saved', 'refresh', false);
    s.setIdleMinutes(5);
    sessionStorage.setItem('iclusters_last_activity', String(Date.now() - 300000));
    assert.equal(s.getAccessToken(), '');
    assert.equal(localStorage.getItem('iclusters_refresh_token'), null);
    s.setTokens('saved', 'refresh', false);
    const at = sessionStorage.getItem('iclusters_last_activity');
    s.setTokens('rotated', 'rotated');
    assert.equal(sessionStorage.getItem('iclusters_last_activity'), at);
    assert.throws(() => s.setIdleMinutes(0));
    assert.equal(s.getIdleMinutes(), 5);
  } finally {
    s.close();
  }
});
test('real activity extends a live session, but returning after the deadline signs out first', async () => {
  const s = await fixture();
  try {
    s.setTokens('tab', 'refresh', false);
    const before = Date.now();
    s.touchSession(before + 1000);
    assert.equal(sessionStorage.getItem('iclusters_last_activity'), String(before + 1000));
    s.touchSession(before + 31 * 60000);
    assert.equal(s.getAccessToken(), '');
  } finally {
    s.close();
  }
});
test('watcher handles sleeping tabs, policy changes, sign out across tabs, and cleans up', async () => {
  const s = await fixture();
  try {
    s.setTokens('saved', 'refresh', false);
    let expired = 0;
    window.addEventListener('iclusters-session-expired', () => expired++);
    const stop = s.startSessionActivity();
    sessionStorage.setItem('iclusters_last_activity', String(Date.now() - 31 * 60000));
    window.dispatchEvent(new Event('focus'));
    assert.equal(s.getAccessToken(), '');
    assert.equal(expired, 1);
    s.setTokens('saved', 'refresh', false);
    sessionStorage.setItem('iclusters_last_activity', String(Date.now() - 6 * 60000));
    s.setIdleMinutes(5);
    assert.equal(s.getAccessToken(), '');
    s.setTokens('saved', 'refresh', false);
    sessionStorage.removeItem('iclusters_access_token');
    window.dispatchEvent(new window.StorageEvent('storage', { key: 'iclusters_access_token' }));
    assert.equal(expired, 3);
    stop();
  } finally {
    s.close();
  }
});

test('remembered sessions have a fixed ten-day deadline that refresh and activity cannot extend', async () => {
  const s = await fixture(),
    originalNow = Date.now;
  let now = 1800000000000;
  Date.now = () => now;
  try {
    s.setTokens('saved', 'refresh', true);
    const deadline = Number(localStorage.getItem('iclusters_remember_until'));
    assert.equal(deadline, now + 10 * 86400000);
    s.setIdleMinutes(5);
    now += 9 * 86400000;
    s.touchSession();
    s.setTokens('rotated', 'new-refresh');
    assert.equal(s.getAccessToken(), 'rotated');
    assert.equal(Number(localStorage.getItem('iclusters_remember_until')), deadline);
    now = deadline;
    assert.equal(s.getAccessToken(), '');
    assert.equal(s.getRefreshToken(), '');
    assert.match(sessionStorage.getItem('iclusters_session_message'), /10-day/);
    s.setTokens('new-login', 'new-refresh', true);
    assert.equal(Number(localStorage.getItem('iclusters_remember_until')), now + 10 * 86400000);
    assert.equal(s.getAccessToken(), 'new-login');
  } finally {
    Date.now = originalNow;
    s.close();
  }
});
test('remembered deadline survives reloads and a waking tab signs out when it has elapsed', async () => {
  const s = await fixture();
  try {
    s.setTokens('saved', 'refresh', true, Date.now() + 1000);
    localStorage.setItem('iclusters_remember_until', String(Date.now() - 1));
    let expired = 0;
    window.addEventListener('iclusters-session-expired', () => expired++);
    const stop = s.startSessionActivity();
    assert.equal(s.getAccessToken(), '');
    assert.equal(expired, 1);
    stop();
  } finally {
    s.close();
  }
});

test('browser cookie sessions remove legacy refresh credentials from JavaScript storage', async () => {
  const s = await fixture();
  try {
    s.setTokens('old', 'old-private-refresh', true);
    s.setTokens('new', undefined, undefined, undefined, true);
    assert.equal(s.getRefreshToken(), '');
    assert.equal(s.usesCookieSession(), true);
    assert.equal(localStorage.getItem('iclusters_refresh_token'), null);
    assert.equal(s.getAccessToken(), 'new');
    s.clearTokens();
    assert.equal(s.usesCookieSession(), false);
  } finally {
    s.close();
  }
});
test('brand migration preserves old session deadlines and preferences without replacing new values', async () => {
  const s = await fixture();
  try {
    localStorage.setItem('homecloud_idle_minutes', '15');
    localStorage.setItem('homecloud_docker_host', 'paired');
    localStorage.setItem('iclusters_docker_host', 'newer');
    sessionStorage.setItem('homecloud_access_token', 'existing');
    sessionStorage.setItem('homecloud_last_activity', '123');
    s.migrateBrandStorage([localStorage, sessionStorage]);
    assert.equal(localStorage.getItem('iclusters_idle_minutes'), '15');
    assert.equal(localStorage.getItem('iclusters_docker_host'), 'newer');
    assert.equal(sessionStorage.getItem('iclusters_access_token'), 'existing');
    assert.equal(sessionStorage.getItem('iclusters_last_activity'), '123');
    assert.equal(sessionStorage.getItem('homecloud_access_token'), null);
    s.migrateBrandStorage([localStorage, sessionStorage]);
    assert.equal(localStorage.getItem('iclusters_docker_host'), 'newer');
  } finally {
    s.close();
  }
});
