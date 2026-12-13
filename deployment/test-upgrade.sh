#!/usr/bin/env bash
# Mock external commands: exercise error handling without touching Docker or Git.
set -Eeuo pipefail
script=$(realpath "$(dirname "$0")/upgrade.sh")
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
mkdir -p "$stage/bin"
cat > "$stage/bin/git" <<'MOCK'
#!/usr/bin/env bash
case "$1" in config) echo development;; status) :;; symbolic-ref) echo refs/heads/main;; rev-parse) echo original;; fetch|merge-base) :;;
 worktree)
   if [[ $2 == add ]]; then
    mkdir -p "$4/deployment"
    touch "$4/deployment/build-env.sh"
   fi;;
 merge) if [[ $CASE != activation ]]; then exit 19; fi;; reset) echo git-reset >> "$LOG";; *) exit 90;; esac
MOCK
cat > "$stage/bin/docker" <<'MOCK'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$LOG"
case "$*" in
 'compose config --services') printf '%s\n' api web caddy postgres; [[ $CASE != after-snapshot ]] || echo redis;;
 'compose config --format json') echo '{"name":"fixture","services":{"api":{"build":{"context":"./apps/api"}}}}';;
 'compose ps -q '*) echo testcontainer;;
 'inspect --format '*) echo fixture-api;;
 *'images -q'*) echo image;;
 *'build --pull'*) if [[ $CASE == build-failed ]]; then exit 27; fi;;
 *'check-maintenance.mjs'*) if [[ $CASE == before-pause ]]; then exit 18; fi;;
 *pg_dump*) if [[ $CASE == restart-api ]]; then exit 22; fi;echo database;;
 *'start --wait --wait-timeout 120 api'*) if [[ $CASE == restart-api ]]; then exit 23; fi;;
 'compose up -d --no-build --wait --wait-timeout 180') exit 29;;
 *'--wait-timeout 180'*) if [[ $CASE == rollback-service ]]; then exit 24; fi;;
 *pg_restore*) if [[ $CASE == rollback-db ]]; then exit 20; fi;test "$(cat)" = database;;
esac
MOCK
cat > "$stage/bin/cp" <<'MOCK'
#!/usr/bin/env bash
if [[ $CASE == rollback-config && "$*" == *recovery/upgrade-*/.env* ]]; then exit 21; fi
exec /bin/cp "$@"
MOCK
chmod +x "$stage/bin/"*
for scenario in activation build-failed before-pause after-snapshot rollback-db rollback-config rollback-service restart-api; do
 project="$stage/$scenario";mkdir -p "$project/runtime" "$project/deployment"
 printf 'original-state\n' > "$project/runtime/state.json"
 touch "$project/deployment/configure-https.py" "$project/deployment/build-env.sh"
 touch "$project/.env" "$project/docker-compose.yml" "$project/deployment/Caddyfile"
 export LOG="$project/commands" CASE="$scenario"
 printf '{"state":"updating","current":"original","latest":"new"}\n' > "$project/update-status.json"
 set +e
 PATH="$stage/bin:$PATH" ICLUSTERS_UPDATE_STATUS_FILE="$project/update-status.json" ICLUSTERS_INSTALL_DIR="$project" ICLUSTERS_MAINTENANCE_LOCK="$project/lock" ICLUSTERS_UPGRADE_RECOVERY_ROOT="$project/recovery" bash "$script" > "$project/output" 2>&1
 result=$?
 set -e
 test "$result" -ne 0
 grep -q 'build.json build --pull' "$LOG"
 if [[ $scenario == build-failed ]]; then
   test ! -e "$project/runtime/maintenance.json"
   if grep -Eq 'stop api|tag iclusters-candidate-' "$LOG"; then exit 1; fi
   continue
 fi
 if [[ $scenario != before-pause ]]; then
   awk '/build --pull/{built=1} /stop api/ && !built{exit 1}' "$LOG"
 fi
 if [[ $scenario == activation ]]; then
   grep -q 'tag iclusters-candidate-api:.* fixture-api' "$LOG"
   grep -q 'tag iclusters-rollback-api:.* fixture-api' "$LOG"
   grep -q 'image rm iclusters-candidate-api:' "$LOG"
 fi
 if [[ $scenario == after-snapshot ]]; then grep -q iclusters-rollback-redis "$project"/recovery/upgrade-*/images.json; fi
 python3 - "$project/update-status.json" <<'CHECK'
import json,sys,os,stat
assert stat.S_IMODE(os.stat(sys.argv[1]).st_mode)==0o644
status=json.load(open(sys.argv[1]))
assert status['progress']['percent']==25
assert status['progress']['stage']=='Update failed; restoring previous deployment'
assert status['current']=='original'
CHECK
 if [[ $scenario == rollback-* || $scenario == restart-api ]]; then
   test -e "$project/runtime/maintenance.json"
   grep -q 'recoveryRequired' "$project/runtime/maintenance.json"
   if [[ $scenario == restart-api ]]; then
     grep -q 'The original API could not be restarted' "$project/output"
   else
     grep -q 'Automatic rollback could not be verified' "$project/output"
   fi
   if grep -q 'Previous controller restored' "$project/output"; then echo 'Failed rollback claimed success';exit 1;fi
 else
   test ! -e "$project/runtime/maintenance.json"
 fi
 test "$(cat "$project/runtime/state.json")" = original-state
 if [[ $scenario == restart-api ]]; then
   if grep -q 'pg_restore' "$LOG"; then echo 'Incomplete snapshot was restored';exit 1;fi
 elif [[ $scenario == before-pause ]]; then
   if grep -q 'stop api' "$LOG"; then echo 'Preflight failure stopped a healthy API';exit 1;fi
 else
   if [[ $scenario == rollback-config ]]; then
     if grep -q 'pg_restore' "$LOG"; then echo 'Configuration failure attempted a database restore';exit 1;fi
   else
     grep -q 'pg_restore' "$LOG"
   fi
   grep -q 'git-reset' "$LOG"
   if [[ $scenario != rollback-config ]]; then grep -q -- '--no-build --wait' "$LOG"; fi
   if [[ $scenario == rollback-db || $scenario == rollback-config ]] && grep -q -- '--wait-timeout 180' "$LOG"; then echo 'Failed rollback restarted API';exit 1;fi
 fi
done
echo 'Upgrade preflight and rollback fixture checks passed.'
