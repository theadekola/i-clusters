# Hardware monitoring and connector recovery

Open Monitoring → Temperatures, select a physical Proxmox node and run hardware diagnostics. Use connector protocol 13 or a newer compatible version for CPU sensors, drive history, driver availability and hardware identity. A missing reading does not imply zero degrees. Proxmox SMART snapshots are an independent fallback where the provider exposes data; they do not replace connector history.

## Safe recovery

- Check the recorded and observed SSH host fingerprints independently using a trusted host console before approving trust replacement. Existing saved credentials are not removed. Enter fresh credentials over HTTPS.
- Recover an offline connector under its existing ID to retain measurements. For a renamed host, select the previous offline registration only after verifying that the new node replaces it. The controller checks cluster membership.
- Pending recovery credentials expire after 30 minutes. Cancellation leaves the original credential and measurement records intact. If a restart interrupts installation, the resume operation checks the installed files and staged credential before starting the service. If the files cannot be verified or the credential expires after installation, stop and review the host rather than overwrite the installation.
- Monitoring-only installations reject guest and Docker management jobs and use additional systemd restrictions. The service still requires privileged access for hardware and SMART readings. Existing service units are not silently replaced.

## Backups and alerts

An automatic measurement backup is taken before recovery or restoration. The owner can inspect integrity, merge missing samples without replacing current measurements, or explicitly delete selected backups. Retention previews protect a minimum number of recent backups and require approval for the exact eligible selection. No automatic deletion of existing backups is enabled.

Temperature limits support cluster defaults and per-sensor overrides. Blank overrides inherit the default. Verify the device vendor's temperature limits before enabling alerts. Stale and missing readings are distinct from current readings.

On supported Intel/AMD hosts with an available CPU sensor module, the owner may explicitly approve loading the fixed driver for the current boot. This does not change boot configuration. Monitoring tools installation also requires owner approval.

Live validation on the intended host and approval of infrastructure changes remain necessary before deployment.
