import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';
const rootPath = fileURLToPath(new URL('../', import.meta.url));
async function component(file) {
  const directory = fs.mkdtempSync(path.join(rootPath, 'node_modules', 'audit-ui-'));
  const result = await build({
    entryPoints: [path.join(rootPath, 'src', file)],
    bundle: true,
    format: 'esm',
    platform: 'node',
    packages: 'external',
    loader: { '.css': 'empty' },
    jsx: 'automatic',
    write: false,
    plugins: [
      {
        name: 'fixture-api',
        setup(b) {
          b.onResolve({ filter: /^@xterm\// }, () => ({ path: 'terminal', namespace: 'terminal' }));
          b.onLoad({ filter: /.*/, namespace: 'terminal' }, () => ({
            contents: `export class Terminal {cols=100;rows=28;loadAddon(){}open(){}onData(fn){globalThis.__terminalInput=fn;return {dispose(){}}}write(){}dispose(){}focus(){}getSelection(){return 'selected'}clear(){}paste(text){globalThis.__terminalInput(text)}}export class FitAddon{fit(){}}`,
          }));
          b.onResolve({ filter: /\/api$/ }, () => ({ path: 'fixture-api', namespace: 'fixture' }));
          b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            contents: `export const getAccessToken=()=> 'test-access';export const setTokens=(...args)=>{globalThis.__brandTokens=args};export const clearTokens=()=>{};export const api=(...a)=>globalThis.__auditApi(...a);export const confirmedApi=(...a)=>globalThis.__auditConfirmed(...a);export function setDockerHost(id){localStorage.setItem('iclusters_docker_host',id);window.dispatchEvent(new Event('iclusters-connection'));}`,
          }));
        },
      },
    ],
  });
  const modulePath = path.join(directory, 'component.mjs');
  fs.writeFileSync(modulePath, result.outputFiles[0].text);
  const module = await import(pathToFileURL(modulePath));
  return { module, cleanup: () => fs.rmSync(directory, { recursive: true, force: true }) };
}
async function mounted(file, props, api, mobile = true, strict = false, url = 'https://iclusters.test') {
  const dom = new JSDOM('<div id="root"></div>', { url });
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
  const originals = {};
  for (const k of [
    'window',
    'document',
    'localStorage',
    'sessionStorage',
    'Event',
    'CustomEvent',
    'HTMLElement',
    'FormData',
    'ResizeObserver',
    'requestAnimationFrame',
  ]) {
    originals[k] = globalThis[k];
    globalThis[k] = dom.window[k];
  }
  dom.window.matchMedia = () => ({ matches: mobile, addEventListener() {}, removeEventListener() {} });
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  globalThis.requestAnimationFrame = fn => {
    fn();
    return 1;
  };
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.__auditApi = api;
  globalThis.__auditConfirmed = api;
  dom.window.confirm = () => true;
  const built = await component(file),
    container = dom.window.document.getElementById('root'),
    root = createRoot(container);
  const Component = built.module.default;
  const render = async values => {
    await act(async () => {
      root.render(
        React.createElement(
          strict ? React.StrictMode : React.Fragment,
          null,
          React.createElement(MemoryRouter, null, React.createElement(Component, values)),
        ),
      );
      await new Promise(r => setTimeout(r, 0));
    });
  };
  await render(props);
  return {
    dom,
    container,
    render,
    click: async button => {
      assert.ok(button, 'Expected control is rendered');
      await act(async () => {
        button.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
        await new Promise(r => setTimeout(r, 0));
      });
    },
    close: async () => {
      await act(async () => root.unmount());
      await new Promise(r => setTimeout(r, 10));
      dom.window.close();
      built.cleanup();
      for (const k of Object.keys(originals)) {
        if (originals[k] === undefined) delete globalThis[k];
        else globalThis[k] = originals[k];
      }
      if (navigatorDescriptor) Object.defineProperty(globalThis, 'navigator', navigatorDescriptor);
      else delete globalThis.navigator;
      delete globalThis.__auditApi;
      delete globalThis.__auditConfirmed;
    },
  };
}

