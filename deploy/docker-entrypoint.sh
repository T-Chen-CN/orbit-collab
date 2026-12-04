#!/bin/sh
set -eu

if [ "${NODE_ENV:-production}" = "production" ]; then
  TRIMMED_JWT_SECRET="$(node -e 'process.stdout.write((process.env.JWT_SECRET || "").trim())')"
  if [ -z "${TRIMMED_JWT_SECRET}" ] || [ "${#TRIMMED_JWT_SECRET}" -lt 32 ]; then
    echo "ERROR: JWT_SECRET must be set to at least 32 non-whitespace characters in production." >&2
    exit 1
  fi
  JWT_SECRET_LOWER="$(printf '%s' "${TRIMMED_JWT_SECRET}" | tr '[:upper:]' '[:lower:]')"
  case "${JWT_SECRET_LOWER}" in
    replace_with_at_least_32_characters_random_hex_secret | \
    orbit-local-dev-secret-9f2c8d4a7e1b6c3059a8e4d2b7f1c6a03e8d5b2a9c4f1e7d | \
    orbit-local-dev-only-secret-do-not-use-in-prod | \
    replace_with_* | changeme*)
      echo "ERROR: JWT_SECRET cannot use a default, dev, or placeholder value in production." >&2
      exit 1
      ;;
  esac
  export JWT_SECRET="${TRIMMED_JWT_SECRET}"

  if [ -n "${POSTGRES_PASSWORD:-}" ]; then
    PG_PASS_LOWER="$(printf '%s' "${POSTGRES_PASSWORD}" | tr '[:upper:]' '[:lower:]')"
    case "${PG_PASS_LOWER}" in
      replace_with_strong_pg_password_24chars | replace_with_* | changeme*)
        echo "ERROR: POSTGRES_PASSWORD cannot use a placeholder value in production." >&2
        exit 1
        ;;
    esac
  fi

  case "${DATABASE_URL:-}" in
    *replace_with_strong_pg_password_24chars*)
      echo "ERROR: DATABASE_URL cannot contain the example placeholder password in production." >&2
      exit 1
      ;;
  esac
  unset TRIMMED_JWT_SECRET JWT_SECRET_LOWER PG_PASS_LOWER
fi

# Safely URI-encode POSTGRES_PASSWORD when constructing or normalizing DATABASE_URL
if [ -n "${POSTGRES_PASSWORD:-}" ]; then
  PG_HOST="${POSTGRES_HOST:-postgres}"
  PG_PORT="${POSTGRES_PORT:-5432}"
  PG_DB="${POSTGRES_DB:-orbit}"
  PG_USER="${POSTGRES_USER:-orbit}"
  ENC_PG_PASS="$(node -e 'process.stdout.write(encodeURIComponent(process.env.POSTGRES_PASSWORD || ""))')"
  ENC_PG_USER="$(PG_USER="$PG_USER" node -e 'process.stdout.write(encodeURIComponent(process.env.PG_USER || "orbit"))')"
  if [ -z "${DATABASE_URL:-}" ]; then
    ENC_PG_DB="$(PG_DB="$PG_DB" node -e 'process.stdout.write(encodeURIComponent(process.env.PG_DB || "orbit"))')"
    export DATABASE_URL="postgresql://${ENC_PG_USER}:${ENC_PG_PASS}@${PG_HOST}:${PG_PORT}/${ENC_PG_DB}?schema=public"
    unset ENC_PG_DB
  else
    RAW_PREFIX="postgresql://${PG_USER}:${POSTGRES_PASSWORD}@"
    case "${DATABASE_URL}" in
      "${RAW_PREFIX}"*)
        DB_SUFFIX="${DATABASE_URL#"$RAW_PREFIX"}"
        export DATABASE_URL="postgresql://${ENC_PG_USER}:${ENC_PG_PASS}@${DB_SUFFIX}"
        unset DB_SUFFIX
        ;;
    esac
    unset RAW_PREFIX
  fi
  unset ENC_PG_PASS ENC_PG_USER PG_HOST PG_PORT PG_DB PG_USER
fi

if [ -z "${DATABASE_URL:-}" ]; then
  echo "ERROR: DATABASE_URL (or POSTGRES_PASSWORD) must be set." >&2
  exit 1
fi

PRISMA_BIN="/opt/prisma/node_modules/.bin/prisma"
if [ ! -x "${PRISMA_BIN}" ]; then
  PRISMA_BIN="./node_modules/.bin/prisma"
fi

echo "[Orbit] Applying database migrations (prisma migrate deploy)..."
"${PRISMA_BIN}" migrate deploy

if [ "${ORBIT_BOOTSTRAP_ADMIN:-false}" = "true" ]; then
  echo "[Orbit] Checking unattended initial admin bootstrap..."
  node prisma/bootstrap.mjs
else
  echo "[Orbit] Interactive first-run Web Setup enabled (will permanently lock after first admin is created)."
fi

# Scrub bootstrap and raw database credentials so they never linger in Node process.env
unset ORBIT_ADMIN_PASSWORD ORBIT_ADMIN_EMAIL POSTGRES_PASSWORD

export HOSTNAME="${HOSTNAME:-0.0.0.0}"
export PORT="${PORT:-3000}"

echo "[Orbit] Starting standalone Next.js server on ${HOSTNAME}:${PORT}..."
exec node server.js
