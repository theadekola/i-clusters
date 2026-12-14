#!/usr/bin/env bash
# Standard Compose upgrade with a consistent local recovery point and automatic
# rollback to the original images/database if the new deployment fails health.
set -Eeuo pipefail
[[ $EUID == 0 ]] || { echo 'Run the updater as root.' >&2; exit 1; }
project=${ICLUSTERS_INSTALL_DIR:-${HOMECLOUD_INSTALL_DIR:-/opt/i-clusters}}
cd "$project"
[[ -z $(git status --porcelain --untracked-files=no) ]] || { echo 'Tracked files have local changes; commit or revert them before updating.' >&2; exit 1; }
git symbolic-ref --quiet HEAD >/dev/null || { echo 'This checkout is pinned. Select a reviewed release branch before updating.' >&2; exit 1; }
exec 9>"${ICLUSTERS_MAINTENANCE_LOCK:-/run/lock/iclusters-maintenance.lock}"
flock -n 9 || { echo 'Controller maintenance is already running.' >&2; exit 1; }
[[ ! -e runtime/maintenance.json ]] || { echo 'Inspect the existing maintenance operation before retrying.' >&2; exit 1; }
approved=${1:-}
channel=$(git config --local --get iclusters.releaseChannel || true)
channel=${channel:-stable}
if [[ $channel == stable ]]; then
 target=$(python3 deployment/stable-release.py)
 if [[ -z $target ]]; then
   [[ $# == 0 ]] || { echo 'The reviewed release is no longer available.' >&2; exit 1; }
   echo 'No newer published stable release.'; exit 0
 fi
 read -r release_version release_revision <<< "$target"
 [[ $# == 0 || ( $# == 1 && $approved == "$release_revision" ) ]] || { echo 'Review the current published release before updating.' >&2; exit 1; }
 approved=$release_revision
elif [[ $channel == development ]]; then
 if [[ $# -gt 0 ]]; then
   [[ $# == 1 && $approved =~ ^[0-9a-f]{40}$ ]] && git merge-base --is-ancestor HEAD "$approved" && git merge-base --is-ancestor "$approved" '@{upstream}' || { echo 'The requested update is outside the tracked development history.' >&2; exit 1; }
 fi
else
 echo 'Invalid release channel.' >&2; exit 1
fi
umask 077
# Publish confirmed stage milestones to the existing updater status file.
# Keep the API online while preparing images, before the short database pause.
report_progress(){
 [[ -n ${ICLUSTERS_UPDATE_STATUS_FILE:-} ]] || return 0
 python3 - "$ICLUSTERS_UPDATE_STATUS_FILE" "$1" "$2" <<'PROGRESS' || true
import datetime,json,os,sys,tempfile
filename,percent,stage=sys.argv[1:]
try:
    with open(filename) as source: status=json.load(source)
    now=datetime.datetime.now(datetime.timezone.utc).isoformat()
    status.update(state='updating',checkedAt=now,progress={'percent':int(percent),'stage':stage,'updatedAt':now})
    fd,temporary=tempfile.mkstemp(dir=os.path.dirname(filename),prefix='.progress-')
    os.fchmod(fd,os.stat(filename).st_mode & 0o777)
    with os.fdopen(fd,'w') as output: json.dump(status,output,separators=(',',':'))
    os.replace(temporary,filename)
except (OSError,ValueError):
    pass
PROGRESS
}
report_progress 10 'Creating recovery point'
stamp=$(date -u +%Y%m%dT%H%M%SZ)
recovery="${ICLUSTERS_UPGRADE_RECOVERY_ROOT:-/var/backups/iclusters}/upgrade-$stamp"
mkdir -p -- "$(dirname "$recovery")"
mkdir -m 0700 -- "$recovery"
previous=$(git rev-parse HEAD)
printf '%s\n' "$previous" > "$recovery/revision"
cp -a .env docker-compose.yml deployment/Caddyfile "$recovery/"
compose_services=$(docker compose config --services)
mapfile -t services <<< "$compose_services"
for service in "${services[@]}"; do
 image=$(docker compose images -q "$service" | head -1)
 [[ -n $image ]] || { echo "The existing $service image is required for rollback." >&2; exit 1; }
 docker tag "$image" "iclusters-rollback-$service:$stamp"
 docker inspect --format '{{.Config.Image}}' "$(docker compose ps -q "$service" | head -1)" > "$recovery/$service.tag"
done
python3 - "$stamp" "$recovery/images.json" "${services[@]}" <<'IMAGES'
import json,sys
stamp,target,*services=sys.argv[1:]
with open(target,'w') as output: json.dump({'services':{service:{'image':f'iclusters-rollback-{service}:{stamp}'} for service in services}},output)
IMAGES
# Compile the exact reviewed revision in a detached tree. Keep both the
# running containers and the live bind mounts on their original revision.
if [[ -z $approved ]]; then
 git fetch --quiet origin
 approved=$(git rev-parse '@{upstream}')
 git merge-base --is-ancestor "$previous" "$approved"
fi
candidate=$(mktemp -d)
cleanup_candidate(){
 if [[ -f $candidate/tags ]]; then
   while read -r staged live; do
     docker image rm "$staged" >/dev/null 2>&1 || true
   done < "$candidate/tags"
 fi
 git worktree remove --force "$candidate/source" 2>/dev/null || true
 rm -rf -- "$candidate"
}
trap cleanup_candidate EXIT
report_progress 20 'Building updated services'
git worktree add --detach "$candidate/source" "$approved"
cp .env "$candidate/source/.env"
(
 cd "$candidate/source"
 source deployment/build-env.sh
 # Isolate candidate tags. A failed build or cancelled preflight must not
 # cause a later Compose restart to deploy part of the new version.
 docker compose config --format json | python3 -c '
import json,sys
config=json.load(sys.stdin)
target,stamp=sys.argv[1:]
overrides={}
for service,definition in config["services"].items():
    if not definition.get("build"):
        continue
    image=definition.get("image") or config["name"]+"-"+service
    staged="iclusters-candidate-"+service+":"+stamp
    overrides[service]={"image":staged}
    print(staged,image)
if not overrides:
    sys.exit("Missing candidate images")
with open(target,"w") as file:
    json.dump({"services":overrides},file)
' "$candidate/build.json" "$stamp" > "$candidate/tags"
 docker compose -f docker-compose.yml -f "$candidate/build.json" build --pull
)
# Recheck the live checkout and maintenance conditions after a long build.
[[ $(git rev-parse HEAD) == "$previous" && -z $(git status --porcelain --untracked-files=no) ]]
cmp -s .env "$recovery/.env"
printf '{"operation":"software-upgrade"}\n' > runtime/maintenance.json
paused=0
snapshot=0
rollback(){
 local result=$?
 trap - ERR
 report_progress 25 'Update failed; restoring previous deployment'
 echo 'Upgrade failed; restoring the previous controller deployment.' >&2
 set +e
 if ((paused)) && ! docker compose stop api; then
   echo 'Rollback stopped: the API could not be paused safely. Maintenance remains enabled; inspect the recovery point.' >&2
   exit "$result"
 fi
 if ((snapshot)); then
   restore_result=0
   git reset --hard "$previous" || restore_result=1
   for service in "${services[@]}"; do
     if [[ -s $recovery/$service.tag ]]; then
       docker tag "iclusters-rollback-$service:$stamp" "$(cat "$recovery/$service.tag")" || restore_result=1
     fi
   done
   cp -a "$recovery/.env" .env || restore_result=1
   cp -a "$recovery/docker-compose.yml" docker-compose.yml || restore_result=1
   cp -a "$recovery/Caddyfile" deployment/Caddyfile || restore_result=1
   mv runtime "runtime.failed-$stamp" || restore_result=1
   mkdir -m 0700 runtime || restore_result=1
   cp -a "$recovery/runtime/." runtime/ || restore_result=1
   db_result=1
   service_result=1
   if ((restore_result==0)); then
     docker compose -f docker-compose.yml -f "$recovery/images.json" up -d --no-build --wait --wait-timeout 120 postgres || restore_result=1
   fi
   if ((restore_result==0)); then
     docker compose exec -T postgres sh -c 'pg_restore --clean --if-exists --no-owner --exit-on-error -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < "$recovery/database.dump"
     db_result=$?
   fi
   if ((restore_result==0 && db_result==0)); then
     docker compose -f docker-compose.yml -f "$recovery/images.json" up -d --no-build --wait --wait-timeout 180
     service_result=$?
   fi
   if ((restore_result==0 && db_result==0 && service_result==0)); then rm -f runtime/maintenance.json; echo 'Previous controller restored. The failed upgrade remains available for inspection.' >&2; else
     mkdir -p runtime
     printf '{"operation":"software-upgrade","recoveryRequired":true}\n' > runtime/maintenance.json
     echo 'Automatic rollback could not be verified. Maintenance remains enabled; use the recovery point.' >&2
   fi
 elif ((paused)); then
   if docker compose start --wait --wait-timeout 120 api; then
     rm -f runtime/maintenance.json
   else
     printf '{"operation":"software-upgrade","recoveryRequired":true}\n' > runtime/maintenance.json
     echo 'The original API could not be restarted. Maintenance remains enabled; inspect the deployment.' >&2
   fi
 else rm -f runtime/maintenance.json
 fi
 echo "Local recovery point: $recovery" >&2
 exit "$result"
}
trap rollback ERR
# First upgrade from an older release may not yet contain the maintenance check.
docker compose exec -T api node -e "if(require('fs').existsSync('scripts/check-maintenance.mjs'))import('./scripts/check-maintenance.mjs')"
report_progress 65 'Pausing services and backing up the database'
paused=1
docker compose stop api
docker compose exec -T postgres sh -c 'pg_dump --format=custom --no-owner -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > "$recovery/database.dump"
[[ -s "$recovery/database.dump" ]] || { echo "Database dump is empty." >&2; false; }
cp -a runtime "$recovery/"
snapshot=1
report_progress 75 'Activating the reviewed release'
git merge --ff-only "$approved"
[[ $(git rev-parse HEAD) == "$approved" ]]
python3 deployment/configure-https.py
grep -q '^WEB_PORT=' .env || echo 'WEB_PORT=80' >> .env
grep -q '^HTTPS_PORT=' .env || echo 'HTTPS_PORT=443' >> .env
docker compose config --quiet
source deployment/build-env.sh
report_progress 80 'Starting services and checking health'
while read -r staged live; do
 docker tag "$staged" "$live"
done < "$candidate/tags"
docker compose up -d --no-build --wait --wait-timeout 180
report_progress 95 'Finishing installation'
install -m 0755 deployment/iclusters /usr/local/bin/iclusters
install -m 0644 deployment/i-clusters.service /etc/systemd/system/i-clusters.service
bash deployment/setup-updater.sh
systemctl daemon-reload
rm -f runtime/maintenance.json
trap - ERR
echo "Dashboard: $(python3 deployment/browser_origin.py)"
echo "Upgrade completed and health checks passed. Local recovery point: $recovery"
