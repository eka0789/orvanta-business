#!/bin/sh
set -e

if [ "${RUN_MIGRATIONS:-true}" != "false" ]; then
  echo "[entrypoint] Synchronizing database schema..."
  ATTEMPT=1
  MAX_ATTEMPTS=10
  until [ "$ATTEMPT" -gt "$MAX_ATTEMPTS" ]; do
    if [ -d "./prisma/migrations" ] && [ "$(ls -A ./prisma/migrations 2>/dev/null)" ]; then
      npx prisma migrate deploy && break
    else
      npx prisma db push --skip-generate && break
    fi
    echo "[entrypoint] Database not ready (attempt $ATTEMPT/$MAX_ATTEMPTS), retrying in 2s..."
    ATTEMPT=$((ATTEMPT + 1))
    sleep 2
  done
  if [ "$ATTEMPT" -gt "$MAX_ATTEMPTS" ]; then
    echo "[entrypoint] Failed to synchronize database schema after $MAX_ATTEMPTS attempts."
    exit 1
  fi
fi

exec node server.js
