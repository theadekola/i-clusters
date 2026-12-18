import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'iclusters-appearance-'));
const output = path.join(directory, 'appearance.mjs');
await build({
  entryPoints: [new URL('../src/appearance.ts', import.meta.url).pathname],
  outfile: output,
  bundle: true,
  format: 'esm',
  platform: 'node',
});
const appearance = await import(pathToFileURL(output));
test.after(() => fs.rmSync(directory, { recursive: true, force: true }));
test('appearance loading validates legacy preferences and rejects unsafe or malformed stored values', () => {
  const dom = new JSDOM('', { url: 'https://iclusters.test' });
  globalThis.localStorage = dom.window.localStorage;
  try {
    localStorage.setItem(
      'iclusters_appearance',
      JSON.stringify({ accent: '#2563eb', density: 'compact', animations: false }),
    );
    assert.equal(appearance.loadAppearance().borderRadius, 12);
    assert.equal(appearance.loadAppearance().density, 'compact');
    for (const value of [
      'null',
      '[]',
      'bad',
      JSON.stringify({ accent: ['#123456'] }),
      JSON.stringify({
        accent: 'url(https://evil.test)',
        fontFamily: 'evil',
        borderRadius: 999,
        accentIntensity: -50,
        density: 'evil',
      }),
    ]) {
      localStorage.setItem('iclusters_appearance', value);
      const current = appearance.loadAppearance();
      assert.equal(current.accent, appearance.appearanceDefaults.accent);
      assert.ok(['compact', 'comfortable', 'spacious'].includes(current.density));
      assert.ok(current.borderRadius >= 0 && current.borderRadius <= 24);
      assert.ok(current.accentIntensity >= 25 && current.accentIntensity <= 100);
      assert.equal(current.fontFamily, 'system');
    }
  } finally {
    delete globalThis.localStorage;
    dom.window.close();
  }
});
test('saved appearance applies bounded CSS variables, motion and navigation attributes', () => {
  const dom = new JSDOM('', { url: 'https://iclusters.test' });
  for (const k of ['window', 'document', 'localStorage', 'Event']) globalThis[k] = dom.window[k];
  try {
    appearance.saveAppearance({
      ...appearance.appearanceDefaults,
      accent: '#ffffff',
      accentIntensity: 25,
      accentStyle: 'gradient',
      borderRadius: 24,
      fontFamily: 'monospace',
      density: 'spacious',
      reduceMotion: true,
      background: 'solid',
      sectionLabels: false,
      smoothTransitions: false,
    });
    assert.equal(document.documentElement.dataset.density, 'spacious');
    assert.equal(document.documentElement.dataset.animations, 'off');
    assert.equal(document.documentElement.dataset.transitions, 'off');
    assert.equal(document.documentElement.dataset.background, 'solid');
    assert.equal(document.documentElement.dataset.sectionLabels, 'off');
    assert.equal(document.documentElement.style.getPropertyValue('--app-radius'), '24px');
    assert.match(document.documentElement.style.getPropertyValue('--app-font-family'), /monospace/);
    assert.equal(appearance.accentText('#ffffff'), '#07111e');
    assert.equal(appearance.accentText('#000000'), '#ffffff');
    const saved = localStorage.getItem('iclusters_appearance');
    assert.throws(() => appearance.saveAppearance({ ...appearance.appearanceDefaults, accent: 'bad' }), /RRGGBB/);
    assert.equal(localStorage.getItem('iclusters_appearance'), saved);
  } finally {
    for (const k of ['window', 'document', 'localStorage', 'Event']) delete globalThis[k];
    dom.window.close();
  }
});
test('appearance and sidebar persistence roll back together when storage fails', () => {
  const dom = new JSDOM('', { url: 'https://iclusters.test' });
  for (const k of ['window', 'document', 'localStorage', 'Event']) globalThis[k] = dom.window[k];
  const proto = Object.getPrototypeOf(localStorage),
    original = proto.setItem;
  try {
    localStorage.setItem('iclusters_sidebar', 'expanded');
    proto.setItem = function (key, value) {
      if (key === 'iclusters_appearance') throw Error('Storage full');
      return original.call(this, key, value);
    };
    assert.throws(
      () => appearance.saveAppearanceWithSidebar({ ...appearance.appearanceDefaults, accent: '#ea580c' }, 'collapsed'),
      /Storage full/,
    );
    assert.equal(localStorage.getItem('iclusters_sidebar'), 'expanded');
    assert.equal(localStorage.getItem('iclusters_appearance'), null);
    assert.equal(document.documentElement.style.getPropertyValue('--app-accent'), '');
  } finally {
    proto.setItem = original;
    for (const k of ['window', 'document', 'localStorage', 'Event']) delete globalThis[k];
    dom.window.close();
  }
});

test('theme defaults migrate safely and System follows device changes only while saved', () => {
  const dom = new JSDOM('', { url: 'https://iclusters.test' });
  for (const k of ['window', 'document', 'localStorage', 'Event']) globalThis[k] = dom.window[k];
  let dark = false,
    listener;
  window.matchMedia = () => ({
    get matches() {
      return dark;
    },
    addEventListener(type, fn) {
      listener = fn;
    },
    removeEventListener(type, fn) {
      assert.equal(listener, fn);
      listener = undefined;
    },
  });
  try {
    assert.equal(appearance.normalizeAppearance({}).theme, 'dark');
    assert.equal(appearance.normalizeAppearance({ theme: 'bad' }).theme, 'dark');
    appearance.saveAppearance({ ...appearance.appearanceDefaults, theme: 'light' });
    assert.equal(document.documentElement.dataset.theme, 'light');
    const stop = appearance.watchSystemTheme();
    dark = true;
    listener();
    assert.equal(document.documentElement.dataset.theme, 'light');
    appearance.saveAppearance({ ...appearance.appearanceDefaults, theme: 'system' });
    assert.equal(document.documentElement.dataset.theme, 'dark');
    dark = false;
    listener();
    assert.equal(document.documentElement.dataset.theme, 'light');
    assert.equal(document.documentElement.style.colorScheme, 'light');
    appearance.saveAppearance({ ...appearance.appearanceDefaults, theme: 'dark' });
    listener();
    assert.equal(document.documentElement.dataset.theme, 'dark');
    stop();
    assert.equal(listener, undefined);
  } finally {
    for (const k of ['window', 'document', 'localStorage', 'Event']) delete globalThis[k];
    dom.window.close();
  }
});

