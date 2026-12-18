# Changelog

## v1.0.2

See the [release notes](docs/releases/v1.0.2.md).

## v1.0.1

See the [release notes](docs/releases/v1.0.1.md).



## Changes on main

- In light mode, every section and tile has a grey edge and a soft smoke shadow so it stands out from the page.

- Explain why an SSH or shell connection cannot be reached: SSH not running, a firewall dropping the connection, no route, an address inside the controller’s own Docker network, or a port with no SSH server, each with the fix and the Proxmox console as a fallback. Pages use the plain dark or light theme colour as their background by default. An unreachable controller now reports “Cannot connect to i-Clusters. Check the connection and retry.” instead of the browser’s “Failed to fetch”, and connection messages are corrected in French, Spanish, German and Portuguese.

- Open every sign-in and Settings → About quick link in a new browser tab. Keep commands, Dockerfile text and configuration values verbatim in every language, translate log-viewer placeholders, and translate multi-line messages as whole sentences. Remove the unreachable assistant page and the `motion` dependency, split framework chunks for better caching, patch `semver` and `vite`, declare Node.js 24, type-check the API and run every database-backed test in CI, keep the web image on the nginx stable branch, move root-level guides into `docs/`, and format sources with Prettier.

- Install the controller in a dedicated, unprivileged Debian 12 or 13 LXC container on Proxmox VE. See the [CT preparation and installation guide](docs/debian-lxc-install.md).

- Adopt Apache License 2.0 for first-party software and link the verified source release and public website policies from Settings → About.

- Keep Docker connection status beside its host title, add Storage Configuration summary cards with explicit data coverage, remove duplicate Shell/SFTP/Users paths, and remove legacy Docker/Network tab font overrides.

- Align Monitoring provider links with its actions; standardize typography throughout pages, tabs, cards and controls; name collapsed navigation links; document the scope of live audits and customer acceptance. Patch Vite to 6.4.5 and require full responsive route checks in CI.

- Keep acknowledged conditions in the Active Alerts view until resolution, align alert filter rows on desktop, and omit PR-number suffixes from software update notes.

- Consolidate Traffic Analysis refresh with its filters, remove traffic export buttons, and place backup period selectors beside actions without redundant Browse Archives shortcuts.

- Add browser certificate setup under Security with bounded public-root download, SHA-256 verification and device trust instructions. Keep device trust explicit and preserve the existing Caddy authority.

- Remove text underlines from buttons and button links in all interaction states, preserving keyboard focus and ordinary text links.

- Add a dedicated Backup Archives tab and recovery-test popup, simplify backup overview actions, use popup inspection and discovered restore destination selectors.

- Add Motion-powered popup and dropdown entrances, smooth sidebar transitions and button feedback with reduced-motion support.

- Keep storage row, keyboard and capacity selections separate from inspection; only explicit eye actions open pool and disk popups.

- Open storage pool and disk inspection in eye-action popups, expand the tables, and align dataset editor actions in a dedicated footer.

- Show a two-letter language code between header alerts and the user profile. The header and Settings menus list native language names, including English (UK) and English (US).

- Restore CPU, memory and Resource Usage charts by preserving chart children and SVG definitions through localization.

- Remove resting icon backgrounds throughout the interface and retain hover and keyboard-focus highlights.

- Restore the original page and system image icons used before PR #191.
- Add five complete bundled interface language packs with regional flag images, persistent live switching and build-time coverage checks.

## v1.0.0 source release

Version 1.0.0 is distributed from source. Automated checks cover installation, browser functionality and controller recovery. See the [v1.0.0 release notes](docs/releases/v1.0.0.md).

- Unified Proxmox VE, Docker and TrueNAS inventory with supported infrastructure management, backups, monitoring and notifications.
- Responsive pages and tabs, consistent pending indicators, automatic SSH pairing and separate restart/update review popups.
- MFA, recovery codes, revocable sessions, encrypted configuration, SSH/SFTP tools and read-only multi-provider AI assistance.
- Durable Docker update recovery, encrypted off-host controller backups and upgrade rollback tooling.
- Correct node-assigned storage inventory, plain Docker host names and direct TrueNAS connection setup.
- Patched Caddy go-jose and HTTP/2 dependencies, verified runtime module identities and container security gates.

## Pre-v1 development history

Earlier 3.x version labels were used during development. Their dated notes are retained for traceability: [3.1.0-rc.1](docs/releases/v3.1.0-rc.1.md), [3.1.0-rc.2](docs/releases/v3.1.0-rc.2.md) and [3.1.0-rc.3](docs/releases/v3.1.0-rc.3.md). Dated audits describe the revisions reviewed. The original tags, assets and commit history remain available.
