#!/bin/sh
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR/.."

usage() {
  cat >&2 <<'EOF'
Usage: bin/test.sh <unit|integration|e2e|all>

  unit         Run fast, fully-mocked unit tests (vitest).
  integration  Run the PostgreSQL-backed release gates: schema
               migrations, worker outbox, webhooks, and performance
               budgets. Requires MIGRATION_TEST_DATABASE_URL to point
               at a disposable, fully migrated localhost database
               whose name ends in "_migration_test".
  e2e          Run the Playwright end-to-end and accessibility gate.
  all          Run unit, then integration, then e2e, in that order.

Example:
  MIGRATION_TEST_DATABASE_URL=postgresql://postgres:password@127.0.0.1:5432/curve_migration_test bin/test.sh integration
EOF
}

require_migration_database_url() {
  if [ -z "$MIGRATION_TEST_DATABASE_URL" ]; then
    echo "MIGRATION_TEST_DATABASE_URL is required for integration tests." >&2
    echo "Example: postgresql://postgres:password@127.0.0.1:5432/curve_migration_test" >&2
    exit 1
  fi
  case "$MIGRATION_TEST_DATABASE_URL" in
    *_migration_test) ;;
    *) echo "MIGRATION_TEST_DATABASE_URL must point at a database whose name ends in _migration_test." >&2; exit 1 ;;
  esac
  case "$MIGRATION_TEST_DATABASE_URL" in
    *127.0.0.1*|*localhost*) ;;
    *) echo "MIGRATION_TEST_DATABASE_URL must point at a localhost database." >&2; exit 1 ;;
  esac
}

run_unit() {
  echo "==> Running unit tests (vitest)"
  npm test
}

run_integration() {
  require_migration_database_url
  echo "==> Running integration gate: database migrations"
  npm run db:migrations:test
  echo "==> Running integration gate: worker outbox"
  npm run worker:integration:test
  echo "==> Running integration gate: webhooks"
  npm run webhooks:integration:test
  echo "==> Running integration gate: performance budgets"
  npm run performance:gates
}

run_e2e() {
  echo "==> Running end-to-end tests (Playwright)"
  npm run test:e2e
}

case "$1" in
  unit) run_unit ;;
  integration) run_integration ;;
  e2e) run_e2e ;;
  all)
    run_unit
    run_integration
    run_e2e
    ;;
  ""|-h|--help)
    usage
    exit 1
    ;;
  *)
    echo "Unknown test suite: $1" >&2
    usage
    exit 1
    ;;
esac

echo "==> $1 tests completed successfully."
