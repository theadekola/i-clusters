# Connection onboarding

Owners open **Settings → Connections → Add Connection**. Shortcuts on Proxmox and Docker open the same flow. An empty Overview offers **Add Your First Connection**. Other roles can use permitted resource pages but cannot add, edit or revoke credentials.

## Proxmox Node

Test and save the Proxmox API connection using the existing token, CA and permission controls. Use **Switch cluster** beside the hamburger menu to add an independent cluster. Saving verifies its resource access first; a successful test does not grant management permissions.

Pair each Proxmox node for Docker guest discovery. The root installer requires qm, pct, Python 3, curl and systemd. Its outbound HTTPS connector discovers running guests without exposing their Docker API ports. The pairing code expires after ten minutes and can be consumed once. Existing connectors remain compatible. Display names are separate from the node hostname used by guest setup.

Choose a discovered Docker host and Connect. Install & Connect remains available for supported guests; missing guest-agent access uses the verified SSH workflow. A required full shutdown/start remains a manual action, followed by Recheck Setup. See [Guest-agent and Docker Install & Connect](guest-agent-install-connect.md).

## Docker Host

Select **Connect Automatically with SSH** to pair the host from the browser. The following steps apply only if you choose **Manual installer** for a standalone host. Generate its code and run the displayed installer on that host. It requires Python 3, curl and systemd. Existing Docker must respond on /var/run/docker.sock. If Docker is absent on Debian/Ubuntu, the installer asks for INSTALL before installing docker.io and starting the service. Existing nonresponsive Docker or Podman requires manual review. Other operating systems require Docker to be installed manually.

Enter the i-Clusters HTTPS origin and code at the installer prompts. The code is passed to Python over standard input, rather than through process arguments. Private CA deployments require the host trust store to trust the issuing certificate. TLS verification stays enabled. No Docker TCP listener is created, no whole OS upgrade is performed, and no guest power operation occurs.

The connector uses the same root service and configuration paths as the Proxmox connector. It refuses to overwrite an existing connector. Its stored type limits discovery and execution to the local Docker Engine; the server rejects guest reports from standalone connectors.

Click **Verify & Connect** after installation. i-Clusters resolves the connector associated with that exact pairing code, checks its online report, then requests /info from that exact Engine. Failed verification does not change the selected host. Successful verification opens the Docker dashboard. If the code has expired after successful installation, use the saved connection card's Test and Manage controls.

## Advanced: Direct Docker API

Use an already configured Docker HTTPS endpoint with trusted CA and client certificates. Test Connection checks the proposed endpoint. Save & Connect also checks the Engine before encrypting credentials. Each cluster supports one direct Docker endpoint. Pairing does not require a direct endpoint; unconfigured direct endpoints no longer appear as errors in host selectors.

## Connection cards and removal

Cards show the connection method, connector availability or verification status, and relevant Test, Manage, Edit and Remove controls. Connector availability is distinct from successful Engine verification. Proxmox API and direct Engine tests are read-only. Credentials are never returned with connection metadata.

Remove revokes a connector token or removes a saved API connection; it does not delete a VM, container or Docker resource, nor stop a host service. Uninstall connector services separately on their hosts. Removing a selected connector leaves that selection unavailable, rather than switching silently to a different Engine. Environment-defined endpoints cannot be removed through the saved-connection controls. Removing a saved override may reveal an environment-defined endpoint.

## Verification scope

Regression tests cover typed, single-use pairing and expiry, owner permissions, hashed tokens, standalone guest restrictions, fixed installer transports, explicit package-install consent, refusal to overwrite a connector, read-only checks, exact-host verification, failed-selection preservation and removal without fallback. Python tests verify that standalone scanning does not call qm/pct. Rendered React tests exercise the connection choices and HTTPS gate. Shell syntax and Python bridge tests run in GitHub CI.

No existing live hosts, VMs or containers were modified during development. A real first installation should be checked on a disposable supported Docker host before wider rollout; fixtures do not establish compatibility with every distribution or Docker installation.

## Guided installation

After signing in, open Settings → Connections → Add Connection. Choose Proxmox for cluster inventory or TrueNAS for storage. After saving Proxmox, finish setup or pair a Proxmox node to discover Docker in its guests.

For Docker, select a discovered guest or enter the address of a standalone Linux host. Use its Linux SSH account and approve the installation. On Debian and Ubuntu, the optional Docker setup installs the distribution package if needed and can start the service. Pairing checks the controller HTTPS connection and waits for the new connector to report a working Engine. An existing HTTPS Engine with client certificates can be connected under Advanced connection methods inside Docker setup.

Configure notification channels under Settings → Integrations.
