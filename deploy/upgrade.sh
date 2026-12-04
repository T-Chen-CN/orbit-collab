#!/usr/bin/env bash
# Orbit safe single-server upgrade & rollback helper.
# Usage:
#   ./deploy/upgrade.sh                # Upgrade to latest origin/main
#   ./deploy/upgrade.sh v1.2.0         # Upgrade to a specific release tag
#   ./deploy/upgrade.sh --rollback     # Roll back to previous Docker image snapshot
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

COMPOSE_FILE="${ORBIT_COMPOSE_FILE:-}"
if [ -z "$COMPOSE_FILE" ]; then
  if [ -f "${ROOT_DIR}/docker-compose.server.yml" ]; then
    COMPOSE_FILE="${ROOT_DIR}/docker-compose.server.yml"
  else
    COMPOSE_FILE="${ROOT_DIR}/docker-compose.prod.yml"
  fi
fi

ENV_FILE="${ORBIT_ENV_FILE:-${ROOT_DIR}/.env}"
SERVICE_NAME="${ORBIT_SERVICE_NAME:-orbit}"
DB_SERVICE_NAME="${ORBIT_DB_SERVICE_NAME:-postgres}"
KEEP_ROLLBACK_TAGS=3

log() { printf '[orbit-upgrade] %s\n' "$*"; }
die() { printf '[orbit-upgrade] ERROR: %s\n' "$*" >&2; exit 1; }

for cmd in docker git; do
  command -v "$cmd" >/dev/null 2>&1 || die "Missing required command: $cmd"
done
[ -f "$COMPOSE_FILE" ] || die "Compose file not found: $COMPOSE_FILE"
[ -f "$ENV_FILE" ] || die "Env file not found: $ENV_FILE"

dc() {
  docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"
}

get_orbit_container_id() {
  dc ps -q "$SERVICE_NAME" 2>/dev/null | head -n 1 || true
}

get_orbit_image_repo() {
  local cid img
  cid="$(get_orbit_container_id)"
  if [ -n "$cid" ]; then
    img="$(docker inspect -f '{{.Config.Image}}' "$cid" 2>/dev/null || true)"
    if [ -n "$img" ]; then
      printf '%s\n' "${img%%:*}"
      return 0
    fi
  fi
  printf 'orbit-orbit\n'
}

read_container_health() {
  local cid
  cid="$(get_orbit_container_id)"
  if [ -z "$cid" ]; then
    printf 'not-running\n'
    return 0
  fi
  docker exec "$cid" wget -qO- http://127.0.0.1:3000/api/health 2>/dev/null || printf 'unreachable\n'
}

# Handle --rollback mode
if [ "${1:-}" = "--rollback" ]; then
  IMAGE_REPO="$(get_orbit_image_repo)"
  PREV_TAG="${IMAGE_REPO}:previous"
  if ! docker image inspect "$PREV_TAG" >/dev/null 2>&1; then
    die "Rollback image '${PREV_TAG}' not found. Run at least one upgrade before rolling back."
  fi

  log "Restoring '${IMAGE_REPO}:latest' from '${PREV_TAG}'..."
  docker tag "$PREV_TAG" "${IMAGE_REPO}:latest"

  log "Recreating '${SERVICE_NAME}' container from previous image (PostgreSQL stays running)..."
  dc up -d --no-build --no-deps --wait "$SERVICE_NAME"

  log "Rollback complete! Current health:"
  read_container_health
  log "NOTE: If the failed upgrade applied an irreversible schema migration, restore the pre-upgrade dump from /home/ubuntu/backups/ or ${ROOT_DIR}/backups/."
  exit 0
fi

TARGET_REF="${1:-}"

# Ensure tracked files are clean before pulling
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  die "Tracked files in ${ROOT_DIR} have uncommitted changes. Please clean or stash before upgrading."
fi

BEFORE_HEALTH="$(read_container_health)"
log "Current health before upgrade: ${BEFORE_HEALTH}"

# 1. Mandatory pre-upgrade PostgreSQL backup
log "Step 1/5: Running pre-upgrade PostgreSQL backup..."
if [ -x "/home/ubuntu/bin/orbit-backup.sh" ]; then
  /home/ubuntu/bin/orbit-backup.sh
