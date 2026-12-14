#!/usr/bin/env bash
set -euo pipefail
: "${SCRATCH_PGHOST:?SCRATCH_PGHOST is required}"
: "${SCRATCH_PGPORT:?SCRATCH_PGPORT is required}"
: "${SCRATCH_PGUSER:?SCRATCH_PGUSER is required}"
: "${SCRATCH_PGPASSWORD:?SCRATCH_PGPASSWORD is required}"
export PGPASSWORD="$SCRATCH_PGPASSWORD"
psql -v ON_ERROR_STOP=1 -h "$SCRATCH_PGHOST" -p "$SCRATCH_PGPORT" -U "$SCRATCH_PGUSER" -d postgres -f tests/fixtures/wompi_approved_orphan_recovery_scratch_schema.sql
psql -v ON_ERROR_STOP=1 -h "$SCRATCH_PGHOST" -p "$SCRATCH_PGPORT" -U "$SCRATCH_PGUSER" -d postgres -f supabase/migrations/20261213233000_wompi_second_orphan_approved_recovery.sql
psql -v ON_ERROR_STOP=1 -h "$SCRATCH_PGHOST" -p "$SCRATCH_PGPORT" -U "$SCRATCH_PGUSER" -d postgres -f tests/fixtures/wompi_approved_orphan_recovery_scratch_assertions.sql
psql -v ON_ERROR_STOP=1 -h "$SCRATCH_PGHOST" -p "$SCRATCH_PGPORT" -U "$SCRATCH_PGUSER" -d postgres -f supabase/migrations/20261214013000_wompi_attest_orphan_no_transaction_batch_v2.sql
psql -v ON_ERROR_STOP=1 -h "$SCRATCH_PGHOST" -p "$SCRATCH_PGPORT" -U "$SCRATCH_PGUSER" -d postgres -f tests/fixtures/wompi_orphan_manual_attestation_scratch_assertions.sql
echo "PASS Wompi approved orphan recovery PostgreSQL scratch: one order created, converted reservation and product stock unchanged, audit/ledger resolved, idempotent replay and non-service role protection."
