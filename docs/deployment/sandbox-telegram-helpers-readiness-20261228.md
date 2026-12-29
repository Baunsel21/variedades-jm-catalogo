# Telegram Sandbox — helpers y fail-open aplicados; Producción pendiente (29/12/2026)

## Hallazgo

`20261225020000_telegram_notifications_fail_open_minimal_payload.sql` **sigue sin aplicarse en Producción**. En Sandbox se aplicó una copia aislada y versionada: `20261229013206_sandbox_telegram_fail_open_minimal_payload_20261229.sql`, versión remota `20261229013206`, nombre `sandbox_telegram_fail_open_minimal_payload_20261229`. La versión `20261225030322` de Producción corresponde a `admin_list_sales_history_paged_20261224`, no a Telegram. Producción sí tiene los helpers privados de payload de `20261111010000_telegram_notifications_professional_payload.sql`; Sandbox carecía de cuatro helpers y por ello el preflight fail-open fallaba con `TELEGRAM_FAIL_OPEN_PREFLIGHT_HELPER_MISSING`. El backfill de helpers de esta rama ya se aplicó en Sandbox el 29/12/2026 (versión remota `20261229012433`, nombre `sandbox_telegram_helpers_backfill_20261228`).

| Helper | Producción | Sandbox (antes) |
|---|---|---|
| `_sirevya_telegram_clean_text(text,integer)` | existe | falta |
| `_sirevya_telegram_clean_reference(text)` | existe | falta |
| `_sirevya_telegram_order_product_summary(jsonb)` | existe | falta |
| `_sirevya_telegram_reservation_product_summary(text)` | existe | falta |
| `_sirevya_telegram_safe_integer(text)` | existe | existe |
| `_sirevya_telegram_safe_numeric(text)` | existe | existe |

La migración fail-open crea la tabla `sirevya_telegram_notification_failure_signals`, las funciones `_sirevya_telegram_text_has_pii(text)` y `_sirevya_telegram_text_is_safe(text,integer)`, y sustituye las funciones de captura/encolado para minimizar payloads y aislar errores esperados. Estos objetos ya existen en Sandbox. Producción sigue pendiente.

Antes del backfill, `_capture_sirevya_telegram_tracking_event` no existía en Sandbox y los eventos de tracking no se encolaban. Ahora existe y su trigger está habilitado. La migración fail-open también dejó habilitados los triggers de pedidos, web_orders, tracking, reservas, productos y movimientos de inventario. La cola está vacía y los interruptores de notificación/dispatcher siguen desactivados.

Dependencias adicionales de la migración `2026122502` verificadas en Sandbox (solo lectura, 28/12/2026): `sirevya_telegram_outbox` con sus 13 columnas, `sirevya_telegram_notification_settings` con `enabled`, `dispatcher_ready`, `dispatch_lock_token`, `dispatch_lock_until`; restricciones `sirevya_telegram_outbox_status_check` y `_last_error_code_check`; `_sirevya_telegram_scheduler_ready()`, `claim_sirevya_telegram_notifications(integer,integer,uuid)`, `quarantine_sirevya_telegram_notification(uuid,uuid,text)`, `_sirevya_telegram_safe_integer/text`, `_sirevya_telegram_safe_numeric(text)`, `_sirevya_telegram_payload_key_count(jsonb)`.

## Backfill de helpers — aplicado en Sandbox

`supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261229012433_sandbox_telegram_helpers_backfill_20261228.sql`:

