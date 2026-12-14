# Controller deployment and live configuration

## Start

### Install in a Debian CT on Proxmox

Follow the [Debian 12 and 13 LXC installation guide](docs/debian-lxc-install.md) to create the unprivileged CT, enable its Docker features and install i-Clusters from the CT console. When signed in as root, omit `sudo` in the commands below.

### Install from GitHub on Ubuntu

On Ubuntu with systemd, install from the public `theadekola/i-clusters` repository:

```sh
sudo apt-get update
sudo apt-get install -y curl ca-certificates
curl -fsSL https://raw.githubusercontent.com/theadekola/i-clusters/main/install.sh -o /tmp/iclusters-install.sh
sudo bash /tmp/iclusters-install.sh
```

The installer detects the controller's IPv4 source address from its default route and ends successful installation with a clearly labelled `Open i-Clusters: https://DETECTED-IP:6002` link. It uses the configured port and the final hostname when trusted HTTPS is selected. Run `sudo iclusters status` to display the configured dashboard address again. No IP or URL argument is required. If no default route is present, it selects a global address from a non-Docker interface; it stops if no usable address exists. `--url` remains available for a specific hostname or interface. Detection runs at installation time; a DHCP address change means you must use the controller's new address in your browser.

The default web port is **6002**, mapped to Caddy's internal HTTPS port 443. The API runs on **6000 inside Docker**, with requests proxied through the web port. The API port is not published to the host. Chromium browsers block port 6000 as an X11 port, so the browser never connects to it directly. `--https-port` changes the dashboard port and `--port` changes the auxiliary HTTP port. HTTPS uses the main port 6002 by default; HTTP uses auxiliary port 6003. Public port settings are stored as `WEB_PORT` and `HTTPS_PORT` in `.env`.

For automatic HTTPS, use `--url https://iclusters.your-domain.example --port 80 --https-port 443`, with DNS pointing at the server and public certificate validation reaching Caddy. If a reverse proxy already manages ports 80/443, proxy to i-Clusters's HTTP port and set `WEB_ORIGIN` to the browser's HTTPS URL. The installer expects `--url` without a port; supply ports through the separate flags. `--ref v1.0.0` pins that release tag once published; verify it exists on the Releases page first. The installer downloads and builds source, installs Docker from its official apt repository when absent, generates secrets, and enables the `i-clusters` systemd service. Existing Docker installations must already have the Compose plugin. It never removes conflicting Docker packages automatically.

Open the private HTTPS setup link printed in the installer terminal. It opens first-owner registration with full name, username, password and password confirmation. Choose **Create owner account**, then sign in. Registration requires HTTPS, is rate limited and uses an exclusive database lock so simultaneous requests cannot create multiple first owners. The link expires after 2 hours. Click it in a terminal that supports hyperlinks, or copy the full URL into your browser. After an unattended installation, an interrupted setup, or an upgrade of an unclaimed controller, run `sudo iclusters setup-link` in a private controller terminal. This replaces any previous link and requires an empty user table. Once an account exists, registration closes and the dashboard shows sign-in. Administrators add subsequent users from the Users page. The console command `sudo iclusters claim-owner` remains an optional alternative for an unclaimed controller.

Application files live in `/opt/i-clusters`; integration credentials are configured in its `.env` or the Proxmox form. Installation requires internet access to GitHub, Docker's package repository and container registries. A private repository needs a separate authenticated checkout and the manual deployment below; tokens are not accepted in installer URLs.

```sh
sudo iclusters status
sudo iclusters config
sudo iclusters restart
sudo iclusters logs
sudo iclusters update
sudo iclusters stop
sudo iclusters start
```

