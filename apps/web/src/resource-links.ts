export function guestLocation(type: string, node: string, id: string) {
  return (
    '/proxmox?' +
    new URLSearchParams({
      tab: type === 'lxc' ? 'LXC Containers' : 'Virtual Machines',
      inventoryNode: node,
      guest: String(id),
    })
  );
}
export function nodeLocation(node: string, service = '') {
  return (
    '/proxmox?' +
    new URLSearchParams({
      tab: 'Nodes',
      node,
      inventoryNode: node,
      nodeTab: service ? 'Services' : 'Overview',
      ...(service ? { service } : {}),
    })
  );
}
export function serviceLocation(row: any) {
  if (row.source === 'Proxmox guest API' || (row.kind === 'Docker container' && !row.containerId))
    return '/?' + new URLSearchParams({ service: row.id });
  if (row.containerId)
    return (
      '/docker?' + new URLSearchParams({ tab: 'Containers', host: row.hostId || 'direct', container: row.containerId })
    );
  const guest = /^proxmox:(qemu|lxc):(\d+)$/.exec(row.id) || /(qemu|lxc)\/(\d+)/.exec(row.id);
  if (guest) return guestLocation(guest[1], row.node || row.host, guest[2]);
  return nodeLocation(row.node || row.host, row.name);
}
