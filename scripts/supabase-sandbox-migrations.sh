#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
EXPECTED_PROJECT_REF='xfrxvpzmderenmudegqt'
WORKDIR="$ROOT/supabase-sandbox/$EXPECTED_PROJECT_REF"
CONFIG="$WORKDIR/supabase/config.toml"
MIGRATIONS="$WORKDIR/supabase/migrations"

if [[ ! -f "$CONFIG" || ! -d "$MIGRATIONS" ]]; then
  echo "FAIL: falta el workdir Sandbox aislado para $EXPECTED_PROJECT_REF." >&2
  exit 2
fi
config_ref="$(sed -nE 's/^project_id[[:space:]]*=[[:space:]]*"([^"]+)"[[:space:]]*$/\1/p' "$CONFIG")"
if [[ "$config_ref" != "$EXPECTED_PROJECT_REF" ]]; then
  echo "FAIL: project_id del workdir no coincide con el ref Sandbox permitido." >&2
  exit 2
fi

case "${1:-}" in
  --check)
    if [[ "$#" -ne 1 ]]; then echo "Uso: $0 --check | --apply" >&2; exit 2; fi
    printf 'PASS: sandbox migration workdir=%s project_ref=%s; --check no hace llamadas remotas.\n' "$WORKDIR" "$EXPECTED_PROJECT_REF"
    exit 0
    ;;
  --apply)
    if [[ "$#" -ne 1 ]]; then echo "Uso: $0 --check | --apply" >&2; exit 2; fi
    ;;
  *)
    echo "Uso: $0 --check | --apply" >&2
    exit 2
    ;;
esac

if [[ "${SUPABASE_PROJECT_REF:-}" != "$EXPECTED_PROJECT_REF" || "${SIREVYA_SANDBOX_MIGRATIONS_CONFIRM:-}" != "$EXPECTED_PROJECT_REF" ]]; then
  echo "FAIL: --apply requiere SUPABASE_PROJECT_REF y SIREVYA_SANDBOX_MIGRATIONS_CONFIRM iguales al ref Sandbox autorizado." >&2
  exit 2
fi
PENDING_MANIFEST="$ROOT/tests/fixtures/sandbox_pending_migrations.manifest"
if [[ -f "$PENDING_MANIFEST" ]] && grep -qEv '^[[:space:]]*(#|$)' "$PENDING_MANIFEST"; then
  echo "FAIL: el workdir conserva migraciones pendientes sin reconciliar; no se permite db push masivo." >&2
  echo "Revisa cada fuente por separado; Wompi y los cambios de checkout/reservas permanecen protegidos." >&2
  exit 2
fi

if ! command -v supabase >/dev/null 2>&1; then
  echo "FAIL: instala o habilita Supabase CLI antes de aplicar." >&2
  exit 2
fi

# Explicit workdir and remote target are both fixed to Sandbox. The CLI retains
# supabase_migrations.schema_migrations and skips versions already applied.
exec supabase --workdir "$WORKDIR" db push --remote="$EXPECTED_PROJECT_REF"
