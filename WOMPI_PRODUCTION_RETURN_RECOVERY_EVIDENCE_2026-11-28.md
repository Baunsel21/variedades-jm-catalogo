# Evidencia para la recuperación Wompi Production

Fecha de inspección: 2026-11-28. Las consultas remotas ejecutadas durante esta tarea fueron exclusivamente `SELECT`; no se aplicó ninguna migración ni hubo escrituras, despliegues, pagos, cambios de secretos o de configuración.

## Entornos observados

- Supabase Production: `hnlbbtnfmbnbkcgegufa`.
- Supabase Sandbox: `xfrxvpzmderenmudegqt`.
- Versiones remotas observadas en la inspección: checkout Production #46, webhook Production #34, checkout Sandbox #28, webhook Sandbox #14.
- `store_settings.online_payments_enabled` leído con `SELECT online_payments_enabled FROM public.store_settings WHERE id = 1 LIMIT 1;`: Production `false`; Sandbox `true`. No se modificó ninguno.

## Hallazgos de contrato

- Production no contiene `public.read_storefront_wompi_return_state(uuid,text,text,text)`.
- Sandbox sí contiene la RPC. Sus permisos efectivos comprobados por `pg_proc` y `has_function_privilege`: `SECURITY DEFINER`, `search_path=pg_catalog, public, pg_temp`; `EXECUTE` solo para `service_role`; `PUBLIC`, `anon` y `authenticated` sin ejecución.
- Production ya tiene `public._storefront_coupon_normalized_phone(text)` como `SECURITY DEFINER` con `search_path=pg_catalog, public, pg_temp`; su owner efectivo es `postgres` y ese owner sí puede ejecutarla. `service_role` no tiene ejecución directa; la llamada desde la RPC se autoriza por el owner de la RPC bajo `SECURITY DEFINER`.
- La Edge checkout Production v46 rechaza actualmente toda acción distinta de `cancel_request`, por lo que el `query_return_state` que espera la página no tiene handler Production.
- El checkout Production local ya consulta `get_online_payment_status` y rechaza nuevas sesiones cuando la bandera es `false`; ese guard existente se conserva.
- El webhook Production usa GET autenticado a `https://production.wompi.co/v1/transactions/{transaction_id}` y, tras validar el proveedor, usa el ledger y el pipeline idempotente del webhook.

## Esquema Production contrastado

Columnas requeridas para la RPC candidata confirmadas en el catálogo remoto: `storefront_wompi_checkout_requests` (`request_id`, `reference`, `snapshot_hash`, `cart_hash`, `customer_phone_hash`, `state`, `attempt_reference`, `amount_in_cents`, `expires_at`, `published_at`); `storefront_wompi_payment_attempts` (`attempt_reference`, `wompi_reference`, `is_legacy`, `order_reference`, `attempt_number`, `environment`, `amount_in_cents`, `currency`, `cart_hash`, `customer_phone_hash`, `status`, `transaction_id`, `created_at`, `checkout_request_id`, `manual_disposition`); `storefront_wompi_checkout_locks` (`reference`, `customer_phone_hash`, `cart_hash`, `status`, `expires_at`, `transaction_id`, `reconciliation_required`, `checkout_request_id`); `orders` (`reference`, `items`, `total`, `payment_method`, `payment_status`, `transaction_id`, `phone`, `wompi_reconciliation_required`, `coupon_reconciliation_required`); `inventory_reservations` (`product_id`, `quantity`, `reference`, `status`, `expires_at`, `created_at`, `color`, `size`).

Restricciones remotas observadas: `orders.reference` es único; `storefront_wompi_checkout_requests.request_id` es PK; `storefront_wompi_checkout_locks.reference` es PK; `storefront_wompi_payment_attempts.attempt_reference` es PK; el estado del ledger Production admite `INITIATED`, `PENDING`, `APPROVED`, `DECLINED`, `VOIDED`, `ERROR`, `APPROVED_LATE`; el intento admite únicamente ambientes `prod` y `test`, moneda `COP` y referencias `SW-[A-F0-9]{32}`.

## Consultas de catálogo (solo lectura)

