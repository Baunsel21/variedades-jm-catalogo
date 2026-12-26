#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
source "$ROOT/tests/postgres17_ci_scratch_database.sh"
scratch_pg_install_exit_trap
scratch_pg_initialize 17
DB="sirevya_wompi_approved_orphan_${GITHUB_RUN_ID}_${GITHUB_RUN_ATTEMPT}_$$"
scratch_pg_create_database "$DB"
psql -X -v ON_ERROR_STOP=1 --dbname="$DB" -f tests/fixtures/wompi_approved_orphan_recovery_scratch_schema.sql
psql -X -v ON_ERROR_STOP=1 --dbname="$DB" -f supabase/migrations/20261213233000_wompi_second_orphan_approved_recovery.sql
psql -X -v ON_ERROR_STOP=1 --dbname="$DB" -f tests/fixtures/wompi_approved_orphan_recovery_scratch_assertions.sql
psql -X -v ON_ERROR_STOP=1 --dbname="$DB" -f supabase/migrations/20261214013000_wompi_attest_orphan_no_transaction_batch_v2.sql
psql -X -v ON_ERROR_STOP=1 --dbname="$DB" -f tests/fixtures/wompi_orphan_manual_attestation_scratch_assertions.sql
printf '%s\n' 'PASS Wompi PostgreSQL 17: SQL ejecutado solo en una DB scratch del servicio verificado; base eliminada por su propietario.'
