#!/usr/bin/env bash
# Valida docs/deployment/whatsapp-ai-scheduler-template-20261227.sql en PostgreSQL 17 aislado.
# Vault, pg_cron y pg_net se simulan (tests/fixtures/whatsapp_ai_scheduler_scratch_setup.sql): no hay red ni
# servicios reales. Nunca se ejecuta contra Sandbox ni Producción.
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

TEMPLATE="docs/deployment/whatsapp-ai-scheduler-template-20261227.sql"
REGRESSION="tests/whatsapp_ai_scheduler_template_scratch_regression.sql"
REGRESSION2="tests/whatsapp_ai_scheduler_template_scratch_regression_phase2.sql"
DB="sirevya_whatsapp_scheduler_scratch"

if [[ "${GITHUB_ACTIONS:-}" == 'true' && "${CI:-}" == 'true' ]]; then
  source "$ROOT/tests/postgres17_ci_scratch_database.sh"
else
  source "$ROOT/tests/scratch_postgres_isolation.sh"
  scratch_pg_reject_inherited_database_environment
fi
scratch_pg_install_exit_trap
scratch_pg_initialize 17
scratch_pg_create_database "$DB"
scratch_pg_assert_identity "$DB"
printf 'PASS: PostgreSQL scratch verificado (%s).\n' "$SCRATCH_PG_VERSION"

PSQL=(psql --dbname="$DB" --no-psqlrc -X -v ON_ERROR_STOP=1 -q)
q() { "${PSQL[@]}" -t -c "$1" | tr -d " "; }
"${PSQL[@]}" -f tests/fixtures/whatsapp_ai_scheduler_scratch_setup.sql

WORK="$(mktemp -d "${SCRATCH_PG_BASE:-/tmp}/wa-scheduler.XXXXXX")"
chmod 700 "$WORK"

T_WORKER="$(openssl rand -hex 32)"
T_DISPATCHER="$(openssl rand -hex 32)"
T_PUSH="$(openssl rand -hex 32)"
tokens_json() {
  printf '{"sirevya.worker_scheduler_token":"%s","sirevya.dispatcher_scheduler_token":"%s","sirevya.push_scheduler_token":"%s"}' \
    "$T_WORKER" "$T_DISPATCHER" "$T_PUSH"
}
# settings <file> key=value... -> sentencias set_config() de la misma transacción (archivo 0600, borrado al final).
settings() {
  local file="$1" kv; shift
  : >"$file"; chmod 600 "$file"
  for kv in "$@"; do
    printf "SELECT set_config('%s', '%s', false);\n" "${kv%%=*}" "${kv#*=}" >>"$file"
  done
}
# install <settings> -> ejecuta set_config + plantilla en una transacción; devuelve el código de psql.
install() {
  cat "$1" "$TEMPLATE" >"$WORK/install.sql"
  local rc=0
  "${PSQL[@]}" -f "$WORK/install.sql" >"$WORK/install.log" 2>&1 || rc=$?
  if (( rc != 0 )) && [[ "${ALLOW_FAIL:-false}" != true ]]; then
    grep -E 'ERROR|NOTICE|CONTEXT|psql:' "$WORK/install.log" >&2
    echo "FAIL: la plantilla terminó con código $rc." >&2
    exit 1
  fi
  return $rc
}
regress() { "${PSQL[@]}" -c "SELECT set_config('test.tokens', '$(tokens_json)', false)" "$@" -f "$REGRESSION" >/dev/null; }
regress2() { local s="$1"; shift; "${PSQL[@]}" -c "SELECT set_config('test.tokens', '$(tokens_json)', false)" -c "SELECT set_config('test.scenario', '$s', false)" "$@" -f "$REGRESSION2" >/dev/null; }
expect_fail() {
  local label="$1" file="$2" n_secrets n_jobs
  if ALLOW_FAIL=true install "$file"; then echo "FAIL: $label: la plantilla debía fallar." >&2; exit 1; fi
  n_secrets="$(q 'SELECT count(*) FROM vault.secrets')"; n_jobs="$(q 'SELECT count(*) FROM cron.job')"
  if [[ "$n_secrets" != 0 || "$n_jobs" != 0 ]]; then
    echo "FAIL: $label: instalación parcial (secretos=$n_secrets jobs=$n_jobs)." >&2; exit 1
  fi
  grep -q 'Falta sirevya\.\|inválido' "$WORK/install.log" || { echo "FAIL: $label: error inesperado." >&2; cat "$WORK/install.log" >&2; exit 1; }
  echo "PASS: $label -> falla seguro, sin secretos ni jobs."
}

# 1) Fallo seguro si falta un token requerido o el token es débil (base vacía).
settings "$WORK/no-push.sql" sirevya.worker_scheduler_token="$T_WORKER" sirevya.dispatcher_scheduler_token="$T_DISPATCHER"
expect_fail 'sin token de Push' "$WORK/no-push.sql"
settings "$WORK/short.sql" sirevya.worker_scheduler_token=short sirevya.dispatcher_scheduler_token="$T_DISPATCHER" sirevya.push_scheduler_token="$T_PUSH"
expect_fail 'token de 5 caracteres' "$WORK/short.sql"
settings "$WORK/none.sql"
expect_fail 'sin ningún token' "$WORK/none.sql"

