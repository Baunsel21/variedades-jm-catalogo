# Sirevya: estado verificado de las migraciones CAS, POS y Analytics (27-dic-2026)

Consulta de solo lectura al catálogo (`pg_proc`, `pg_constraint`, `information_schema`). No se ejecutaron migraciones ni escrituras en ningún entorno.

## Producción (`hnlbbtnfmbnbkcgegufa`, PostgreSQL 17.6)

| Objeto | Estado |
|---|---|
| `public.admin_register_inventory_sale_secure(uuid, integer, date, text, text)` | Existe (5 argumentos, sin `p_request_id`). Grants: `authenticated`, `service_role`, `postgres`. |
| `public.is_store_admin()` | Existe. |
| `public.admin_update_product_if_unchanged_secure(uuid, jsonb, jsonb)` | **No existe**. |
| `public.admin_register_inventory_sale_idempotent(...)` | **No existe**. |
| `sirevya_private` (esquema del libro POS) | **No existe**. |
| `public.products` | Sin `updated_at`; tiene `user_id`, `image_url`, `variants`, `description`, `size_guide`, `size_guide_image`. |
| `public.storefront_marketing_events` | **Ya existe**: CHECK de `campaign_type`, `event_type` y `campaign_id` (longitud 1–80), unicidad diaria por sesión, índice de reporte, RLS activa, 0 policies. |
| `record_storefront_marketing_event`, `admin_get_storefront_marketing_metrics` | Existen. |

Conclusión: la migración de Analytics ya está aplicada en Producción; su preflight de reaplicación pasa (comprobado en PG17 con el mismo esquema). Las migraciones CAS/POS **no** están aplicadas.

## Sandbox (`xfrxvpzmderenmudegqt`, PostgreSQL 17.11)

| Objeto | Estado |
|---|---|
| `admin_register_inventory_sale_secure(..., p_request_id uuid)` | Existe con **6 argumentos** e idempotencia propia por `sales.operation_key` (bloqueo advisory, replay idéntico, `SALE_REQUEST_ID_REUSED`). |
| `admin_adjust_inventory_movement_secure(..., p_request_id uuid)` | Existe con **7 argumentos** (Producción tiene 6, sin `p_request_id`). |
| `admin_update_product_if_unchanged_secure` | **No existe**. |
| `storefront_marketing_events` y sus RPC | **No existen**. |
| `product_images`, `store_settings` | Existen. |

## Compatibilidad de las migraciones

- `20261229221608_20261227010100_admin_product_compare_and_swap_pos_idempotency.sql`
  - `admin_register_inventory_sale_idempotent` elige en tiempo de ejecución la firma canónica disponible: 6 argumentos (Sandbox, idempotente nativa; normaliza `SALE_REQUEST_ID_REUSED` → `IDEMPOTENCY_KEY_REUSED`) o 5 argumentos (Producción, protegida por el libro `sirevya_private`). Si no hay ninguna, devuelve `INVENTORY_RPC_MISSING` sin tocar inventario.
  - Un resultado fallido borra la fila del libro: el mismo `request_id` se reevalúa en el siguiente intento y no queda bloqueado por un error cacheado.
  - Probado en PostgreSQL 17 aislado en ambos escenarios (`tests/run_admin_product_cas_pos_scratch.sh`).
- `20261227040000_storefront_marketing_analytics.sql`
  - Reaplicable: en un entorno con la tabla ya creada (Producción) el preflight valida columnas, defaults, índice, unicidad, policies y CHECK; si algo no coincide, aborta sin cambios.
  - Probado con doble aplicación en PostgreSQL 17 aislado.

## Orden de aplicación recomendado (requiere autorización del propietario)

1. Sandbox: aplicar `20261227010100`, luego `20261227040000`; verificar con una venta POS de prueba en Sandbox y una edición de producto.
2. Producción: aplicar `20261227010100` (Analytics ya está).
3. Solo después, fusionar PR #339 (el push a `main` despliega en sirevya.com.co).

**Riesgo si se invierte el orden:** el `admin.html` de #339 exige `admin_update_product_if_unchanged_secure` para guardar productos y `admin_register_inventory_sale_idempotent` para vender en POS. Sin las migraciones, ambas operaciones muestran un mensaje claro y no escriben nada, pero el administrador no podrá editar productos ni registrar ventas hasta aplicarlas.

## Iteración 3: respuesta perdida con stock cero (2026-12-27)

`registrarVenta()` ahora consulta primero la solicitud POS pendiente (`readAdminPosPendingRequest`). Si existe, exige que producto, cantidad, color, talla y fecha coincidan exactamente (`adminPosPendingMatchesRequest`) y, solo entonces, envía el reintento a la RPC idempotente con el mismo `request_id`, sin validar el stock local. Si el payload difiere, la venta se bloquea sin llamar a la RPC. Las ventas nuevas siguen validándose con `availableVariantStock` / `availableQuantity`. La variante se resuelve desde el JSON del producto, y el selector de variante muestra la variante pendiente aunque tenga stock 0. La RPC canónica no cambió. Prueba integrada: `tests/admin_pos_lost_response_recovery_regression.mjs`.


## Actualización de estado en Producción — 29-dic-2026

El estado de Producción descrito en la sección inicial corresponde a la consulta histórica del 27-dic y quedó supersedido para la migración CAS/POS. Después de los dos errores reportados en el administrador (registro de venta POS y edición de cantidades), se aplicó en Producción el SQL exacto de la migración lógica 20261227010100_admin_product_compare_and_swap_pos_idempotency.

Supabase registró la aplicación con:
- Versión remota: 20261229221608.
- Nombre remoto: 20261227010100_admin_product_compare_and_swap_pos_idempotency.
- Tamaño UTF-8 del SQL remoto: 10.296 bytes.
- MD5 de schema_migrations.statements: 836c6b8376529af536ebab1bc1dd629d.
- Fuente local en GitHub: supabase/migrations/20261229221608_20261227010100_admin_product_compare_and_swap_pos_idempotency.sql (el archivo coincide con la fuente Sandbox que tiene la misma huella aplicada).

Verificación posterior de solo lectura:
- Existen admin_update_product_if_unchanged_secure(uuid,jsonb,jsonb), admin_register_inventory_sale_idempotent(uuid,uuid,integer,date,text,text) y sirevya_private.admin_pos_sale_requests.
- Ambas funciones son SECURITY DEFINER con search_path=pg_catalog, public, pg_temp.
- anon no puede ejecutarlas; authenticated sí.
- Una llamada SQL sin identidad administrativa devolvió FORBIDDEN en ambos wrappers.
- El libro POS quedó con 0 solicitudes; no se creó ninguna venta ni se modificó ningún producto durante la instalación/verificación.
- Sandbox mantiene la misma fuente lógica bajo la versión remota 20261227214214; no se reaplicó allí.

**No volver a ejecutar este SQL desde el Editor ni a aplicar el antiguo prefijo 20261227010100 en Producción.** La fuente activa de Producción queda versionada con su versión remota real 20261229221608. La prueba de huellas de Production conserva el MD5 indicado.
