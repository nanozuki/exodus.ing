#!/usr/bin/env bash

set -euo pipefail

echo '==> Formatting'
pnpm exec prettier --check .

echo '==> ESLint'
pnpm exec eslint .

echo '==> Application types'
pnpm exec svelte-kit sync
pnpm exec svelte-check --tsconfig ./tsconfig.json

echo '==> E2E types'
pnpm exec tsc --project e2e/tsconfig.json

echo '==> Docker Node version'
node src/scripts/sync-node-version.ts --check

echo '==> Database migrations'
# drizzle-kit check reports a schema change without a generated migration as a
# warning and still exits 0, so fail on any warning. Capture its exit status so
# the JSON naming a hard failure reaches stdout.
status=0
result=$(pnpm exec drizzle-kit check --output json) || status=$?
printf '%s\n' "$result"
[ "$status" -eq 0 ]
printf '%s\n' "$result" | jq -e '.status == "ok" and ((.warnings // []) | length == 0)' > /dev/null
