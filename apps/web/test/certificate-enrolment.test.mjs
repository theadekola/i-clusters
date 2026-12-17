import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webcrypto, createHash } from 'node:crypto';
import { JSDOM } from 'jsdom';
const source = readFileSync(new URL('../public/certificate-trust/setup.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../public/certificate-trust/index.html', import.meta.url), 'utf8');
const fixture = Buffer.from([48, 3, 2, 1, 1]);
const pem = '-----BEGIN CERTIFICATE-----\n' + fixture.toString('base64') + '\n-----END CERTIFICATE-----\n';
const digest = createHash('sha256').update(fixture).digest('hex').toUpperCase();
const make = (body, origin = 'https://customer.internal:8443', responseUrl = origin + '/local-ca.crt') => {
  const dom = new JSDOM(html, { url: origin, runScripts: 'outside-only' });
  Object.defineProperty(dom.window, 'crypto', { value: webcrypto });
  dom.window.AbortSignal = AbortSignal;
  const calls = [];
  dom.window.fetch = async (url, options) => {
    calls.push({ url, options });
    return { ok: true, url: responseUrl, text: async () => body };
  };
  dom.window.eval(source);
  return {
    dom,
    calls,
    el: id => dom.window.document.getElementById(id),
    async check() {
      const control = dom.window.document.getElementById('check');
      control.click();
      for (let i = 0; control.disabled && i < 100; i++) await new Promise(r => setTimeout(r, 5));
      assert.equal(control.disabled, false);
    },
  };
};
test('root download is enabled only for the independently matching fingerprint on the actual controller', async () => {
  const f = make(pem);
  try {
    assert.equal(f.el('origin').textContent, 'https://customer.internal:8443');
    assert.equal(f.el('download').disabled, true);
    await f.check();
    assert.equal(f.calls[0].url, '/local-ca.crt');
    assert.equal(f.calls[0].options.redirect, 'error');
    assert.equal(f.calls[0].options.credentials, 'omit');
    assert.equal(f.el('fingerprint').textContent, digest.match(/../g).join(':'));
    for (const [value, disabled] of [
      ['0'.repeat(64), true],
      [digest.match(/../g).join(':').toLowerCase(), false],
      ['', true],
    ]) {
      f.el('expected').value = value;
      f.el('expected').dispatchEvent(new f.dom.window.Event('input'));
      assert.equal(f.el('download').disabled, disabled);
    }
  } finally {
    f.dom.window.close();
  }
});
test('root download fails closed on private-key data, multiple certificates, HTML and cross-origin responses', async () => {
  for (const [body, url] of [
    [pem + '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----', undefined],
    [pem + pem, undefined],
    ['<html>fallback</html>', undefined],
    [pem, 'https://other.internal/local-ca.crt'],
  ]) {
    const f = make(body, undefined, url);
    try {
      await f.check();
      f.el('expected').value = digest;
      f.el('expected').dispatchEvent(new f.dom.window.Event('input'));
      assert.equal(f.el('download').disabled, true);
      assert.equal(f.el('fingerprint').textContent, 'Not checked');
    } finally {
      f.dom.window.close();
    }
  }
});
test('HTTP cannot fetch or enable private root downloads', async () => {
  const f = make(pem, 'http://customer.internal');
  try {
    await f.check();
    assert.equal(f.calls.length, 0);
    assert.equal(f.el('download').disabled, true);
  } finally {
    f.dom.window.close();
  }
});
