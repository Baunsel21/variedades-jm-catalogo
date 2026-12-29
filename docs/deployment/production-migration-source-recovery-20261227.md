# Recuperación de fuentes exactas de migración de Producción — 27-dic-2026

## Alcance

Corrección documental y de archivos locales para recuperar **nueve fuentes de migración ya aplicadas en Producción**, ajenas a Wompi, pagos, checkout, cotizaciones y reservas. Se comparó cada archivo completo con `array_to_string(statements, E'\\n')` en `supabase_migrations.schema_migrations`. Las nueve comparaciones dieron igualdad byte por byte y sus MD5 se fijan en una prueba automática. **No se ejecutó SQL ni se escribió en Supabase.**

## Nueve fuentes recuperadas y verificadas

1. Remoto `20261108012529 / disable_legacy_business_reset`
   - Archivo: `supabase/migrations/20261108012529_disable_legacy_business_reset.sql`
   - MD5: `d540dcaf4aa0766083d8b59741bc03c4`
   - Revoca la ejecución pública/autenticada del reset legado.

2. Remoto `20261112015220 / 20261114010000_web_order_tracking_and_change_log`
   - Archivo: `supabase/migrations/20261112015220_20261114010000_web_order_tracking_and_change_log.sql`
   - MD5: `462341195b26097ac5ecf5005124d450`
   - Crea las tablas de seguimiento y bitácora, sus políticas RLS, funciones administrativas y triggers de auditoría. No fue aplicada ahora; la verificación de su contenido solo fue de lectura.

3. Remoto `20261114175050 / admin_suppliers_expenses`
   - Archivo: `supabase/migrations/20261114175050_admin_suppliers_expenses.sql`
   - MD5: `fbfe6d3c8c8cdc78c3a6dadad1ac1e8a`
   - El archivo anterior solo difería por un salto de línea final; se restauró la fuente exacta.

4. Remoto `20261210131233 / enable_editorial_homepage_carousel`
   - Archivo: `supabase/migrations/20261210131233_enable_editorial_homepage_carousel.sql`
   - MD5: `10a2032a8643b9d669b925508a41c1fa`
   - Se quitó un comentario local añadido después de la aplicación y se restauró el SQL remoto exacto.

5. Remoto `20261210165616 / public_catalog_readonly_seo_rpc`
   - Archivo: `supabase/migrations/20261210165616_public_catalog_readonly_seo_rpc.sql`
   - MD5: `4634cca44809588cc75fd2cb206e94fa`
   - El archivo anterior solo difería por un salto de línea final; se restauró la fuente exacta.

6. Remoto `20261211024733 / homepage_admin_legacy_contract_compat_20261211`
   - Archivo: `supabase/migrations/20261211024733_homepage_admin_legacy_contract_compat_20261211.sql`
   - MD5: `32319875db76cd59594e60f8dea3a253`
   - Recupera la compatibilidad del editor de portada anterior y preserva la configuración del ticker al guardar.

7. Remoto `20261213164053 / revoke_anon_combo_admin_list_access`
   - Archivo: `supabase/migrations/20261213164053_revoke_anon_combo_admin_list_access.sql`
   - MD5: `d615e3fe363caf8ed256e3ee9474c6af`
   - Revoca el listado administrativo de combos a PUBLIC/anon y conserva el acceso de los roles autorizados.

8. Remoto `20261214001519 / public_catalog_rpc_cleanup_separation`
   - Archivo: `supabase/migrations/20261214001519_public_catalog_rpc_cleanup_separation.sql`
   - MD5: `d4c8eb925270baa1fc788a17da2bae55`
   - Separa RPC de lectura del catálogo público; la fuente no contiene limpieza de reservas ni DML.

9. Remoto `20261224182527 / reject_non_finite_admin_amounts_20261224`
   - Archivo: `supabase/migrations/20261224182527_reject_non_finite_admin_amounts_20261224.sql`
   - MD5: `ece97cd6a2ce1e022a0610d2afd49de9`
   - El SQL anterior ya era idéntico byte por byte; se alineó el nombre/versionado con el registro aplicado y se actualizaron sus referencias de pruebas.