test('complete theme presets persist and apply backgrounds while preserving light mode', () => {
  const dom = new JSDOM('', { url: 'https://iclusters.test' });
  for (const k of ['window', 'document', 'localStorage', 'Event']) globalThis[k] = dom.window[k];
  try {
    for (const preset of appearance.themePresets) {
      appearance.saveAppearance({
        ...appearance.appearanceDefaults,
        preset: preset.id,
        accent: preset.accent,
        theme: 'light',
      });
      assert.equal(appearance.loadAppearance().preset, preset.id);
      assert.equal(document.documentElement.dataset.preset, preset.id);
      assert.equal(document.documentElement.dataset.theme, 'light');
      assert.equal(document.documentElement.style.getPropertyValue('--app-theme-background'), preset.background);
      assert.equal(document.documentElement.style.getPropertyValue('--app-theme-surface'), preset.surface);
      assert.match(preset.base, /^#[0-9a-f]{6}$/);
      assert.equal(document.documentElement.style.getPropertyValue('--app-theme-base'), preset.base);
    }
    assert.equal(appearance.normalizeAppearance({ preset: 'url(evil)' }).preset, 'midnight-cyan');
  } finally {
    for (const k of ['window', 'document', 'localStorage', 'Event']) delete globalThis[k];
    dom.window.close();
  }
});

test('custom button fills and their gradient endpoints keep readable text at every intensity', () => {
  const luminance = hex => {
    const [r, g, b] = hex
      .slice(1)
      .match(/../g)
      .map(pair => parseInt(pair, 16) / 255)
      .map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) =>
    (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
  const accents = [
    ...appearance.themePresets.map(p => p.accent),
    '#ffffff',
    '#000000',
    '#ffff00',
    '#777777',
    '#eeeeee',
  ];
  for (const accent of accents)
    for (const intensity of [25, 50, 75, 100]) {
      const vars = appearance.appearanceVariables({
        ...appearance.appearanceDefaults,
        accent,
        accentIntensity: intensity,
      });
      for (const fill of ['--app-accent-fill', '--app-accent-gradient-end'])
        assert.ok(contrast(vars[fill], vars['--app-accent-text']) >= 4.5, accent + ' ' + intensity + ' ' + fill);
      assert.ok(contrast(vars['--app-light-accent'], '#d9d9d9') >= 4.5, accent + ' on a light highlighted surface');
    }
});

test('retired palette defaults migrate while custom accents and other presets survive', () => {
  assert.equal(appearance.normalizeAppearance({ preset: 'ocean', accent: '#2563eb' }).accent, '#075bd8');
  const migrated = appearance.normalizeAppearance({ preset: 'midnight-glass', accent: '#087d9a', theme: 'light' });
  assert.equal(migrated.preset, 'midnight-cyan');
  assert.equal(migrated.accent, '#075bd8');
  assert.equal(migrated.theme, 'light');
  assert.equal(appearance.normalizeAppearance({ preset: 'ocean', accent: '#008811' }).accent, '#008811');
  assert.equal(appearance.normalizeAppearance({ preset: 'forest' }).preset, 'forest');
});

test('solid theme colour is the default background and settings saved before 1.0.3 move to it once', () => {
  assert.equal(appearance.appearanceDefaults.background, 'solid');
  assert.equal(appearance.normalizeAppearance({}).background, 'solid');
  assert.equal(appearance.normalizeAppearance({ background: 'gradient' }).background, 'solid');
  const chosen = appearance.normalizeAppearance({ ...appearance.appearanceDefaults, background: 'gradient' });
  assert.equal(chosen.background, 'gradient');
  assert.equal(appearance.normalizeAppearance(JSON.parse(JSON.stringify(chosen))).background, 'gradient');
  const css = fs.readFileSync(new URL('../src/appearance.css', import.meta.url), 'utf8');
  assert.match(
    css,
    /:root\[data-preset\]\[data-theme="dark"\]\[data-background="solid"\] body\{background:var\(--app-theme-base/,
  );
  assert.match(
    css,
    /:root\[data-preset\]\[data-theme="light"\]\[data-background="solid"\] body\{background:var\(--theme-raised\)\}/,
  );
});

test('light mode sections have a grey edge and a soft smoke shadow while dark mode is unchanged', () => {
  const css = fs.readFileSync(new URL('../src/workspace-theme.css', import.meta.url), 'utf8');
  const light = css.match(/:root\[data-preset\]\[data-theme="light"\] \{([^}]*)\}/)[1];
  assert.match(
    light,
    /--material-elevation:0 0 0 1px rgb\(100 116 139 \/ 34%\),[^;]*0 8px 24px -6px rgb\(15 23 42 \/ 16%\);/,
  );
  assert.match(light, /--material-hover:0 0 0 1px rgb\(100 116 139 \/ 44%\)/);
  const dark = css.match(/:root\[data-preset\]\[data-theme="dark"\] \{([^}]*)\}/)[1];
  assert.match(dark, /--material-elevation:0 2px 6px rgb\(4 12 22 \/ 14%\);/);
});