Updates pull the current branch with `git pull --ff-only`, rebuild and check container health. They preserve `.env`, certificates, runtime files and named database volumes. The standard updater now saves a consistent local database/runtime recovery point and attempts automatic image/database rollback on failure. This is separate from an encrypted off-host backup. See [security and recovery](deployment/SECURITY-AND-RECOVERY.md). Pinned releases require manually selecting the next release in the checkout. If installation fails after the checkout is placed in `/opt`, fix the reported issue there and run `sudo docker compose -f /opt/i-clusters/docker-compose.yml --project-directory /opt/i-clusters up -d --build --wait`; inspect `sudo journalctl -u i-clusters` and `sudo iclusters logs`.

### Manual deployment

Install Docker Engine and the Compose plugin using https://docs.docker.com/engine/install/ubuntu/ . Copy this project to `/opt/i-clusters`. Run `sh deployment/generate-secrets.sh` once, then edit `.env`. Keep the generated database password and JWT secrets. After bringing up the stack, run `sudo bash deployment/iclusters setup-link` in a private terminal and open the printed link to register the first owner; `ADMIN_EMAIL` and `ADMIN_PASSWORD` are no longer used. Existing database accounts remain intact when updating.

For initial private LAN testing:

```env
DOMAIN=https://YOUR-UBUNTU-IP
LAN_HTTP_POLICY=lan_redirect
WEB_PORT=6003
HTTPS_PORT=6002
CADDY_DEFAULT_SNI=YOUR-UBUNTU-IP
CADDY_TLS=tls internal
WEB_ORIGIN=https://YOUR-UBUNTU-IP:6002
```

For HTTPS, configure DNS and a real hostname with Caddy:

```env
DOMAIN=iclusters.your-domain.example
LAN_HTTP_POLICY=no_lan_redirect
WEB_PORT=80
HTTPS_PORT=443
WEB_ORIGIN=https://iclusters.your-domain.example
```

Use HTTPS or a trusted private access tunnel for credentials. Do not expose privileged connectors directly to the internet.

To change the dashboard port, run `sudo iclusters config`, set `HTTPS_PORT` and the corresponding `WEB_ORIGIN`, then run `sudo iclusters restart`. Use a separate `WEB_PORT` for HTTP. Updates preserve these configured ports.

```sh
docker compose up -d --build
docker compose ps
docker compose logs --tail=100 api web caddy
```

## Proxmox

The application owner can open **Proxmox → Add / Edit Cluster** to configure a connection without editing `.env`. Enter a cluster name, host/IP, port (usually 8006), API token ID (`user@realm!token-name`) and token secret. Keep SSL verification enabled and paste a public PEM CA certificate when using a private CA. Test Connection previews discovered nodes; Save & Load Cluster validates access again, saves the connection and refreshes the page without restarting the API. A standalone Proxmox server also works.

