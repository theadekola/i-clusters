import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AreaChart, Area, XAxis, YAxis } from 'recharts';
import { JSDOM } from 'jsdom';
import { build } from 'esbuild';
const web = fileURLToPath(new URL('../', import.meta.url));
async function runtime() {
  const dir = fs.mkdtempSync(path.join(web, 'node_modules', 'chart-locale-')),
    result = await build({
      stdin: {
        contents: "export {jsx,jsxs} from './i18n/jsx-runtime';export {jsxDEV} from './i18n/jsx-dev-runtime';",
        resolveDir: path.join(web, 'src'),
        loader: 'ts',
      },
      tsconfig: path.join(web, 'tsconfig.json'),
      bundle: true,
      format: 'esm',
      platform: 'node',
      packages: 'external',
      write: false,
    }),
    file = path.join(dir, 'runtime.mjs');
  fs.writeFileSync(file, result.outputFiles[0].text);
  return { module: await import(pathToFileURL(file)), close: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const points = [
  { time: '10:00', cpu: 5, memory: 79 },
  { time: '11:00', cpu: 8, memory: 81 },
  { time: '12:00', cpu: 3, memory: 77 },
];
for (const mode of ['production', 'development'])
  test(mode + ' JSX keeps chart axes and CPU/memory series when JSX includes formatting whitespace', async () => {
    const built = await runtime();
    try {
      const { jsx, jsxs, jsxDEV } = built.module,
        element = (type, props) =>
          mode === 'production' ? jsx(type, props) : jsxDEV(type, props, undefined, false, undefined, undefined),
        children = [
          element(XAxis, { dataKey: 'time' }),
          element(YAxis, { domain: [0, 100] }),
          element(Area, { dataKey: 'cpu', stroke: '#438eff', fill: '#438eff22', isAnimationActive: false }),
          ' ',
          element(Area, { dataKey: 'memory', stroke: '#a277ff', fill: '#a277ff18', isAnimationActive: false }),
        ],
        chart =
          mode === 'production'
            ? jsxs(AreaChart, { width: 360, height: 200, data: points, children })
            : jsxDEV(
                AreaChart,
                { width: 360, height: 200, data: points, children },
                undefined,
                true,
                undefined,
                undefined,
              ),
        dom = new JSDOM(renderToStaticMarkup(chart));
      try {
        const curves = dom.window.document.querySelectorAll('.recharts-area-curve');
        assert.equal(curves.length, 2, 'Both measured series must render, rather than an empty chart surface');
        for (const curve of curves) {
          assert.match(curve.getAttribute('d'), /^M/);
          assert.doesNotMatch(curve.getAttribute('d'), /NaN|undefined/);
        }
        assert.ok(dom.window.document.querySelector('.recharts-xAxis .recharts-cartesian-axis-tick'));
        assert.ok(dom.window.document.querySelector('.recharts-yAxis .recharts-cartesian-axis-tick'));
      } finally {
        dom.window.close();
      }
    } finally {
      built.close();
    }
  });
test('chart gradient definitions survive the localization boundary', async () => {
  const built = await runtime();
  try {
    const { jsx, jsxs } = built.module,
      chart = jsxs(AreaChart, {
        width: 360,
        height: 200,
        data: points,
        children: [
          jsx('defs', {
            children: jsxs('linearGradient', {
              id: 'measured-fill',
              children: [
                jsx('stop', { offset: '0%', stopColor: '#438eff', stopOpacity: 0.5 }),
                jsx('stop', { offset: '100%', stopColor: '#438eff', stopOpacity: 0.05 }),
              ],
            }),
          }),
          jsx(XAxis, { dataKey: 'time' }),
          jsx(YAxis, { domain: [0, 100] }),
          jsx(Area, { dataKey: 'cpu', stroke: '#438eff', fill: 'url(#measured-fill)', isAnimationActive: false }),
        ],
      }),
      dom = new JSDOM(renderToStaticMarkup(chart));
    try {
      assert.equal(dom.window.document.querySelectorAll('linearGradient#measured-fill stop').length, 2);
      assert.ok(dom.window.document.querySelector('.recharts-area-area[fill="url(#measured-fill)"]'));
    } finally {
      dom.window.close();
    }
  } finally {
    built.close();
  }
});
test('a single zero-valued reading remains visible as CPU and memory points', async () => {
  const built = await runtime();
  try {
    const { jsx, jsxs } = built.module,
      chart = jsxs(AreaChart, {
        width: 360,
        height: 200,
        data: [{ time: '10:00', cpu: 0, memory: 0 }],
        children: [
          jsx(XAxis, { dataKey: 'time' }),
          jsx(YAxis, { domain: [0, 100] }),
          jsx(Area, { dataKey: 'cpu', isAnimationActive: false }),
          ' ',
          jsx(Area, { dataKey: 'memory', isAnimationActive: false }),
        ],
      }),
      dom = new JSDOM(renderToStaticMarkup(chart));
    try {
      const dots = dom.window.document.querySelectorAll('.recharts-area-dot');
      assert.equal(dots.length, 2);
      for (const dot of dots) {
        assert.ok(dot.hasAttribute('cx') && dot.hasAttribute('cy'));
        assert.ok(Number.isFinite(Number(dot.getAttribute('cx'))));
        assert.ok(Number.isFinite(Number(dot.getAttribute('cy'))));
      }
    } finally {
      dom.window.close();
    }
  } finally {
    built.close();
  }
});
