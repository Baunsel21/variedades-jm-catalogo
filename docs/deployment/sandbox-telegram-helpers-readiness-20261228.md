# Readiness de Telegram en Sandbox — 28/12/2026

## Hallazgo

`20261225020000_telegram_notifications_fail_open_minimal_payload.sql` **no está aplicada ni en Producción ni en Sandbox** (comprobación read-only del historial `supabase_migrations.schema_migrations`, 28/12/2026). La versión remota `20261225030322` en Producción corresponde a `admin_list_sales_history_paged_20261224`, no a Telegram. También faltan en ambos ambientes los objetos que la propia migración fail-open agrega: `sirevya_telegram_notification_failure_signals`, `_sirevya_telegram_text_has_pii(text)` y `_sirevya_telegram_text_is_safe(text,integer)`. 

La migración fail-open tiene dependencias separadas: requiere helpers privados del payload creados en Producción por `20261111010000_telegram_notifications_professional_payload.sql`. Esos helpers existen en Producción, pero faltan en Sandbox. Por tanto, el preflight de fail-open falla en Sandbox con `TELEGRAM_FAIL_OPEN_PREFLIGHT_HELPER_MISSING` hasta aplicar el backfill de helpers de esta rama:

| Helper | Producción | Sandbox (antes) |
|---|---|---|
| `_sirevya_telegram_clean_text(text,integer)` | existe | falta |
| `_sirevya_telegram_clean_reference(text)` | existe | falta |
| `_sirevya_telegram_order_product_summary(jsonb)` | existe | falta |
| `_sirevya_telegram_reservation_product_summary(text)` | existe | falta |
| `_sirevya_telegram_safe_integer(text)` | existe | existe |
| `_sirevya_telegram_safe_numeric(text)` | existe | existe |


| Helper / objeto | Producción (solo lectura) | Sandbox (solo lectura) |
|---|---|---|
| `_sirevya_telegram_clean_text(text,integer)` | existe | falta |
| `_sirevya_telegram_clean_reference(text)` | existe | falta |
| `_sirevya_telegram_order_product_summary(jsonb)` | existe | falta |
| `_sirevya_telegram_reservation_product_summary(text)` | existe | falta |
| `sirevya_telegram_notification_failure_signals` | falta; la fail-open no está aplicada | falta; la fail-open no está aplicada |
| `_sirevya_telegram_text_has_pii(text)` | falta; la fail-open no está aplicada | falta; la fail-open no está aplicada |
| `_sirevya_telegram_text_is_safe(text,integer)` | falta; la fail-open no está aplicada | falta; la fail-open no está aplicada |

Efecto real en Sandbox (no es un fallo de escritura): `_capture_sirevya_telegram_tracking_event` empieza con una guarda `to_regprocedure(...) IS NULL → RETURN NEW`, así que **Sandbox nunca encola `order.tracking_created` / `order.tracking_updated`**; el resto de eventos sí se encolan. No rompe pedidos, pero las pruebas de seguimiento en Sandbox no reciben notificación.

Dependencias adicionales de la migración `2026122502` verificadas en Sandbox (solo lectura, 28/12/2026): `sirevya_telegram_outbox` con sus 13 columnas, `sirevya_telegram_notification_settings` con `enabled`, `dispatcher_ready`, `dispatch_lock_token`, `dispatch_lock_until`; restricciones `sirevya_telegram_outbox_status_check` y `_last_error_code_check`; `_sirevya_telegram_scheduler_ready()`, `claim_sirevya_telegram_notifications(integer,integer,uuid)`, `quarantine_sirevya_telegram_notification(uuid,uuid,text)`, `_sirevya_telegram_safe_integer/text`, `_sirevya_telegram_safe_numeric(text)`, `_sirevya_telegram_payload_key_count(jsonb)`.

## Preparación (rama `fix/supabase-migration-readiness-telegram-helpers-20261228`)

`supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261228190000_sandbox_telegram_notification_helpers_backfill_20261228.sql`:

- Solo Sandbox (el script de push está fijado a `xfrxvpzmderenmudegqt`).
- Crea los cuatro helpers **verbatim** desde la migración de Producción; la prueba comprueba que `md5(prosrc)` coincide con Producción (`ff6fe9a7…`, `b30df7cd…`, `c9d95cab…`, `805c543b…`) y que `safe_numeric` (`6cf20945…`) también.
- Preflight propio con códigos explícitos (`TELEGRAM_HELPERS_PREFLIGHT_*`).
- `CREATE OR REPLACE`, `REVOKE ALL` de `PUBLIC, anon, authenticated`; no toca tablas, triggers, cron ni datos.
- Prueba aislada PostgreSQL 17: `tests/run_sandbox_telegram_helpers_backfill_scratch.sh` (preflight negativo, doble aplicación, md5, comportamiento, permisos).

## Orden de aplicación sugerido (requiere aprobación del propietario)

1. `20261228190000_sandbox_telegram_notification_helpers_backfill_20261228.sql`.
2. Copiar `20261225020000_telegram_notifications_fail_open_minimal_payload.sql` a `supabase-sandbox/.../migrations` con una versión Sandbox nueva (p. ej. `20261228HHMMSS_telegram_fail_open_minimal_payload_20261225.sql`), registrarla en el manifiesto y aplicar. Su preflight ya debe pasar.
3. Revisar los triggers de Sandbox (`web_order_tracking_telegram_after_write` y los demás) siguen existiendo después de la recreación de las funciones de captura.
4. Validar con pedido sintético de Sandbox que llega `order.tracking_created` a la outbox.

## Riesgos

- El historial de Sandbox es propio (128 versiones) y no coincide con el de Producción; no se aplican migraciones históricas grandes (p. ej. `20261111010000` completo).
- No se aplicó nada remotamente en esta rama.