- Solo Sandbox (el script de push está fijado a `xfrxvpzmderenmudegqt`).
- Crea los cuatro helpers **verbatim** desde la migración de Producción; la prueba comprueba que `md5(prosrc)` coincide con Producción (`ff6fe9a7…`, `b30df7cd…`, `c9d95cab…`, `805c543b…`) y que `safe_numeric` (`6cf20945…`) también.
- Preflight propio con códigos explícitos (`TELEGRAM_HELPERS_PREFLIGHT_*`).
- `CREATE OR REPLACE`, `REVOKE ALL` de `PUBLIC, anon, authenticated`; no toca tablas, triggers, cron ni datos.
- Prueba aislada PostgreSQL 17: `tests/run_sandbox_telegram_helpers_backfill_scratch.sh` (preflight negativo, doble aplicación, md5, comportamiento, permisos) PASS en CI.
- Verificación remota posterior: los cuatro helpers existen; `anon` y `authenticated` no pueden ejecutar `_sirevya_telegram_clean_text(text,integer)`.
- Verificación de triggers: `web_order_tracking_telegram_after_write`, `web_order_tracking_change_log_after_write` y `sirevya_r2_guard_tracking_url` siguen habilitados. La migración no recrea ni modifica triggers.

## Fail-open — aplicado en Sandbox

Archivo aislado:

`supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261229013206_sandbox_telegram_fail_open_minimal_payload_20261229.sql`

- Copia byte a byte de la migración fuente probada `supabase/migrations/20261225020000_telegram_notifications_fail_open_minimal_payload.sql` (SHA de contenido igual).
- Aplicada únicamente en Sandbox como versión remota `20261229013206`, nombre `sandbox_telegram_fail_open_minimal_payload_20261229`.
- La regresión `tests/run_telegram_notifications_fail_open_scratch.sh` usa PostgreSQL 17 y comprueba que la copia Sandbox coincide byte a byte con la migración probada, además de los preflights, minimización PII y comportamiento fail-open.
- Verificación remota posterior: `sirevya_telegram_outbox` = 0 filas; `sirevya_telegram_notification_failure_signals` = 0 filas; `enabled=false`; `dispatcher_ready=false`.
- Los filtros PII/allowlist y las funciones de captura/encolado existen. Las funciones privadas de seguridad siguen sin permisos EXECUTE para `anon` ni `authenticated`.
- Triggers de Telegram para `orders`, `web_orders`, `web_order_tracking`, `inventory_reservations`, `products` e `inventory_movements` están habilitados. No se crearon pedidos, reservas ni eventos sintéticos al aplicar la migración. Como `enabled` y `dispatcher_ready` están en false, no se envían mensajes.

## Estado de los siguientes pasos

1. **Producción:** la migración fail-open y el nuevo dispatcher siguen pendientes. Antes de Production, ejecutar preflight específico, revisión de backup/rollback y confirmar el saneamiento agregado de outbox; no copiar/aplicar automáticamente el estado Sandbox.
2. **Sandbox:** backfill helpers aplicado como versión remota `20261229012433`; funciones, permisos y triggers verificados.
3. **Sandbox:** fail-open aplicado como versión remota `20261229013206`; archivo de migración aislado en `supabase-sandbox/`, historial, runner y pruebas deben permanecer sincronizados con esa versión.
4. El dispatcher Telegram Production protegido sigue sin desplegarse. No cambiar cron, Vault, secretos ni interruptores.
5. No reintentar ni modificar las dos notificaciones `dead` históricas.


## Outbox de Producción — conteo sin leer payloads

Comprobación agregada del 28/12/2026: 96 filas totales; 51 tienen al menos una clave de nombre sensible y valores no vacíos en los campos revisados. No se recuperaron valores. Sandbox tenía 0 filas al momento de la consulta. La migración fail-open incluye el saneamiento histórico y la restricción que impide que se vuelvan a almacenar payloads no permitidos; desplegar solo el worker no realiza ese saneamiento.

## Riesgos

- El historial de Sandbox es propio (130 versiones tras los dos cambios de Telegram aplicados) y no coincide con el de Producción; no se aplican migraciones históricas grandes (p. ej. `20261111010000` completo).
- El backfill de helpers y el fail-open se aplicaron únicamente en Sandbox el 29/12/2026. Ninguna Edge Function/Worker se desplegó en Producción.
