export const taskStatusColor: Record<string, string> = {
  Completed: '#22c55e',
  Running: '#3b82f6',
  Failed: '#ef4444',
  Unknown: '#94a3b8',
};
export function taskCategory(type: string) {
  if (type === 'vzdump') return 'Backup Operations';
  if (type.startsWith('qm') || type === 'vncproxy') return 'VM Operations';
  if (type.startsWith('vz')) return 'LXC Operations';
  if (/^(storage|ceph|zfs|img|download)/.test(type)) return 'Storage Operations';
  if (/^(network|sdn)/.test(type)) return 'Network Operations';
  return 'System Operations';
}
export function taskLabel(type: string) {
  return (
    (
      {
        qmstart: 'VM Start',
        qmshutdown: 'VM Shutdown',
        qmstop: 'VM Stop',
        qmreboot: 'VM Reboot',
        qmsnapshot: 'VM Snapshot',
        qmclone: 'VM Clone',
        qmconfig: 'VM Configuration',
        vzstart: 'CT Start',
        vzstop: 'CT Stop',
        vzshutdown: 'CT Shutdown',
        vzreboot: 'CT Reboot',
        vzcreate: 'CT Create',
        vzclone: 'CT Clone',
        vzdump: 'Backup Guest',
        aptupdate: 'Package Update',
        vncproxy: 'VM Console',
      } as Record<string, string>
    )[type] ||
    type ||
    'Unknown Task'
  );
}
export function taskHistory(tasks: any[], state: (t: any) => string) {
  const days = new Map<number, any>();
  for (const task of tasks) {
    if (!Number.isFinite(task.starttime)) continue;
    const date = new Date(task.starttime * 1000);
    date.setHours(0, 0, 0, 0);
    const stamp = date.getTime(),
      key = state(task);
    const row = days.get(stamp) || {
      stamp,
      day: date.toLocaleDateString([], { month: 'short', day: 'numeric' }),
      Completed: 0,
      Running: 0,
      Failed: 0,
      Unknown: 0,
    };
    row[key] = (row[key] || 0) + 1;
    days.set(stamp, row);
  }
  return [...days.values()].sort((a, b) => a.stamp - b.stamp);
}
