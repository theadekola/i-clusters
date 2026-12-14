# Support and troubleshooting

For usage questions and reproducible bugs, use the [support centre](https://www.i-clusters.com/support.html) or the [project issue tracker](https://github.com/theadekola/i-clusters/issues). Follow the [security policy](../SECURITY.md) for confidential reports. i-Clusters is an independent project. Provider support and i-Clusters support are separate.

Include the installed revision and channel from Settings → About, controller OS, provider version, affected page, account role, expected result, actual result and the first diagnostic message. Remove passwords, tokens, cookies, recovery PINs, private keys, identifying logs and private network details.

| Symptom | First check |
| --- | --- |
| API inventory loads but a task is denied | Check the account role in i-Clusters and the effective provider token permissions at the affected resource. See [Proxmox permissions](proxmox-connection.md). |
| A certificate fails verification | Check the endpoint hostname, expiry and issuing CA from the controller. Install the public CA or select the correct trusted endpoint. See [production configuration](../PRODUCTION.md). |
| SSH reports a changed key | Verify the new fingerprint independently on the trusted console, then use the owner’s [revocation and replacement workflow](automatic-ssh-host-verification.md). |
| A sensor or node report is empty | Check connector readiness, collection time and hardware sensor availability. See [hardware monitoring](hardware-monitoring.md). |
| Docker or TrueNAS reports an unavailable action | Check the selected host, credentials, method support and provider task result. See [compatibility](compatibility.md) and [Docker update restrictions](docker-image-updates.md). |
| An update or restore stops | Capture the last reported stage, installed revision and updater journal. Check the [upgrade and recovery procedure](../deployment/SECURITY-AND-RECOVERY.md) before retrying. |

For release evidence, consult the [release policy](release-policy.md) and [acceptance checklist](acceptance-checklist.md). A passing automated restore on disposable data and a successful restore of your own infrastructure are separate results.
