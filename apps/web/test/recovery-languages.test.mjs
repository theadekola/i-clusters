import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
const read = file => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8'),
  locales = ['en-GB', 'fr-FR', 'es-ES', 'de-DE', 'pt-PT'],
  pack = locale => JSON.parse(read('src/i18n/packs/' + locale.slice(0, 2) + '.json'));
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
test('connection diagnostics translates static and changing messages without changing addresses, commands or sessions', async () => {
  for (const locale of locales) {
    const dom = new JSDOM(read('public/connection-check.html'), {
        url: 'https://controller.test/connection-check.html',
        runScripts: 'outside-only',
      }),
      w = dom.window,
      d = w.document,
      p = pack(locale),
      command = d.querySelector('pre').textContent;
    try {
      w.localStorage.setItem('iclusters_language', locale);
      w.localStorage.setItem('iclusters_access_token', 'preserve');
      d.querySelector('#address').textContent = 'controller.test:6002';
      w.eval(read('public/recovery-languages.js'));
      d.dispatchEvent(new w.Event('DOMContentLoaded'));
      await settle();
      assert.equal(d.querySelector('h1').textContent, p['Check your i-Clusters connection']);
      assert.equal(d.documentElement.dir, 'ltr');
      assert.equal(d.querySelector('pre').textContent, command);
      assert.equal(d.querySelector('#address').textContent, 'controller.test:6002');
      assert.equal(w.localStorage.getItem('iclusters_access_token'), 'preserve');
      const key = 'The server returned HTTP {0}. Check the application or reverse proxy.';
      d.querySelector('#result').textContent = key.replace('{0}', '502');
      await settle();
      assert.equal(d.querySelector('#result').textContent, p[key].replace('{0}', '502'));
      w.localStorage.setItem('iclusters_language', 'ar-SA');
      w.dispatchEvent(new w.StorageEvent('storage', { key: 'iclusters_language' }));
      await settle();
      assert.equal(d.querySelector('h1').textContent, 'Check your i-Clusters connection');
    } finally {
      w.close();
    }
  }
});
test('offline recovery retains all five languages and the original embedded icon when every external asset is unavailable', async () => {
  const events = {};
  vm.runInNewContext(read('public/sw.js'), {
    self: { addEventListener: (name, fn) => (events[name] = fn) },
    fetch: async () => {
      throw Error('unreachable');
    },
    Response,
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
  });
  let response;
  events.fetch({
    request: { method: 'GET', mode: 'navigate', url: 'https://controller.test/' },
    respondWith: value => (response = value),
  });
  const html = await (await response).text();
  assert.doesNotMatch(html, /<script[^>]+src=|<img[^>]+src=/);
  for (const locale of locales) {
    const dom = new JSDOM(html, { url: 'https://controller.test/', runScripts: 'outside-only' }),
      w = dom.window,
      p = pack(locale);
    try {
      w.localStorage.setItem('iclusters_language', locale);
      w.eval(w.document.querySelector('script').textContent);
      w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
      await settle();
      assert.equal(
        w.document.querySelector('[role=status]').textContent,
        p['Connection interrupted. Reconnecting automatically.'],
      );
      assert.equal(w.document.documentElement.dir, 'ltr');
      assert.equal(w.document.querySelector('.brand svg').getAttribute('viewBox'), '0 0 32 34');
      assert.equal(w.document.querySelector('#retry').textContent, p['Retry connection']);
      assert.equal(
        w.document.querySelector('a[href="/connection-check.html"]').textContent,
        p['Connection diagnostics'],
      );
    } finally {
      w.close();
    }
  }
});
