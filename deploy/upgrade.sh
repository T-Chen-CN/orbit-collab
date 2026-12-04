#!/usr/bin/env bash
# Orbit safe single-server upgrade & rollback helper.
# Usage:
#   ./deploy/upgrade.sh                                  # Upgrade to latest origin/main
#   ./deploy/upgrade.sh v1.4.3                           # Upgrade to a specific release tag
#   ./deploy/upgrade.sh --rollback                       # Roll back to previous Docker image snapshot
#   ./deploy/upgrade.sh --rollback --restore-db [dump]   # Roll back image AND restore PostgreSQL dump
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
CADDY_SERVICE_NAME="${ORBIT_CADDY_SERVICE_NAME:-caddy}"
UPDATER_SERVICE_NAME="${ORBIT_UPDATER_SERVICE_NAME:-updater}"
ORBIT_BACKUP_HOOK="${ORBIT_BACKUP_HOOK:-}"
ORBIT_BACKUP_DIR="${ORBIT_BACKUP_DIR:-${HOME}/orbit-backups}"
STATE_FILE="${ORBIT_BACKUP_DIR}/.last-upgrade.state"
LOCK_FILE="${ORBIT_UPGRADE_LOCK:-/tmp/orbit-upgrade.lock}"
KEEP_ROLLBACK_TAGS="${ORBIT_KEEP_ROLLBACK_TAGS:-3}"
KEEP_BACKUPS="${ORBIT_KEEP_BACKUPS:-10}"

log() { printf '[orbit-upgrade] %s\n' "$*"; }
die() { printf '[orbit-upgrade] ERROR: %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'EOF'
Usage:
  ./deploy/upgrade.sh                                # Upgrade to latest origin/main
  ./deploy/upgrade.sh <tag-or-branch>                # Upgrade to a specific release tag or branch
  ./deploy/upgrade.sh --rollback                     # Roll back to previous healthy Docker image snapshot
  ./deploy/upgrade.sh --rollback --restore-db [dump] # Roll back image AND restore PostgreSQL custom dump

Environment overrides:
  ORBIT_COMPOSE_FILE   Compose file path (default: docker-compose.server.yml or docker-compose.prod.yml)
  ORBIT_ENV_FILE       Env file path (default: .env)
  ORBIT_BACKUP_DIR     Backup directory outside repo (default: $HOME/orbit-backups)
  ORBIT_BACKUP_HOOK    Optional executable custom backup script run instead of built-in pg_dump
  ORBIT_KEEP_BACKUPS   Number of pre-upgrade dumps to retain (default: 10)
EOF
}

dc() {
  docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"
}

file_sha256() {
  local f="$1"
  [ -f "$f" ] || return 0
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$f" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$f" | awk '{print $1}'
  fi
}

dir_sha256() {
  local d="$1"
  [ -d "$d" ] || return 0
  if command -v sha256sum >/dev/null 2>&1; then
    (cd "$d" && find . -type f | LC_ALL=C sort | xargs -r sha256sum) | sha256sum | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    (cd "$d" && find . -type f | LC_ALL=C sort | xargs shasum -a 256) | shasum -a 256 | awk '{print $1}'
  fi
}

compose_has_service() {
  local svc="$1"
  dc config --services 2>/dev/null | grep -qx "$svc"
}

get_compose_orbit_image_ref() {
  local configured="${ORBIT_IMAGE:-}"
  if [ -z "$configured" ] && [ -f "$ENV_FILE" ]; then
    configured="$(sed -n 's/^[[:space:]]*ORBIT_IMAGE[[:space:]]*=[[:space:]]*//p' "$ENV_FILE" | tail -n 1 | tr -d '"' | tr -d "'" | tr -d '\r')"
  fi
  if [ -n "$configured" ]; then
    printf '%s\n' "$configured"
  else
    printf 'orbit-orbit:latest\n'
  fi
}

