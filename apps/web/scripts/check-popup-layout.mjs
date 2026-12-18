// Render the production CSS with real shared dialogs and the disk form.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
const web = fileURLToPath(new URL('../', import.meta.url));
const tools = process.env.ICLUSTERS_BROWSER_TOOLS || '/tmp/iclusters-browser-tools/node_modules';
const { chromium } = await import(
  pathToFileURL(process.env.ICLUSTERS_PLAYWRIGHT_MODULE || path.join(tools, 'playwright-core/index.mjs'))
);
const executable =
  process.env.ICLUSTERS_CHROMIUM_EXECUTABLE ||
  (await import(pathToFileURL(path.join(tools, '@sparticuz/chromium/build/index.js')))).default.executablePath();
const browser = await chromium.launch({
  executablePath: await executable,
  args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-zygote', '--single-process'],
  headless: true,
});
const output = process.env.ICLUSTERS_LAYOUT_ARTIFACTS || '/tmp/iclusters-popup-layout';
await fs.mkdir(output, { recursive: true });
const bundle = await build({
  stdin: {
    loader: 'tsx',
    resolveDir: path.join(web, 'src'),
    contents: `
import {SSHLogin} from './components/SSHAccess';
import DockerHostSelector from './components/DockerHostSelector';
import Alerts from './pages/Alerts';import NetworkTraffic from './pages/NetworkTraffic';import Backups from './pages/Backups';import {TransportSettings} from './components/SecuritySettings';import React from 'react';import {createRoot} from 'react-dom/client';import {Modal} from './components/UI';import DiskConfiguration from './components/DiskConfiguration';import PasswordInput from './components/PasswordInput';import DockerEvents from './pages/DockerEvents';import DockerImages from './pages/DockerImages';import DockerVolumes from './pages/DockerVolumes';import DockerUpdates from './components/DockerUpdates';import ClusterTopology from './components/ClusterTopology';import Network from './pages/Network';import ClusterNodes from './pages/ClusterNodes';import ProxmoxNetworks from './pages/ProxmoxNetworks';import {MemoryRouter} from 'react-router-dom';
const root=createRoot(document.getElementById('root'));
window.renderTrust=()=>root.render(<Modal open title="Connection Settings" onClose={()=>{}}><SSHLogin target="vm:fixture:101" host="192.0.2.101" onConnected={()=>{}}/></Modal>);
window.renderHostPicker=()=>root.render(<main className="content"><section className="docker-manager"><div className="docker-command-bar"><DockerHostSelector compact/><div className="header-actions"><button className="btn primary">Manage Connections</button></div></div></section></main>);
window.renderSample=(sample)=>root.render(<div className={sample}><Modal open title={sample==='disk'?'Configure Disk':'Popup form'} onClose={()=>{}}>{sample==='disk'?<DiskConfiguration onBusy={()=>{}} onSaved={()=>{}}/>:<form className={'form-grid '+(sample==='guest-permission-form'?'guest-permission-form':'')}><label><input type="checkbox" defaultChecked/><span>Enable scheduled backup</span></label><label><input type="radio" name="mode"/><span>Selected nodes</span></label><label><span><input type="checkbox"/> I approve this operation</span></label><label>Storage<select><option>backup-ssd</option></select></label><label>Destination<input value="/mnt/pve/backup-ssd" readOnly/></label><label>SSH password<PasswordInput aria-label="SSH password" name="password" defaultValue="fixture"/></label><button type="button" className="btn primary">Save Changes</button></form>}</Modal></div>);
const hash='a'.repeat(64),networks=Array.from({length:8},(_,i)=>({id:'net'+i,name:'application-network-'+i,driver:'bridge',scope:'local',subnets:'172.20.0.0/16'})),containers=[{id:'wiki',name:'wikijs',status:'running',portBindings:[{hostIp:'192.0.2.10',hostPort:8080,containerPort:80,protocol:'tcp'}],networks:{'application-network-0':{IPAddress:'172.20.0.9'}},mounts:[{Type:'volume',Name:hash,Destination:'/wiki/data/content',RW:true}]}];
window.renderDocker=(sample)=>{const Component={images:DockerImages,volumes:DockerVolumes}[sample];root.render(<main className="content"><Component key={sample} data={{host:{hostname:'fixture'},networks,containers,images:[{id:'sha256:'+hash,name:'postgres:16, postgres@sha256:'+hash,tags:['postgres:16'],size:1024}],volumes:[{id:hash,name:hash,mountpoint:'/var/lib/docker/volumes/'+hash+'/_data'}]}} enabled admin refresh={async()=>{}}/></main>)};
window.renderPveNetwork=()=>root.render(<MemoryRouter><main className="content"><ProxmoxNetworks role="viewer"/></main></MemoryRouter>);
window.renderEvents=()=>root.render(<main className="content"><DockerEvents host={{hostname:"fixture"}}/></main>);
window.renderUpdates=()=>root.render(<main className="content"><DockerUpdates owner onUpdated={()=>{}}/></main>);const topologyData={clusterStatus:[{type:'cluster',name:'Fixture cluster'}],nodes:[{name:'node01',status:'online',ip:'192.0.2.10'},{name:'node02',status:'offline',ip:'192.0.2.11'}],vms:[{id:'100',name:'Control VM',node:'node01',status:'running',addresses:['192.0.2.100']},{id:'101',name:'Database server with a longer reported name',node:'node01',status:'running',addresses:['192.0.2.101','2001:db8::101']},...[102,103,104,105].map(id=>({id:String(id),name:'Guest '+id,node:'node01',status:'running'})),{id:'200',name:'Offline media server',node:'node02',status:'running',addresses:['192.0.2.200']}],lxc:[{id:'130',name:'DNS service',node:'node01',status:'running',addresses:['192.0.2.130']}]};
window.renderAlerts=(history)=>root.render(<MemoryRouter key={history?'history':'active'} initialEntries={[history?'/alerts?tab=Alert%20History':'/alerts']}><main className="content"><Alerts/></main></MemoryRouter>);
window.renderTraffic=()=>root.render(<MemoryRouter><main className="content"><NetworkTraffic/></main></MemoryRouter>);
window.renderBackups=(archives)=>root.render(<MemoryRouter key={archives?'archives':'jobs'} initialEntries={[archives?'/backups?tab=Backup%20Archives':'/backups']}><main className="content"><Backups/></main></MemoryRouter>);
window.renderTransport=()=>root.render(<main className="content"><TransportSettings search=""/></main>);
window.renderNodes=()=>root.render(<MemoryRouter><main className="content"><ClusterNodes data={{...topologyData,nodeServices:[],storage:[]}} metrics={[]} tasks={[]} network={{}} hours="24" role="viewer" refresh={async()=>{}}/></main></MemoryRouter>);
window.fixtureTopology=topologyData;window.topologyReads=0;
window.renderPollingMap=()=>root.render(<MemoryRouter key="polling"><main className="content"><Network/></main></MemoryRouter>);
window.renderTopology=()=>root.render(<MemoryRouter><main className="content"><ClusterTopology networkMap data={topologyData} loading={false} interfaces={[{node:'node01',telemetryStatus:'ok',status:'up',rxMbps:2,txMbps:1,networkSampledAt:new Date().toISOString()}]}/></main></MemoryRouter>);window.disposeSample=()=>root.unmount();window.renderSample('disk');`,
  },
  bundle: true,
  loader: { '.css': 'empty' },
  format: 'iife',
  platform: 'browser',
  jsx: 'automatic',
  write: false,
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [
    {
      name: 'fixture-api',
      setup(b) {
        b.onResolve({ filter: /\/api$/ }, () => ({ path: 'fixture-api', namespace: 'fixture' }));
        b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
          contents: `export const confirmedApi=()=>{throw Error('No writes in layout verification')};export const setDockerHost=()=>{};export async function api(path){
 if(path==='/ssh/fingerprint')throw Object.assign(Error('Verification required'),{body:{code:'ssh_host_key_changed',host:'192.0.2.101',port:22,expected:['SHA256:'+'A'.repeat(43)],canReplace:true,revoked:true,candidate:"SHA256:"+"B".repeat(43)}});
 if(path==='/docker/hosts')return {hosts:[{name:'Fixture',id:'fixture',online:true}]};
 if(path==='/docker/hosts/fixture/verify')return new Promise(()=>{});
 if(path==='/proxmox'){window.topologyReads++;return window.fixtureTopology}if(path==='/network')return {interfaces:[],connectors:[]};if(path==='/proxmox/topology-connections')return {guests:[{key:'node01:qemu:100',storage:['local-lvm'],vlans:[20],networks:1}],errors:[]};if(path==='/storage/datasets')return {resources:[{id:'disk-fixture',node:'node01',vmid:100,type:'VM Volume',pool:'local-lvm',resourceId:'vm-100-disk-0'}]};if(path==='/monitoring')return {dockerFleet:{hosts:[{id:'agent:qemu/100',node:'node01',status:'reachable',inventory:{containers:[{id:'wiki',name:'Wiki fixture',status:'running'}]}}]}};if(path==='/auth/me')return {user:{role:'owner'}};if(path==='/alerts')return {alerts:[{id:'fixture-active',title:'Image update available',severity:'info',status:'active',source:'control-vm / a-very-long-service-name-to-check-select-sizing',provider:'docker',triggered:new Date().toISOString()},{id:'fixture-ack',title:'Memory high',severity:'warning',status:'acknowledged',source:'node01',provider:'proxmox',triggered:new Date().toISOString()}],rules:[]};if(path==='/backups'||path==='/backups/jobs')return {jobs:[],points:[{node:'node01',type:'qemu',vmid:100,storage:'backup-ssd'},{node:'node01',type:'qemu',vmid:100,storage:'backup-ssd'},{node:'node01',type:'lxc',vmid:130,storage:'backup-ssd'},{node:'node02',type:'qemu',vmid:200,storage:'backup-ssd'}],errors:[],archiveInventory:{configured:true,complete:false,completeNodes:['node01']}};if(path.startsWith('/proxmox/tasks'))return {tasks:[],errors:[]};if(path==='/proxmox/network')return {nodes:[{node:'node01'}],interfaces:[{id:'n1',node:'node01',name:'vmbr0.20',type:'vlan',status:'up',address:'192.0.2.10/24'}],errors:[],complete:true};if(path.startsWith('/docker/events'))return {since:0,until:Date.now()/1000,events:[{Type:'container',Action:'start',time:Date.now()/1000,Actor:{ID:'app',Attributes:{name:'Wiki'}}}]};if(path==='/docker/updates')return {rows:[{containerId:'a',name:'Grafana',image:'grafana/grafana:latest',status:'current',detail:'Up to date',remoteDigest:'sha256:fixture'},{containerId:'b',name:'n8n',image:'n8n:latest',status:'available',detail:'Update available',remoteDigest:'sha256:fixture'},{containerId:'c',name:'Wiki',image:'wiki:latest',status:'current',detail:'Up to date',remoteDigest:'sha256:fixture'}],settings:{enabled:true,intervalHours:6}};if(path.endsWith('/plan'))return new Promise(()=>{});if(path.startsWith('/docker/'))return {Id:'fixture',Name:'fixture',Architecture:'amd64',Os:'linux',volumes:[]};if(path==='/proxmox/storage-options')return {resources:[{id:'backup-ssd',type:'dir',path:'/mnt/pve/backup-ssd'}],nodes:[{node:'node01'},{node:'node02'}],connectionScope:'fixture'};return {id:'backup-ssd',type:'dir',path:'/mnt/pve/backup-ssd',content:['backup'],allowedContent:['images','rootdir','iso','vztmpl','backup','snippets','import'],nodes:['node01'],enabled:true,shared:true,revision:'fixture',connectionScope:'fixture'};}`,
        }));
      },
    },
  ],
});
const assets = await fs.readdir(path.join(web, 'dist/assets'));
const css = (
  await Promise.all(
    assets.filter(p => p.endsWith('.css')).map(p => fs.readFile(path.join(web, 'dist/assets', p), 'utf8')),
  )
).join('\n');
const page = await browser.newPage();
await page.route('**/*', route =>
  route.request().resourceType() === 'document'
    ? route.fulfill({ contentType: 'text/html', body: '<html><body></body></html>' })
    : route.abort(),
);
await page.goto('https://layout-fixture.test/');
try {
  // Shared button links must match buttons at rest, on hover and on keyboard focus.
  await page.setContent(
    `<style>${css}</style><a class="btn secondary" href="#jobs">Provider Jobs</a><a class="btn secondary" href="#hardware">Hardware &amp; Diagnostics</a><button role="button">Action</button><div class="report-chart-key"><button aria-pressed="true">Successful</button></div><a href="#ordinary">Ordinary link</a>`,
  );
  for (const control of await page.locator('.btn,button').all()) {
    assert.equal(await control.evaluate(el => getComputedStyle(el).textDecorationLine), 'none');
    await control.hover();
    assert.equal(await control.evaluate(el => getComputedStyle(el).textDecorationLine), 'none');
    await page.keyboard.press('Tab');
    await control.focus();
    assert.equal(await control.evaluate(el => getComputedStyle(el).textDecorationLine), 'none');
    assert.notEqual(
      await control.evaluate(el => getComputedStyle(el).outlineStyle),
      'none',
      'Keyboard focus stays visible',
    );
  }
  assert.equal(
    await page.locator('a:not(.btn)').evaluate(el => getComputedStyle(el).textDecorationLine),
    'underline',
    'Ordinary text links retain their default styling',
  );
  for (const width of [320, 390, 430, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.setContent(`<style>${css}</style><div id="root"></div>`);
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.getByLabel('Disk / storage', { exact: true }).selectOption('backup-ssd');
    await page.locator('.disk-use-options label').last().waitFor();
    const geometry = await page.evaluate(() => {
      const rect = el => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
      };
      const choices = [...document.querySelectorAll('.disk-use-options label')].map(el => ({
        label: rect(el),
        box: rect(el.querySelector('input')),
        text: rect(el.querySelector('span')),
        textLabel: el.querySelector('span').textContent,
        textScrollWidth: el.querySelector('span').scrollWidth,
        textFont: getComputedStyle(el.querySelector('span')).font,
        textOverflow: el.querySelector('span').scrollWidth > el.querySelector('span').clientWidth + 1,
        direction: getComputedStyle(el).flexDirection,
      }));
      return {
        choices,
        modal: rect(document.querySelector('.modal')),
        horizontalOverflow: document.querySelector('.modal').scrollWidth > document.querySelector('.modal').clientWidth,
        summary: getComputedStyle(document.querySelector('.disk-storage-summary')).display,
        nodes: getComputedStyle(document.querySelector('.disk-node-controls')).display,
        summaryRects: [
          rect(document.querySelector('.disk-storage-summary p')),
          rect(document.querySelector('.disk-storage-summary label')),
        ],
        nodeRects: [
          rect(document.querySelector('.disk-node-controls select')),
          rect(document.querySelector('.disk-node-controls label')),
        ],
      };
    });
    await page.screenshot({ path: path.join(output, `disk-${width}.png`) });
    assert.equal(geometry.choices.length, 7);
    assert.equal(geometry.horizontalOverflow, false, `disk popup overflows at ${width}`);
    const first = geometry.choices[0];
    for (const c of geometry.choices.slice(0, 3))
      assert.ok(Math.abs(c.label.y - first.label.y) < 2, `disk options must be three across at ${width}`);
    assert.ok(geometry.choices[3].label.y > first.label.y + 20);
    assert.equal(geometry.summary, 'flex');
    assert.equal(geometry.nodes, 'flex');
    for (const pair of [geometry.summaryRects, geometry.nodeRects])
      assert.ok(
        Math.abs(pair[0].y + pair[0].height / 2 - pair[1].y - pair[1].height / 2) < 2,
        `related controls must share a row at ${width}`,
      );
    for (const c of geometry.choices) {
      assert.equal(c.textOverflow, false, `option text does not fit at ${width}: ${JSON.stringify(c)}`);
      assert.equal(c.direction, 'row');
      assert.equal(c.box.width, 18);
      assert.ok(c.text.x >= c.box.right - 1);
      assert.ok(c.text.right <= c.label.right + 1, `option text overflows at ${width}`);
    }
    for (const sample of [
      'schedule-overview',
      'retention-overview',
      'vm-form',
      'guest-permission-form',
      'storage-shares',
      'monitor-customize',
    ]) {
      await page.evaluate(name => window.renderSample(name), sample);
      await page.getByText('Enable scheduled backup', { exact: true }).waitFor();
      const result = await page.evaluate(() => ({
        overflow: document.querySelector('.modal').scrollWidth > document.querySelector('.modal').clientWidth,
        directions: [
          ...document.querySelectorAll('.modal label:has(>input[type=checkbox]),.modal label:has(>input[type=radio])'),
        ].map(el => getComputedStyle(el).flexDirection),
        widths: [...document.querySelectorAll('.modal input[type=checkbox],.modal input[type=radio]')].map(
          el => el.getBoundingClientRect().width,
        ),
      }));
      assert.equal(result.overflow, false, `${sample} overflows at ${width}`);
      assert.ok(
        result.directions.every(v => v === 'row'),
        `${sample} stacks choices at ${width}`,
      );
      assert.ok(
        result.widths.every(v => v === 18),
        `${sample} stretches native choices at ${width}`,
      );
      const eye = page.getByRole('button', { name: 'Show password', exact: true });
      await eye.click();
      assert.equal(await page.getByLabel('SSH password', { exact: true }).getAttribute('type'), 'text');
      await page.getByRole('button', { name: 'Hide password', exact: true }).click();
      const password = await page.locator('.password-input').evaluate(el => {
        const input = el.querySelector('input').getBoundingClientRect(),
          eye = el.querySelector('button').getBoundingClientRect();
        return {
          inside:
            eye.left >= input.left &&
            eye.right <= input.right &&
            eye.top >= input.top - 1 &&
            eye.bottom <= input.bottom + 1,
          eyeWidth: eye.width,
        };
      });
      assert.equal(password.inside, true, `password eye escapes input at ${width}`);
      assert.ok(password.eyeWidth >= 40);
    }
    for (const sample of ['images', 'volumes']) {
      await page.evaluate(name => window.renderDocker(name), sample);
      await page.locator('tbody tr').first().waitFor();
      const result = await page.evaluate(() => {
        const scroller = document.querySelector('.table-wrap'),
          metrics = document.querySelector('.metric-grid');
        return {
          pageOverflow: document.documentElement.scrollWidth > innerWidth,
          verticalScroll: scroller.scrollHeight > scroller.clientHeight + 1,
          metricScroll: metrics.scrollWidth > metrics.clientWidth + 1,
          body: document.querySelector('tbody').textContent,
        };
      });
      assert.equal(result.pageOverflow, false, `${sample} page overflows at ${width}`);
      assert.equal(result.verticalScroll, false, `${sample} has a nested vertical table scroller at ${width}`);
      if (width < 768) assert.equal(result.metricScroll, false, `${sample} summaries move horizontally at ${width}`);
      await page.mouse.move(0, 0);
      const cell = page.locator('tbody td').first(),
        rowBefore = await cell.evaluate(el => getComputedStyle(el).backgroundColor);
      await cell.hover();
      assert.notEqual(
        await cell.evaluate(el => getComputedStyle(el).backgroundColor),
        rowBefore,
        `${sample} row hover missing at ${width}`,
      );
      const resourceRow = page.locator('tbody tr').first();
      await resourceRow.locator('td').nth(1).click();
      assert.equal(await page.locator('.modal').count(), 0, `${sample} cells select without a popup`);
      assert.equal(await resourceRow.getAttribute('aria-selected'), 'true');
      assert.equal(
        await resourceRow.locator('td').first().locator('button').count(),
        0,
        `${sample} must not have an inner name button`,
      );
      await page.locator('tbody .resource-identity').first().click();
      assert.equal(await page.locator('.modal').count(), 0, `${sample} names select without a popup`);
      await resourceRow.press('Enter');
      assert.equal(await page.locator('.modal').count(), 0, `${sample} keyboard selects without a popup`);
      await page.screenshot({ path: path.join(output, `selected-${sample}-${width}.png`) });
      await resourceRow.getByRole('button', { name: /^Inspect/ }).click();
      assert.equal(await page.locator('.modal').count(), 1, `${sample} action opens its popup`);
      {
        assert.doesNotMatch(result.body, /a{64}/);
        await page.locator('.modal').waitFor();
        assert.equal(
          await page.locator('.modal').evaluate(el => el.scrollWidth > el.clientWidth),
          false,
          `${sample} popup overflows at ${width}`,
        );
        assert.doesNotMatch(await page.locator('.modal h3').last().textContent(), /a{64}/);
      }
      await page.screenshot({ path: path.join(output, `docker-${sample}-${width}.png`) });
    }
    await page.evaluate(() => window.renderPveNetwork());
    await page.locator('tbody td').first().waitFor();
    await page.mouse.move(0, 0);
    const pveCell = page.locator('tbody td').first(),
      pveBefore = await pveCell.evaluate(el => getComputedStyle(el).backgroundColor);
    await pveCell.hover();
    assert.notEqual(await pveCell.evaluate(el => getComputedStyle(el).backgroundColor), pveBefore);
    const summary = page.locator('.network-stats>div').first();
    const networkCard = page.locator('.pve-network .vm-list-card').first();
    for (const theme of ['light', 'dark']) {
      await page.evaluate(theme => {
        document.documentElement.dataset.theme = theme;
        document.documentElement.dataset.preset = 'midnight-cyan';
        document.documentElement.style.colorScheme = theme;
      }, theme);
      for (const [name, tile] of [
        ['summary', summary],
        ['network card', networkCard],
      ]) {
        const fill = () => tile.evaluate(el => getComputedStyle(el).backgroundColor);
        await page.mouse.move(0, 0);
        await page.waitForTimeout(220);
        const before = await fill();
        await tile.hover({ position: { x: 16, y: 8 } });
        await page.waitForTimeout(220);
        if (tile === summary) assert.notEqual(await fill(), before, `summary hover missing in ${theme}`);
        else assert.equal(await fill(), before, `section should stay still in ${theme}`);
        await page.mouse.move(0, 0);
        await page.waitForTimeout(220);
        assert.equal(await fill(), before, `${name} hover did not clear in ${theme}`);
      }
    }
    await page.screenshot({ path: path.join(output, `proxmox-network-hover-${width}.png`) });
    await page.evaluate(() => window.renderEvents());
    await page.locator('tbody tr').first().waitFor();
    const eventRow = page.locator('tbody tr').first(),
      eventCell = eventRow.locator('td').first();
    await page.mouse.move(0, 0);
    const eventBefore = await eventCell.evaluate(el => getComputedStyle(el).backgroundColor);
    await eventCell.hover();
    assert.notEqual(await eventCell.evaluate(el => getComputedStyle(el).backgroundColor), eventBefore);
    await eventRow.locator('td').nth(1).click();
    assert.equal(await page.locator('.docker-event-details').count(), 0);
    assert.equal(await eventRow.getAttribute('aria-selected'), 'true');
    await eventRow.getByRole('button', { name: 'View', exact: true }).click();
    await page.locator('.docker-event-details').waitFor();
    await page.evaluate(() => window.renderTrust());
    await page.locator('.ssh-trust-review code').waitFor();
    assert.equal(await page.locator('.ssh-trust-review input').count(), 0);
    assert.ok(await page.getByRole('button', { name: 'Verify and replace' }).isEnabled());
    assert.ok(await page.getByRole('button', { name: 'Connect', exact: true }).isDisabled());
    assert.ok(
      await page.locator('.ssh-host-status').evaluate(el => el.scrollWidth <= el.clientWidth + 1),
      'SSH review fits at ' + width,
    );
    await page.evaluate(() => window.renderHostPicker());
    const selector = page.locator('.docker-command-bar select');
    await selector.locator('option[value="fixture"]').waitFor({ state: 'attached' });
    const positions = () =>
      page
        .locator('.docker-command-bar select,.docker-command-bar button')
        .evaluateAll(controls => controls.map(c => c.getBoundingClientRect().top));
    const resting = await positions();
    await selector.selectOption('fixture');
    await page.getByText('Verifying Docker host…', { exact: true }).waitFor();
    assert.deepEqual(await positions(), resting, 'Verification should not move controls at ' + width);
    await page.evaluate(() => window.renderUpdates());
    await page.locator('.docker-update-card').nth(2).waitFor();
    await page.mouse.move(0, 0);
    const updateCard = page.locator('.docker-update-card').first(),
      cardBefore = await updateCard.evaluate(el => getComputedStyle(el).borderTopColor);
    await updateCard.hover();
    assert.equal(await updateCard.evaluate(el => getComputedStyle(el).borderTopColor), cardBefore);
    await updateCard.click();
    assert.equal(await page.locator('.modal').count(), 0);
    const before = await page
      .locator('.docker-update-card')
      .evaluateAll(cards => cards.map(el => el.getBoundingClientRect().height));
    await page.getByRole('button', { name: 'Review & Install', exact: true }).click();
    await page.locator('.docker-review-loading').waitFor();
    const after = await page
      .locator('.docker-update-card')
      .evaluateAll(cards => cards.map(el => el.getBoundingClientRect().height));
    assert.ok(Math.abs(after[1] - before[1]) < 2, `selected update changed height at ${width}`);
    assert.ok(
      await page.locator('button .docker-review-loading').evaluate(el => {
        const [icon, label] = [...el.children].map(child => child.getBoundingClientRect());
        return (
          icon.right <= label.left &&
          Math.abs(icon.top + icon.height / 2 - label.top - label.height / 2) < 2 &&
          getComputedStyle(el.parentElement, '::before').display === 'none'
        );
      }),
    );
    for (const index of [0, 2])
      assert.ok(
        Math.abs(after[index] - before[index]) < 2,
        `unselected update card ${index} expanded at ${width}: ${before[index]} -> ${after[index]}`,
      );
    await page.screenshot({ path: path.join(output, `docker-update-loading-${width}.png`) });
    await page.evaluate(() => window.renderNodes());
    await page.getByRole('article', { name: 'node02' }).waitFor();
    await page.getByRole('button', { name: 'List view' }).click();
    const nodeRow = page.getByRole('row', { name: 'Inspect node node02', exact: true });
    await nodeRow.locator('td').first().click();
    assert.equal(await nodeRow.getAttribute('aria-selected'), 'true');
    assert.equal(await page.getByRole('dialog', { name: 'Node details for node02', exact: true }).count(), 0);
    assert.equal(
      await nodeRow.locator('td').first().locator('button').count(),
      0,
      'node name has no nested selection box',
    );
    await nodeRow.getByRole('button', { name: 'Details for node02', exact: true }).click();
    await page.getByRole('dialog', { name: 'Node details for node02', exact: true }).waitFor();
    assert.equal(
      await page
        .getByRole('dialog', { name: 'Node details for node02', exact: true })
        .evaluate(el => el.contains(document.activeElement)),
      true,
    );
    await page.screenshot({ path: path.join(output, `nodes-${width}.png`) });
    await page.evaluate(() => window.renderTopology());
    await page.locator('.cluster-topology-links path').first().waitFor({ state: 'attached' });
    const map = await page.evaluate(() => {
      const viewport = document.querySelector('.cluster-topology-viewport');
      const guests = [...document.querySelectorAll('.cluster-topology-guest')];
      const icons = [...document.querySelectorAll('.topology-system-icon')];
      return {
        overflow: document.documentElement.scrollWidth > innerWidth,
        narrow: viewport.clientWidth <= 460,
        names: guests.map(el => el.querySelector('.topology-system-label b').textContent),
        paths: [...document.querySelectorAll('.cluster-topology-links>path')].map(el => ({
          d: el.getAttribute('d'),
          dash: getComputedStyle(el).strokeDasharray,
        })),
        dots: icons.map(el => {
          const dots = el.querySelectorAll('.topology-dot');
          if (dots.length !== 1) return false;
          const icon = el.getBoundingClientRect(),
            dot = dots[0].getBoundingClientRect();
          return (
            dot.width > 0 &&
            dot.height > 0 &&
            dot.left >= icon.left &&
            dot.top >= icon.top &&
            dot.right <= icon.right + 1 &&
            dot.bottom <= icon.bottom + 1
          );
        }),
        embedded: guests.every(el => el.querySelector('svg circle.topology-dot')),
        borders: [...document.querySelectorAll('.cluster-topology-node,.cluster-topology-guest')].map(
          el => getComputedStyle(el).borderTopWidth,
        ),
        zoom: document.querySelector('.cluster-topology-canvas').style.zoom,
      };
    });
    assert.equal(map.overflow, false, `topology escapes page at ${width}`);
    assert.equal(map.zoom, '1');
    assert.equal(map.paths.length, map.names.length + 2);
    assert.ok(
      map.paths.every(p => p.d && !/NaN|Infinity/.test(p.d) && p.dash === '7px, 11px'),
      'Hosting links must be dashed and finite',
    );
    assert.ok(
      map.paths.some(p => /[qQ]/.test(p.d)),
      'Rounded branch connectors',
    );
    assert.equal(map.dots.length, map.names.length + 3);
    assert.ok(map.embedded && map.dots.every(Boolean), `status dot missing or outside its icon at ${width}`);
    assert.ok(
      map.borders.every(v => parseFloat(v) === 0),
      'Network resources use a borderless layout',
    );
    assert.ok(map.names.includes('Control VM'));
    assert.ok(map.names.every(name => !/^\d+$/.test(name)));
    const firstHostLink = map.paths[0].d;
    for (const direction of ['rx', 'tx']) {
      const pulse = page.locator('.cluster-topology-links .map-pulse.' + direction);
      await pulse.waitFor({ state: 'attached' });
      assert.equal(await pulse.count(), 1);
      assert.equal(
        await pulse.getAttribute('d'),
        firstHostLink,
        'Only the host with measured traffic pulses along its hosting curve',
      );
    }
    await page.screenshot({ path: path.join(output, `topology-${width}.png`) });
    await page.getByRole('button', { name: 'Expand', exact: true }).click();
    await page.getByRole('button', { name: 'Collapse', exact: true }).waitFor();
    const expandedBox = await page.locator('.topology-shell.expanded').evaluate(el => ({
      width: el.getBoundingClientRect().width,
      height: el.getBoundingClientRect().height,
      available: document.documentElement.clientWidth,
      viewport: innerHeight,
      position: getComputedStyle(el).position,
    }));
    assert.equal(expandedBox.position, 'fixed');
    assert.ok(
      expandedBox.width >= expandedBox.available - 1 && expandedBox.height >= expandedBox.viewport - 1,
      JSON.stringify(expandedBox),
    );
    await page.getByRole('button', { name: 'Collapse', exact: true }).click();
    await page.getByRole('button', { name: 'Expand', exact: true }).waitFor();
    await page.getByLabel('Zoom in topology', { exact: true }).click();
    assert.equal(await page.locator('.cluster-topology-canvas').evaluate(el => el.style.zoom), '1.1');
    const perRow = page.getByRole('combobox', { name: 'Guests per row', exact: true });
    assert.equal(await perRow.inputValue(), '2');
    assert.equal(await page.getByRole('button', { name: 'Layout', exact: true }).count(), 0);
    assert.equal(await page.getByRole('combobox', { name: 'Layout', exact: true }).count(), 0);
    assert.deepEqual(await perRow.locator('option').evaluateAll(options => options.map(o => o.value)), [
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
    ]);
    for (const count of [1, 4, 5, 6, 7, 3, 2]) {
      await perRow.selectOption(String(count));
      const branches = await page
        .locator('.cluster-topology-guests')
        .evaluateAll(lists => lists.map(list => getComputedStyle(list).gridTemplateColumns.split(' ').length));
      assert.deepEqual(branches, [map.narrow ? 1 : count, 1], 'Each host uses only as many columns as it needs');
      await page.waitForFunction(() => {
        const links = [...document.querySelectorAll('.cluster-topology-links>path')];
        const cards = [...document.querySelectorAll('.cluster-topology-node,.cluster-topology-guest')];
        return (
          links.length === cards.length &&
          links.every((link, index) => {
            const end = link.getPointAtLength(link.getTotalLength()).matrixTransform(link.getScreenCTM());
            const card = cards[index],
              box = card.getBoundingClientRect();
            const near = (x, y) => Math.hypot(end.x - x, end.y - y) < 2;
            if (card.matches('.cluster-topology-node')) {
              const dot = card.querySelector('.topology-dot').getBoundingClientRect();
              return near(box.left, box.top + box.height / 2) || near(dot.left + dot.width / 2, box.top - 6 * 1.1);
            }
            const list = card.closest('ul');
            if (list.dataset.paired === 'true' && getComputedStyle(list).gridTemplateColumns.split(' ').length === 2) {
              const bounds = list.getBoundingClientRect();
              return (
                near(box.left + box.width / 2, box.top - 5 * 1.1) ||
                near(
                  bounds.left + bounds.width / 2,
                  card.parentElement.classList.contains('last-single') ? box.top - 5 * 1.1 : box.top + box.height / 2,
                )
              );
            }
            const icon = card.querySelector('.topology-system-icon').getBoundingClientRect();
            return near(icon.left - 3 * 1.1, icon.top + icon.height / 2);
          })
        );
      });
    }
    const aligned = await page.evaluate(() => {
      const root = document.querySelector('.cluster-topology-root').getBoundingClientRect();
      const nodes = document.querySelector('.cluster-topology-nodes').getBoundingClientRect();
      return root.bottom < nodes.top && Math.abs(root.left + root.width / 2 - nodes.left - nodes.width / 2) < 2;
    });
    assert.ok(aligned, 'Cluster is centred above the hosts');
    const control = page.getByRole('button', { name: 'Inspect VM Control VM on node01', exact: true });
    assert.equal(await control.locator('.topology-system-state').count(), 0);
    assert.equal(
      await control.getByText('running', { exact: true }).evaluate(el => getComputedStyle(el).clipPath),
      'inset(50%)',
    );
    await page.getByRole('switch', { name: 'Backup', exact: true }).check();
    const backup = page.getByRole('region', { name: 'Backup destinations' }),
      pools = backup.locator('.topology-backup-pool');
    await pools.first().waitFor();
    assert.equal(await pools.count(), 2, 'Each node gets its own backup destination');
    assert.equal(
      await pools.first().getAttribute('href'),
      '/backups?tab=Backup+Archives&storage=backup-ssd&node=node01',
    );
    assert.equal(await page.locator('path.backup-link').count(), 3, 'Repeated archives share a line');
    assert.equal(
      await page
        .locator('.cluster-topology-guest')
        .getByText(/backup|archive/i)
        .count(),
      0,
    );
    await backup.getByText('Backup inventory incomplete').waitFor();
    const backupHit = page.getByRole('button', {
      name: 'Highlight backup connection to CT DNS service on node01',
      exact: true,
    });
    await backupHit.focus();
    await page.keyboard.press('Enter');
    assert.equal(
      await page.locator('.cluster-topology-guest[data-highlighted=true]').getAttribute('data-flow'),
      'node01:lxc:130',
    );
    await page.getByRole('switch', { name: 'Storage', exact: true }).check();
    await page.locator('path.storage-link').waitFor({ state: 'attached' });
    const palette = await page.evaluate(() => {
      const stroke = el => getComputedStyle(el).stroke;
      const wires = [...document.querySelectorAll('.cluster-topology-links>path')];
      const wire = getComputedStyle(document.querySelector('.tree-junction')).fill;
      return {
        wire,
        wires: wires.slice(0, 10).map(stroke),
        backup: wires.filter(el => el.matches('.backup-link')).map(stroke),
        storage: stroke(document.querySelector('.storage-link')),
        dots: [...document.querySelectorAll('.map-availability,.map-pulse')].map(stroke),
      };
    });
    const selected = palette.wires[7];
    assert.notEqual(selected, palette.wire, 'The selected CT link stands out from the hosting lines');
    assert.deepEqual(palette.wires, [...Array(7).fill(palette.wire), selected, palette.wire, palette.wire]);
    assert.notEqual(palette.backup[0], palette.backup[2], 'Backup links retain distinct host colours');
    assert.deepEqual(palette.backup.slice(0, 2), [palette.storage, selected]);
    assert.ok(
      palette.dots.length > 0 && palette.dots.every(colour => colour === palette.wire),
      'Traffic follows the cyan hosting links',
    );
    await page.screenshot({ path: path.join(output, `topology-backup-links-${width}.png`) });
    await page.getByRole('switch', { name: 'Backup', exact: true }).uncheck();
    assert.equal(await pools.count(), 0);
    assert.equal(await page.locator('path.backup-link').count(), 0);
    assert.equal(await page.locator('path.storage-link').count(), 1);
    const hit = page.getByRole('button', { name: 'Highlight connection to VM Control VM on node01', exact: true });
    await control.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }));
    const tip = await hit.evaluate(el => {
      const { x, y } = el.getPointAtLength(el.getTotalLength() - 5).matrixTransform(el.getScreenCTM());
      return { x, y };
    });
    await page.mouse.click(tip.x, tip.y);
    assert.equal(await control.getAttribute('data-highlighted'), 'true');
    assert.ok(
      await control.evaluate(el => parseFloat(getComputedStyle(el).outlineWidth) >= 2),
      'The selected guest has a visible outline',
    );
    const ctLink = page.getByRole('button', { name: 'Highlight connection to CT DNS service on node01', exact: true });
    await ctLink.focus();
    await page.keyboard.press('Enter');
    assert.equal(await control.getAttribute('data-highlighted'), 'false');
    assert.equal(
      await page.locator('.cluster-topology-guest[data-highlighted=true]').getAttribute('data-flow'),
      'node01:lxc:130',
    );
    await page.getByRole('switch', { name: 'Storage', exact: true }).check();
    await page.getByRole('switch', { name: 'VLAN', exact: true }).check();
    await page.locator('.topology-storage-pool').first().waitFor();
    await control.getByText('VLAN 20', { exact: true }).waitFor();
    assert.equal(await page.locator('.topology-storage-pool').count(), 1);
    assert.equal(await page.locator('path.storage-link').count(), 1);
    await page.getByRole('switch', { name: 'IP address', exact: true }).check();
    assert.equal(await page.locator('.topology-guest-identifier').first().textContent(), '192.0.2.100');
    await page.screenshot({ path: path.join(output, `topology-storage-controls-${width}.png`) });
    const mapViewport = page.locator('.cluster-topology-viewport');
    await mapViewport.hover();
    const zoomBefore = await page.locator('.cluster-topology-canvas').evaluate(el => Number(el.style.zoom));
    await page.mouse.wheel(0, -180);
    await page.waitForTimeout(100);
    assert.ok((await page.locator('.cluster-topology-canvas').evaluate(el => Number(el.style.zoom))) > zoomBefore);
    const panBox = await mapViewport.boundingBox();
    await page.mouse.move(panBox.x + 5, panBox.y + panBox.height - 10);
    await page.mouse.down();
    await page.mouse.move(panBox.x + 5, panBox.y + 100, { steps: 5 });
    await page.mouse.up();
    assert.ok((await mapViewport.evaluate(el => el.scrollTop)) > 0);
    await page.evaluate(() => window.renderTransport());
    await page.getByRole('heading', { name: 'Network Security', exact: true }).waitFor();
    assert.equal(
      await page.getByRole('button', { name: /Check Local Certificate|Download Public Certificate/ }).count(),
      0,
      'Network Security has no per-device certificate enrollment',
    );
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
      `network security overflows at ${width}`,
    );
    await page.screenshot({ path: path.join(output, `network-security-${width}.png`) });
    await page.evaluate(() => window.renderTraffic());
    await page.getByLabel('Traffic node', { exact: true }).waitFor();
    const trafficToolbar = page.locator('.network-panel-head>.header-actions');
    assert.equal(await trafficToolbar.getByRole('button', { name: 'Refresh', exact: true }).count(), 1);
    assert.equal(await page.getByRole('button', { name: /Export CSV|Export JSON/ }).count(), 0);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
      `traffic toolbar overflows at ${width}`,
    );
    if (width >= 1280) {
      const centers = await trafficToolbar.locator('select,button').evaluateAll(elements =>
        elements.map(el => {
          const r = el.getBoundingClientRect();
          return r.y + r.height / 2;
        }),
      );
      assert.ok(Math.max(...centers) - Math.min(...centers) < 3, 'traffic selectors and Refresh share a row');
    }
    const headingLayout = await trafficToolbar.evaluate(row => {
      const header = row.parentElement;
      const description = header.querySelector('p').getBoundingClientRect();
      const first = row.firstElementChild.getBoundingClientRect();
      const last = row.lastElementChild.getBoundingClientRect();
      const right = header.getBoundingClientRect().right - parseFloat(getComputedStyle(header).paddingRight);
      return {
        aligned: first.top < description.bottom && first.bottom > description.top,
        below: first.top >= description.bottom,
        fits: row.scrollWidth <= row.clientWidth + 1,
        rightGap: right - last.right,
      };
    });
    assert.ok(width >= 960 ? headingLayout.aligned : headingLayout.below, `traffic action alignment at ${width}px`);
    if (headingLayout.fits)
      assert.ok(Math.abs(headingLayout.rightGap) < 3, `traffic actions must reach the right edge at ${width}px`);
    await page.screenshot({ path: path.join(output, `traffic-toolbar-${width}.png`) });
    for (const archives of [false, true]) {
      await page.evaluate(value => window.renderBackups(value), archives);
      await page.getByLabel('Backup reporting period', { exact: true }).waitFor();
      const backupToolbar = page.locator('.backup-manager .page-header>.header-actions');
      assert.equal(await backupToolbar.getByLabel('Backup reporting period', { exact: true }).count(), 1);
      assert.equal(await page.getByRole('button', { name: 'Browse Archives', exact: true }).count(), 0);
      assert.equal(await page.getByRole('button', { name: 'Recovery Tests', exact: true }).count(), archives ? 1 : 0);
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
        `backup toolbar overflows at ${width}`,
      );
      if (width >= 1280) {
        const centers = await backupToolbar.locator(':scope>select,:scope>button').evaluateAll(elements =>
          elements.map(el => {
            const r = el.getBoundingClientRect();
            return r.y + r.height / 2;
          }),
        );
        assert.ok(Math.max(...centers) - Math.min(...centers) < 3, 'backup period and actions share a row');
      }
      await page.screenshot({
        path: path.join(output, `backup-${archives ? 'archives' : 'jobs'}-toolbar-${width}.png`),
      });
    }
    for (const history of [false, true]) {
      await page.evaluate(value => window.renderAlerts(value), history);
      const toolbar = page.locator(history ? '.history-toolbar' : '.active-alert-toolbar');
      await toolbar.waitFor();
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
        `alert filters overflow at ${width}`,
      );
      if (!history) {
        assert.equal(
          await page.locator('.active-alert-table tbody tr').count(),
          2,
          'acknowledged alert stays in Active view',
        );
        await page.getByLabel('Alert status', { exact: true }).selectOption('acknowledged');
        assert.equal(await page.locator('.active-alert-table tbody tr').count(), 1);
        await page.getByLabel('Reset alert filters', { exact: true }).click();
        assert.equal(await page.locator('.active-alert-table tbody tr').count(), 2);
      }
      if (width >= 1280) {
        const centers = await toolbar
          .locator(history ? ':scope>.history-search,:scope>select' : ':scope>label,:scope>select,:scope>button')
          .evaluateAll(elements =>
            elements.map(el => {
              const r = el.getBoundingClientRect();
              return r.y + r.height / 2;
            }),
          );
        assert.ok(
          Math.max(...centers) - Math.min(...centers) < 3,
          `${history ? 'history' : 'active'} alert filters share a desktop row`,
        );
      }
      await page.screenshot({
        path: path.join(output, `alert-${history ? 'history' : 'active'}-filters-${width}.png`),
      });
    }
    if (width === 1280) {
      await page.clock.install();
      await page.evaluate(() => window.renderPollingMap());
      const active = key => page.locator('.map-availability[data-target="' + key + '"]');
      const vm = active('node01:qemu:100'),
        ct = active('node01:lxc:130'),
        host = active('node:node01');
      await vm.waitFor({ state: 'attached' });
      await host.waitFor({ state: 'attached' });
      const reads = await page.evaluate(() => window.topologyReads);
      await page.clock.fastForward(65000);
      await page.waitForFunction(count => window.topologyReads > count, reads);
      const offset = await vm.evaluate(el => getComputedStyle(el).strokeDashoffset);
      await page.waitForFunction(
        start =>
          getComputedStyle(document.querySelector('.map-availability[data-target="node01:qemu:100"]'))
            .strokeDashoffset !== start,
        offset,
      );
      await page.evaluate(() => {
        const data = window.fixtureTopology;
        window.fixtureTopology = {
          ...data,
          vms: data.vms.map(vm => (vm.id === '100' ? { ...vm, status: 'stopped' } : vm)),
        };
      });
      await page.clock.fastForward(31000);
      await vm.waitFor({ state: 'detached' });
      assert.equal(await ct.count(), 1);
      await page.evaluate(() => {
        const data = window.fixtureTopology;
        window.fixtureTopology = {
          ...data,
          vms: data.vms.map(vm => ({ ...vm, status: 'running' })),
          nodes: data.nodes.map(n => ({ ...n, status: 'offline' })),
        };
      });
      await page.clock.fastForward(31000);
      await ct.waitFor({ state: 'detached' });
      assert.equal(await host.count(), 0);
      await page.evaluate(() => {
        const data = window.fixtureTopology;
        window.fixtureTopology = { ...data, nodes: data.nodes.map(n => ({ ...n, status: 'online' })) };
      });
      await page.clock.fastForward(31000);
      await vm.waitFor({ state: 'attached' });
      await ct.waitFor({ state: 'attached' });
      await host.waitFor({ state: 'attached' });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      assert.equal(await vm.evaluate(el => getComputedStyle(el).animationName), 'none');
      console.log('Topology polling, ongoing animation, offline transitions and recovery passed');
    }
    console.log(`Popup geometry passed at ${width}px`);
    await page.evaluate(() => window.disposeSample());
  }
} finally {
  await browser.close();
}
