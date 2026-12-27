# Recuperación de fuentes de migración Sandbox — 27-dic-2026

## Alcance

Este cambio recupera fuentes SQL históricas que ya constan como aplicadas en el proyecto Supabase Sandbox `xfrxvpzmderenmudegqt`. Se usó una consulta de solo lectura a `supabase_migrations.schema_migrations.statements` y se comparó el MD5 de cada fuente con el archivo local. **No se aplicó SQL, no se ejecutó DDL ni se escribió en Supabase.**

No se restauraron ni modificaron archivos de Wompi, pagos o checkout. Tampoco se modificaron Production, pedidos, clientes, productos, inventario, reservas, secretos, Edge Functions, Auth ni R2.

## Estado reconciliado en la rama

| Elemento | Cantidad |
|---|---:|
| Registros de migración remotos Sandbox | 109 |
| Archivos locales en el workdir Sandbox | 107 |
| Versiones locales que coinciden exactamente con las aplicadas | 103 |
| Fuentes aplicadas restauradas/renombradas con hash exacto en este PR | 9 |
| Migraciones locales explícitamente pendientes | 4 |
| Registros remotos todavía sin archivo local | 6 |

Las 103 entradas aplicadas y las 4 pendientes coinciden exactamente con los 107 archivos del workdir. El manifiesto aplicado se actualizó de 97 a 103; el manifiesto de pendientes conserva sus 4 entradas originales.

## Restauración y renombres exactos

Tres archivos existentes se renombraron a la versión y nombre registrados por Supabase. Sus bytes SQL no se cambiaron; los hashes MD5 coinciden con la fuente remota:

- `20261209203734_sandbox_homepage_presentation_20261209.sql` — `6336b4c27b0dbe2d734b6221bf6cf656`.
- `20261209204557_sandbox_homepage_category_options_20261209.sql` — `6311ead63f7a31a32d664f584d2da7d3`.
- `20261213195831_remove_favorites_from_homepage_default.sql` — `ae3611cf7d715cb13cd59eba33798b01`.

Se restauraron seis fuentes que constaban aplicadas en el historial remoto, usando el texto exacto de `statements` y validando cada huella antes de crear el archivo:

- `20261204163529_sandbox_restore_public_coupon_settings_rpc_20261204.sql` — `6007bf18123f0af893196b6c9d50f1a2`.
- `20261204211508_sandbox_restore_public_coupon_settings_rpc.sql` — `6007bf18123f0af893196b6c9d50f1a2`.
- `20261205181721_sandbox_storefront_shipping_policy_20261205.sql` — `70b638fb677b1fe491e1f4641a0815a1`.
- `20261205210347_sandbox_realtime_public_catalog_policies_20261205.sql` — `684ecb44b95a4c434cd8fad1f54a84c3`.
- `20261211171135_admin_catalog_backup_restore_v1_sandbox_check.sql` — `63f78672891177d60dcb5783ce53cc95`.
- `20261211171432_admin_catalog_backup_restore_v1_final_sandbox_validation.sql` — `1a96825a21c6d7835383870a29871b73`.

Las dos restauraciones de configuración de cupones son dos versiones remotas distintas con la misma fuente SQL exacta; ambas se conservan porque ambas aparecen como aplicadas en el historial.

La regresión `tests/sandbox_applied_migration_source_hash_regression.mjs` verifica las nueve huellas locales. Se incorporó a `scripts/validate-infrastructure.mjs`, por lo que también se ejecuta dentro de `node scripts/validate.mjs --suite=all`. La prueba lee archivos locales y calcula hashes; no abre conexión a base de datos.

## Versiones deliberadamente no restauradas

Se dejaron fuera cinco migraciones cuyo nombre o contenido corresponde a Wompi:

- `20261204163554_sandbox_wompi_pending_reconciliation_throttle`
- `20261204193515_sandbox_wompi_inventory_finalizer_ledger`
- `20261205043500_sandbox_admin_wompi_reconciliation_read_rpc`
- `20261205060218_20261205060000_sandbox_admin_wompi_orders_read_rpc`
- `20261214011150_wompi_converted_reservation_original_ttl_sandbox`

También se dejó sin restaurar `20261206212732_sandbox_product_promotions_checkout_quote_20261206`: modifica el contrato compartido de cotización/checkout y se mantiene fuera de esta reconciliación para no arriesgar el flujo de pagos existente.

Las cuatro entradas locales que todavía no aparecen en el historial remoto siguen registradas expresamente como pendientes en `tests/fixtures/sandbox_pending_migrations.manifest`. No se renombraron ni aplicaron.

## Producción continúa pendiente

Producción sigue con 101 registros remotos frente a 109 archivos locales, solo 17 coincidencias exactas de versión y dos colisiones locales de prefijo. La columna `statements` también está disponible allí, pero una muestra de comparación mostró diferencias de contenido entre varios archivos locales y su versión remota. No se deben renombrar o reemplazar por similitud de nombre, ni inferir que el archivo local es exacto.

La reconciliación de Producción requiere un trabajo separado, migración por migración, excluyendo Wompi y checkout. Este PR no modifica `supabase/migrations`.

## Límites de despliegue

- No correr `supabase db push`, `supabase migration up`, `supabase migration repair` ni aplicar carpetas completas.
- No ejecutar estas migraciones recuperadas. Son fuentes históricas de cambios ya aplicados, no una autorización para volver a ejecutarlas.
- No se desplegó código, Edge Function ni frontend.
- No se cambió ningún dato remoto, secreto, permiso, configuración de pago ni función de Wompi.
- El estado final sigue siendo Draft pendiente de CI y revisión; no hubo merge ni deploy.
