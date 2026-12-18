# Managed guest SSH keys

An owner can set up persistent Shell and SFTP access to a Linux VM or LXC container. Each owner gets a separate Ed25519 key for each guest in the selected cluster. Node credentials, Proxmox Console access and separate approvals for infrastructure actions stay unchanged.

## Enrol a guest

1. Open i-Clusters over HTTPS and go to **Settings → Connections → SSH Key Manager**. You can also choose **Set Up SSH Access** in the guest's connection dialog.
2. Select the running guest, enter an **existing** Linux account and check the SSH port. Prefer an ordinary account with only the permissions you need. The manager does not create users. Proxmox must report a current IPv4 address for the guest. A VM generally needs the QEMU guest agent.
3. Choose **Check host key**. In the trusted Proxmox console of that guest, run the following command and compare the displayed SHA256 fingerprint with the matching host key.

   ```sh
   for key in /etc/ssh/ssh_host_*_key.pub; do
     ssh-keygen -lf "$key"
   done
   ```

4. Stop if the fingerprint or address differs. If both match, choose **Confirm and generate key**.
5. Choose one way to install the public key.
   * If this account already accepts SSH passwords, enter its password once and choose **Install and verify**. The manager does not retain this password.
   * If password login is blocked, use the Proxmox console. Sign in as the selected guest user, check `whoami`, run the generated command once and choose **Verify installed key**. Copy only the command for this guest. A guest with `PermitRootLogin prohibit-password` can accept an authorized root key when its other policies allow it. Keep root password login disabled.
6. Wait for **Active**, then open the guest from Shell or SFTP. Activation clears your previously saved passwords for both tools on this target. Manual login remains available if authentication fails.

The guest needs SSH public key authentication, a writable home directory, and the standard `~/.ssh/authorized_keys` location. Automatic edits use a POSIX shell, Linux file utilities and `flock`. A restricted shell or custom key provider may require manual management. SFTP also needs a working SFTP subsystem. SSH network reachability and host verification are still required.

## Maintenance and recovery

* **Test connection** checks SSH authentication. **Rotate key** installs a replacement and verifies it before removing the old entry. If interrupted, retry rotation or choose **Retry cleanup**. Keep console access until cleanup finishes.
* **Revoke key** disables reuse first, closes this owner's guest sessions and attempts to remove the managed entries. If the guest is offline, use **Retry removal** once reachable. For manual recovery, remove every displayed managed key from the selected user's authorized keys, preserve unrelated entries and confirm removal in the manager. Forgetting the local copy cannot remove a remote key.
* Revoke access before deleting an owner, removing a cluster, rebuilding or moving a guest, or changing its address. Check restored snapshots for old authorized keys. Review `ssh.key.*` events in the audit log.
* The controller stores private keys in the cluster data directory in `managed-ssh.json`, encrypted with AES-256-GCM using a profile-specific key derived from `JWT_SECRET`. Protect the data directory and back up the secret separately. A changed or lost secret or profile identity can make the vault unreadable. Revoke and re-enrol keys when changing these values. If recovery is impossible, remove the corresponding public keys through trusted guest consoles before setting up new access.