Use **Switch cluster** beside the navigation toggle to add another endpoint. The application owner manages connections. Signed-in users can switch between saved clusters within their existing role. See [cluster switching, access and backups](docs/proxmox-connection.md#switch-between-clusters).

For Proxmox VE 9 guest-discovery permission errors, a i-Clusters owner can choose **Fix Guest Discovery Access** on Overview or in **Settings → Connections → Connection Health**. Select up to 20 VMs and authenticate with a Proxmox administrator account allowed to manage roles and ACLs. This requires HTTPS and verified TLS trust for the saved Proxmox connection. The repair adds guest-command access at only the selected VM paths, preserves existing effective privileges and their propagation, handles separated tokens, and verifies access using the configured token. Temporary administrator credentials are not saved. No VM is restarted. Guest-agent installation and service availability are separate checks. If a repair reports a partial failure, inspect the result before retrying; existing ACLs are not automatically rolled back over another administrator's changes.

Saved connection details are encrypted with AES-256-GCM in `runtime/proxmox-connection.json`, using a key derived from `JWT_SECRET`. Back up that file and the matching `.env`; changing `JWT_SECRET` requires reconfiguring the saved connection. Removing this file restores the `.env` connection after the next refresh. Monitoring history remains installation history across connection changes.

Set `PROXMOX_URL`, `PROXMOX_TOKEN_ID` and `PROXMOX_TOKEN_SECRET`. Grant the token only required permissions. Reads generally require Sys.Audit, VM.Audit and Datastore.Audit; lifecycle/creation/backup/restore/prune need the corresponding VM and datastore privileges. Managing cluster backup schedules needs Sys.Modify. Check your Proxmox release's API permission requirements.

Keep `PROXMOX_VERIFY_TLS=true`. For a private CA, put its PEM file in `secrets/ca/` and set `NODE_EXTRA_CA_CERTS=/run/iclusters/ca/your-ca.pem` in `.env`.

Backup forms take exact node names, guest IDs, storage IDs and Proxmox calendar expressions, e.g. `02:00` or `sun 03:00`. Jobs run inside Proxmox even if i-Clusters is stopped. Manual run supports node-specific jobs; cluster-wide jobs still run through Proxmox. Restores require a new unused guest ID and a destination disk storage ID. The backup archive must be accessible from the destination node.

## Docker

Configure a protected Engine API endpoint. Direct Unix sockets and SSH URLs are not accepted by this HTTP connector; use mTLS or a suitable private gateway.

```env
DOCKER_API_URL=https://YOUR-DOCKER-HOST:2376
DOCKER_TLS_CA=/run/iclusters/docker/ca.pem
DOCKER_TLS_CERT=/run/iclusters/docker/cert.pem
DOCKER_TLS_KEY=/run/iclusters/docker/key.pem
```

Place the files in `secrets/docker/`. See https://docs.docker.com/engine/security/protect-access/ . Docker API access is highly privileged. Do not use an unauthenticated public port 2375. Existing Compose projects are discovered using container labels; project actions operate on existing containers, not Compose files.

## TrueNAS

```env
TRUENAS_URL=https://YOUR-TRUENAS-HOST
TRUENAS_API_KEY=YOUR-API-KEY
TRUENAS_API_MODE=current
TRUENAS_VERIFY_TLS=false
```

JSON-RPC connects over WSS to `/api/current`. For CORE or older SCALE, set `TRUENAS_API_MODE=legacy` to use `/websocket`; override `TRUENAS_WS_PATH` only if your reverse proxy changes the path. Snapshot methods fall back from `pool.snapshot.*` to `zfs.snapshot.*` only when a method is absent. Unsupported API methods and insufficient privileges remain visible. These transports were tested against local protocol fixtures, not every TrueNAS release.

Periodic snapshots have a provider-managed retention lifetime. Rollback does not force unmounts or automatically delete newer snapshots. Pool scrub submits a TrueNAS job; inspect Monitoring for job state. Snapshot listings are bounded to 1,000 results.


```env
```



```env
```


## Other service health endpoints

```env
SERVICE_CHECKS_JSON='[{"name":"Jellyfin","url":"http://YOUR-MEDIA-HOST:8096/health"}]'
```

Only the server owner configures these endpoints. A successful HTTP response establishes endpoint reachability, not comprehensive service health. No commands are executed.

## Verify and back up

### Edit datasets and volumes

Under **Storage → Datasets / Volumes**, owners and administrators can choose
**Edit** on a resource to open its current editable settings. Proxmox VM disks and
container rootfs/mount-point volumes support size increases, entered as the new
total size in GiB. The selected volume is resolved to its actual guest disk before
saving; unused/unattached disks, CD-ROMs, templates and locked guests cannot be
resized here. Shrinking is not supported. Proxmox requires its disk-configuration
permissions and the application's fresh node SSH approval. Check task history
after a queued resize; expanding the guest partition/filesystem is separate.

TrueNAS child datasets support quota (0 means unlimited), compression and read-only
mode. ZFS volumes support increasing size, compression and read-only mode. Empty
fields keep the current setting. Permissions, mount paths and unrelated properties
are not changed by this editor. Provider permission or validation errors keep the
form open. Changes require confirmation and fresh settings; if the resource or
controller connection changes, close and reopen the editor before saving.

Confirm real resources match each provider, exercise actions on a test guest/container/dataset, and inspect task outcomes. Disconnect a provider and verify its error is shown. Restart the stack and verify users, settings, alert rules and history persist.

Back up the PostgreSQL volume, host `runtime/`, Caddy data, `.env` and connector certificates. Test restoration separately. The application uses `runtime/live-state.json`; legacy `state.json` demo records are deliberately not imported. The [release checks](docs/releases/v1.0.0.md#verified-release-checks) include an isolated controller restore. Use the [deployment checklist](docs/acceptance-checklist.md) to record a fresh guest restore and application data checks for your own providers.

### Updates from the dashboard

For an existing controller installation, run `sudo iclusters update` once, then run the following to enable the new update service (the previous CLI version may not install it automatically):

```bash
cd /opt/i-clusters
sudo bash deployment/setup-updater.sh
```

New installations enable it automatically. Sign in as the owner. The header Update button replaces Sign out. An orange dot appears when the one-minute GitHub check finds a newer commit on the installed branch. Click Update to pull, rebuild and restart the deployment; the dashboard reconnects and reloads after completion. Database volumes, configuration and saved connections are retained. Other roles cannot trigger updates. Pinned releases require a manual update; local tracked changes block updates. Failures appear in the dashboard; inspect `sudo journalctl -u iclusters-updater -n 100` for details. No Docker socket is exposed to the API.


### Automatic discovery and overview

The Nodes tab supports search, status and membership filters, sorting, list/grid views and per-node details. Node CPU, memory and storage charts use collected readings, with gaps for unknown values. Proxmox cluster members are peers; the app does not infer master/worker roles. The common uptime displayed is the shortest uptime of all online members, not a claim about historical cluster availability.

Node reboot and shutdown require the application's admin/owner role, typed confirmation and Proxmox Sys.PowerMgmt permissions. Service operations require Sys.Modify; system logs require Sys.Syslog. Node configuration is read through the API; editing and shell access open the Proxmox console. Add Node guides the user through Proxmox's authenticated cluster join workflow, then refreshes discovery. The app never changes cluster membership implicitly.

The Proxmox page has a compact cluster overview, live node charts, quorum and service readings, recent tasks and storage usage. Its time selector filters the recorded node history and provider tasks. Storage totals are sums of per-node entries; shared pools can appear more than once. No Ceph, HA or security health is inferred from node connectivity.

Create VM allocates an empty virtual machine. Create CT requires an existing OS template volume and creates a stopped, unprivileged container with DHCP; supply a public SSH key for access. Creation requires the appropriate Proxmox allocation and storage permissions in addition to the application's operator role. Task IDs and logs report provider outcomes. Shell Access opens the Proxmox web console and requires a separate Proxmox login. Cluster Backup opens the real backup jobs and schedules rather than starting an implicit cluster-wide backup.

Saving a Proxmox cluster starts automatic discovery of its nodes, VMs, LXC containers, storage and node services. No separate i-Clusters agent, enrollment key or per-guest i-Clusters installer is used.

Running VMs with an existing QEMU guest agent can report services, installed packages and Docker containers through Proxmox. i-Clusters executes only fixed read-only inventory commands inside those guests and caches inventory for five minutes. Linux systemd/Debian package inventory and Windows service/installed-program inventory are supported. A missing guest agent or denied API permission is shown as an access limitation; inventory is not guessed from VM names. LXC internal applications and appliances still require access beyond the ordinary Proxmox resource API; their lifecycle, storage and resource measurements remain available.

For node status/services HTTP 403, in Proxmox open Datacenter → Permissions. Assign PVEAuditor at path `/`, with Propagate enabled, to both the backing user and privilege-separated API token. Guest inventory execution additionally requires `VM.GuestAgent.Unrestricted` on Proxmox 9 (older versions use their guest-agent execution privilege). Grant only on guests that i-Clusters should inspect. This is a powerful Proxmox permission; i-Clusters uses it for its fixed inventory commands. Node service management needs `Sys.Modify`; VM lifecycle actions need the corresponding VM management privileges.

The overview uses compact live cards. Node selection filters resources and guests; the time selector filters collected CPU/memory history. Add Widget saves visible widgets in the browser. Refresh requests a fresh measurement; Export downloads the current report. Create VM and Run Backup open their actual action forms. The infrastructure map shows observed node/guest relationships. API reachability is a measured percentage, not a fabricated security score. Backup counts are provider-reported archives and jobs; Monitoring shows task outcomes.

For updates, use the header Update button or `sudo iclusters update`. GitHub checks run every minute. If the updater is missing, run `cd /opt/i-clusters && sudo bash deployment/setup-updater.sh` once.

## Notifications and provider checks

External delivery is optional. Configure channel values listed in `.env.example` in the server `.env` and apply them with `sudo iclusters restart`. Do not commit webhook URLs, bot tokens or SMTP passwords. Owner-only Settings shows delivery status and has a test action. These features do not configure an external channel or recipient automatically.

Delivery state is persisted in `runtime/live-state.json`. Pending deliveries retry during monitoring samples, independently of API response completion. Keep the runtime directory in deployment backups. The queue keeps a maximum of 1,000 pending messages and processes up to 20 per flush. At-least-once retries may duplicate messages after ambiguous network failures.

Provider diagnostics are read-only and owner-only. Run them after updating the VM and record failures by provider and method. Verify writes only against disposable staging guests/datasets using the installed API version and its required privileges. No live share or media changes are part of these checks.

### Automatic LAN HTTPS on port 6002

For Home Screen installation, the initial HTML declares an explicitly sized Apple
touch icon. The standard `/apple-touch-icon.png` and
`/apple-touch-icon-precomposed.png` endpoints serve the same existing 180px logo,
not the SPA HTML fallback. Icon URLs include content versions; the manifest and
root icon responses revalidate. Android retains the stable manifest `id` and
start URL so an icon update does not create a different application identity.

If iOS shows a letter instead of the logo, update the VM, establish trusted HTTPS
on the phone, and open `/apple-touch-icon.png` in Safari to check that the logo is
reachable. Cancel the old installation sheet, reload the dashboard and add it
again. If a letter shortcut already exists, remove only that Home Screen shortcut
before adding it again; do not delete server accounts or reset the database. A
browser cannot force an existing iOS shortcut to refresh its icon. Test on the real
device before claiming the installed icon has been verified.

For connection troubleshooting, open `/connection-check.html` on the installation's
HTTPS origin. The page checks the API/database and frontend separately, links to
the direct health endpoint for native browser TLS errors, and offers an explicit
reset of only the root-scoped service worker. No cookies, credentials or server
records are cleared. Close other dashboard tabs before resetting and reopen after.
If an existing tab only says “Loading i-Clusters…”, enter `/api/health` on
the same installation in the address bar. The browser can then show a certificate
warning directly. After an update, the recovery screen offers same-tab diagnostics
and a network retry. Refresh that tab after restoring connectivity or establishing
certificate trust. Clearing browser data is unnecessary. Enter the controller’s IP address
or HTTPS URL in i-Clusters Mobile. The device must be on a network or VPN that
can reach the controller, and it must trust the controller’s certificate.

Settings → Security → **Browser Certificate Setup** provides an explicit public-root check, SHA-256 fingerprint and download, with device installation instructions. Compare the fingerprint using the server command below before trusting it. This does not modify device trust or bypass a browser warning; the dashboard must first be reachable. The fixed `/local-ca.crt` endpoint serves only Caddy’s public root and returns unavailable when no local root exists. It never serves private keys.

To export only the current public Caddy root on an updated controller:

```bash
sudo iclusters certificate > iclusters-root.crt
openssl x509 -in iclusters-root.crt -noout -subject -dates -fingerprint -sha256
```

Transfer that public certificate through a trusted channel and compare its SHA-256
fingerprint before installing it. On iPhone/iPad install the profile, then enable
full trust under General → About → Certificate Trust Settings. On Windows import
into Trusted Root Certification Authorities. On Android choose CA certificate;
Firefox may need an Authorities import. Do not distribute private keys or trust a
short-lived leaf certificate. Routine renewal retains device trust while the same
root and persistent Caddy storage are retained. Keep the VM address stable.

LAN installation also creates `/opt/i-clusters/secrets/ca/i-clusters.mobileconfig`
for secure transfer to an iPhone or iPad. You can export a fresh copy from the
VM console or a verified SSH session before signing in to the dashboard.

```bash
sudo iclusters certificate --apple-profile > i-clusters.mobileconfig
```

Transfer the file through a trusted channel such as AirDrop from your own Mac.
The unsigned profile contains one public root certificate. Compare the certificate's
SHA-256 fingerprint with the value printed on the controller. On the iPhone, open
the profile, tap **Settings → Profile Downloaded → Install**, then turn on full
trust for the matching root under **Settings → General → About → Certificate Trust
Settings**. Reopen the original HTTPS address. The same trust works after closing
the browser and after ordinary server certificate renewals. Each controller has
its own root. Removing its trust or replacing that root requires enrollment again.

### Trusted HTTPS for LAN or VPN users

An owner can give users a browser-trusted URL while keeping the controller on a
private network. For the built-in DNS setup, use a hostname in a domain whose
authoritative DNS is hosted by Cloudflare. Create a Cloudflare API token restricted
to that zone, with **Zone → Zone → Read** and **Zone → DNS → Edit**. Caddy uses it
to create and remove certificate-validation TXT records and renew the certificate.
Allow outbound HTTPS and DNS queries from Caddy to its public propagation resolvers
(1.1.1.1 and 1.0.0.1).

1. Choose how clients resolve the hostname. The installer can create a DNS-only
   Cloudflare A record for you if you opt in. This publishes the controller's
   private IPv4 address in public DNS. If your resolver blocks public DNS answers
   containing private IPs, or you want private DNS records, use your LAN or VPN
   DNS to point the hostname to the controller instead. Inbound port forwarding
   is unnecessary for DNS validation.
2. At the interactive installer prompt, enter the hostname and choose whether to
   create the Cloudflare A record. For a scripted installation with automatic DNS:

   ```sh
   sudo bash /tmp/iclusters-install.sh --trusted-hostname dashboard.your-domain.com \
     --cloudflare-token-file /root/iclusters-cloudflare.token --cloudflare-dns
   ```

   Use an absolute path to a private file containing only the scoped token. For
   interactive setup, omit the token file and enter the token when prompted.
   Omit `--cloudflare-dns` if you manage the address through LAN or VPN DNS.
3. On an existing LAN installation, update first and run the same setup directly:

   ```sh
   sudo iclusters update
   sudo iclusters trusted-https dashboard.your-domain.com --cloudflare-dns
   ```

4. Share the verified hostname and port with users. On the default installation
   this is `https://dashboard.your-domain.com:6002`. The first visit at this new
   address may require signing in again. Certificate trust needs no device profile.
   The original LAN address and connector configuration continue to work. After
   successful setup, installer, `iclusters status` and `iclusters setup-link` output
   prefer the verified hostname. Certificate setup is not presented as a per-user
   task on the Settings page.

Automatic DNS reuses a matching DNS-only A record. If the hostname already
points elsewhere, choose a different hostname. Setup verifies the certificate
and API locally, then checks the HTTPS URL through the controller's configured
DNS. Confirm that the URL also opens from a client on your LAN or VPN. If issuance is pending, Caddy will retry. Check
`sudo iclusters trusted-https dashboard.your-domain.com --check` (read-only) and
`sudo docker compose logs --tail=50 caddy` in `/opt/i-clusters`. To rotate a token,
rerun the setup for the same hostname. The token resides in a restricted file
mounted only into Caddy and is included in encrypted controller backups.

If the initial verification timed out, the previous browser link stays selected.
Once issuance and DNS are ready, run
`sudo iclusters trusted-https dashboard.your-domain.com --activate` to select the
verified hostname without re-entering the token.

Other DNS providers can continue to use the existing public ACME installation
with reachable HTTP or TLS validation as described above. Direct LAN IP access
continues to use the device trust instructions above.

New installations detect the VM address and configure HTTPS at `https://VM-IP:6002`. Existing LAN installations migrate during a software update, preserving passwords and tokens and saving `.env.before-https-6002`. Caddy keeps its certificate authority in the existing Docker volume. Public domain configurations retain their chosen ports and certificate settings. No environment-file or Caddyfile edits are required. HTTP uses auxiliary port 6003; open the HTTPS address explicitly after migration.

Browsers and manually paired nodes must trust Caddy’s local CA. Automatic SSH node pairing transfers the public CA into that connector’s configuration and keeps certificate verification enabled without changing the node’s global trust store. Export it with `sudo docker compose --project-directory /opt/i-clusters -f /opt/i-clusters/docker-compose.yml exec -T caddy cat /data/caddy/pki/authorities/local/root.crt`. Install the certificate in the client’s trusted root store. i-Clusters cannot automatically alter trust stores on users’ computers. Existing paired agents using an old address need to reconnect using the new HTTPS address.

## Source release operations

Published by The Adekola Team. Follow the [release policy](docs/release-policy.md), [compatibility scope](docs/compatibility.md), [operations guide](docs/operations.md) and [acceptance checklist](docs/acceptance-checklist.md). Optional MFA is user-controlled under Settings → Security. Use the HTTPS endpoint for Secure browser cookies and screen-awake support. Screen locks are best effort; server-side jobs remain independent.

### TrueNAS certificate options

The connection form requires an HTTPS endpoint, API key and API protocol. New connections verify the server certificate by default. For a private CA, provide the trusted public CA certificate in Advanced certificate settings. With verification off, HTTPS encrypts traffic but does not verify server identity. Enable verification to use the system trust store or an optional private CA. Existing CA-based configurations retain verification unless explicitly changed. The setting applies to individual API requests and batched dashboard reports; it never disables TLS verification for other integrations.

For environment-based verified connections, set `TRUENAS_VERIFY_TLS=true`. If using a private CA, also set `TRUENAS_TLS_CA=/run/iclusters/ca/truenas-ca.pem` to its mounted public certificate file.

### Automatic Proxmox node pairing

Under Pair a Proxmox node, select a discovered node and choose **Connect Automatically with SSH**. SSH host keys are checked automatically against persistent known-host records (new endpoints use first-contact trust). Enter a Linux root or sudo account password, approve installation and submit. See [automatic SSH host verification](docs/automatic-ssh-host-verification.md) for enrollment and changed-key handling. An @pve login is not a Linux SSH account. The selected node IP is read from the saved Proxmox connection and rechecked on submission. Setup checks the actual node hostname and installed Proxmox tools before creating pairing credentials. It transfers the bundled connector through the verified SSH connection, starts only its connector service and reports success after a matching fresh heartbeat. No VM, CT, Docker engine or operating-system package is restarted or upgraded.

The standard installer and updater export only Caddy's public local root certificate into `secrets/ca/controller-ca.pem`, already mounted read-only into the API. Automatic setup transfers that public certificate into the connector's root-protected configuration. Publicly trusted controller certificates use normal system trust. A controller using another private CA must supply the appropriate public CA at this path. Private keys are never exported. The configured `WEB_ORIGIN` must be the HTTPS origin reachable from the node.

Setup refuses existing connector files or an existing node registration. Recheck or update an existing connector rather than overwriting it. Failed service installation removes newly created connector files; uncertain or interrupted installation requires inspecting the host before retrying. A missing heartbeat is shown as unverified, never as success. In-progress tracking is in memory; if the API restarts, inspect the node and existing connections before attempting a new installation. Credentials are not persisted. Manual pairing remains available for standalone Docker hosts and as a fallback.

### i-Clusters Mobile workspace

Open Account > Profile to display the browser and mobile connection QR codes. The QR codes contain only the current trusted HTTPS controller address (and the current cluster path, if applicable), never an owner setup token or authentication secret. The standalone mobile app can handle its connection scheme, and its in-app scanner can read either QR format. Confirm the controller address on the phone before signing in.

The Expo mobile app receives version-1 read-only summary messages from the authenticated dashboard. Management actions remain on existing pages with unchanged role, session and action-confirmation enforcement. No new public API, extra port or mobile credential store is necessary. Older controllers continue working in WebView mode; native summaries require the updated controller. Verify TLS, login, sign-out, cluster switching, role restrictions and all relevant controls on a real phone before distribution.

#### Mobile notifications and discovery

The HTTPS-only /api/mobile/discovery endpoint provides a non-sensitive product/protocol marker, with no credentials, host inventory, or setup secrets. Native LAN discovery is opt-in and restricted to the current authorised private IPv4 /24 range on the default HTTPS port 6002. If your controller uses another port, VLAN, or a hostname-only certificate, use the verified address or QR code instead. Never bypass TLS validation.

Continuous monitoring is performed by the existing controller and its cluster workers, independently of mobile app uptime. In the signed Expo app, sign in to a cluster and use the mobile bell control to explicitly register, test or disable push notifications. Delivery uses the fixed HTTPS Expo Push Service endpoint. Registration is bound to a real user session, current cluster access and existing alert permissions. The controller periodically removes expired or revoked registrations. Push data is limited to a generic alert notification, not infrastructure names, IP addresses, credentials or alert details. The server stores the device routing token in its protected runtime state; treat runtime backups as sensitive. Expo, APNs and FCM process push routing data, and an accepted ticket is not proof of receipt on a device.

Allow outbound HTTPS to exp.host only if native push is desired. The mobile release owner must configure the matching Expo EAS project, FCM and APNs credentials. Enable push security at the Expo project only if the controller is configured to use its matching EXPO_PUSH_ACCESS_TOKEN environment variable; do not expose or log this credential. Existing notification preferences still govern delivery, and the native path sends new warning/critical alerts in immediate or digest mode outside quiet hours, and recovery notifications for previously delivered alerts when recovery delivery is enabled. Repeat reminders remain on existing channels. Other notification channels continue to operate unchanged. Explicit logout/revocation disables further server-side delivery for that session; an already accepted push may still appear. Mobile background checks are optional reachability checks, not an alternative to controller monitoring.

Physical Android and iPhone testing, including app-closed delivery, certificate trust, role boundaries and management controls, is required before release.

#### Local Bonjour discovery

The controller can optionally advertise the configured HTTPS port using the local DNS-SD service type _iclusters._tcp. Install avahi-daemon on the Debian/Ubuntu controller host if required, then run:

```sh
sudo iclusters discovery enable
sudo iclusters discovery status
# To stop advertising:
sudo iclusters discovery disable
```

Enable discovery only on a trusted local network. Configure Avahi's interfaces and local firewall/VLAN policy before advertising; do not expose mDNS to the internet. Advertisement contains product/service type and HTTPS port, not credentials or authentication links. Rerun enable if the dashboard port changes. The mobile native Bonjour browser checks the current private IPv4 /24 and verifies the controller over trusted HTTPS. A hostname-only certificate may require the existing trusted URL or QR code instead. Native discovery is optional; ordinary HTTPS access is unaffected.

Mobile push recovery and digest delivery use existing controller preferences, UTC digest boundaries and quiet hours. Recovery is sent only for alerts previously delivered to that registration and never for an unverified manually closed condition. Existing authorization, severity filtering, retry backoff and notification receipts still apply. Messages remain generic to avoid exposing infrastructure details. The app-store check requires the matching published application. A signed release and physical-device validation remain separate requirements.