# 2) Fase 1: interruptores de envío sin definir -> worker + purga solamente.
settings "$WORK/fase1.sql" sirevya.worker_scheduler_token="$T_WORKER" sirevya.dispatcher_scheduler_token="$T_DISPATCHER" sirevya.push_scheduler_token="$T_PUSH"
install "$WORK/fase1.sql"
regress
echo 'PASS: fase 1 instalada (3 secretos; worker y purga; sin dispatcher ni Push) y comandos pg_cron ejecutables.'

# 3) Reinstalación idéntica -> idempotente (sin rotar secretos).
sleep 1.1
install "$WORK/fase1.sql"
regress2 idempotent
echo 'PASS: reinstalación idempotente.'

# 4) Rotación del token worker.
OLD_WORKER="$T_WORKER"; T_WORKER="$(openssl rand -hex 32)"
settings "$WORK/rotated.sql" sirevya.worker_scheduler_token="$T_WORKER" sirevya.dispatcher_scheduler_token="$T_DISPATCHER" sirevya.push_scheduler_token="$T_PUSH"
install "$WORK/rotated.sql"
regress2 rotated -c "SELECT set_config('test.previous_worker_token', '$OLD_WORKER', false)"
echo 'PASS: rotación en Vault sin duplicar y sin tocar tokens ajenos.'

# 5) Activación explícita de dispatcher y Push.
settings "$WORK/enabled.sql" sirevya.worker_scheduler_token="$T_WORKER" sirevya.dispatcher_scheduler_token="$T_DISPATCHER" sirevya.push_scheduler_token="$T_PUSH" sirevya.enable_dispatcher=true sirevya.enable_push=true
install "$WORK/enabled.sql"
regress2 enabled
echo 'PASS: activación explícita programa dispatcher y Push con su token.'

# 6) Desactivación -> desprogramados (sin despachos reales).
settings "$WORK/disabled.sql" sirevya.worker_scheduler_token="$T_WORKER" sirevya.dispatcher_scheduler_token="$T_DISPATCHER" sirevya.push_scheduler_token="$T_PUSH" sirevya.enable_dispatcher=false sirevya.enable_push=false
install "$WORK/disabled.sql"
regress2 disabled
echo 'PASS: desactivación desprograma dispatcher y Push.'

# 7) Rollback documentado.
q "SELECT cron.unschedule(jobname) FROM cron.job WHERE jobname LIKE 'whatsapp-ai-%' OR jobname = 'whatsapp-handoff-push-dispatcher'" >/dev/null
[[ "$(q 'SELECT count(*) FROM cron.job')" == 0 ]] || { echo 'FAIL: rollback dejó jobs.' >&2; exit 1; }
echo 'PASS: rollback desprograma todos los jobs.'

# 8) Validación estática (POSIX/awk: la imagen postgres:17 de CI no trae Python).
if grep -nE '\b[0-9a-fA-F]{32,}\b' "$TEMPLATE"; then echo 'FAIL: posibles valores de secretos en la plantilla.' >&2; exit 1; fi
if grep -q 'PERFORM public.whatsapp' "$TEMPLATE"; then echo 'FAIL: PERFORM dentro del SQL de pg_cron.' >&2; exit 1; fi
grep -q 'vault.update_secret' "$TEMPLATE" && grep -q 'vault.create_secret' "$TEMPLATE" || { echo 'FAIL: la plantilla no gestiona los secretos.' >&2; exit 1; }
awk '
  function check(text,    n, i, parts, stmt) {
    n = split(text, parts, ";")
    for (i = 1; i <= n; i++) {
      stmt = parts[i]; sub(/^[ \t\n]+/, "", stmt); sub(/[ \t\n]+$/, "", stmt)
      if (stmt != "" && toupper(substr(stmt, 1, 6)) != "SELECT") {
        print "FAIL: comando pg_cron no SQL: " stmt > "/dev/stderr"; failed = 1
      }
    }
  }
  /\$job\$/ { if (inside) { check(buffer); inside = 0; buffer = "" } else { inside = 1; jobs++ }; next }
  inside { buffer = buffer $0 "\n" }
  END {
    if (inside || failed) exit 1
    if (jobs != 4) { print "FAIL: se esperaban 4 comandos pg_cron, hay " jobs > "/dev/stderr"; exit 1 }
  }
' "$TEMPLATE" || exit 1
echo 'PASS: plantilla sin secretos; 4 comandos pg_cron solo SQL; 3 secretos creados/rotados.'

rm -rf -- "$WORK"
echo 'PASS: plantilla del scheduler WhatsApp validada en PostgreSQL aislado (sin red ni servicios reales).'
