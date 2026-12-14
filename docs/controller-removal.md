# Remove a controller installation

These steps apply to the systemd and Docker Compose installation under `/opt/i-clusters`. Run them on the controller VM or CT as root. Removing a controller interrupts its dashboard and sessions. Provider VMs, containers and storage are separate resources.

1. Finish terminal sessions, file transfers, restores and Docker image updates. Take an encrypted off-host backup and check that you can decrypt it on an isolated host. Keep the age identity separately. See [backup and restore](../deployment/SECURITY-AND-RECOVERY.md).
2. Disable the updater triggers. If the updater service is active, wait for its installation or rollback to finish before continuing.

   ```sh
   systemctl disable --now iclusters-updater.timer iclusters-updater.path
   systemctl status iclusters-updater.service --no-pager
   ```

3. Stop and disable the controller. Remove its Compose containers and network. This preserves named volumes, the checkout, encryption keys, settings and recovery archives.

   ```sh
   cd /opt/i-clusters
   systemctl disable --now i-clusters.service
   docker compose down
   docker compose ps --all
   ```

4. Remove the installed controller commands and unit files. Docker Engine, other Compose projects and provider services can continue running.

   ```sh
   rm -f /etc/systemd/system/i-clusters.service /etc/systemd/system/iclusters-updater.{service,timer,path}
   rm -f /usr/local/bin/iclusters /usr/local/lib/iclusters-updater
   systemctl daemon-reload
   ```

   The brace expansion above requires Bash. Keep the private installation directory and volumes until you have completed a restore drill and decided on retention. Removing the controller alone does not revoke provider tokens, remove paired agents, remove a client trust certificate or delete off-host backups. Retire those separately where appropriate.

To bring back a removed installation, use the verified backup on a separate VM or CT. Check database and account access, provider trust, the installed revision and the intended browser origin before moving traffic. See the [recovery procedure](../deployment/SECURITY-AND-RECOVERY.md).
