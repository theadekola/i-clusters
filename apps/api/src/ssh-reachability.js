// Explains why an SSH endpoint could not be reached, using one bounded TCP probe.
// It never sends credentials and never reads more than the server identification line.
import net from 'node:net';
import os from 'node:os';

function ipv4ToNumber(address) {
  const parts = String(address).split('.').map(Number);
  if (parts.length !== 4 || parts.some(p => !Number.isInteger(p) || p < 0 || p > 255)) return null;
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

// Addresses that this controller treats as its own local networks, such as Docker bridges.
export function overlappingLocalNetwork(host, interfaces = os.networkInterfaces()) {
  const target = ipv4ToNumber(host);
  if (target === null) return null;
  for (const [name, rows] of Object.entries(interfaces || {})) {
    if (name === 'lo') continue;
    for (const row of rows || []) {
      if (!['IPv4', '4'].includes(String(row.family))) continue;
      const own = ipv4ToNumber(row.address),
        mask = ipv4ToNumber(row.netmask);
      if (own === null || mask === null || row.internal) continue;
      if (own === target) continue;
      if ((own & mask) >>> 0 === (target & mask) >>> 0) {
        const bits = mask.toString(2).replace(/0/g, '').length;
        const network = [24, 16, 8, 0].map(shift => (((own & mask) >>> 0) >>> shift) & 255).join('.');
        return { name, cidr: `${network}/${bits}` };
      }
    }
  }
  return null;
}

// Resolves to 'refused', 'unreachable', 'timeout', 'no-banner', 'not-ssh' or 'ssh'.
export function probeSSHPort(host, port, { connect = net.connect, timeout = 5000 } = {}) {
  return new Promise(resolve => {
    let settled = false,
      connected = false,
      received = '';
    const socket = connect({ host, port });
    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(result);
    };
    const timer = setTimeout(() => finish(connected ? 'no-banner' : 'timeout'), timeout);
    socket.on('connect', () => {
      connected = true;
    });
    socket.on('data', chunk => {
      received += chunk.toString('latin1');
      if (received.includes('\n') || received.length >= 255) finish(/^SSH-/.test(received) ? 'ssh' : 'not-ssh');
    });
    socket.on('error', (/** @type {any} */ error) =>
      finish(
        error?.code === 'ECONNREFUSED'
          ? 'refused'
          : ['EHOSTUNREACH', 'ENETUNREACH', 'EADDRNOTAVAIL'].includes(error?.code)
            ? 'unreachable'
            : 'timeout',
      ),
    );
    socket.on('close', () => finish(connected ? 'no-banner' : 'timeout'));
  });
}

// Returns a specific explanation, or null when the port answers as SSH and the original error stands.
export async function explainSSHUnavailable(host, port, options = {}) {
  const overlap = overlappingLocalNetwork(host, options.interfaces);
  if (overlap)
    return `${host} is inside the controller’s own network ${overlap.cidr} (${overlap.name}), so SSH traffic never reaches your LAN. Change the Docker network range on the controller or the guest’s address. Use Open Proxmox Console for a CT or VM while SSH is unavailable.`;
  const result = await probeSSHPort(host, port, options);
  if (result === 'refused')
    return `SSH is not running on ${host}:${port}. The guest refused the connection. Install and start the OpenSSH server inside it, or check the port. Use Open Proxmox Console for a CT or VM while SSH is unavailable.`;
  if (result === 'unreachable')
    return `The controller has no route to ${host}. Check the guest’s address, VLAN and gateway. Use Open Proxmox Console for a CT or VM while SSH is unavailable.`;
  if (result === 'timeout')
    return `The controller could not reach ${host}:${port}. A firewall may be dropping SSH, for example the Proxmox firewall on the guest or a firewall inside it, or the address is not reachable from the controller. Use Open Proxmox Console for a CT or VM while SSH is unavailable.`;
  if (result === 'no-banner' || result === 'not-ssh')
    return `${host}:${port} accepted the connection but no SSH server answered. Check that sshd is running and listening on this port. Use Open Proxmox Console for a CT or VM while SSH is unavailable.`;
  return null;
}
