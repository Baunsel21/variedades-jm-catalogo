# Sirevya – Runbook de instalación POS idempotente y Analytics (validación controlada en Sandbox)

Estado actualizado al 29-dic-2026: **POS CAS ya está aplicado en Producción y Sandbox**. Este documento conserva el diseño, preflight y pruebas originales como referencia. No volver a ejecutar el SQL POS en los entornos actuales.

Producción registró la aplicación bajo la versión remota 20261229221608 (nombre lógico 20261227010100_admin_product_compare_and_swap_pos_idempotency, MD5 836c6b8376529af536ebab1bc1dd629d). Sandbox conserva su versión remota 20261227214214 con la misma huella. La fuente de Producción se archiva en Git con la versión remota exacta indicada en la tabla.

## 1. Migraciones cubiertas

| Orden | Archivo | Qué crea | Dependencias | Independiente de |
|---|---|---|---|---|
| 1 | `supabase/migrations/20261229221608_20261227010100_admin_product_compare_and_swap_pos_idempotency.sql` | `sirevya_private.admin_pos_sale_requests`, `admin_update_product_if_unchanged_secure(uuid,jsonb,jsonb)`, `admin_register_inventory_sale_idempotent(uuid,uuid,integer,date,text,text)` | `public.products` (id uuid), `public.is_store_admin()`, `auth.uid()`, `admin_register_inventory_sale_secure` (5 o 6 argumentos) | Analytics |
| 2 | `supabase/migrations/20261227040000_storefront_marketing_analytics.sql` | `public.storefront_marketing_events` (+ CHECK, índice, unicidad), `record_storefront_marketing_event(text,text,text,uuid)`, `admin_get_storefront_marketing_metrics(integer)` | `public.store_settings.id smallint`, `admin_user_id uuid` | POS |

Las dos migraciones son transaccionales (`BEGIN`/`COMMIT`) y tienen preflight que falla cerrado **antes** de crear objetos. Pueden aplicarse en cualquier orden; se recomienda 1 → 2.

## 2. Estado verificado (corte histórico 2026-12-27)

Esta sección describe la observación inicial; el estado actual de POS/CAS en Producción quedó actualizado en la sección 9.

Sandbox `xfrxvpzmderenmudegqt` (PostgreSQL 17.11):

- `admin_register_inventory_sale_secure(uuid,integer,date,text,text,uuid)` existe, `SECURITY DEFINER`, `search_path=public, pg_temp`, `EXECUTE` para `postgres` y `authenticated`. Bloquea por `pg_advisory_xact_lock(user:request_id)`, repite por `sales.operation_key` (`idempotent_replay=true`) y devuelve `SALE_REQUEST_ID_REUSED` si la clave se usó con otro payload.
- `admin_adjust_inventory_movement_secure` tiene 7 argumentos (con `p_request_id`). No se usa en POS.
- **Actualizado 2026-12-27 19:57:** `admin_update_product_if_unchanged_secure(uuid,jsonb,jsonb)` y `admin_register_inventory_sale_idempotent(uuid,uuid,integer,date,text,text)` **ya existen** en Sandbox, y también la tabla `sirevya_private.admin_pos_sale_requests` (0 filas). Están fuera de `schema_migrations` (aplicadas manualmente en una sesión anterior). `md5(pg_get_functiondef(...))` en Sandbox es idéntico al que produce este archivo en PG 17 local (`1f04347b…` y `76536890…`), así que no hace falta reaplicarlo; reaplicarlo solo cambiaría la huella de migración registrada.
- El esquema `sirevya_private` **ya existe** en Sandbox (tablas `r2_reference_serialization`, `r2_product_image_state`, solo propietario). La migración lo reutiliza con `IF NOT EXISTS` y no borra nada; solo restringe `PUBLIC/anon/authenticated`, que hoy ya no tienen acceso.
- `store_settings`: `id smallint NOT NULL`, `admin_user_id uuid`; existe la fila `id=1`.
- Ninguna de las dos migraciones aparece en `supabase_migrations.schema_migrations`.

Production `hnlbbtnfmbnbkcgegufa` (solo lectura de metadatos, sin cambios):

