# Release and maintenance policy



## Source release and verification

The source tree identifies its version separately from publication. Check GitHub Releases for the latest published version. Package manifests, root lockfile entries, build metadata and release notes identify the application version. The Git revision and build number distinguish builds of that version.

The [release notes](releases/v1.0.0.md) link to a passing check run. Each run reports its own source revision, test outcomes, deployment and recovery checks, component inventories and image scan results. Operators can review [workflow runs](https://github.com/theadekola/i-clusters/actions/workflows/checks.yml) for later changes. Scan reports include any unfixed findings.

## Installation channels and tagged releases

The default installer and updater accept only the latest published non-prerelease GitHub Release with a matching semantic-version tag and source version, contained in the stable branch history. Ordinary main, develop and staging commits do not trigger stable notifications. Existing tracked installations default to stable after this migration is installed; a detached checkout remains pinned. Explicit development installation uses `--development` and follows the cloned branch; never use this option on customer controllers.

[GitHub Releases](https://github.com/theadekola/i-clusters/releases) lists published tags and downloadable assets. Publication is manual: use the [Release Manager](release-manager.md) on stable with the exact accepted revision. The application and installer workflow reads the prepared version automatically when publish_version is auto, or accepts the matching explicit version. The publication job requires passing application and LXC checks, successful Windows and catalogue runs for the same commit, a production environment, and a private reviewed RELEASE_ACCEPTANCE_JSON secret for the same source revision and version. Configure repository and environment protections before enabling publication. A secret record is a human attestation, not independent proof of testing. The 3.x tags identify archived development builds that preceded the v1.0.0 source release.

Keep a verified encrypted off-host controller backup, preserve original encryption keys and finish active Docker operations before maintenance. The new upgrade rollback protects the consistent local controller state but does not reverse operations already submitted to providers or data migrations in their applications. See the [recovery guide](../deployment/SECURITY-AND-RECOVERY.md).

## Before a commercial release

Select one source revision and verify the checks and scan reports for that revision. Record the installed revision in the acceptance record. The stable installer follows published versions only. Give customers a reproducible installation reference and document how to update or roll back from that build.

| Release gate | Evidence to review |
| --- | --- |
| Provider permissions and stages | On staging, test denied roles and the advertised Proxmox, Docker and TrueNAS operations with the versions and permissions you intend to support. |
| Restore and rollback | Restore a guest and the encrypted controller onto isolated infrastructure. Rehearse the controller upgrade and rollback with representative state. Record recovery time and verify data and login afterwards. |
| Security and operations | Review dependency findings from the release revision, obtain an independent authenticated security review, and confirm support contacts, maintenance, retention and incident responsibilities for the offering. |
| Performance and devices | Measure report freshness, latency and resource use at the intended fleet size. Test supported browsers on physical devices. Verify actual Android and iOS builds on physical devices before offering them commercially. |
| Published documentation | Verify the live website guides and each in-app documentation link against the release, including initial login, provider setup, upgrades and recovery. |

Record evidence privately using the procedure below. Publish the commercial offering after the relevant reviewers accept the results for the selected build.

## Private acceptance evidence

Release verification is recorded against the tested source revision. For each customer installation, use the [deployment acceptance procedure](commercial-acceptance.md) to record provider versions, guest restore results, physical-device and load tests, and the independent security review. The reviewer examines the evidence and signs off the installation.

## Branch promotion and migration

- Individual changes target develop. Promote develop to staging with a merge commit. Test the exact candidate on an isolated controller. Promote staging to main and stable preserving ancestry; stable must contain the tested revision, and publication checks must run on its exact commit. Prefer fast-forward promotion or merge the stable tip back into staging before approving a new acceptance record.
- Protect develop, staging, main and stable from direct pushes, force pushes and deletions. Require all relevant CI jobs, and protect v* tags against updates/deletion. Configure production reviewers and grant tag creation only to the release publisher. Do not use squash merges between permanent branches.
- Do not publish an initial stable version until the current installed main histories are reachable from it and the release version is incremented. The first migration is a deliberate reviewed update for legacy installations. Existing old updater binaries cannot be remotely made release-aware before they are upgraded. Freeze ordinary main merges until the migration is validated and deployed. Never reset a customer's checkout or database to force ancestry.
- New stable installations require a published release and fail closed without one. The public installer URL must point to reviewed stable source after migration. A root operator can explicitly opt into the tracked development branch using local Git configuration; default is stable. The stable updater rechecks the exact published version immediately before install; a withdrawn or changed release requires review again.
- Release integrity currently relies on GitHub HTTPS, protected tags and exact source checks; this is not cryptographic publisher signature verification. Retain existing controller recovery and backup procedures. Do not bypass CI or publish secrets in public artifacts.
