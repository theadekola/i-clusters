# Privacy and data handling

Updated 31 December 2026.

This document describes the i-Clusters application's data flows. It is not a privacy notice for every independently operated installation. The person or organisation operating an installation decides its access, connected systems, retention, backups and any additional proxy or hosting logs. Contact that operator about data on their instance.

The [website Privacy Policy](https://www.i-clusters.com/privacy.html) covers information the public site receives, including support messages, feedback and aggregate usage reports. Direct website privacy requests to [Contact Us](https://www.i-clusters.com/support.html) or support@i-clusters.com.

## Information processed

| Information | Purpose and location |
| --- | --- |
| Account name, username, optional email, role, status and password hash | Authentication and access control in the controller's PostgreSQL database; passwords are hashed with bcrypt |
| Refresh-token hashes, device/session identifiers, user-agent descriptions, expiry/revocation dates, approval and audit records | Session rotation, user-controlled revocation, authorization and recorded actions in PostgreSQL |
| Encrypted authenticator keys, last-used counters, pending login challenges and hashed one-time recovery codes | Optional MFA authentication and recovery in PostgreSQL |
| Provider inventory, hostnames, addresses, measurements, alerts and activity | Infrastructure management and local persisted runtime state |
| Supported integration secrets and saved connection details | Server-side connection configuration; supported credential stores encrypt secret values using deployment key material |
| SSH/SFTP credentials and terminal/file data | Authenticated operations against the selected target; Shell and SFTP have separate encrypted saved credentials scoped to account, cluster and target, with a fixed 48-hour deadline from saving |
| Legacy assistant data | Earlier installations may retain encrypted conversations and provider configuration in the API data directory and its backups |
| Browser access tokens, session markers and preferences; HttpOnly refresh cookie | Sign-in and preferences; short-lived access tokens and preferences use local/session storage, while browser refresh credentials use a Secure, HttpOnly cookie |
| Guest maintenance restart records | The controller stores the initiating account, cluster and guest identifiers, power state, task receipt, timestamps and progress in PostgreSQL so the operator can resume a restart. |
| Encrypted Docker operation journal | Installation checkpoints and recovery, including configuration required to restore the original container |
| Notification delivery records | Local delivery queue/history, errors and captured alert information |

Infrastructure names, IP addresses, logs, filenames and prompts may contain personal or confidential information. Exports and backups can contain this data. Not every application state field or audit record is encrypted; protect the server and backup storage. Never upload environment files or unredacted logs to public issue reports.

## Requests outside the installation

- Proxmox, Docker, TrueNAS and SSH targets receive the configured requests needed for their connected features.
- Enabled Discord, Telegram, SMTP, Slack, Teams, Pushover, Gotify, custom webhook or IFTTT channels receive alert/source/details and recovery messages. Tests send a user-confirmed request to the configured destination. Custom receivers and IFTTT applets can perform downstream actions.
- The internal Redis cache holds selected cluster measurements for up to two minutes.
- The optional host updater contacts the configured Git upstream, normally GitHub. Installation/build/update tooling also downloads selected packages and container images.
- External documentation and repository links open their respective sites when followed.

## Product usage and voluntary feedback

The controller automatically counts authenticated section visits and selected restore and snapshot API outcomes for product improvement. Each installation sends monthly totals hourly to www.i-clusters.com along with an installation key that changes every month and the software version. The receiving service estimates installation country from the controller's connection through Cloudflare. Queued operations count as accepted requests. Account IDs used for counting distinct active accounts stay in the local database. Only the current and preceding reporting months are retained locally.

Daily reporting is optional and is off by default. In **Feedback & usage**, select **Include my activity in daily usage reports** to include future activity in a separate daily aggregate. Daily reports contain the UTC date, software version, account count, permitted event counts and a random installation report key that rotates every day. Account IDs never leave the controller. The latest 31 UTC days are retained locally so pending reports can be retried hourly. Monthly and daily totals overlap; they are not combined or treated as unique people. Earlier monthly activity is not reconstructed into daily reports. Disabling monthly reporting also disables daily reporting.

Open **Feedback & usage** on any signed-in page and clear **Include my activity in usage reports** to stop future counting for your account. Operators can disable usage reporting across the installation by setting `ICLUSTERS_USAGE_REPORTING=off` in the API environment and recreating the API container. Previously aggregated totals may persist. The website receives the network connection through its hosting providers.

Feedback is optional and works independently of usage reporting. Before sending, the form shows the category, message, optional reply email, page and version. Submissions go to the private website administrator inbox. Avoid including credentials or infrastructure details.

## Browser storage and sessions

Remember this device has a fixed ten-day deadline from successful sign-in; activity and rotation do not extend it. Browser refresh credentials use a Secure, HttpOnly, SameSite=Strict cookie. Remembered access/session markers use persistent storage; unchecked access/session markers use tab storage and the configured browser inactivity timeout. Explicit sign-out revokes the current server session and clears browser credentials. Users can revoke other sessions, change their password and manage optional MFA under Settings → Security. Legacy sessions without device identity revoke all sessions on explicit sign-out. Submitted jobs continue independently. Native/legacy API clients can still receive refresh tokens in response bodies. See [browser sessions](docs/browser-sessions.md).

## Retention, access and deletion

Different stores have different lifetimes. Header activity is bounded and notification previews are limited; audit/database records, exports, backups, configuration files and external deliveries can outlive those views. Expired MFA challenges are cleaned at startup; device-session rows older than 30 days past expiry are cleaned at startup. These are not universal retention rules. There is no universal automatic erasure period or complete user-data deletion workflow.

Saved Shell and SFTP credentials expire 48 hours after saving. Reuse does not extend that deadline. Sessions opened with those saved credentials are rejected at expiry and disconnected by the cleanup loop. Legacy saved records without a save time require a fresh password. Credential expiry is independent of the i-Clusters account session.

If you upgraded from an earlier build, include legacy assistant data in your controller and backup retention policies. Review any information previously shared with a configured provider under that provider’s retention terms.

The operator should define retention, restrict administrator access, remove unused connections and accounts, and manage database/runtime/backups consistently. Disconnecting an integration stops i-Clusters's use of its saved configuration; it does not erase messages or resources already created on an external service. Browser sign-out is not deletion of server data. Requests for account information, correction or deletion must go to the installation operator, who must also consider applicable obligations and backup retention.

## Security and changes

See [SECURITY.md](SECURITY.md) for controls, limitations and vulnerability reporting. This document will change when application data flows change. Operators providing i-Clusters to other people should publish their own contact details and deployment-specific privacy information rather than presenting this project document as their complete notice.