strip_image_tag() {
  local ref="$1"
  # Strip digest if present (repo:tag@sha256:... or repo@sha256:...)
  ref="${ref%%@*}"
  # Only strip trailing :tag if the last ':' appears AFTER the last '/'
  local last_part="${ref##*/}"
  if [[ "$last_part" == *:* ]]; then
    printf '%s\n' "${ref%:*}"
  else
    printf '%s\n' "$ref"
  fi
}

read_state_var() {
  local key="$1"
  [ -f "$STATE_FILE" ] || return 0
  sed -n "s/^${key}=//p" "$STATE_FILE" | head -n 1
}

write_state_file() {
  local prev_sha="$1"
  local prev_branch="$2"
  local prev_dump="$3"
  local prev_repo="$4"
  mkdir -p "$ORBIT_BACKUP_DIR"
  chmod 700 "$ORBIT_BACKUP_DIR"
  umask 077
  {
    printf 'PREV_GIT_SHA=%s\n' "$prev_sha"
    printf 'PREV_GIT_BRANCH=%s\n' "$prev_branch"
    printf 'PREV_DUMP_PATH=%s\n' "$prev_dump"
    printf 'PREV_IMAGE_REPO=%s\n' "$prev_repo"
  } > "${STATE_FILE}.tmp"
  chmod 600 "${STATE_FILE}.tmp"
  mv "${STATE_FILE}.tmp" "$STATE_FILE"
}

get_orbit_container_id() {
  dc ps -q "$SERVICE_NAME" 2>/dev/null | head -n 1 || true
}

get_orbit_image_repo() {
  local saved_repo compose_ref
  compose_ref="$(get_compose_orbit_image_ref)"
  if [ -n "$compose_ref" ]; then
    strip_image_tag "$compose_ref"
    return 0
  fi
  saved_repo="$(read_state_var PREV_IMAGE_REPO)"
  if [ -n "$saved_repo" ]; then
    printf '%s\n' "$saved_repo"
    return 0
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
  docker exec "$cid" wget -qO- -T 4 http://127.0.0.1:3000/api/health 2>/dev/null || printf 'unreachable\n'
}

reload_caddy_if_changed() {
  local old_hash="$1"
  local new_hash="$2"
  local caddy_cid
  if [ -z "$old_hash" ] || [ -z "$new_hash" ] || [ "$old_hash" = "$new_hash" ]; then
    return 0
  fi
  caddy_cid="$(dc ps -q "$CADDY_SERVICE_NAME" 2>/dev/null | head -n 1 || true)"
  if [ -z "$caddy_cid" ]; then
    return 0
  fi
  # Recreate caddy so single-file bind mount picks up new deploy/Caddyfile inode cleanly
  log "deploy/Caddyfile changed; recreating '${CADDY_SERVICE_NAME}' to apply updated reverse-proxy config..."
  dc up -d --no-deps --force-recreate "$CADDY_SERVICE_NAME"
}

