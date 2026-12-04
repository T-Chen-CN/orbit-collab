#!/bin/sh
set -eu

if [ "${NODE_ENV:-production}" = "production" ]; then
  if [ -z "${JWT_SECRET:-}" ] || [ "${#JWT_SECRET}" -lt 32 ]; then
    echo "ERROR: JWT_SECRET must be set to at least 32 characters in production." >&2
    exit 1
  fi
  if [ "${JWT_SECRET}" = "replace_with_at_least_32_characters_random_hex_secret" ]; then
    echo "ERROR: JWT_SECRET cannot use the example placeholder value in production." >&2
    exit 1
  fi
  if [ -n "${ORBIT_SETUP_TOKEN:-}" ]; then
    if [ "${ORBIT_SETUP_TOKEN}" = "replace_with_random_setup_token" ] || [ "${#ORBIT_SETUP_TOKEN}" -lt 16 ]; then
      echo "ERROR: ORBIT_SETUP_TOKEN must be at least 16 random characters and cannot use the example placeholder in production." >&2
      exit 1
    fi
  fi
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
elif [ -n "${ORBIT_SETUP_TOKEN:-}" ]; then
  echo "[Orbit] Interactive first-run Web Setup enabled (protected by ORBIT_SETUP_TOKEN)."
else
  echo "[Orbit] Interactive first-run Web Setup enabled (will permanently lock after first admin is created)."
fi

export HOSTNAME="${HOSTNAME:-0.0.0.0}"
export PORT="${PORT:-3000}"

echo "[Orbit] Starting standalone Next.js server on ${HOSTNAME}:${PORT}..."
exec node server.js
