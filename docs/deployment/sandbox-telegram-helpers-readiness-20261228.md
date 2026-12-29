# Telegram Sandbox — backfill de helpers aplicado y fail-open pendiente (29/12/2026)

## Hallazgo

`20261225020000_telegram_notifications_fail_open_minimal_payload.sql` **no está aplicada ni en Producción ni en Sandbox** (historial remoto `supabase_migrations.schema_migrations`, comprobado en modo solo lectura el 28/12/2026). La versión `20261225030322` de Producción corresponde a `admin_list_sales_history_paged_20261224`, no a Telegram. Producción sí tiene los helpers privados de payload de `20261111010000_telegram_notifications_professional_payload.sql`; Sandbox carecía de cuatro helpers y por ello el preflight fail-open fallaba con `TELEGRAM_FAIL_OPEN_PREFLIGHT_HELPER_MISSING`. El backfill de helpers de esta rama ya se aplicó en Sandbox el 29/12/2026 (versión remota `20261229012433`, nombre `sandbox_telegram_helpers_backfill_20261228`).

| Helper | Producción | Sandbox (antes) |
|---|---|---|
| `_sirevya_telegram_clean_text(text,integer)` | existe | falta |
| `_sirevya_telegram_clean_reference(text)` | existe | falta |
| `_sirevya_telegram_order_product_summary(jsonb)` | existe | falta |
| `_sirevya_telegram_reservation_product_summary(text)` | existe | falta |
| `_sirevya_telegram_safe_integer(text)` | existe | existe |
| `_sirevya_telegram_safe_numeric(text)` | existe | existe |

La migración fail-open también crea tres objetos que faltan en ambos ambientes: tabla `sirevya_telegram_notification_failure_signals`, función `_sirevya_telegram_text_has_pii(text)` y función `_sirevya_telegram_text_is_safe(text,integer)`. El backfill de helpers de esta rama **no** aplica la migración fail-open.

Efecto real en Sandbox (no es un fallo de escritura): `_capture_sirevya_telegram_tracking_event` empieza con una guarda `to_regprocedure(...) IS NULL → RETURN NEW`, así que **Sandbox nunca encola `order.tracking_created` / `order.tracking_updated`**; el resto de eventos sí se encolan. No rompe pedidos, pero las pruebas de seguimiento en Sandbox no reciben notificación.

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

## Estado de los siguientes pasos

1. **Producción:** aplicar `supabase/migrations/20261225020000_telegram_notifications_fail_open_minimal_payload.sql` mediante un procedimiento manual protegido y aprobado. El preflight remoto de Producción tiene sus dependencias base; no ejecutar hasta aprobación y respaldo/plan de reversión revisado.
2. **Sandbox:** backfill de helpers aplicado como migración remota `20261229012433`; firmas/permisos verificados y triggers de tracking aún habilitados.
3. **Sandbox:** falta decidir y preparar una versión Sandbox nueva de `20261225020000_telegram_notifications_fail_open_minimal_payload.sql`; no se copió ni aplicó. Esa migración también sanea payloads históricos, crea `sirevya_telegram_notification_failure_signals` y cambia funciones/triggers; requiere una revisión separada antes de aplicar.
4. El dispatcher Telegram Production protegido sigue sin desplegarse. No cambiar cron, Vault o secretos.
5. No reintentar ni modificar las dos notificaciones `dead` históricas.


## Outbox de Producción — conteo sin leer payloads

Comprobación agregada del 28/12/2026: 96 filas totales; 51 tienen al menos una clave de nombre sensible y valores no vacíos en los campos revisados. No se recuperaron valores. Sandbox tenía 0 filas al momento de la consulta. La migración fail-open incluye el saneamiento histórico y la restricción que impide que se vuelvan a almacenar payloads no permitidos; desplegar solo el worker no realiza ese saneamiento.

## Riesgos

- El historial de Sandbox es propio (129 versiones tras el backfill de helpers) y no coincide con el de Producción; no se aplican migraciones históricas grandes (p. ej. `20261111010000` completo).
- El backfill de helpers sí se aplicó únicamente en Sandbox el 29/12/2026. La migración fail-open de Telegram y cualquier despliegue de funciones siguen sin aplicar.