- `admin_register_inventory_sale_secure` tiene 5 argumentos (sin `p_request_id`). El wrapper elige en tiempo de ejecución la firma disponible.
- `storefront_marketing_events` ya existe con 7 columnas, índice `storefront_marketing_events_report_idx`, unicidad diaria, CHECKs validados, RLS activo y 0 policies. Las RPC de Analytics también existen. La migración 2 pasaría su preflight sin cambios (todo es `IF NOT EXISTS`).

## 3. Preflight (ejecutar antes de aplicar; solo lectura)

```sql
-- 1. Firmas canónicas de inventario
SELECT oid::regprocedure FROM pg_proc
WHERE proname='admin_register_inventory_sale_secure' LIMIT 10;
-- 2. Contrato CAS / idempotente
SELECT to_regclass('public.products'), to_regprocedure('public.is_store_admin()'),
       to_regprocedure('auth.uid()'), to_regclass('sirevya_private.admin_pos_sale_requests');
-- 3. Analytics
SELECT column_name, data_type, is_nullable FROM information_schema.columns
WHERE table_schema='public' AND table_name='store_settings' AND column_name IN ('id','admin_user_id') LIMIT 5;
SELECT count(*) FROM public.store_settings WHERE id=1 LIMIT 1;
-- 4. Objetos previos en sirevya_private (no se deben borrar en el rollback)
SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='sirevya_private' LIMIT 50;
```

Si el preflight de la migración lanza excepción, no se creó nada: corregir el entorno y repetir.

## 4. Aplicación (instrucciones históricas; ya no ejecutar en los entornos actuales)

La migración POS está aplicada en los dos entornos. No usar el SQL Editor para repetirla ni ejecutar db push --include-all para intentar sincronizar el historial completo. La versión de Producción ya está representada por el archivo de versión remota indicado arriba. Esta sección se conserva como registro histórico del procedimiento de instalación original.

La migración separada de Analytics no forma parte de la reparación POS y no se ejecutó en esta operación.

## 5. Verificaciones posteriores (solo lectura)

```sql
SELECT oid::regprocedure FROM pg_proc WHERE proname IN
  ('admin_register_inventory_sale_idempotent','admin_update_product_if_unchanged_secure','record_storefront_marketing_event','admin_get_storefront_marketing_metrics') LIMIT 10;
SELECT has_function_privilege('anon','public.admin_register_inventory_sale_idempotent(uuid,uuid,integer,date,text,text)','EXECUTE') AS anon_can,   -- false
       has_function_privilege('authenticated','public.admin_register_inventory_sale_idempotent(uuid,uuid,integer,date,text,text)','EXECUTE') AS auth_can; -- true
SELECT has_function_privilege('anon','public.record_storefront_marketing_event(text,text,text,uuid)','EXECUTE') AS anon_records; -- true
SELECT count(*) FROM sirevya_private.admin_pos_sale_requests LIMIT 1; -- 0
```

Validación funcional (sin ventas reales): en el panel POS de Sandbox, con un producto de prueba, registrar una venta, recargar el panel y repetir «Registrar venta» con el mismo producto, cantidad y fecha: debe mostrarse «Venta registrada» sin descontar otra vez (el aviso naranja de venta sin confirmar solo aparece si la respuesta se perdió). Borrar después los datos de prueba con las herramientas del propio panel de Sandbox.

## 6. Rollback

```sql
-- POS (sin pérdida de inventario: el libro solo guarda resultados de ventas ya hechas)
BEGIN;
DROP FUNCTION IF EXISTS public.admin_register_inventory_sale_idempotent(uuid,uuid,integer,date,text,text);
DROP FUNCTION IF EXISTS public.admin_update_product_if_unchanged_secure(uuid,jsonb,jsonb);
DROP TABLE IF EXISTS sirevya_private.admin_pos_sale_requests;
COMMIT;
-- NO ejecutar DROP SCHEMA sirevya_private: en Sandbox contiene las tablas de R2.
```

Si la tabla POS contiene ventas registradas después de instalarla, su rollback **no revierte** esas ventas (se hicieron en la RPC canónica). Después del rollback, el panel muestra «todavía no está instalada en Supabase» y no registra ventas POS (falla cerrado).

