import { assertGuestPlacement } from './ssh-target.js';

function fail(message = 'Invalid hardware settings.', status = 400) {
  throw Object.assign(Error(message), { status });
}
function text(value, pattern = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/) {
  if (typeof value !== 'string' || !pattern.test(value)) fail();
  return value;
}
function integer(value, min, max) {
  if (!['string', 'number'].includes(typeof value) || !/^\d+$/.test(String(value)) || +value < min || +value > max)
    fail();
  return Number(value);
}
function slot(config, prefix, count) {
  for (let i = 0; i < count; i++) if (!Object.hasOwn(config, prefix + i)) return prefix + i;
  fail('No free device slots.');
}
function option(value, key, replacement) {
  const parts = String(value || '')
    .split(',')
    .filter(s => s && !s.startsWith(key + '='));
  if (replacement !== '') parts.push(key + '=' + replacement);
  return parts.join(',');
}
const iso = v => (v === 'none' ? v : text(v, /^[\w-]+:iso\/[\w.-]+\.iso$/i));
const flag = v => integer(v, 0, 1);
function addDevice(type, b, c, ct) {
  if (ct && !['disk', 'network'].includes(type)) fail();
  const volume = () => text(b.storage) + ':';
  const disk = () => volume() + integer(b.size, 1, 1048576);
  if (type === 'network') {
    const key = slot(c, 'net', ct ? 10 : 32);
    const model = ct ? 'name=eth' + key.slice(3) : 'virtio';
    return { [key]: model + ',bridge=' + text(b.bridge) + (b.tag ? ',tag=' + integer(b.tag, 1, 4094) : '') };
  }
  if (ct) return { [slot(c, 'mp', 256)]: disk() + ',mp=' + text(b.mount, /^\/(?:[\w-]+\/)*[\w-]+$/) };
  const single = (key, value) => {
    if (Object.hasOwn(c, key)) fail('This device already exists.');
    return { [key]: value };
  };
  switch (type) {
    case 'disk':
      return { [slot(c, 'scsi', 31)]: disk() };
    case 'import':
      return {
        [slot(c, 'scsi', 31)]:
          volume() + '0,import-from=' + text(b.source, /^[\w-]+:import\/[\w.-]+\.(?:qcow2|raw|vmdk)$/i),
      };
    case 'cd':
      return { [slot(c, 'ide', 4)]: iso(b.media) + ',media=cdrom' };
    case 'efi':
      return single('efidisk0', volume() + '1,efitype=4m');
    case 'tpm':
      return single('tpmstate0', volume() + '1,version=v2.0');
    case 'usb':
      return { [slot(c, 'usb', 5)]: 'mapping=' + text(b.mapping) };
    case 'pci':
      return { [slot(c, 'hostpci', 16)]: 'mapping=' + text(b.mapping) };
    case 'serial':
      return { [slot(c, 'serial', 4)]: 'socket' };
    case 'cloudinit':
      if (Object.values(c).some(v => String(v).includes('cloudinit'))) fail('CloudInit drive already exists.');
      return { [slot(c, 'ide', 4)]: volume() + 'cloudinit' };
    case 'audio':
      return single('audio0', 'device=intel-hda,driver=none');
    case 'rng':
      return single('rng0', 'source=/dev/urandom');
    case 'virtiofs':
      return { [slot(c, 'virtiofs', 10)]: 'dirid=' + text(b.mapping) };
    default:
      fail();
  }
}

// Construct provider parameters here. Never forward arbitrary config keys or host paths.
export function hardwarePlan(ct, c, b) {
  const patch = {};
  if (b.add) return addDevice(b.add, b, c, ct);
  if (b.group === 'disk') {
    const key = text(b.device, ct ? /^(rootfs|mp\d+)$/ : /^(scsi|ide|sata|virtio)\d+$/);
    if (!c[key]) fail();
    if (String(c[key]).includes('cloudinit')) fail();
    if (/media=cdrom/.test(c[key])) return { [key]: iso(b.media) + ',media=cdrom' };
    return { disk: key, size: '+' + integer(b.grow, 1, 1048576) + 'G' };
  }
  if (b.group === 'network') {
    const key = text(b.device, /^net\d+$/);
    if (!c[key]) fail();
    const current = option(c[key], 'bridge', text(b.bridge));
    return { [key]: option(current, 'tag', b.tag === '' ? '' : integer(b.tag, 1, 4094)) };
  }
  const fields = {
    cpu: ct
      ? { cores: [1, 8192], cpulimit: [0, 8192], cpuunits: [1, 500000] }
      : { cores: [1, 256], sockets: [1, 16], cpu: text },
    memory: ct
      ? { memory: [16, 1073741824], swap: [0, 1073741824] }
      : { memory: [16, 1073741824], balloon: [0, 1073741824] },
    system: ct
      ? { hostname: text, onboot: flag }
      : {
          bios: text,
          vga: text,
          machine: text,
          scsihw: text,
          ostype: text,
          agent: flag,
          boot: v => text(v, /^order=(?:scsi|ide|sata|virtio|net|usb)\d+(?:;(?:scsi|ide|sata|virtio|net|usb)\d+)*$/),
        },
  };
  if (!Object.hasOwn(fields, b.group)) fail();
  for (const [key, check] of Object.entries(fields[b.group])) {
    if (!Object.hasOwn(b, key)) continue;
    const value = Array.isArray(check) ? integer(b[key], ...check) : check(b[key]);
    if (['agent', 'cpu', 'vga', 'machine'].includes(key)) {
      const [primary, ...rest] = String(c[key] ?? '').split(',');
      const prefix = key === 'agent' ? 'enabled=' : key === 'cpu' ? 'cputype=' : 'type=';
      if (primary && primary.includes('=') && !primary.startsWith(prefix)) rest.unshift(primary);
      patch[key] = [value, ...rest.filter(s => !s.startsWith(prefix))].join(',');
    } else patch[key] = value;
  }
  if (!Object.keys(patch).length) fail('Choose a setting to change.');
  return patch;
}

export async function updateHardware({ params, body }, query) {
  const { node, id, kind } = params;
  if (!['vm', 'lxc'].includes(kind)) fail();
  const ct = kind === 'lxc',
    provider = ct ? 'lxc' : 'qemu';
  await assertGuestPlacement(node, id, provider, query);
  const base = '/nodes/' + node + '/' + provider + '/' + id;
  const config = await query(base + '/config');
  if (!config?.digest || body.digest !== config.digest)
    fail('Hardware changed. Refresh the guest before editing.', 409);
  const patch = hardwarePlan(ct, config, body);
  const task = await query(base + (patch.disk ? '/resize' : '/config'), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...patch, digest: config.digest }),
  });
  return { task, fields: Object.keys(patch) };
}