const change = async (page, selector, value) => {
  const input = page.container.querySelector(selector);
  await act(async () => {
    input[Object.keys(input).find(k => k.startsWith('__reactProps'))].onChange({ target: { value } });
  });
};
test('i-Clusters sign in retains password visibility, remembered sessions and safe support links', async () => {
  let request;
  const page = await mounted(
    'pages/Login.tsx',
    {
      onLogin() {
        request.loggedIn = true;
      },
    },
    async (p, init) => {
      if (p === '/auth/setup') return { registrationOpen: false };
      request = { body: JSON.parse(init.body) };
      return { accessToken: 'access', refreshToken: 'refresh' };
    },
  );
  try {
    assert.equal(page.container.querySelector('.login-remember span').textContent, 'Remember this device');
    assert.equal(page.container.querySelector('.spin'), null);
    assert.match(page.container.textContent, /i-Clusters/);
    assert.ok(!page.container.textContent.includes('Automatic sign-out after inactivity'));
    assert.ok(!page.container.textContent.includes('Additional accounts'));
    assert.equal(page.container.querySelector('.login-support'), null);
    assert.equal(page.container.querySelector('input[type=email]'), null);
    assert.match(page.container.querySelector('.login-logo img').getAttribute('src'), /^data:image\/png;base64,/);
    const links = [...page.container.querySelectorAll('.brand-links a')];
    assert.deepEqual(
      links.map(link => [link.textContent, link.href]),
      [
        ['i-Clusters', 'https://www.i-clusters.com/'],
        ['GitHub', 'https://github.com/theadekola/i-clusters'],
        ['Documentation', 'https://www.i-clusters.com/docs.html#manual-docs-browser-sessions-md'],
        ['Contact Us', 'https://www.i-clusters.com/support.html'],
        ['Support', 'https://www.i-clusters.com/donate.html'],
      ],
    );
    assert.equal(links.length, 5);
    for (const link of links) {
      assert.equal(link.target, '_blank');
      assert.ok(link.relList.contains('noopener'));
      assert.ok(link.relList.contains('noreferrer'));
    }
    await change(page, 'input[autocomplete=username]', 'owner');
    await change(page, '#login-password', 'secret');
    await page.click(page.container.querySelector('[aria-label="Show password"]'));
    assert.equal(page.container.querySelector('#login-password').type, 'text');
    await page.click(page.container.querySelector('input[type=checkbox]'));
    await act(async () =>
      page.container
        .querySelector('form')
        .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true })),
    );
    assert.deepEqual(request.body, { username: 'owner', password: 'secret', remember: true });
    assert.equal(request.loggedIn, true);
    assert.deepEqual(globalThis.__brandTokens, ['access', 'refresh', true, undefined, false]);
  } finally {
    delete globalThis.__brandTokens;
    await page.close();
  }
});
const testToken = 'a'.repeat(64);
const setupUrl = 'https://iclusters.test/#owner-setup=' + testToken;
test('an unclaimed dashboard without a private link offers local recovery and no account form', async () => {
  const page = await mounted('pages/Login.tsx', {}, async path => {
    assert.equal(path, '/auth/setup');
    return { needsOwner: true };
  });
  try {
    assert.match(page.container.textContent, /sudo iclusters setup-link/);
    assert.equal(page.container.querySelector('form'), null);
  } finally {
    await page.close();
  }
});
test('unclaimed installations show browser registration, validate confirmation and return to sign-in without creating a session', async () => {
  let logged = false;
  const calls = [];
  const page = await mounted(
    'pages/Login.tsx',
    {
      onLogin() {
        logged = true;
      },
    },
    async (p, init) => {
      if (p === '/auth/setup') return { needsOwner: true, registrationOpen: true };
      calls.push({ path: p, body: JSON.parse(init.body) });
      return { user: { username: 'first_owner' } };
    },
    true,
    true,
    setupUrl,
  );
  const submit = () =>
    act(async () =>
      page.container
        .querySelector('form')
        .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true })),
    );
  try {
    delete globalThis.__brandTokens;
    assert.equal(page.dom.window.location.hash, '');
    assert.ok(
      !JSON.stringify({ ...page.dom.window.sessionStorage, ...page.dom.window.localStorage }).includes(testToken),
    );
    assert.match(page.container.textContent, /Create your owner account/);
    assert.doesNotMatch(page.container.textContent, /claim-owner|controller console/);
    assert.equal(page.container.querySelectorAll('input').length, 4);
    assert.equal(page.container.querySelector('.login-remember'), null);
    assert.equal(
      [...page.container.querySelectorAll('.brand-links a')].find(link => link.textContent === 'Documentation')?.href,
      'https://www.i-clusters.com/docs.html#first-login',
    );
    await change(page, '#registration-name', 'First Owner');
    await change(page, 'input[autocomplete=username]', 'First_Owner');
    await change(page, '#login-password', 'First-owner-password');
    await change(page, '#registration-confirm-password', 'different');
    await submit();
    assert.match(page.container.textContent, /Passwords do not match/);
    assert.equal(calls.length, 0);
    await change(page, '#registration-confirm-password', 'First-owner-password');
    await submit();
    assert.deepEqual(calls, [
      {
        path: '/auth/register',
        body: { name: 'First Owner', username: 'First_Owner', password: 'First-owner-password', setupToken: testToken },
      },
    ]);
    assert.equal(logged, false);
    assert.equal(globalThis.__brandTokens, undefined);
    assert.match(page.container.textContent, /Owner account created/);
    assert.equal(page.container.querySelector('#registration-name'), null);
    assert.equal(page.container.querySelector('#login-password').value, '');
    assert.equal(page.container.querySelector('input[autocomplete=username]').value, 'first_owner');
    assert.match(page.container.textContent, /Sign in to your account/);
  } finally {
    await page.close();
  }
});
test('registration failures remain actionable and a competing first owner switches the page to sign-in', async () => {
  let conflict = false;
  const page = await mounted(
    'pages/Login.tsx',
    { onLogin() {} },
    async p => {
      if (p === '/auth/setup') return { needsOwner: true };
      throw Object.assign(Error(conflict ? 'Registration is closed.' : 'Registration temporarily unavailable.'), {
        status: conflict ? 409 : 503,
      });
    },
    true,
    true,
    setupUrl,
  );
  const submit = () =>
    act(async () =>
      page.container
        .querySelector('form')
        .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true })),
    );
  try {
    await change(page, '#login-password', 'First-owner-password');
    await change(page, '#registration-confirm-password', 'First-owner-password');
    await submit();
    assert.match(page.container.textContent, /temporarily unavailable/);
    assert.ok(page.container.querySelector('#registration-name'));
    conflict = true;
    await submit();
    assert.match(page.container.textContent, /Registration is closed/);
    assert.equal(page.container.querySelector('#registration-name'), null);
    assert.equal(page.container.querySelector('#login-password').value, '');
  } finally {
    await page.close();
  }
});

