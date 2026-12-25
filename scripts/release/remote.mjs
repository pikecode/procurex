import { validatePlan } from './plan.mjs';
export const quote = value => "'" + String(value).replaceAll("'", "'\\''") + "'";
export function remoteScript(plan, phase, artifactSha = '') {
  validatePlan(plan);
  const root=plan.config.root,R=plan.release,D=root+'/releases/'+R,B=root+'/backups/'+R,cache=root+'/backups/attachment-objects';
  const api=plan.targets.includes('api'),admin=plan.targets.includes('admin');
  const head=`set -euo pipefail\numask 077\nROOT=${quote(root)}\nR=${quote(R)}\nD=${quote(D)}\nB=${quote(B)}\nCACHE=${quote(cache)}\ncd "$ROOT"\n`;
  const imageCheck=`case "$OLD_API:$OLD_ADMIN" in *[!a-zA-Z0-9_./:@-]*) echo 'Invalid previous image identifier' >&2; exit 1;; esac\n`;
  const inspect=`OLD=$(readlink -f current)\nOLD_API=$(docker inspect --format '{{.Config.Image}}' procurex-api-1)\nOLD_ADMIN=$(docker inspect --format '{{.Config.Image}}' procurex-admin-1)\n${imageCheck}`;
  if(phase==='inspect')return head+inspect+`printf '%s\\n%s\\n%s\\n' "$OLD" "$OLD_API" "$OLD_ADMIN"\n`;
  if(phase==='lock')return head+`test -d shared && test -d releases && test -d backups
 test ! -e "$D"
 test ! -e "$B"
 mkdir shared/release-pipeline.lock
 cleanup_lock(){
  result=$?
  if test "$result" -ne 0; then
   if test ! -e shared/release-pipeline.lock/owner || test "$(cat shared/release-pipeline.lock/owner)" = "$R"; then
    rm -f shared/release-pipeline.lock/owner
    rmdir shared/release-pipeline.lock
   fi
  fi
  exit "$result"
 }
 trap cleanup_lock EXIT
 printf '%s\\n' "$R" > shared/release-pipeline.lock/owner
 mkdir -m700 "$D"
 trap - EXIT
`;
  const owned=`test "$(cat shared/release-pipeline.lock/owner)" = "$R"\n`;
  if(phase==='unlock')return head+owned+`rm shared/release-pipeline.lock/owner\nrmdir shared/release-pipeline.lock\n`;
  if(phase==='prepare')return head+owned+inspect+`
test "$OLD" = ${quote(plan.previous.current)}
test "$OLD_API" = ${quote(plan.previous.apiImage)}
test "$OLD_ADMIN" = ${quote(plan.previous.adminImage)}
test "$(cat "$OLD/REVISION")" = ${quote(plan.base)}
test "$(sha256sum "$D/release.tar.gz" | cut -d' ' -f1)" = ${quote(artifactSha)}
mkdir -m700 "$B"
cp -p shared/compose.env "$B/compose.env"
printf '%s\\n' "$OLD" > "$B/previous-current.txt"
printf '%s\\n%s\\n' "$OLD_API" "$OLD_ADMIN" > "$B/previous-images.txt"
docker ps --format '{{.Names}}' | grep -vE '^procurex-(api|admin)-1$' | sort | xargs docker inspect --format '{{.Name}} {{.Id}} {{.State.StartedAt}}' > "$B/containers-before.txt"
${admin?`docker exec procurex-admin-1 find /usr/share/nginx/html/assets -type f -exec sha256sum {} + > "$B/previous-assets.sha256"`:''}
cd "$D"
tar --no-same-owner -xzf release.tar.gz
test "$(cat REVISION)" = ${quote(plan.commit)}
install -m600 "$OLD/.env.runtime" .env.runtime
${api?`docker exec procurex-postgres-1 psql -X -qAt -F ' ' -v ON_ERROR_STOP=1 -U procurex -d procurex -c "SELECT migration_name,checksum FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name" > "$B/applied.txt"
for sql in database/migrations/*/migration.sql; do printf '%s %s\\n' "$(basename "$(dirname "$sql")")" "$(sha256sum "$sql" | cut -d' ' -f1)"; done | LC_ALL=C sort > "$B/expected.txt"
LC_ALL=C sort "$B/applied.txt" | diff -u "$B/expected.txt" -
cmp "$OLD/database/schema.prisma" database/schema.prisma
if cmp -s "$OLD/package-lock.json" package-lock.json && cmp -s "$OLD/package.json" package.json && cmp -s "$OLD/infra/deploy/Dockerfile.runtime" infra/deploy/Dockerfile.runtime && cmp -s "$OLD/.dockerignore" .dockerignore && ! test -e infra/deploy/Dockerfile.dockerignore && ! test -e "$OLD/infra/deploy/Dockerfile.dockerignore"; then
 printf 'FROM %s\\nUSER root\\nWORKDIR /app\\nCOPY . .\\nRUN npx prisma generate && rm -rf /app/dist\\nCOPY deploy-api/ /app/dist/\\nUSER node\\nCMD ["node","dist/apps/api/main.js"]\\n' "$OLD_API" > Dockerfile.api.release
 docker build --memory=1024m -f Dockerfile.api.release -t "procurex-api:$R" . > api-build.log 2>&1
else
 docker build --memory=1024m -f infra/deploy/Dockerfile.runtime -t "procurex-api:$R" . > api-build.log 2>&1
fi
docker run --rm --network none --memory=512m --cpus=1 -e NODE_ENV=test "procurex-api:$R" node --test --test-concurrency=1 'dist/tests/unit/*.test.js' > linux-unit.log 2>&1
grep -q '# fail 0' linux-unit.log
grep -Eq '# tests [1-9][0-9]*' linux-unit.log` : ''}
${admin?`mkdir -p deploy-admin/assets
cp -a --update=none "$OLD/deploy-admin/assets/." deploy-admin/assets/
chmod -R a+rX deploy-admin
if cmp -s "$OLD/infra/admin/Dockerfile" infra/admin/Dockerfile && cmp -s "$OLD/infra/admin/Dockerfile.dockerignore" infra/admin/Dockerfile.dockerignore; then
 printf 'FROM %s\\nCOPY deploy-admin/ /usr/share/nginx/html/\\nCOPY infra/admin/default.conf.template /etc/nginx/templates/default.conf.template\\n' "$OLD_ADMIN" > Dockerfile.admin.release
 docker build -f Dockerfile.admin.release -t "procurex-admin:$R" . > admin-build.log 2>&1
else
 mkdir -p apps/admin/dist
 cp -a deploy-admin/. apps/admin/dist/
 docker build -f infra/admin/Dockerfile -t "procurex-admin:$R" . > admin-build.log 2>&1
fi
docker run --rm --network procurex_default -e ADMIN_API_UPSTREAM=http://api:3100 "procurex-admin:$R" nginx -t` : ''}
# Full database snapshot; attachments become immutable content objects plus a complete manifest.
docker exec procurex-postgres-1 pg_dump -U procurex -d procurex -Fc > "$B/database.dump.tmp"
mv "$B/database.dump.tmp" "$B/database.dump"
docker exec -i procurex-postgres-1 pg_restore -l < "$B/database.dump" > "$B/database-toc.txt"
docker run --rm --user root --network none -v "$ROOT:$ROOT" "$OLD_API" node "$D/scripts/release/files.mjs" snapshot "$ROOT/shared/private-files" "$CACHE" "$B/attachments.json"
cd "$B"
sha256sum database.dump attachments.json > backup.sha256
cmp "$OLD/.env.runtime" "$D/.env.runtime"
printf 'PREPARED\\n'
`;
  if(phase==='activate')return head+owned+`
OLD=$(cat "$B/previous-current.txt")
test "$(readlink -f current)" = "$OLD"
test -f "$B/offsite-verified.json"
docker run --rm --user root --network none -v "$ROOT:$ROOT" ${quote(plan.previous?.apiImage||'invalid')} node "$D/scripts/release/files.mjs" gate "$B" "$CACHE"
compose(){ docker compose -p procurex --env-file "$ROOT/shared/compose.env" -f "$ROOT/current/infra/deploy/compose.yaml" "$@"; }
state=prepared
recover(){
 result=$?
 if test "$result" -ne 0 && test "$state" = switching; then
  cp -p "$B/compose.env" shared/compose.env.recover-$R
  mv shared/compose.env.recover-$R shared/compose.env
  ln -s "$OLD" current.recover-$R
  mv -Tf current.recover-$R current
  compose up -d --no-build --no-deps --wait --wait-timeout 120 ${[api&&'api',admin&&'admin'].filter(Boolean).join(' ')}
${api&&!admin?'docker exec procurex-admin-1 nginx -t && docker exec procurex-admin-1 nginx -s reload':''}
  printf 'ROLLED_BACK\\n' > "$B/activation-result.txt"
 fi
 exit "$result"
}
trap recover EXIT
state=switching
docker run --rm --user root --network none -v "$ROOT:$ROOT" -v "$D/infra/deploy/activate-release.mjs:/app/infra/deploy/activate-release.mjs:ro" ${quote(api?'procurex-api:'+R:plan.previous.apiImage)} node /app/infra/deploy/activate-release.mjs "$R" ${quote(api?'procurex-api:'+R:plan.previous.apiImage)} ${quote(admin?'procurex-admin:'+R:plan.previous.adminImage)} "$OLD" "$ROOT"
compose up -d --no-build --no-deps --wait --wait-timeout 120 ${[api&&'api',admin&&'admin'].filter(Boolean).join(' ')}
${api&&!admin?'docker exec procurex-admin-1 nginx -t && docker exec procurex-admin-1 nginx -s reload':''}
curl -fsS --retry 5 --retry-delay 1 http://127.0.0.1:8080/api/v1/health/ready >/dev/null
cmp "$OLD/.env.runtime" "$D/.env.runtime"
docker ps --format '{{.Names}}' | grep -vE '^procurex-(api|admin)-1$' | sort | xargs docker inspect --format '{{.Name}} {{.Id}} {{.State.StartedAt}}' > "$B/containers-after.txt"
cmp "$B/containers-before.txt" "$B/containers-after.txt"
printf 'ACTIVE\\n' > "$B/activation-result.txt"
state=active
printf 'ACTIVE\\n'
`;
  if(phase==='verify')return head+owned+`
test "$(readlink -f current)" = "$D"
test "$(docker inspect --format '{{.Config.Image}}' procurex-api-1)" = ${quote(api?'procurex-api:'+R:plan.previous.apiImage)}
test "$(docker inspect --format '{{.Config.Image}}' procurex-admin-1)" = ${quote(admin?'procurex-admin:'+R:plan.previous.adminImage)}
${admin?`docker exec -i procurex-admin-1 sha256sum -c < "$B/previous-assets.sha256" > "$B/previous-assets-check.log"`:''}
docker exec -i procurex-api-1 node --input-type=module < "$D/scripts/release/readonly.mjs"
`;
  if(phase==='rollback')return head+owned+`
# Called on a failed public verification as well as on switching failures.
OLD=$(cat "$B/previous-current.txt")
CURRENT=$(readlink -f current)
test "$CURRENT" = "$D" || test "$CURRENT" = "$OLD"
if test "$CURRENT" = "$D"; then
 cp -p "$B/compose.env" shared/compose.env.recover-$R
 mv shared/compose.env.recover-$R shared/compose.env
 ln -s "$OLD" current.recover-$R
 mv -Tf current.recover-$R current
fi
docker compose -p procurex --env-file shared/compose.env -f current/infra/deploy/compose.yaml up -d --no-build --no-deps --wait --wait-timeout 120 ${[api&&'api',admin&&'admin'].filter(Boolean).join(' ')}
${api&&!admin?'docker exec procurex-admin-1 nginx -t && docker exec procurex-admin-1 nginx -s reload':''}
curl -fsS --retry 5 --retry-delay 1 http://127.0.0.1:8080/api/v1/health/ready >/dev/null
test "$(docker inspect --format '{{.Config.Image}}' procurex-api-1)" = ${quote(plan.previous.apiImage)}
test "$(docker inspect --format '{{.Config.Image}}' procurex-admin-1)" = ${quote(plan.previous.adminImage)}
printf 'ROLLED_BACK\\n' > "$B/activation-result.txt"
`;
  throw new Error('Unknown remote phase');
}
