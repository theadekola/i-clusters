# Automatic SSH host verification

SSH dialogs automatically obtain and check the server host key. The manual fingerprint panel and its checkbox are no longer needed. Verification is mandatory before an operation, and the SSH handshake checks the key again before credentials can be sent. An unavailable host, corrupt trust record, changed key or mismatch with an existing saved connection blocks the connection.

Existing verified saved SSH fingerprints constrain enrollment. Other new endpoints use trust on first use: the first observed public host key is recorded, and all subsequent connections must match it. First contact establishes trust; it is not independent proof of the server's identity. Enroll new endpoints over your trusted LAN or VPN, or retain an already verified saved connection. Password/root/sudo approval and installation consent remain separate requirements.

The persistent registry is `runtime/ssh-known-hosts.json`, restricted to the application account. It contains public fingerprints and endpoint addresses, not SSH passwords or private keys. Keep it with the controller runtime and recovery backups. Host and port identify an endpoint, and changing an address creates a new endpoint. Host-key algorithm changes can also require a deliberate trust update.

## Replace a changed key

For a VM, CT or node, open Connection Settings over HTTPS as the owner. Confirm the address and port first. Investigate unexpected changes. Revoke SSH verification only after confirming the previous key should be retired. Revocation applies to the endpoint and blocks new connections. Close existing shells and transfers separately.

The controller reads the new public key without sending login credentials. Compare the displayed SHA256 fingerprint against the matching host key on the trusted console. Repeated network probes alone cannot prove host identity. If the fingerprints match, click **Verify and replace** once. No fingerprint entry is needed. The controller probes again, rejects a changed or previously revoked key, saves the matching key and rechecks it before enabling Connect. Sign in separately.

If there is no new key, check the SSH service and endpoint, then select **Refresh**. If the fingerprint differs, leave the host revoked and investigate.