test('MFA sign in withholds credentials until verification and retains a failed challenge', async () => {
  let logged = false;
  const calls = [];
  const page = await mounted(
    'pages/Login.tsx',
    {
      onLogin() {
        logged = true;
      },
    },
    async (p, init) => {
      if (p === '/auth/setup') return { registrationOpen: false };
      const body = JSON.parse(init.body);
      calls.push({ p, body });
      if (p === '/auth/login') return { mfaRequired: true, challengeToken: 'opaque-challenge' };
      if (body.code === 'bad') throw Error('Invalid authentication code');
      return { accessToken: 'verified', cookieSession: true };
    },
  );
  try {
    delete globalThis.__brandTokens;
    await change(page, 'input[autocomplete=username]', 'owner');
    await change(page, '#login-password', 'password');
    const submit = () =>
      act(async () =>
        page.container
          .querySelector('form')
          .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true })),
      );
    await submit();
    assert.equal(logged, false);
    assert.equal(globalThis.__brandTokens, undefined);
    assert.equal(page.container.querySelector('#login-password'), null);
    await change(page, 'input[autocomplete=one-time-code]', 'bad');
    await submit();
    assert.match(page.container.textContent, /Invalid authentication code/);
    assert.equal(logged, false);
    await change(page, 'input[autocomplete=one-time-code]', '123456');
    await submit();
    assert.equal(logged, true);
    assert.deepEqual(calls.at(-1), { p: '/auth/mfa', body: { challengeToken: 'opaque-challenge', code: '123456' } });
    assert.equal(globalThis.__brandTokens[4], true);
  } finally {
    delete globalThis.__brandTokens;
    await page.close();
  }
});