run_pre_migration_backup() {
  local ts backup_dir toc_output
  mkdir -p "$ORBIT_BACKUP_DIR"
  chmod 700 "$ORBIT_BACKUP_DIR"

  if [ -n "$ORBIT_BACKUP_HOOK" ]; then
    [ -x "$ORBIT_BACKUP_HOOK" ] || die "ORBIT_BACKUP_HOOK is set but not executable: ${ORBIT_BACKUP_HOOK}"
    log "Running custom backup hook: ${ORBIT_BACKUP_HOOK}..."
    "$ORBIT_BACKUP_HOOK"
    LATEST_DUMP_PATH=""
    return 0
  fi

  ts="$(date -u +%Y%m%dT%H%M%SZ)"
  backup_dir="${ORBIT_BACKUP_DIR}/pre-upgrade-${ts}"
  mkdir -p "$backup_dir"
  chmod 700 "$backup_dir"

  dc exec -T "$DB_SERVICE_NAME" pg_dump -U orbit -d orbit -Fc > "${backup_dir}/orbit.dump"
  [ -s "${backup_dir}/orbit.dump" ] || die "Pre-upgrade backup produced an empty dump at ${backup_dir}/orbit.dump"

  if command -v sha256sum >/dev/null 2>&1; then
    (cd "$backup_dir" && sha256sum orbit.dump > checksums.sha256)
  elif command -v shasum >/dev/null 2>&1; then
    (cd "$backup_dir" && shasum -a 256 orbit.dump > checksums.sha256)
  fi
  chmod 600 "${backup_dir}/orbit.dump"
  [ -f "${backup_dir}/checksums.sha256" ] && chmod 600 "${backup_dir}/checksums.sha256"

  toc_output="$(dc exec -T "$DB_SERVICE_NAME" pg_restore -l < "${backup_dir}/orbit.dump")"
  if ! printf '%s\n' "$toc_output" | grep -Eq 'TABLE DATA|TABLE public'; then
    die "Backup verification failed: pg_restore -l did not find expected Orbit tables in ${backup_dir}/orbit.dump"
  fi

  LATEST_DUMP_PATH="${backup_dir}/orbit.dump"
  log "Pre-migration backup saved & verified at ${LATEST_DUMP_PATH}"

  # Retain only the latest KEEP_BACKUPS pre-upgrade directories
  (cd "$ORBIT_BACKUP_DIR" && ls -1d pre-upgrade-* 2>/dev/null || true) \
    | sort -r \
    | tail -n +$((KEEP_BACKUPS + 1)) \
    | while IFS= read -r old_dir; do
        [ -n "$old_dir" ] && rm -rf "${ORBIT_BACKUP_DIR}/${old_dir}" || true
      done
}

run_rollback() {
  local restore_db=0
  local dump_path=""
  shift || true

  while [ "$#" -gt 0 ]; do
    case "$1" in
      --restore-db)
        restore_db=1
        if [ "$#" -ge 2 ] && [[ "$2" != -* ]]; then
          dump_path="$2"
          shift 2
        else
          shift 1
        fi
        ;;
      -h|--help)
        usage
        exit 0
        ;;
      *)
        die "Unknown rollback option: $1"
        ;;
    esac
  done

  local image_repo prev_tag prev_sha prev_branch prev_dump old_caddy_hash new_caddy_hash health
  image_repo="$(get_orbit_image_repo)"
  prev_tag="${image_repo}:previous"
  prev_sha="$(read_state_var PREV_GIT_SHA)"
  prev_branch="$(read_state_var PREV_GIT_BRANCH)"
  prev_dump="$(read_state_var PREV_DUMP_PATH)"

  if ! docker image inspect "$prev_tag" >/dev/null 2>&1; then
    die "Rollback image '${prev_tag}' not found. Run at least one healthy upgrade before rolling back."
  fi

  if [ "$restore_db" -eq 1 ]; then
    if [ -z "$dump_path" ]; then
      dump_path="$prev_dump"
    fi
    [ -n "$dump_path" ] || die "--restore-db requires a dump path (no PREV_DUMP_PATH recorded in ${STATE_FILE})."
    [ -f "$dump_path" ] && [ -s "$dump_path" ] || die "Dump file not found or empty: ${dump_path}"
    log "Verifying PostgreSQL dump archive before restore: ${dump_path}"
    dc exec -T "$DB_SERVICE_NAME" pg_restore -l < "$dump_path" >/dev/null \
      || die "Dump archive verification failed: ${dump_path}"
  fi

  old_caddy_hash="$(file_sha256 "${ROOT_DIR}/deploy/Caddyfile")"

  if [ -n "$prev_sha" ]; then
    if [ -z "$(git status --porcelain --untracked-files=no)" ]; then
      if [ -n "$prev_branch" ] && [ "$(git rev-parse -q --verify "$prev_branch" 2>/dev/null || true)" = "$prev_sha" ]; then
        log "Restoring Git branch '${prev_branch}' (${prev_sha})..."
        git checkout "$prev_branch"
      elif git rev-parse -q --verify "${prev_sha}^{commit}" >/dev/null 2>&1; then
        log "Restoring Git commit '${prev_sha}' (detached HEAD)..."
        git checkout --detach "$prev_sha"
      fi
    else
      log "WARNING: Tracked files have uncommitted changes; skipping automatic Git ref restore to ${prev_sha}."
    fi
  fi

  local compose_image_ref
  compose_image_ref="$(get_compose_orbit_image_ref)"
  log "Restoring '${compose_image_ref}' from '${prev_tag}'..."
  docker tag "$prev_tag" "$compose_image_ref"

  if [ "$restore_db" -eq 1 ]; then
    log "Stopping '${SERVICE_NAME}' before restoring PostgreSQL database..."
    dc stop "$SERVICE_NAME"
    log "Restoring PostgreSQL database from '${dump_path}'..."
    dc exec -T "$DB_SERVICE_NAME" pg_restore -U orbit -d orbit --clean --if-exists --no-owner --single-transaction < "$dump_path"
  fi

  log "Starting '${SERVICE_NAME}' container from previous image..."
  dc up -d --no-build --no-deps --wait "$SERVICE_NAME"

  new_caddy_hash="$(file_sha256 "${ROOT_DIR}/deploy/Caddyfile")"
  reload_caddy_if_changed "$old_caddy_hash" "$new_caddy_hash"

  health="$(read_container_health)"
  log "Rollback complete! Current health: ${health}"
  if [ "$restore_db" -eq 0 ]; then
    if [ -n "$prev_dump" ]; then
      log "NOTE: Database was not modified. If the failed upgrade applied an irreversible migration, run:"
      log "  ./deploy/upgrade.sh --rollback --restore-db ${prev_dump}"
    else
      log "NOTE: Database was not modified. If needed, restore a dump from ${ORBIT_BACKUP_DIR} with --rollback --restore-db <dump>."
    fi
  fi
}