Analytics:

```sql
BEGIN;
REVOKE EXECUTE ON FUNCTION public.record_storefront_marketing_event(text,text,text,uuid) FROM anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.admin_get_storefront_marketing_metrics(integer) FROM authenticated, service_role;
DROP FUNCTION IF EXISTS public.record_storefront_marketing_event(text,text,text,uuid);
DROP FUNCTION IF EXISTS public.admin_get_storefront_marketing_metrics(integer);
COMMIT;
-- La tabla storefront_marketing_events se conserva por defecto para no borrar métricas.
```

En Production la tabla de Analytics ya existe con datos: **no** ejecutar DROP TABLE allí.

## 7. Riesgos y dependencias

- **Production (firma de 5 argumentos):** la RPC canónica no tiene clave de operación. El wrapper evita duplicados mientras el navegador conserve la venta pendiente en `localStorage`; si el vendedor borra los datos del sitio antes de reintentar, no hay deduplicación en servidor. Sandbox sí la tiene de forma nativa (`sales.operation_key`).
- **Una venta pendiente bloquea ventas distintas** en ese navegador hasta confirmarse (por diseño, para no duplicar inventario). El aviso del panel explica cómo resolverlo.
- **Analytics es pública (`anon`):** cualquiera puede invocar `record_storefront_marketing_event` con un `session_key` aleatorio y crear filas nuevas (una por sesión, campaña, tipo y día). No permite leer ni borrar datos; el riesgo es inflar métricas o el tamaño de la tabla. Las métricas solo las lee el administrador.
- **`admin_get_storefront_marketing_metrics`** exige `auth.uid() = store_settings.admin_user_id` (fila id=1); si esa fila no existe, la consulta falla cerrada.
- El panel POS depende de la migración 1; Analytics y el POS no se afectan entre sí. Checkout, Wompi, PSE, reservas y webhooks no se modifican.

## 8. Evidencia funcional en Sandbox (2026-12-27 19:58, sin dejar datos)

Ejecutado por el MCP de Supabase en una sola transacción que terminó con una excepción deliberada (rollback), con `request.jwt.claims.sub = store_settings.admin_user_id` y `SET LOCAL ROLE authenticated`. Un producto sintético `QA-CAS-POS` (3 unidades, sin variantes) dio estos resultados:

| Caso | Resultado |
|---|---|
| Edición CAS con el snapshot abierto | `success=true`, nombre actualizado |
| Segundo guardado con el snapshot viejo | `CONFLICT` («El producto cambió desde que se abrió el formulario.») |
| Patch con una columna prohibida (`user_id`) | `INVALID_PATCH` |
| Venta POS con cantidad 1 y talla con variantes | `VARIANT_NOT_SUPPORTED` y la clave liberada del libro (0 filas) |
| Venta POS (1 unidad, sin variantes) | `success=true`, `stock_after=0` |
| Reintento con el mismo `request_id` y el mismo payload | Devuelve el **mismo `sale_id`**; 1 fila en `sales`, stock 0 |
| Mismo `request_id` con cantidad 2 | `IDEMPOTENCY_KEY_REUSED` |
| `request_id` nuevo sin stock | `INSUFFICIENT_UNRESERVED_STOCK` |
| Libro tras los casos | 1 fila, la de la venta confirmada |
| Después del rollback | 0 productos `QA-CAS-POS`, libro con 0 filas (2 productos en total, los originales) |

Esta evidencia corresponde al corte del 27-dic, cuando solo se había probado Sandbox. Quedó supersedida el 29-dic: la migración también se aplicó en Producción, según la sección 9.


## 9. Actualización operativa — 29-dic-2026

La reparación POS se completó en Producción después de los mensajes de error del administrador. Supabase registró la fuente remota con versión 20261229221608 y MD5 836c6b8376529af536ebab1bc1dd629d. Se verificaron objetos, permisos y guardias FORBIDDEN sin ejecutar ventas reales ni editar productos reales.

**No repetir la instalación.** Las instrucciones históricas de este runbook no autorizan aplicar el SQL otra vez ni ejecutar una sincronización masiva de migraciones.
