# Monitoring reliability and application source audit

Scope: static review of 46 page modules, 248 matched API registration lines (not an endpoint count), and selected authentication, cluster isolation, SSH, connector and monitoring modules. This is a first-pass source review, not a penetration test or a live commercial release acceptance.

## Confirmed findings and proposed branch corrections

| Finding | Correction |
| --- | --- |
| Redis Alpine runtime scan found seven fixable HIGH issues | Rebuild Redis 7.2 Alpine image with updated runtime packages; preserve configuration and run the image scan again |
| Pending recovery credentials lacked expiry | Expiry, cancellation, staged activation with bound recovery poll |
| Interrupted recovery and renamed nodes may lose association | Check membership, retain old ID and history, verify existing installation before resume |
| Online connector may report incomplete drive data | SMART snapshot fallback |
| Backup restore and individual sensor thresholds lacked owner controls | Backup inspection, non-overwriting restore, retention preview and explicit deletion, per-sensor limits |
| Missing CPU sensor module | Detect supported driver, owner-approved current-boot remediation |
| Maintenance routes accepted credentials without server-side HTTPS requirement | Enforce HTTPS and add tests |
| SSH IPv6 bracket aliases could diverge | Normalize aliases |
| Monitoring-only service retains privileged hardware access | Additional systemd restrictions and management-job rejection; residual root risk remains |

## Page-by-page first-pass coverage

| Area | Page modules reviewed | Live or deeper verification still required |
| --- | --- | --- |
| Authentication and overview | Login, Dashboard, Overview | Sign-in, sessions, loading and role-specific overview |
| Alerts | Alerts, ActiveAlerts, AlertHistory, AlertNotifications, AlertRules | Threshold actions, notification recipients, stale readings |
| Audit and accounts | Audit, Users, DeliveryHistory | Role permissions, filters, exports, cross-cluster boundaries |
| Proxmox | Proxmox, ClusterNodes, VirtualMachines, LxcContainers, ProxmoxTasks, ProxmoxNetworks, ProxmoxStorage | Node selection, VM/CT changes and confirmation, tasks and storage permissions |
| Docker | Docker, DockerImages, DockerVolumes, DockerStacks, DockerEvents | Host selection, delegated mutations and confirmation |
| Storage | Storage, StorageConfiguration, StorageDatasets, StorageDisks, StorageShares, StorageSnapshots | Provider-specific controls and destructive-action permissions |
| Network | Network, NetworkDNS, NetworkDevices, NetworkRouting, NetworkTraffic | Scope, DNS and routing changes |
| Backup | Backups, BackupDestinations, BackupReports, ProxmoxBackups, Restore, Retention, Schedules | Recoverability, retention, cancellation |
| Monitoring | Monitoring, PerformanceReports, nested TemperatureReports | Sources, freshness, diagnostics, backup approval, charts and exports |
| Administration | Settings, Shell | Connector safety, SSH trust, remote sessions |
| Legacy route | AI | Route redirects and API unavailable |

The static scan did not find direct dangerouslySetInnerHTML or innerHTML assignment in the inspected page files. This is not evidence that nested components, dynamic endpoints or all privilege combinations are safe. Existing browser audit fixtures cover the routes and viewport widths defined in the layout script; live interactions with each provider remain separate.

## Release gates

Require application tests, Debian installation matrix, production build, layout checks, dependency audit and image scan to pass for the final commit. Verify live HP hardware recovery, monitoring-only unit restrictions, module availability, and retained monitoring history with owner approval. Full independent security assessment and live commercial acceptance are outstanding.