```sql
SELECT online_payments_enabled FROM public.store_settings WHERE id = 1 LIMIT 1;

SELECT n.nspname AS schema_name, p.proname,
       pg_get_function_identity_arguments(p.oid) AS arguments,
       pg_get_function_result(p.oid) AS result_type,
       p.prosecdef AS security_definer, p.proconfig AS function_settings,
       has_function_privilege('public', p.oid, 'EXECUTE') AS public_execute,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute,
       has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_execute
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('read_storefront_wompi_return_state',
    '_storefront_coupon_normalized_phone', 'get_online_payment_status',
    'transition_storefront_wompi_payment_attempt', 'link_storefront_wompi_transaction')
ORDER BY p.proname LIMIT 20;

SELECT table_name, column_name, data_type, udt_name, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('storefront_wompi_checkout_requests',
    'storefront_wompi_payment_attempts', 'storefront_wompi_checkout_locks',
    'inventory_reservations', 'orders')
ORDER BY table_name, ordinal_position LIMIT 200;

SELECT tbl.relname AS table_name, con.conname, con.contype,
       pg_get_constraintdef(con.oid) AS definition
FROM pg_constraint con JOIN pg_class tbl ON tbl.oid = con.conrelid
JOIN pg_namespace n ON n.oid = tbl.relnamespace
WHERE n.nspname = 'public'
  AND tbl.relname IN ('storefront_wompi_checkout_requests',
    'storefront_wompi_payment_attempts', 'storefront_wompi_checkout_locks',
    'inventory_reservations', 'orders')
ORDER BY tbl.relname, con.conname LIMIT 100;
```

La trazabilidad de las inspecciones de solo lectura permanece en el historial de la sesión que preparó este candidato; aquí se conservan las consultas reproducibles y los valores observados. No se incluyen credenciales ni secretos.

## Límites de validación

No hay `psql`, `pg_isready`, Docker ni Deno disponibles en este entorno. La migración Production que se prepara es candidata local; no está aplicada ni ejecutada contra una base PostgreSQL. La evidencia de pruebas locales no equivale a una validación SQL real ni a una prueba contra Wompi Production.

## Revisión focalizada de owner y permisos (solo lectura)

En Supabase Production (`hnlbbtnfmbnbkcgegufa`), una consulta `SELECT` limitada al catálogo `pg_proc`/`pg_roles` devolvió para `_storefront_coupon_normalized_phone(p_phone text)`: `sql_executor=postgres`, `owner_role=postgres`, `SECURITY DEFINER=true`, `search_path=pg_catalog, public, pg_temp`, ACL `{postgres=X/postgres}`, ejecución efectiva para el owner y `postgres` = `true`, ejecución directa para `service_role` = `false`. El catálogo no mostró `read_storefront_wompi_return_state`; esta RPC sigue siendo candidata y no está desplegada.

Consulta reproducible usada (solo lectura):

```sql
SELECT current_user::text AS sql_executor,
       p.proname,
       pg_get_function_identity_arguments(p.oid) AS arguments,
       owner_role.rolname AS owner_role,
       p.prosecdef AS security_definer,
       p.proconfig AS function_settings,
       p.proacl::text AS acl,
       has_function_privilege(owner_role.oid, p.oid, 'EXECUTE') AS owner_effective_execute,
       has_function_privilege('postgres', p.oid, 'EXECUTE') AS postgres_effective_execute,
       has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_effective_execute
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
JOIN pg_roles owner_role ON owner_role.oid = p.proowner
WHERE n.nspname = 'public'
  AND p.proname IN ('_storefront_coupon_normalized_phone', 'read_storefront_wompi_return_state')
  AND p.pronargs = 1
  AND p.proargtypes[0] = 'text'::regtype
LIMIT 5;
```

La migración candidata fija explícitamente `OWNER TO postgres`. En el contexto `SECURITY DEFINER`, la llamada anidada al helper se autoriza con los permisos efectivos de `postgres`, no con los permisos directos de `service_role`; la RPC externa mantiene `EXECUTE` solo para `service_role`. Esto demuestra la ruta de autorización por catálogo, no una ejecución de la RPC candidata: no se aplicó ni ejecutó la migración.

## Compatibilidad de estados y barreras de reintento

El webhook acepta los estados oficiales `PENDING`, `APPROVED`, `DECLINED`, `ERROR` y `VOIDED`. `APPROVED_LATE` no es un estado que Wompi envíe como estado oficial: lo produce la transición local cuando una aprobación llega tarde, y el webhook la registra para conciliación sin consumir inventario. La RPC candidata y el checkout aceptan `APPROVED_LATE` como estado del ledger; el checkout lo devuelve como tal y no habilita reintento. `DECLINED`, `ERROR` y `VOIDED` coinciden entre proveedor, webhook, ledger y checkout, pero solo pueden permitir reintento si la transacción y los identificadores enlazados coinciden, no hay banderas de conciliación y siguen vigentes la reserva, solicitud y lock originales.

La condición `safeToRetry` bloquea otros intentos Production pendientes, aprobados o aprobados tarde vinculados al mismo `checkout_request_id` o referencia de pedido, aun si difieren el carrito o el hash del teléfono; conserva el bloqueo conservador para el mismo carrito/teléfono y añade disposiciones manuales y banderas de conciliación de pedido/lock. Una reserva vencida sigue impidiendo el reintento. La regresión focalizada comprueba estos estados, el veto ante conciliación pendiente y las condiciones SQL estáticas; sigue siendo una prueba con mocks, no ejecución SQL real.
