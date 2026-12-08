# Customer certificate enrolment

Each installation uses its own configured controller address and persistent Caddy CA for LAN TLS. No customer IP, root key, CA fingerprint or trust store is shared. Publicly trusted DNS-validated HTTPS remains the preferred option where available.

Open Settings → General → Network Security → CA certificate. The same-origin certificate page displays the current controller address, fetches only the public root, calculates SHA-256, and enables download only after matching a fingerprint obtained independently. A browser cannot establish its own initial trust or change OS trust. If the controller is not trusted yet, use a trusted console or administrator transfer instead of accepting warnings.

On the controller, run `sudo iclusters certificate --fingerprint` to read the configured LAN root SHA-256. Export the public root with `sudo iclusters certificate` and the Apple profile with `sudo iclusters certificate --apple-profile`. Keep the root private key inside protected Caddy storage. Preserve that storage on upgrades and restore. Caddy renews leaf certificates using the same CA.

The Windows helper is reviewed PowerShell source, not a signed desktop installer. Obtain it from a trusted source, follow local execution policy, and launch an elevated PowerShell for the LocalMachine store. Pass the public root and independently checked fingerprint. It checks the CA and validity, asks for explicit approval, writes only the exact root, and confirms store presence. Removal uses the exact SHA-256 fingerprint and requires confirmation. Inspect does not change trust. CurrentUser is an explicit alternative. Use Group Policy or MDM for managed fleets.

Linux/macOS and mobile use their OS trust controls. iOS requires full trust approval; Android may restrict user roots. Trust is not inferred from a downloaded file. Verify the actual dashboard address over HTTPS without bypassing errors. A changed address must be covered by a newly issued certificate; configure the controller's chosen origin on the host before reconnecting. Do not replace a root automatically when its fingerprint changes.

No signed helper, unattended installation, device fleet inventory, general-purpose CA import/rotation service, or live-device trust test is claimed by this change.
