#!/bin/sh
# Production deploy. Used by Cloudflare Workers Builds (deploy command: npm run deploy)
# and by hand. Creates the D1 database on the first run and applies any new migrations.
set -e
DB=warrior-kid-db

# Apply new migrations before the new code goes live. On the very first deploy the
# database does not exist yet, so this step is skipped and runs after the deploy instead.
if npx wrangler d1 migrations apply "$DB" --remote; then
  MIGRATED=1
else
  echo "Database $DB not found yet; it will be created by this deploy."
fi

npx wrangler deploy

if [ -z "$MIGRATED" ]; then
  npx wrangler d1 migrations apply "$DB" --remote
fi
