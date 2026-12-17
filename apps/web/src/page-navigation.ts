import { storageTabs } from './storage-navigation';

export const settingsTabs = ['General', 'Connections', 'Integrations', 'Appearance', 'About'];
export function settingsCategory(raw: string) {
  if (raw === 'Notifications') return 'Integrations';
  return settingsTabs.includes(raw) ? raw : 'General';
}
export function settingsTitle(category: string) {
  return (
    (
      {
        General: 'General Settings',
        Connections: 'Connections',
        Integrations: 'Integrations',
        Appearance: 'Appearance Settings',
        About: 'About i-Clusters',
      } as Record<string, string>
    )[category] || 'General Settings'
  );
}
const sections: Record<string, { name: string; tabs?: string[] }> = {
  '/proxmox': {
    name: 'Proxmox',
    tabs: ['Overview', 'Nodes', 'Virtual Machines', 'LXC Containers', 'Storage', 'Networks', 'Tasks & Logs'],
  },
  '/docker': { name: 'Docker', tabs: ['Containers', 'Images', 'Volumes', 'Compose Stacks', 'Events', 'Updates'] },
  '/storage': { name: 'Storage', tabs: storageTabs },
  '/network': { name: 'Network', tabs: ['Network Map', 'Interfaces', 'Devices', 'Routing', 'DNS', 'Docker Networks'] },
  '/backups': {
    name: 'Backups',
    tabs: [
      'Backup Jobs',
      'Backup Archives',
      'Restore Points',
      'Schedules',
      'Retention Policies',
      'Destinations',
      'Reports',
    ],
  },
  '/monitoring': {
    name: 'Monitoring',
    tabs: ['Overview', 'Performance Reports', 'Network Traffic', 'Backup Trends', 'Temperatures'],
  },
  '/alerts': { name: 'Alerts', tabs: ['Active Alerts', 'Alert History', 'Alert Rules'] },
  '/users': { name: 'Users', tabs: ['Accounts', 'Audit Logs'] },
  '/settings': { name: 'Settings', tabs: settingsTabs },
  '/tools/shell': { name: 'Shell' },
  '/tools/sftp': { name: 'SFTP Files' },
};
export type PageCrumb = { label: string; to?: string };
export function pageTrail(pathname: string, search: string, host?: string, role?: string): PageCrumb[] {
  if (pathname === '/settings/delivery-history')
    return [
      { label: 'Settings', to: '/settings' },
      { label: 'Integrations', to: '/settings?tab=Integrations' },
      { label: 'Delivery History' },
    ];
  const params = new URLSearchParams(search),
    accountSection = params.get('section');
  if (pathname === '/account')
    return [
      { label: 'View account', to: '/account' },
      {
        label: ['Security', 'Roles & Permissions', 'Activity'].includes(accountSection || '')
          ? accountSection!
          : 'Profile',
      },
    ];
  if (pathname === '/users' && params.has('account') && ['owner', 'admin'].includes(role || ''))
    return [
      { label: 'Users', to: '/users' },
      { label: 'Accounts', to: '/users?tab=Accounts' },
      { label: 'View account' },
    ];
  const section = sections[pathname];
  if (!section) return [];
  const requested = params.get('tab') || '';
  let tab = section.tabs ? (section.tabs.includes(requested) ? requested : section.tabs[0]) : '';
  if (pathname === '/settings') tab = settingsCategory(requested);
  if (pathname === '/users' && ['operator', 'auditor'].includes(role || '')) tab = 'Audit Logs';
  if (pathname === '/proxmox') {
    if (params.get('action') === 'Create VM') tab = 'Virtual Machines';
    if (params.get('action') === 'Create CT') tab = 'LXC Containers';
  }
  const trail: PageCrumb[] = [{ label: section.name, to: tab ? pathname : undefined }];
  if (pathname === '/docker' && host) trail.push({ label: host, to: '/docker' });
  if (tab) trail.push({ label: tab });
  if (pathname === '/settings' && tab === 'Connections') {
    const nested: Record<string, string> = {
      host: 'Host',
      connected: 'Connected',
      setup: 'Needs Setup',
      notifications: 'Notifications',
    };
    const sub = nested[params.get('section') || ''] || (requested === 'Notifications' ? 'Notifications' : 'Connected');
    trail[trail.length - 1].to = '/settings?tab=Connections';
    trail.push({ label: sub });
  }
  return trail;
}
