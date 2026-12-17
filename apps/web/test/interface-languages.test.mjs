import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';
import { localizeSource } from '../scripts/i18n-source.mjs';
const web = fileURLToPath(new URL('../', import.meta.url));
async function fixture(failFrench = false, extra = '') {
  const dir = fs.mkdtempSync(path.join(web, 'node_modules', 'locale-test-'));
  const source = `import {useState} from 'react';import {MemoryRouter,Link} from 'react-router-dom';import LanguageSelector from './components/LanguageSelector';import {RawValue,Translated} from './i18n/render';import NodeAvailability from './components/NodeAvailability';import {SelectionBody,InspectableRow,TableAction} from './components/TableActions';import {Modal} from './components/UI';export * from './i18n/locale';
 export function Fixture(){const [open,setOpen]=useState(false),r={name:'Storage',path:'/data/Settings'},items=[{name:'Network'}];return <MemoryRouter><div className="login-logo"><strong><span>i-</span>Clusters</strong></div><h1>Overview</h1><LanguageSelector compact/><LanguageSelector/><Link to='/'>View All</Link><label>Password<input aria-label='Password' defaultValue='keep my draft'/></label><input type='checkbox' defaultChecked/><select defaultValue='Running'><option>Running</option><option>Stopped</option></select><p>Page {2} of {5}</p><p>{'3 Running'}</p><p>{r.path}</p>{items.map(item=><p key={item.name}>{item.name}</p>)}<textarea placeholder='Password' defaultValue='draft text'/><pre>Delete Settings</pre><table><SelectionBody><InspectableRow onInspect={()=>setOpen(true)}><td><button title={r.name}>{r.name}</button></td>{true&&<RawValue value={<><td><TableAction label='View Details' onClick={()=>setOpen(true)}>View</TableAction></td></>}/>} </InspectableRow></SelectionBody></table><Modal open={open} onClose={()=>setOpen(false)} title='Details'><label>Password<input defaultValue='modal draft'/></label></Modal>${extra}</MemoryRouter>}
 `;
  const result = await build({
    stdin: {
      contents: localizeSource(source, path.join(web, 'src', 'LocaleFixture.tsx')).code,
      resolveDir: path.join(web, 'src'),
      loader: 'tsx',
    },
    tsconfig: path.join(web, 'tsconfig.json'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    packages: 'external',
    jsx: 'automatic',
    jsxImportSource: '@iclusters/i18n',
    write: false,
    plugins: [
      {
        name: 'locale-source',
        setup(b) {
          b.onLoad({ filter: /\/src\/.*\.tsx?$/ }, args => {
            const contents = fs.readFileSync(args.path, 'utf8'),
              transformed = localizeSource(contents, args.path);
            return transformed
              ? { contents: transformed.code, loader: args.path.endsWith('.tsx') ? 'tsx' : 'ts' }
              : undefined;
          });
          if (failFrench)
            b.onLoad({ filter: /\/i18n\/packs\/fr\.json$/ }, () => ({
              contents: "throw Error('Missing language chunk');export default {};",
              loader: 'js',
            }));
        },
      },
    ],
  });
  const file = path.join(dir, 'fixture.mjs');
  fs.writeFileSync(file, result.outputFiles[0].text);
  const module = await import(pathToFileURL(file)),
    dom = new JSDOM('<div id="root"></div>', { url: 'https://languages.test' }),
    old = {};
  for (const key of ['window', 'document', 'localStorage', 'Event', 'HTMLElement', 'Node', 'CustomEvent']) {
    old[key] = globalThis[key];
    globalThis[key] = dom.window[key];
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.getElementById('root'));
  await act(async () => {
    await module.initializeLocale();
    root.render(React.createElement(module.Fixture));
  });
  return {
    module,
    dom,
    choose: async locale => {
      await act(async () => module.setLocale(locale));
    },
    click: async el => {
      assert.ok(el);
      await act(async () => {
        el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        await new Promise(r => setTimeout(r, 0));
      });
    },
    close: async () => {
      await act(async () => root.unmount());
      dom.window.close();
      for (const [key, value] of Object.entries(old)) {
        if (value === undefined) delete globalThis[key];
        else globalThis[key] = value;
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
test('five complete bundled language packs and five language choices preserve every substitution', () => {
  execFileSync(process.execPath, [path.join(web, 'scripts/check-language-packs.mjs')], { stdio: 'pipe' });
});
test('switching languages translates live controls, links and dialogs while retaining drafts and resource identities', async () => {
  const page = await fixture();
  try {
    const input = document.querySelector('input'),
      checkbox = document.querySelector('[type=checkbox]');
    input.value = 'unsaved edit';
    await page.choose('fr-FR');
    assert.equal(document.querySelector('h1').textContent, 'Vue d’ensemble');
    assert.equal(document.querySelector('.login-logo').textContent, 'i-Clusters');
    assert.equal(document.querySelector('#interface-language').textContent, 'Français');
    assert.equal(document.querySelector('a').textContent, 'Tout afficher');
    assert.equal(localStorage.getItem('iclusters_language'), 'fr-FR');
    assert.equal(document.querySelector('input'), input);
    assert.equal(input.value, 'unsaved edit');
    assert.equal(document.querySelector('textarea').placeholder, page.module.translate('Password'));
    assert.equal(document.querySelector('textarea').value, 'draft text');
    assert.equal(checkbox.checked, true);
    assert.equal(document.querySelector('select').value, 'Running');
    assert.equal(document.querySelector('option').textContent, 'En cours d’exécution');
    assert.equal(document.querySelector('.row-content-name').textContent, 'Storage');
    assert.equal(document.querySelector('.row-content-name').title, 'Storage');
    assert.ok(document.body.textContent.includes('/data/Settings'));
    assert.ok([...document.querySelectorAll('p')].some(p => p.textContent === 'Network'));
    assert.equal(document.querySelector('pre').textContent, 'Delete Settings');
    await page.click(document.querySelector('.row-content-name'));
    assert.equal(document.querySelector('[role=dialog]'), null);
    assert.equal(document.querySelector('tr').getAttribute('aria-selected'), 'true');
    await page.click(document.querySelector('.table-action'));
    assert.equal(document.querySelector('[role=dialog] h3').textContent, 'Détails');
    const modalInput = document.querySelector('[role=dialog] input');
    modalInput.value = 'still editing';
    await page.choose('de-DE');
    assert.equal(document.querySelector('h1').textContent, 'Übersicht');
    assert.equal(document.documentElement.dir, 'ltr');
    assert.equal(document.querySelector('#interface-language').textContent, 'Deutsch');
    assert.equal(document.querySelector('input'), input);
    assert.equal(input.value, 'unsaved edit');
    assert.equal(document.querySelector('[role=dialog] input'), modalInput);
    assert.equal(modalInput.value, 'still editing');
    assert.equal(document.querySelector('select').value, 'Running');
    assert.equal(document.querySelector('.row-content-name').textContent, 'Storage');
  } finally {
    await page.close();
  }
});
test('log viewers translate fixed placeholder messages but keep commands and Dockerfile text verbatim', async () => {
  const page = await fixture(
    false,
    `<pre className="task-log"><Translated text="Select a task to load its log."/></pre><pre className="node-command">systemctl status iclusters-node-agent --no-pager</pre><textarea name="dockerfile" translate="no" placeholder="FROM nginx:alpine"/>`,
  );
  try {
    const doc = page.dom.window.document;
    await page.choose('fr-FR');
    assert.equal(doc.querySelector('.task-log').textContent, 'Sélectionnez une tâche pour charger son journal.');
    assert.equal(doc.querySelector('.node-command').textContent, 'systemctl status iclusters-node-agent --no-pager');
    assert.equal(doc.querySelector('textarea[name=dockerfile]').getAttribute('placeholder'), 'FROM nginx:alpine');
    await page.choose('en-GB');
    assert.equal(doc.querySelector('.task-log').textContent, 'Select a task to load its log.');
  } finally {
    await page.close();
  }
});
test('multi-line JSX messages use the same catalogue key as the runtime', async () => {
  const page = await fixture(
    false,
    `<div className="availability"><NodeAvailability data={{nodes:[{name:'pve1',status:'online'},{name:'pve2',status:'offline'}]}}/></div>`,
  );
  try {
    const box = page.dom.window.document.querySelector('.availability');
    await page.choose('fr-FR');
    assert.match(box.textContent, /^Affichage des rapports disponibles à partir de 1\/2 nœuds en ligne\./);
    assert.match(box.textContent, /Les lectures réussies restent visibles\.$/);
  } finally {
    await page.close();
  }
});
test('latest requested language wins and storage synchronization preserves authentication', async () => {
  const page = await fixture();
  try {
    localStorage.setItem('iclusters_access_token', 'unchanged');
    await act(async () => Promise.all([page.module.setLocale('es-ES'), page.module.setLocale('de-DE')]));
    assert.equal(page.module.getLocale(), 'de-DE');
    assert.equal(page.module.translate('Delete'), 'Löschen');
    assert.equal(page.module.translate('constructor'), 'constructor');
    await assert.rejects(page.module.setLocale('invalid'));
    assert.equal(page.module.getLocale(), 'de-DE');
    assert.equal(localStorage.getItem('iclusters_access_token'), 'unchanged');
    localStorage.setItem('iclusters_language', 'fr-FR');
    await act(async () => {
      window.dispatchEvent(new page.dom.window.StorageEvent('storage', { key: 'iclusters_language' }));
      await new Promise(r => setTimeout(r, 5));
    });
    assert.equal(page.module.getLocale(), 'fr-FR');
    assert.notEqual(page.module.translate('3 Running'), '3 Running');
    localStorage.setItem('iclusters_language', 'ar-SA');
    document.documentElement.dir = 'rtl';
    await act(async () => page.module.initializeLocale());
    assert.equal(page.module.getLocale(), 'en-GB');
    assert.equal(document.documentElement.dir, 'ltr');
    assert.equal(localStorage.getItem('iclusters_language'), 'en-GB');
    assert.ok(!page.module.languages.some(language => language.id === 'ar-SA'));
    await assert.rejects(page.module.setLocale('ar-SA'));
    const prototype = Object.getPrototypeOf(localStorage),
      write = prototype.setItem;
    try {
      prototype.setItem = () => {
        throw Error('Blocked');
      };
      await page.choose('de-DE');
      assert.equal(page.module.getLocale(), 'de-DE');
    } finally {
      prototype.setItem = write;
    }
  } finally {
    await page.close();
  }
});
test('a failed pack load preserves the current language, preferences and form state', async () => {
  const page = await fixture(true);
  try {
    const input = document.querySelector('input');
    input.value = 'draft';
    await page.click(document.querySelector('#interface-language'));
    await page.click(document.querySelector('[data-locale="fr-FR"]'));
    assert.match(document.querySelector('[role=alert]').textContent, /could not be loaded/);
    assert.equal(page.module.getLocale(), 'en-GB');
    assert.equal(document.documentElement.dir, 'ltr');
    assert.equal(localStorage.getItem('iclusters_language'), 'en-GB');
    assert.equal(input.value, 'draft');
    assert.equal(document.querySelector('input'), input);
  } finally {
    await page.close();
  }
});
test('catalogue checks work in the standalone web Docker context and reject new untranslated UI copy', () => {
  const dir = fs.mkdtempSync(path.join(web, 'node_modules', 'standalone-locale-'));
  try {
    fs.cpSync(path.join(web, 'src/i18n'), path.join(dir, 'src/i18n'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'public'));
    for (const item of ['sw.js', 'connection-check.html', 'connection-check.js'])
      fs.copyFileSync(path.join(web, 'public', item), path.join(dir, 'public', item));
    fs.mkdirSync(path.join(dir, 'scripts'));
    for (const item of ['check-language-packs.mjs', 'i18n-catalog.mjs', 'recovery-copy.mjs'])
      fs.copyFileSync(path.join(web, 'scripts', item), path.join(dir, 'scripts', item));
    fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
    fs.symlinkSync(path.join(web, 'node_modules'), path.join(dir, 'node_modules'));
    fs.writeFileSync(path.join(dir, 'src/probe.tsx'), '<p>Overview</p>');
    execFileSync(process.execPath, [path.join(dir, 'scripts/check-language-packs.mjs')], { stdio: 'pipe' });
    fs.writeFileSync(path.join(dir, 'src/probe.tsx'), '<p>Unique new untranslated interface message for coverage</p>');
    assert.throws(() =>
      execFileSync(process.execPath, [path.join(dir, 'scripts/check-language-packs.mjs')], { stdio: 'pipe' }),
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the header language code switches the live interface and stays synchronized with Settings and saved preferences', async () => {
  const page = await fixture();
  try {
    const input = document.querySelector('input');
    input.value = 'unfinished edit';
    const trigger = document.querySelector('#header-language');
    await page.click(trigger);
    assert.equal(document.activeElement.dataset.locale, 'en-GB');
    await act(async () =>
      document.activeElement.dispatchEvent(new page.dom.window.KeyboardEvent('keydown', { key: 'End', bubbles: true })),
    );
    assert.equal(document.activeElement.dataset.locale, 'pt-PT');
    await act(async () =>
      document.activeElement.dispatchEvent(
        new page.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      ),
    );
    assert.ok(document.activeElement === trigger, 'Language button regains focus');
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
    localStorage.setItem('iclusters_language', 'en-US');
    await act(async () => page.module.initializeLocale());
    assert.equal(localStorage.getItem('iclusters_language'), 'en-GB');
    assert.equal(trigger.title, 'English');
    const choices = [
      ['fr-FR', 'FR', 'Français', 'Vue d’ensemble'],
      ['es-ES', 'ES', 'Español', 'Resumen'],
      ['de-DE', 'DE', 'Deutsch', 'Übersicht'],
      ['pt-PT', 'PT', 'Português', 'Visão geral'],
      ['en-GB', 'EN', 'English', 'Overview'],
    ];
    for (const [id, code, name, heading] of choices) {
      await page.click(trigger);
      const options = [...document.querySelectorAll('#header-language-options [role=option]')];
      assert.deepEqual(options.map(option => option.textContent).sort(), choices.map(choice => choice[2]).sort());
      assert.equal(document.querySelector('.language-picker img'), null);
      await page.click(document.querySelector(`#header-language-options [data-locale="${id}"]`));
      assert.equal(document.querySelector('h1').textContent, heading);
      assert.equal(document.documentElement.lang, id);
      assert.equal(localStorage.getItem('iclusters_language'), id);
      assert.equal(trigger.textContent, code);
      assert.equal(trigger.title, name);
      assert.equal(trigger.getAttribute('aria-description'), name);
      assert.equal(document.querySelector('#interface-language').textContent, name);
      assert.equal(trigger.getAttribute('aria-expanded'), 'false');
      assert.ok(document.activeElement === trigger, 'Language button regains focus');
      assert.ok(document.querySelector('input') === input, 'Draft input is retained');
      assert.equal(input.value, 'unfinished edit');
    }
    await page.click(document.querySelector('#interface-language'));
    await page.click(document.querySelector('#interface-language-options [data-locale="de-DE"]'));
    assert.equal(trigger.textContent, 'DE');
  } finally {
    await page.close();
  }
});
test('a header language load failure keeps the current code and allows recovery', async () => {
  const page = await fixture(true);
  try {
    await page.click(document.querySelector('#header-language'));
    await page.click(document.querySelector('#header-language-options [data-locale="fr-FR"]'));
    assert.match(document.querySelector('.header-language-picker [role=alert]').textContent, /could not be loaded/);
    assert.equal(document.querySelector('#header-language').textContent, 'EN');
    assert.equal(localStorage.getItem('iclusters_language'), 'en-GB');
    await page.click(document.querySelector('#header-language-options [data-locale="de-DE"]'));
    assert.equal(document.querySelector('h1').textContent, 'Übersicht');
    assert.equal(document.querySelector('.header-language-picker [role=alert]'), null);
  } finally {
    await page.close();
  }
});
