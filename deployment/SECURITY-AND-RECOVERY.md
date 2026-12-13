# Account security and installation recovery

## Optional MFA

Each signed-in user can open Settings → Security → Account security and select Enable MFA. Enter the current password, add the displayed setup key to an authenticator app, and verify a six-digit code. MFA remains off until that verification succeeds. Save the ten recovery codes somewhere outside this controller. Each code works once; generating replacements invalidates the old codes. Enabling MFA or replacing recovery codes revokes other sessions while renewing the current session. Disabling MFA and changing a password require the password and a second factor when enabled, then require a new sign-in.

The session list allows users to revoke their own devices. Revocation also closes associated SSH sessions and grants. Browser refresh credentials use an HttpOnly, Secure, SameSite cookie. Use the HTTPS controller endpoint, not plain HTTP. Remember this device retains the original fixed ten-day deadline; refreshing credentials does not extend it. Authenticator secrets and Docker operation checkpoints require the original JWT_SECRET. Preserve that key in encrypted backups.

For a forgotten password, open **Forgot password?** on the HTTPS sign-in page. On the private console of the i-Clusters controller VM or CT, run `sudo iclusters recovery-pin` (omit `sudo` as root). Enter the account username at the prompt. Use the six-character PIN only on your own controller. Never send it to support.

The PIN expires after ten minutes, five incorrect entries or replacement. Verification exchanges it for a single-use, five-minute reset session. Changing the password revokes sessions and remembered devices and keeps MFA enabled. Use the new password to sign in again.

Eleven incorrect passwords from one source within successive 15-minute inactivity windows pause password sign-in for that source for five minutes. A successful password clears the count. The API holds these counters in memory, so restarting it clears them. Users behind the same address can share the pause.

A root administrator with host-console access can run `iclusters recover-account USERNAME` to reset a password without putting it into shell arguments. Add `--reset-mfa` only for an approved account recovery. This invalidates all sessions and records the recovery in the audit log.

## Installation and screen behavior

Software upgrades and Docker installs request a screen wake lock while their installation view is visible. Operating systems, battery settings and browsers may refuse or release it. Leaving the page or completing the operation releases it. No installation should depend on keeping a phone screen awake. This cannot prevent a host power failure or guarantee application compatibility after an image update.

Docker installations run on the controller with encrypted, durable progress. Closing or reloading the browser does not cancel the operation. After an API restart, interrupted replacements remain locked against duplicate updates. The explicit recovery action checks the original and replacement identities before restoring the original or verifying a completed replacement. Ambiguous states require inspection on the Docker host. Recovery never deletes volumes. Changes an application made to its own data require application backups; reverting a container image does not reverse a data migration.

## Controller backups

Install `age` from the operating system package repository and keep its private identity separately from the controller. Back up using a public recipient:

```sh
iclusters backup /absolute/off-controller-backup-directory age1YOUR_PUBLIC_RECIPIENT
```

This briefly pauses API and HTTPS services for a consistent database/runtime snapshot. It includes the database, runtime configuration, encryption keys, deployed source revision, offline Git history and local HTTPS authority. Transfer the encrypted archive off the controller. This is separate from VM/container backups and does not back up provider application volumes.

Restore to a NEW directory on an isolated host:

```sh
bash deployment/controller-restore.sh /path/controller.tar.age /path/private-age-identity /new/controller-directory
```

New backups retain the update branch and its upstream, including when the two names differ. Restoring a pinned installation keeps that revision pinned. For an older backup, restore looks for a unique remote branch containing the saved revision. If the remote is offline or the history is ambiguous, the restore finishes pinned. Supply the original branch name as a fourth restore argument to select it explicitly.

The command verifies archive checksums, creates isolated Compose volumes, restores offline Git history and the database, and validates saved encryption keys. Prior sessions and recovery codes are invalidated. Application services remain stopped. Isolate provider networks and review domain/ports before starting the restored controller. Sign in with the authenticator, generate new recovery codes, then perform the planned acceptance checks. Never run the CI drill helper on an installation containing real data.

## Software upgrades

The standard `iclusters update` flow takes a private local database/runtime recovery point, retains the current API/web/Caddy/PostgreSQL images, and restores those images and database if the replacement fails health checks. Local recovery points are under `/var/backups/iclusters`; manage their retention and free space explicitly. They are not an off-host backup. Maintenance blocks provider writes during the upgrade. Finish outstanding Docker operations before the first upgrade from an older release that lacks durable operation checks.

The release checks exercise service availability, an isolated encrypted controller restore and MFA sign-in. On your deployment, verify each configured provider on disposable resources, restore a fresh VM or container, check its data, and exercise the browsers your operators use. Record physical disk, LAN permission and security review results for that installation. Use a dedicated controller per customer.