test('account MFA setup is optional, verifies before enabling and keeps recovery codes visible', async () => {
  const calls = [];
  const page = await mounted('components/AccountSecurity.tsx', {}, async (p, init) => {
    if (p === '/account/security') return { mfaEnabled: false, recoveryCodesRemaining: 0 };
    if (p === '/account/sessions') return { sessions: [] };
    calls.push({ p, body: JSON.parse(init.body) });
    if (p === '/account/mfa/setup') return { secret: 'AUTHENTICATORKEY' };
    if (p === '/account/mfa/enable')
      return { accessToken: 'renewed', cookieSession: true, recoveryCodes: ['ONE-TIME-CODE'], message: 'MFA enabled' };
    throw Error('Unexpected ' + p);
  });
  try {
    assert.match(page.container.textContent, /MFA disabled/);
    assert.equal(calls.length, 0);
    assert.equal(page.container.querySelector('input[autocomplete=current-password]'), null);
    await page.click(page.container.querySelector('[role=switch][aria-label="Two-factor authentication (2FA)"]'));
    for (const b of page.container.querySelectorAll('button')) assert.equal(b.type, 'button');
    await change(page, 'input[autocomplete=current-password]', 'password');
    await page.click([...page.container.querySelectorAll('button')].find(b => b.textContent === 'Enable MFA'));
    assert.match(page.container.textContent, /AUTHENTICATORKEY/);
    assert.equal(calls.length, 1);
    await change(page, 'input[autocomplete=one-time-code]', '123456');
    await page.click([...page.container.querySelectorAll('button')].find(b => b.textContent === 'Verify & Enable MFA'));
    assert.match(page.container.textContent, /ONE-TIME-CODE/);
    assert.equal(globalThis.__brandTokens[4], true);
    assert.equal(page.container.querySelector('input[autocomplete=current-password]'), null);
    assert.equal(calls[1].p, '/account/mfa/enable');
  } finally {
    delete globalThis.__brandTokens;
    await page.close();
  }
});

test('console recovery gates password fields on the one-use ticket and returns to sign-in', async () => {
  const calls = [];
  const page = await mounted(
    'pages/Login.tsx',
    {
      onLogin() {
        assert.fail();
      },
    },
    async (path, init) => {
      if (path === '/auth/setup') return { needsOwner: false };
      calls.push([path, JSON.parse(init.body)]);
      return path.endsWith('/verify') ? { ticket: 'single-use' } : { ok: true };
    },
  );
  const submit = () =>
    act(async () => {
      page.container
        .querySelector('.recovery-form')
        .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
    });
  try {
    await change(page, 'input[autocomplete=username]', 'owner');
    await page.click(page.container.querySelector('.login-options button'));
    assert.equal(page.container.querySelector('.login-dark .recovery-form code').textContent, 'iclusters recovery-pin');
    assert.match(page.container.textContent, /as root/);
    assert.equal(
      page.container.querySelector('.login-page').style.getPropertyValue('--app-theme-background'),
      '#f3f6fb',
    );
    assert.equal(page.container.querySelector('.login-page').style.getPropertyValue('--app-theme-surface'), '#09243a');
    assert.equal(page.container.querySelector('[autocomplete=new-password]'), null);
    await change(page, '[autocomplete=one-time-code]', 'ab12cd');
    await submit();
    assert.deepEqual(calls[0], ['/auth/recovery/verify', { username: 'owner', pin: 'AB12CD' }]);
    assert.match(page.container.textContent, /PIN verified/);
    await change(page, '.recovery-form label:first-of-type input', 'example-password');
    await submit();
    assert.equal(calls.length, 1);
    await change(page, '.recovery-form label:last-of-type input', 'example-password');
    await submit();
    assert.deepEqual(calls[1], [
      '/auth/recovery/reset',
      { username: 'owner', ticket: 'single-use', newPassword: 'example-password' },
    ]);
    assert.equal(page.container.querySelector('[role=dialog]'), null);
    assert.match(page.container.textContent, /Password changed/);
  } finally {
    await page.close();
  }
});
test('sign-in shows a locked countdown instead of a raw 429', async () => {
  const page = await mounted(
    'pages/Login.tsx',
    {
      onLogin() {
        assert.fail();
      },
    },
    async path => {
      if (path === '/auth/setup') return { needsOwner: false };
      throw Object.assign(Error('Request failed: 429'), { status: 429, body: { retryAfter: 300 } });
    },
  );
  try {
    await act(async () => {
      page.container
        .querySelector('form')
        .dispatchEvent(new page.dom.window.Event('submit', { bubbles: true, cancelable: true }));
    });
    assert.match(page.container.querySelector('[role=timer]').textContent, /5:00|4:59/);
    assert.doesNotMatch(page.container.textContent, /429/);
    assert.equal(page.container.querySelector('[aria-label="Close dialog"]').disabled, true);
  } finally {
    await page.close();
  }
});
