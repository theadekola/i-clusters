# i-Clusters Release Manager

Public releases use MAJOR.MINOR.PATCH only. The archived 3.x release candidates are not stable version baselines. The source baseline is 1.0.0; the first patch preparation is 1.0.1 if no newer stable tag is reserved.

## Prepare a numbered candidate

After the workflow has reached the default branch, open GitHub Actions, select i-Clusters Release Manager, Run workflow, choose develop, operation prepare, then patch (default), minor or major. Preparation checks the current package version and all stable tags/releases, rejects another pending candidate, updates package and lockfile versions, generates release notes and validates them. The workflow creates a dedicated release/prepare-v branch, never pushes a protected branch, and never publishes anything. Open the preparation PR using the link in the run summary; edit generated notes as necessary. Optionally configure RELEASE_MANAGER_TOKEN as a development environment secret with fine-grained access to this repository (pull requests write, contents read); it can create the PR so its normal checks run without relaxing repository-wide Actions permissions. Do not put this token on controllers. The token is optional.

Keep only one candidate in flight. After a failed or abandoned preparation, inspect and close any related PR before deleting its feature branch. Do not delete published version tags. Branch rules still require review and CI; do not bypass them.

Before the workflow is on main, use an authenticated administrative checkout (not a controller) and the same preparation script on a new branch from reviewed origin/develop:

    git fetch origin --tags
    git switch -c release/manual-preparation origin/develop
    node deployment/release-manager.mjs prepare patch
    node deployment/check-release.mjs
    git add package.json apps/api/package.json apps/web/package.json apps/api/package-lock.json apps/web/package-lock.json CHANGELOG.md docs/releases/
    git commit -m "Prepare numbered stable release"
    git push -u origin HEAD
    gh pr create --base develop

Run required CI and merge the preparation PR. Merge develop into staging through a reviewed PR. On the isolated staging controller, run iclusters update, record the deployed revision, and test actual functionality and recovery. Never put administrative repository tokens on staging.

## Publish

Freeze release contents while promoting staging to main and main to stable via reviewed merge PRs. Keep permanent branch ancestry (no squash). Merge the stable tip back into staging before the final acceptance test. The final stable revision must be installed and tested on the isolated controller and recorded in the private acceptance evidence. Synchronize the release ancestry back into develop before preparing the next version. Existing legacy main-tracking installations need a deliberate migration; do not promote ordinary changes to main before that plan is ready.

Validate a real acceptance record using deployment/acceptance-gate.mjs and upload it as the production environment secret RELEASE_ACCEPTANCE_JSON. Keep the production environment restricted to stable with required reviewer approval and no admin bypass. The preparation workflow cannot publish a release.

In GitHub Actions select i-Clusters Release Manager, Run workflow, branch stable, operation publish, supply the exact locally accepted 40-character stable revision and select confirm_publication. The workflow dispatches the application and installer checks for that revision; the publication job requires production approval, exact matching acceptance evidence, passing application/installer and auxiliary checks, and a version newer than existing stable tags. It uploads release assets to a draft first, then publishes as latest with prerelease explicitly false. A failed draft is not a release; inspect it manually rather than overwriting tags/assets. Publication does not install updates on controllers.

The equivalent direct workflow dispatch is:

    gh workflow run checks.yml --repo theadekola/i-clusters --ref stable -f publish_version=auto -f publish_revision=EXACT_ACCEPTED_SHA

Version numbering happens before testing, not at publication. Public release creation is distinct from staging promotion. See the [release policy](release-policy.md) and [security policy](../SECURITY.md).