## Prueba automática

`tests/production_applied_migration_source_hash_regression.mjs` comprueba los nueve MD5 sobre los bytes de los archivos locales y no se conecta a Supabase. Se invoca desde `scripts/validate-infrastructure.mjs`, que forma parte de `node scripts/validate.mjs` y del workflow de regresiones. La prueba falla si cambia o falta cualquiera de las nueve fuentes.

Se actualizaron las referencias afectadas en:
- `tests/admin_suppliers_expenses_schema_regression.mjs`
- `tests/non_finite_admin_amounts_regression.mjs`
- `tests/order_tracking_admin_ui_regression.mjs`
- `tests/production_editorial_homepage_regression.mjs`
- `tests/public_catalog_readonly_rpc_regression.mjs`
- `tests/run_admin_suppliers_expenses_scratch.sh`
- `tests/run_financial_costs_supplier_scratch.sh`
- `tests/run_non_finite_admin_amounts_scratch.sh`
- `tests/run_order_tracking_audit_scratch.sh`
- `tests/run_telegram_notifications_fail_open_scratch.sh`
- `.github/workflows/seo-pages.yml`
- `.github/workflows/arma-tu-combo-validation.yml`
- `tests/storefront_combo_flow_regression.mjs`

## Estado de reconciliación

- En el corte original de esta recuperación se registraron 101 versiones remotas y 105 archivos SQL locales. El recuento cambió después de las migraciones de WhatsApp y los despliegues del 27-dic; consultar la actualización al final de este documento.
- Nueve fuentes ajenas a los flujos protegidos quedaron restauradas y verificadas por igualdad byte por byte.
- La versión remota del historial paginado de ventas es `20261225030322`; su SQL de 39.003 bytes coincide exactamente con el archivo local `20261224143300_admin_list_sales_history_paged.sql`. El timestamp del archivo local difiere del número de versión remoto. No se cambió ese archivo ni su historial porque el RPC contiene fuentes de ventas COD/Wompi y se mantiene la instrucción de no tocar Wompi.
- Otras versiones remotas corresponden a reservas, permisos de envío/COD, cotización/checkout, permisos de inventario, archivo/restauración de pedidos y recuperación Wompi. No se restauraron, renombraron ni modificaron en esta propuesta. No se presume equivalencia solo por similitud de nombres.
- No se declara reconciliado todo el historial de Producción. La paridad total requiere un cotejo fuente por fuente de los registros protegidos y autorización específica para cualquier cambio relacionado con ellos.

## Hallazgos separados por entorno

- Producción tiene las funciones paginadas del historial de ventas y sus cuatro índices. Sandbox no las tiene; no se aplicó allí la migración.
- Las tablas de seguimiento `web_order_tracking` y `storefront_change_log`, sus tres RPC y sus políticas de lectura RLS existen en ambos entornos. Las RPC verificadas son `SECURITY DEFINER`, no ejecutables por `anon`, y ejecutables por `authenticated`.
- Este párrafo describe el corte original del PR y queda supersedido por la actualización de despliegue del 27-dic al final de este documento.

## Límites de seguridad y despliegue

- Solo hubo consultas de lectura a `schema_migrations`, metadatos PostgreSQL y archivos GitHub.
- No se ejecutó DDL, `db push`, `migration up` ni `migration repair`.
- No se modificaron Wompi, PSE, checkout, pagos, reservas, cotizaciones, pedidos, clientes, productos, inventario, secretos, Edge Functions, Auth, Storage o R2.
- No se fusionó ni desplegó ningún PR. Esta propuesta permanece Draft para revisión y CI.
- Esta corrección recupera fuentes históricas y mejora la trazabilidad; no certifica que toda la tienda esté desplegada ni que los canales externos estén conectados.


## Actualización de despliegue y fuentes adicionales — 27-dic-2026

Esta actualización supersede las frases del corte inicial que indicaban que no se habían desplegado WhatsApp ni su esquema.

### Dos fuentes SQL recuperadas

Se recuperaron desde `schema_migrations.statements` las dos fuentes aplicadas de detalles públicos de producto y se agregaron al repositorio:

