import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
const root = fileURLToPath(new URL('../', import.meta.url)),
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'brand-icons-test-')),
  moduleFile = path.join(directory, 'icons.mjs');
const built = await build({
  entryPoints: [path.join(root, 'src/brand-icons.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});
fs.writeFileSync(moduleFile, built.outputFiles[0].text);
const { operatingSystemIcon, serviceIcon } = await import(pathToFileURL(moduleFile));
test.after(() => fs.rmSync(directory, { recursive: true, force: true }));
test('OS identity resolves reported IDs, distro descriptions and Proxmox Windows families', () => {
  for (const [input, expected] of [
    ['ubuntu', 'ubuntu'],
    ['Ubuntu 26.04.1 LTS', 'ubuntu'],
    ['debian', 'debian'],
    ['Debian GNU/Linux 13', 'debian'],
    ['alpine', 'alpinelinux'],
    ['Arch Linux', 'archlinux'],
    ['Fedora Linux 43', 'fedora'],
    ['Red Hat Enterprise Linux 9', 'redhat'],
    ['CentOS Stream 10', 'centos'],
    ['Rocky Linux 10', 'rockylinux'],
    ['AlmaLinux 10', 'almalinux'],
    ['openSUSE Tumbleweed', 'opensuse'],
    ['FreeBSD 14', 'freebsd'],
    ['OpenBSD 7.8', 'openbsd'],
    ['Android 16', 'android'],
    ['Darwin', 'apple'],
    ['macOS Tahoe', 'apple'],
    ['Linux Mint 22', 'linuxmint'],
    ['Kali GNU/Linux', 'kalilinux'],
    ['Raspberry Pi OS', 'raspberrypi'],
    ['NixOS 25.11', 'nixos'],
    ['Gentoo Linux', 'gentoo'],
    ['win11', 'windows'],
    ['win2k22', 'windows'],
    ['wxp', 'windows'],
    ['Windows Server 2025', 'windows'],
    ['l26', 'linux'],
  ])
    assert.equal(operatingSystemIcon(input), expected, input);
  assert.equal(operatingSystemIcon('Linux', 'Ubuntu 26.04.1 LTS', 'l26'), 'ubuntu');
  assert.equal(operatingSystemIcon('linuxmint', 'Ubuntu-based distribution'), 'linuxmint');
});
test('unknown OS values retain neutral identity rather than guessing a distro', () => {
  for (const value of [undefined, null, {}, 'Unavailable', 'other', 'constructor', '__proto__'])
    assert.equal(operatingSystemIcon(value), null);
  assert.equal(operatingSystemIcon('Linux'), 'linux');
});
test('Docker logos use known repository identities through tags, registry prefixes and digests', () => {
  for (const [image, expected] of [
    ['lscr.io/linuxserver/sonarr:latest', 'sonarr'],
    ['ghcr.io/jellyfin/jellyfin@sha256:abc', 'jellyfin'],
    ['nginx:alpine', 'nginx'],
    ['postgres:17', 'postgresql'],
    ['node:22', 'nodedotjs'],
    ['mcr.microsoft.com/mssql/server:2022-latest', 'mssql'],
    ['ghcr.io/home-assistant/home-assistant:stable', 'homeassistant'],
    ['docker.io/library/debian:13', 'debian'],
  ])
    assert.equal(serviceIcon(image), expected);
  for (const image of ['company/private-app:latest', 'sha256:abc', 'server', '', null, 'constructor'])
    assert.equal(serviceIcon(image), null);
});
test('all bundled brand SVGs have provenance, valid local paths and no active or external content', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'public/assets/brands/manifest.json'), 'utf8'));
  assert.equal(manifest.length, 61);
  assert.equal(manifest.filter(a => a.category === 'os').length, 21);
  assert.equal(new Set(manifest.map(a => a.id)).size, manifest.length);
  for (const asset of manifest) {
    assert.match(asset.file, /^\/assets\/brands\/[a-z0-9]+\.svg$/);
    assert.match(
      asset.source,
      /^https:\/\/github.com\/(simple-icons\/simple-icons|devicons\/devicon)\/blob\/[a-f0-9]{40}\//,
    );
    assert.ok(['MIT', 'CC0-1.0'].includes(asset.license));
    const source = fs.readFileSync(path.join(root, 'public', asset.file), 'utf8'),
      dom = new JSDOM(source, { contentType: 'image/svg+xml' });
    try {
      assert.equal(dom.window.document.documentElement.localName, 'svg');
      assert.ok(dom.window.document.documentElement.getAttribute('viewBox'));
      assert.equal(dom.window.document.querySelector('script,foreignObject,image'), null);
      for (const el of dom.window.document.querySelectorAll('*'))
        for (const attribute of el.attributes) {
          assert.ok(!/^on/i.test(attribute.name));
          if (/(?:^|:)href$/.test(attribute.name)) assert.ok(attribute.value.startsWith('#'));
        }
      assert.ok(!/(?:url\(["']?https?:|<!ENTITY)/i.test(source));
    } finally {
      dom.window.close();
    }
  }
  for (const name of ['NOTICE.txt', 'simple-icons-CC0.txt', 'devicon-MIT.txt'])
    assert.ok(fs.statSync(path.join(root, 'public/assets/brands', name)).size > 100);
});
test('application icon metadata points to correctly sized local PNGs', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'public/manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.name, 'i-Clusters');
  for (const size of [180, 192, 512]) {
    const bytes = fs.readFileSync(path.join(root, `public/assets/iclusters-${size}.png`));
    assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
    assert.equal(bytes.readUInt32BE(16), size);
    assert.equal(bytes.readUInt32BE(20), size);
  }
  for (const icon of manifest.icons) {
    const url = new URL(icon.src, 'https://controller.test');
    assert.equal(url.origin, 'https://controller.test');
    assert.ok(fs.existsSync(path.join(root, 'public', url.pathname)));
  }
});

test('bundled product logo is the existing PNG artwork and needs no separate image request', () => {
  const source = fs.readFileSync(path.join(root, 'src/product-logo.ts'), 'utf8'),
    encoded = source.match(/data:image\/png;base64,([A-Za-z0-9+/=]+)/)[1];
  assert.deepEqual(Buffer.from(encoded, 'base64'), fs.readFileSync(path.join(root, 'public/assets/iclusters-192.png')));
  for (const file of ['pages/Login.tsx', 'components/Layout.tsx', 'components/AboutSettings.tsx']) {
    const component = fs.readFileSync(path.join(root, 'src', file), 'utf8');
    assert.match(component, /src=\{productLogo\}/);
    assert.doesNotMatch(component, /src="\/assets\/iclusters-/);
  }
});

test('system and page icon catalogs bundle decodable PNG headers with full source coverage', () => {
  const source = fs.readFileSync(path.join(root, 'src/bundled-icon-images.ts'), 'utf8'),
    catalog = name => JSON.parse(source.split('export const ' + name + ':Record<string,string>=')[1].split(';\n')[0]),
    brands = catalog('brandIconImages'),
    pages = catalog('pageIconImages');
  assert.equal(Object.keys(brands).length, 61);
  assert.equal(Object.keys(pages).length, 11);
  for (const data of [...Object.values(brands), ...Object.values(pages)]) {
    assert.match(data, /^data:image\/png;base64,/);
    const bytes = Buffer.from(data.split(',')[1], 'base64');
    assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
    assert.equal(bytes.readUInt32BE(16), 192);
    assert.equal(bytes.readUInt32BE(20), 192);
  }
});
