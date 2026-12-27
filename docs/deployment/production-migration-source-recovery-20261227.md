# Recuperación de fuentes exactas de migración Producción — 27-dic-2026

## Alcance

Corrección documental/local de tres rutas de migración no relacionadas con Wompi, pagos o checkout. Se comparó el MD5 de las fuentes locales con `md5(array_to_string(statements, E'\\n'))` de los registros aplicados en `supabase_migrations.schema_migrations` de Producción. **No se ejecutó SQL ni se escribió en Supabase.**

## Tres fuentes recuperadas con hash exacto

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

Las rutas antiguas se retiraron del workdir de Producción, sin cambiar los bytes SQL. Las pruebas que dependían de las rutas se actualizaron:
- `tests/public_catalog_readonly_rpc_regression.mjs`
- `tests/storefront_combo_flow_regression.mjs`
- `.github/workflows/arma-tu-combo-validation.yml`

Se añadió `tests/production_applied_migration_source_hash_regression.mjs` con las tres huellas, integrado a `scripts/validate-infrastructure.mjs`. La regresión lee archivos locales y no se conecta a Supabase.

## Estado de reconciliación

- Producción mantiene 101 registros de migración remotos y 109 archivos locales totales; las dos fuentes anteriores aumentan de 17 a 20 las coincidencias exactas de timestamp/version cuando se compara este PR.
- La colisión de nombre local `20261114010000` se resolvió al identificar y renombrar la fuente exacta de tracking; la fuente local `admin_suppliers_expenses` conserva contenido distinto del remoto y no se renombró. Sigue pendiente el par `20261210180000`: ninguna de las dos fuentes locales coincide por MD5 con las versiones remotas correspondientes.
- Otras fuentes con nombres similares no se renombraron porque su MD5 difiere de la fuente aplicada.
- No se recuperaron archivos Wompi/payment/checkout, no se modificó su implementación y no se cambia ninguna migración Sandbox en este PR.

## Límites

- Solo hubo consultas de lectura a los metadatos de migraciones y consultas GitHub de archivos.
- No se ejecutó DDL, no se aplicó ni reparó historial de Supabase y no se ejecutó `db push`.
- No se modificaron datos, pedidos, clientes, productos, inventario, reservas, secretos, Edge Functions, Auth, pagos o R2.
- Sin merge ni despliegue. PR permanece Draft para CI/revisión.
- Esto es una corrección parcial de fuentes exactas, no declara el historial de Producción reconciliado por completo.
