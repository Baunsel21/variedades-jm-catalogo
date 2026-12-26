#!/usr/bin/env bash
set -Eeuo pipefail

cat >&2 <<'MESSAGE'
BLOQUEADO: este runner legacy fue deshabilitado porque iniciaba el servicio PostgreSQL del sistema y copiaba/eliminaba extensiones mock en el directorio global de PostgreSQL.
No se conectó a ninguna base, no se inició ningún servicio y no se modificaron archivos del sistema.

La regresión del dispatcher Telegram con payload mínimo y fail-open se ejecuta con:
  tests/run_telegram_notifications_fail_open_scratch.sh

La cobertura legacy del scheduler (pg_cron/pg_net mock) queda pendiente de una adaptación que use exclusivamente un clúster privado y un mecanismo de extensiones aislado. No instalar los mocks globalmente ni sustituir la migración real por SQL editado.
MESSAGE
exit 2
