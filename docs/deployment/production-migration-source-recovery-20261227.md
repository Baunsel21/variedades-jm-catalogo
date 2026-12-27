# Recuperación de fuentes exactas de migración Producción — 27-dic-2026

## Alcance

Corrección documental/local de tres rutas de migración no relacionadas con Wompi, pagos o checkout. Se comparó el MD5 de las fuentes locales con `md5(array_to_string(statements, E'\\n'))` de los registros aplicados en `supabase_migrations.schema_migrations` de Producción. **No se ejecutó SQL ni se escribió en Supabase.**

## Nueve fuentes recuperadas con hash exacto

1. Remoto `20261214001519 / public_catalog_rpc_cleanup_separation`
   - Archivo anterior: `supabase/migrations/20261214010000_public_catalog_rpc_cleanup_separation.sql`
   - Archivo corregido: `supabase/migrations/20261214001519_public_catalog_rpc_cleanup_separation.sql`
   - MD5 exacto: `d4c8eb925270baa1fc788a17da2bae55`
   - Contrato: funciones SQL STABLE/SECURITY DEFINER del catálogo público de solo lectura; no limpieza de reservas ni DML.
2. Remoto `20261213164053 / revoke_anon_combo_admin_list_access`
   - Archivo anterior: `supabase/migrations/20261213064500_revoke_anon_combo_admin_list_access.sql`
   - Archivo corregido: `supabase/migrations/20261213164053_revoke_anon_combo_admin_list_access.sql`
   - MD5 exacto: `d615e3fe363caf8ed256e3ee9474c6af`
   - Contrato: revoca ejecución del listado administrativo de combos a PUBLIC/anon y mantiene authenticated/service_role.

3. Remoto `20261112015220 / 20261114010000_web_order_tracking_and_change_log`
   - Archivo anterior: `supabase/migrations/20261114010000_web_order_tracking_and_change_log.sql`
   - Archivo corregido: `supabase/migrations/20261112015220_20261114010000_web_order_tracking_and_change_log.sql`
   - MD5 exacto: `462341195b26097ac5ecf5005124d450`
   - Contrato: tablas de seguimiento y bitácora para operaciones futuras; la fuente exacta fue cotejada íntegramente con el SQL remoto, sin ejecutarla.

4. Remoto `20261114175050 / admin_suppliers_expenses`
   - Archivo anterior: `supabase/migrations/20261114010000_admin_suppliers_expenses.sql`
   - Archivo corregido: `supabase/migrations/20261114175050_admin_suppliers_expenses.sql`
   - MD5 exacto: `fbfe6d3c8c8cdc78c3a6dadad1ac1e8a`
   - La única diferencia local era un salto de línea final; se restauró exactamente la fuente aplicada.

7. Remoto `20261108012529 / disable_legacy_business_reset`
   - Archivo restaurado: `supabase/migrations/20261108012529_disable_legacy_business_reset.sql`
   - MD5 exacto: `d540dcaf4aa0766083d8b59741bc03c4`
   - La fuente aplicada revoca la ejecución pública/autenticada del reset legado.
8. Remoto `20261211024733 / homepage_admin_legacy_contract_compat_20261211`
   - Archivo restaurado: `supabase/migrations/20261211024733_homepage_admin_legacy_contract_compat_20261211.sql`
   - MD5 exacto: `32319875db76cd59594e60f8dea3a253`
   - Compatibilidad del editor antiguo que preserva la configuración del ticker al guardar; fuente recuperada exactamente desde el historial remoto.
9. Remoto `20261224182527 / reject_non_finite_admin_amounts_20261224`
   - Archivo anterior: `supabase/migrations/20261224130000_reject_non_finite_admin_amounts.sql`
   - Archivo corregido: `supabase/migrations/20261224182527_reject_non_finite_admin_amounts_20261224.sql`
   - MD5 exacto: `ece97cd6a2ce1e022a0610d2afd49de9`
   - El SQL local ya coincidía exactamente; solo se alineó el nombre/versionado remoto y las referencias de pruebas.
5. Remoto `20261210131233 / enable_editorial_homepage_carousel`
   - Archivo anterior: `supabase/migrations/20261210180000_enable_editorial_homepage_carousel.sql`
   - Archivo corregido: `supabase/migrations/20261210131233_enable_editorial_homepage_carousel.sql`
   - MD5 exacto: `10a2032a8643b9d669b925508a41c1fa`
   - Se quitó del archivo local un comentario posterior a la aplicación y se restauró la fuente remota original byte por byte; el comentario no altera el SQL ejecutable.
6. Remoto `20261210165616 / public_catalog_readonly_seo_rpc`
   - Archivo anterior: `supabase/migrations/20261210180000_public_catalog_readonly_seo_rpc.sql`
   - Archivo corregido: `supabase/migrations/20261210165616_public_catalog_readonly_seo_rpc.sql`
   - MD5 exacto: `4634cca44809588cc75fd2cb206e94fa`
   - La única diferencia local era un salto de línea final; se restauró exactamente la fuente aplicada.

Las rutas antiguas se retiraron del workdir de Producción, sin cambiar los bytes SQL. Las pruebas que dependían de las rutas se actualizaron:
- `tests/public_catalog_readonly_rpc_regression.mjs`
- `tests/storefront_combo_flow_regression.mjs`
- `.github/workflows/arma-tu-combo-validation.yml`

Se añadió `tests/production_applied_migration_source_hash_regression.mjs` con nueve huellas, integrado a `scripts/validate-infrastructure.mjs`. La regresión lee archivos locales y no se conecta a Supabase.

## Estado de reconciliación

- Producción mantiene 101 registros de migración remotos; el directorio contiene 105 archivos SQL en esta rama. Nueve fuentes no-Wompi quedaron verificadas por igualdad byte a byte y huella MD5 en una regresión local; sus rutas se alinearon con la versión remota.
- La colisión `20261114010000` quedó resuelta para tracking y proveedores/gastos con sus versiones remotas exactas. El par `20261210180000` también quedó resuelto: ambas fuentes se recuperaron con sus versiones remotas correctas. Las diferencias encontradas eran un salto de línea final y un comentario local posterior a la aplicación.
- Otras fuentes con nombres similares no se renombraron porque su MD5 difiere de la fuente aplicada.
- No se recuperaron archivos Wompi/payment/checkout, no se modificó su implementación y no se cambia ninguna migración Sandbox en este PR.

## Reconciliación todavía parcial

Las nueve fuentes verificadas no significan que todo el historial esté reconciliado. Aún quedan versiones remotas y archivos locales que requieren cotejo individual; no se habilita `db push` ni se considera completa la paridad de Producción por este cambio.

## Límites

- Solo hubo consultas de lectura a los metadatos de migraciones y consultas GitHub de archivos.
- No se ejecutó DDL, no se aplicó ni reparó historial de Supabase y no se ejecutó `db push`.
- No se modificaron datos, pedidos, clientes, productos, inventario, reservas, secretos, Edge Functions, Auth, pagos o R2.
- Sin merge ni despliegue. PR permanece Draft para CI/revisión.
- Esto es una corrección parcial de fuentes exactas, no declara el historial de Producción reconciliado por completo.