| Fuente | Versión Producción | Versión Sandbox | MD5 SQL exacto |
|---|---:|---:|---|
| `20261227031747_whatsapp_public_product_details_guarded.sql` | `20261227031747` | `20261227031750` | `0443e4ad965534d295279d6d270301a0` |
| `20261227031849_revoke_legacy_public_product_details_rpc.sql` | `20261227031849` | `20261227031852` | `f0b71fd486a246afa86f982428ad92ca` |

Las dos fuentes son idénticas byte por byte entre Producción y Sandbox, aunque las versiones remotas difieren por entorno. `tests/whatsapp_public_product_details_applied_source_regression.mjs` fija ambas huellas y se ejecuta desde `scripts/validate-infrastructure.mjs`. La migración local anterior `20261225010500_whatsapp_public_product_details.sql` es un candidato distinto y no se sobrescribió.

### Estado de WhatsApp y Push

- Hay 15 registros de migración relacionados con WhatsApp, Push y la protección de detalles públicos en cada proyecto; las versiones remotas no son idénticas entre entornos.
- Se desplegaron en ambos proyectos las funciones `whatsapp-ai-webhook`, `whatsapp-ai-worker`, `whatsapp-ai-dispatcher`, `whatsapp-ai-human-queue`, `whatsapp-handoff-push-dispatcher` y `admin-push-subscriptions`.
- Las tablas de inbox, outbox, handoff humano, recibos de estado, exclusión y colas Push están vacías en ambos proyectos. No se enviaron mensajes ni notificaciones y no se crearon suscripciones Push.
- No hay jobs `pg_cron` de WhatsApp o Push en Producción ni Sandbox. La configuración Meta (verificación de webhook, App Secret, token de acceso y Phone Number ID) no está presente en Vault; por tanto, no se declara conectado el canal ni validada una entrega real.
- El secreto `ADMIN_PUSH_ENABLED` de Vault en Producción se dejó en `false`. El helper temporal `sirevya-push-bootstrap-once` quedó sustituido por una respuesta 404 con JWT obligatorio; el RPC temporal de escritura de secretos ya no existe.
- El estado anterior no alteró Wompi, checkout, reservas, cotizaciones, pagos, pedidos ni inventario.

### Alcance que sigue abierto

Este trabajo no reconcilia automáticamente todas las versiones históricas. La lectura actual muestra 118 registros de migración en Producción y 126 en Sandbox; el recuento por sí solo no establece equivalencia porque los timestamps/versiones difieren entre entornos y algunos archivos locales son candidatos no aplicados. Los nueve archivos de la primera sección y estas dos fuentes nuevas tienen huellas exactas fijadas; las demás fuentes históricas aún requieren cotejo individual. No se debe ejecutar `db push`, `migration repair` ni renombrar fuentes protegidas para forzar paridad.


## Actualización de fuente POS aplicada en Producción — 29-dic-2026

Tras la reparación del administrador, se aplicó la migración lógica POS/CAS. Supabase registró la versión remota 20261229221608 con nombre 20261227010100_admin_product_compare_and_swap_pos_idempotency. Su fuente tiene 10.296 bytes UTF-8 y MD5 836c6b8376529af536ebab1bc1dd629d. Esa huella coincide con la fuente ya aplicada en Sandbox bajo la versión 20261227214214.

Para que Supabase CLI no considere pendiente el antiguo prefijo 20261227010100, la carpeta activa de Producción archiva ahora la fuente con el prefijo remoto exacto:
supabase/migrations/20261229221608_20261227010100_admin_product_compare_and_swap_pos_idempotency.sql

La regresión tests/production_applied_migration_source_hash_regression.mjs incluye la huella. La cantidad actual de registros remotos es 123 en Producción y 133 en Sandbox; la carpeta activa de Producción tiene 117 archivos SQL. Esto mejora la trazabilidad de esta migración, pero **no declara reconciliado el historial completo**: quedan otras fuentes históricas por cotejar una por una. No ejecutar db push --include-all ni migration repair como sustituto de esa reconciliación.