else
  TS="$(date -u +%Y%m%dT%H%M%SZ)"
  BACKUP_DIR="${ROOT_DIR}/backups/pre-upgrade-${TS}"
  mkdir -p "$BACKUP_DIR"
  chmod 700 "$BACKUP_DIR"
  dc exec -T "$DB_SERVICE_NAME" pg_dump -U orbit -d orbit -Fc > "${BACKUP_DIR}/orbit.dump"
  (cd "$BACKUP_DIR" && sha256sum orbit.dump > checksums.sha256)
  chmod 600 "${BACKUP_DIR}/orbit.dump" "${BACKUP_DIR}/checksums.sha256"
  dc exec -T "$DB_SERVICE_NAME" pg_restore -l < "${BACKUP_DIR}/orbit.dump" >/dev/null
  log "Pre-upgrade backup saved & verified at ${BACKUP_DIR}/orbit.dump"
fi

# 2. Snapshot currently running Docker image for instant rollback
log "Step 2/5: Snapshotting current running image for rollback..."
IMAGE_REPO="$(get_orbit_image_repo)"
CURRENT_CID="$(get_orbit_container_id)"
if [ -n "$CURRENT_CID" ]; then
  CURRENT_IMG_ID="$(docker inspect -f '{{.Image}}' "$CURRENT_CID")"
  SNAP_TS="$(date -u +%Y%m%dT%H%M%SZ)"
  docker tag "$CURRENT_IMG_ID" "${IMAGE_REPO}:previous"
  docker tag "$CURRENT_IMG_ID" "${IMAGE_REPO}:rollback-${SNAP_TS}"
  log "Saved rollback tags: ${IMAGE_REPO}:previous and ${IMAGE_REPO}:rollback-${SNAP_TS}"

  # Keep only latest N rollback-* tags
  docker images "${IMAGE_REPO}" --format '{{.Tag}}' \
    | grep '^rollback-' \
    | sort -r \
    | tail -n +$((KEEP_ROLLBACK_TAGS + 1)) \
    | while read -r old_tag; do
        [ -n "$old_tag" ] && docker rmi "${IMAGE_REPO}:${old_tag}" >/dev/null 2>&1 || true
      done
else
  log "No existing '${SERVICE_NAME}' container found; skipping rollback snapshot."
fi

# 3. Fetch & checkout target version (with HTTP/1.1 retries for TLS stability)
log "Step 3/5: Fetching updates from origin..."
FETCH_OK=0
for attempt in 1 2 3; do
  if git -c http.version=HTTP/1.1 fetch --tags --force --prune origin; then
    FETCH_OK=1
    break
  fi
  log "git fetch attempt ${attempt} failed; retrying in 2s..."
  sleep 2
done
[ "$FETCH_OK" -eq 1 ] || die "Failed to fetch from origin after 3 attempts."

if [ -n "$TARGET_REF" ]; then
  log "Checking out target ref '${TARGET_REF}'..."
  if git rev-parse -q --verify "refs/tags/${TARGET_REF}" >/dev/null 2>&1; then
    git checkout --detach "refs/tags/${TARGET_REF}"
  elif git rev-parse -q --verify "origin/${TARGET_REF}" >/dev/null 2>&1; then
    git checkout "$TARGET_REF" && git pull --ff-only origin "$TARGET_REF"
  else
    die "Target ref '${TARGET_REF}' not found in origin branches or tags."
  fi
else
  log "Updating main branch to origin/main..."
  git checkout main
  git merge --ff-only origin/main
fi

# 4. Build & rolling-recreate ONLY the orbit app container with version metadata
APP_VERSION="$(sed -n 's/^[[:space:]]*"version":[[:space:]]*"\([^"]*\)".*/\1/p' package.json | head -n 1)"
APP_COMMIT_SHA="$(git rev-parse --short HEAD)"
APP_BUILD_TIME="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

log "Step 4/5: Building & starting Orbit v${APP_VERSION} (${APP_COMMIT_SHA})..."
if ! APP_VERSION="$APP_VERSION" APP_COMMIT_SHA="$APP_COMMIT_SHA" APP_BUILD_TIME="$APP_BUILD_TIME" \
  dc up -d --build --no-deps --wait "$SERVICE_NAME"; then
  die "Upgrade build or healthcheck failed! Run './deploy/upgrade.sh --rollback' to restore the previous image immediately."
fi

# 5. Post-upgrade health verification
log "Step 5/5: Verifying upgraded container health..."
AFTER_HEALTH="$(read_container_health)"
log "Upgraded health: ${AFTER_HEALTH}"
printf '%s' "$AFTER_HEALTH" | grep -q '"status":"ok"' \
  || die "Health check did not return status ok! Run './deploy/upgrade.sh --rollback' to roll back."

log "SUCCESS: Orbit upgraded to v${APP_VERSION} (${APP_COMMIT_SHA})."