run_upgrade() {
  local target_ref="${1:-}"
  if [ -n "$target_ref" ]; then
    case "$target_ref" in
      -*)
        die "Invalid target ref '${target_ref}': ref must not begin with '-'."
        ;;
    esac
  fi

  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    die "Tracked files in ${ROOT_DIR} have uncommitted changes. Please clean or stash before upgrading."
  fi

  local prev_git_sha prev_git_branch old_caddy_hash new_caddy_hash old_compose_hash new_compose_hash old_updater_hash new_updater_hash
  prev_git_sha="$(git rev-parse HEAD)"
  prev_git_branch="$(git symbolic-ref --short -q HEAD || true)"
  old_caddy_hash="$(file_sha256 "${ROOT_DIR}/deploy/Caddyfile")"
  old_compose_hash="$(file_sha256 "$COMPOSE_FILE")"
  old_updater_hash="$(dir_sha256 "${ROOT_DIR}/deploy/updater")"

  local before_health before_is_healthy=0
  before_health="$(read_container_health)"
  log "Current health before upgrade: ${before_health}"
  if printf '%s' "$before_health" | grep -q '"status":"ok"'; then
    before_is_healthy=1
  fi

  # 1. Snapshot currently running Docker image ONLY if it is verified healthy
  local image_repo current_cid current_img_id snap_ts
  image_repo="$(get_orbit_image_repo)"
  current_cid="$(get_orbit_container_id)"
  log "Step 1/6: Checking rollback image snapshot..."
  if [ "$before_is_healthy" -eq 1 ] && [ -n "$current_cid" ]; then
    current_img_id="$(docker inspect -f '{{.Image}}' "$current_cid")"
    snap_ts="$(date -u +%Y%m%dT%H%M%SZ)"
    docker tag "$current_img_id" "${image_repo}:previous"
    docker tag "$current_img_id" "${image_repo}:rollback-${snap_ts}"
    log "Saved healthy rollback tags: ${image_repo}:previous and ${image_repo}:rollback-${snap_ts}"

    docker images "${image_repo}" --format '{{.Tag}}' \
      | grep '^rollback-' \
      | sort -r \
      | tail -n +$((KEEP_ROLLBACK_TAGS + 1)) \
      | while IFS= read -r old_tag; do
          [ -n "$old_tag" ] && docker rmi "${image_repo}:${old_tag}" >/dev/null 2>&1 || true
        done
  else
    log "WARNING: Current '${SERVICE_NAME}' container is not reporting status ok; preserving existing '${image_repo}:previous' snapshot untouched."
  fi

  # 2. Fetch & checkout target version (with HTTP/1.1 retries for TLS stability)
  log "Step 2/6: Fetching updates from origin..."
  local fetch_ok=0 attempt
  for attempt in 1 2 3; do
    if git -c http.version=HTTP/1.1 fetch --tags --force --prune origin; then
      fetch_ok=1
      break
    fi
    log "git fetch attempt ${attempt} failed; retrying in 2s..."
    sleep 2
  done
  [ "$fetch_ok" -eq 1 ] || die "Failed to fetch from origin after 3 attempts."

  if [ -n "$target_ref" ]; then
    log "Checking out target ref '${target_ref}'..."
    if git rev-parse -q --verify "refs/tags/${target_ref}" >/dev/null 2>&1; then
      git checkout --detach "refs/tags/${target_ref}"
    elif git rev-parse -q --verify "refs/remotes/origin/${target_ref}" >/dev/null 2>&1; then
      git checkout "$target_ref" && git pull --ff-only origin "$target_ref"
    else
      die "Target ref '${target_ref}' not found in origin branches or tags."
    fi
  else
    log "Updating main branch to origin/main..."
    git checkout main
    git merge --ff-only origin/main
  fi

  # 3. Build new image(s) FIRST while existing healthy service continues serving traffic
  local app_version app_commit_sha app_build_time
  app_version="$(sed -n 's/^[[:space:]]*"version":[[:space:]]*"\([^"]*\)".*/\1/p' package.json | head -n 1)"
  app_commit_sha="$(git rev-parse --short HEAD)"
  app_build_time="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  new_compose_hash="$(file_sha256 "$COMPOSE_FILE")"
  new_updater_hash="$(dir_sha256 "${ROOT_DIR}/deploy/updater")"
  local updater_changed=0
  if [ -n "$old_updater_hash" ] && [ -n "$new_updater_hash" ] && [ "$old_updater_hash" != "$new_updater_hash" ] && compose_has_service "$UPDATER_SERVICE_NAME"; then
    updater_changed=1
  fi

  if [ -n "$old_compose_hash" ] && [ -n "$new_compose_hash" ] && [ "$old_compose_hash" != "$new_compose_hash" ]; then
    log "Step 3/6: Compose file changed; building all services for Orbit v${app_version} (${app_commit_sha}) while current service keeps running..."
    if ! APP_VERSION="$app_version" APP_COMMIT_SHA="$app_commit_sha" APP_BUILD_TIME="$app_build_time" \
      dc build; then
      die "Docker build failed (running service and database were not touched). Fix the issue or revert Git checkout with: git checkout ${prev_git_branch:-$prev_git_sha}"
    fi
  elif [ "$updater_changed" -eq 1 ]; then
    log "Step 3/6: Updater sources changed; building '${SERVICE_NAME}' and '${UPDATER_SERVICE_NAME}' for Orbit v${app_version} (${app_commit_sha})..."
    if ! APP_VERSION="$app_version" APP_COMMIT_SHA="$app_commit_sha" APP_BUILD_TIME="$app_build_time" \
      dc build "$SERVICE_NAME" "$UPDATER_SERVICE_NAME"; then
      die "Docker build failed (running service and database were not touched). Fix the issue or revert Git checkout with: git checkout ${prev_git_branch:-$prev_git_sha}"
    fi
  else
    log "Step 3/6: Building Orbit v${app_version} (${app_commit_sha}) while current service keeps running..."
    if ! APP_VERSION="$app_version" APP_COMMIT_SHA="$app_commit_sha" APP_BUILD_TIME="$app_build_time" \
      dc build "$SERVICE_NAME"; then
      die "Docker build failed (running service and database were not touched). Fix the issue or revert Git checkout with: git checkout ${prev_git_branch:-$prev_git_sha}"
    fi
  fi

  # 4. Mandatory pre-migration PostgreSQL backup immediately before container cutover (minimizes RPO window)
  log "Step 4/6: Running pre-migration PostgreSQL backup..."
  LATEST_DUMP_PATH=""
  run_pre_migration_backup

  if [ "$before_is_healthy" -eq 1 ]; then
    write_state_file "$prev_git_sha" "$prev_git_branch" "$LATEST_DUMP_PATH" "$image_repo"
  fi

  # 5. Recreate orbit container (and updater / full stack when compose or updater sources changed)
  if [ -n "$old_compose_hash" ] && [ -n "$new_compose_hash" ] && [ "$old_compose_hash" != "$new_compose_hash" ]; then
    log "Step 5/6: Compose file changed; reconciling full stack for Orbit v${app_version} (${app_commit_sha}) (volumes preserved)..."
    if ! APP_VERSION="$app_version" APP_COMMIT_SHA="$app_commit_sha" APP_BUILD_TIME="$app_build_time" \
      dc up -d --no-build --wait; then
      die "Upgrade startup or healthcheck failed! Run './deploy/upgrade.sh --rollback' (or '--rollback --restore-db ${LATEST_DUMP_PATH:-<dump>}') to restore."
    fi
  elif [ "$updater_changed" -eq 1 ]; then
    log "Step 5/6: Recreating '${SERVICE_NAME}' and '${UPDATER_SERVICE_NAME}' containers for Orbit v${app_version} (${app_commit_sha})..."
    if ! APP_VERSION="$app_version" APP_COMMIT_SHA="$app_commit_sha" APP_BUILD_TIME="$app_build_time" \
      dc up -d --no-build --no-deps --wait "$SERVICE_NAME" "$UPDATER_SERVICE_NAME"; then
      die "Upgrade startup or healthcheck failed! Run './deploy/upgrade.sh --rollback' (or '--rollback --restore-db ${LATEST_DUMP_PATH:-<dump>}') to restore."
    fi
  else
    log "Step 5/6: Recreating '${SERVICE_NAME}' container for Orbit v${app_version} (${app_commit_sha})..."
    if ! APP_VERSION="$app_version" APP_COMMIT_SHA="$app_commit_sha" APP_BUILD_TIME="$app_build_time" \
      dc up -d --no-build --no-deps --wait "$SERVICE_NAME"; then
      die "Upgrade startup or healthcheck failed! Run './deploy/upgrade.sh --rollback' (or '--rollback --restore-db ${LATEST_DUMP_PATH:-<dump>}') to restore."
    fi
  fi

  new_caddy_hash="$(file_sha256 "${ROOT_DIR}/deploy/Caddyfile")"
  reload_caddy_if_changed "$old_caddy_hash" "$new_caddy_hash"

  # 6. Post-upgrade health verification
  log "Step 6/6: Verifying upgraded container health..."
  local after_health
  after_health="$(read_container_health)"
  log "Upgraded health: ${after_health}"
  printf '%s' "$after_health" | grep -q '"status":"ok"' \
    || die "Health check did not return status ok! Run './deploy/upgrade.sh --rollback' to roll back."

  log "SUCCESS: Orbit upgraded to v${app_version} (${app_commit_sha})."
}

main() {
  if [ "${1:-}" = "-h" ] || [ "${1:-}" = "--help" ]; then
    usage
    exit 0
  fi

  for cmd in docker git; do
    command -v "$cmd" >/dev/null 2>&1 || die "Missing required command: $cmd"
  done
  [ -f "$COMPOSE_FILE" ] || die "Compose file not found: $COMPOSE_FILE"
  [ -f "$ENV_FILE" ] || die "Env file not found: $ENV_FILE"

  # Prevent concurrent upgrades or rollbacks
  if command -v flock >/dev/null 2>&1; then
    exec 9>"$LOCK_FILE"
    flock -n 9 || die "Another Orbit upgrade/rollback is already in progress (lock: ${LOCK_FILE})."
  fi

  if [ "${1:-}" = "--rollback" ]; then
    run_rollback "$@"
  else
    [ "$#" -le 1 ] || die "Unexpected extra arguments. Run './deploy/upgrade.sh --help' for usage."
    run_upgrade "${1:-}"
  fi
}

main "$@"
