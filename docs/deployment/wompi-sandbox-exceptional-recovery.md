# Recuperación excepcional Wompi Sandbox (pago APPROVED con reserva vencida)

Esta operación existe solo para el proyecto Supabase Sandbox `xfrxvpzmderenmudegqt`. No forma parte del webhook normal, no se instala en Producción (`hnlbbtnfmbnbkcgegufa`) y no reutiliza ni generaliza `20261117171300_wompi_one_time_approved_recovery.sql`.

## Componentes

| Componente | Archivo | Función |
|---|---|---|
| Migración | `supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261129210613_sandbox_wompi_exceptional_approved_recovery_20261129.sql` | Crea `recover_storefront_wompi_exceptional_approved_sandbox(text,text,jsonb,uuid)` (SECURITY DEFINER, propietario `postgres`, `search_path` fijo, EXECUTE solo `service_role`) y la tabla de evidencia `sandbox_wompi_exceptional_recovery_audit` (RLS, sin acceso para `anon`/`authenticated`, solo lectura para `service_role`). Se niega a ejecutarse si `storefront_wompi_webhook_inbox` no está restringido a `environment='test'`. Es repetible. |
| Edge Function | `sandbox/functions/admin-wompi-exceptional-recovery-sandbox/index.ts` | Exige sesión de administrador Sandbox (`auth/v1/user` + `is_store_admin()`), orígenes exactos permitidos `https://sirevya.com.co` y el preview privado de esta tarea, proyecto Sandbox y llave `prv_test_`. Consulta `GET https://sandbox.wompi.co/v1/transactions/{transaction_id}` con `WOMPI_PRIVATE_KEY_TEST` y entrega a la RPC solo campos no personales. |
| Pruebas | `tests/run_wompi_sandbox_exceptional_recovery_scratch.sh`, `tests/wompi_sandbox_exceptional_recovery_assertions.sql`, `tests/fixtures/wompi_sandbox_exceptional_recovery_schema.sql`, `tests/wompi_sandbox_exceptional_recovery_edge_regression.mjs` | PostgreSQL 17 desechable (solo loopback) y Edge con `fetch` simulado. No se conectan a Supabase ni a Wompi. |
| CI | `.github/workflows/wompi-sandbox-exceptional-recovery-scratch.yml` | Servicio `postgres:17` aislado. |

## Workdir y aplicación segura de migraciones Sandbox

Las migraciones exclusivas de este proyecto viven en `supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/`, fuera de `supabase/migrations/`. El archivo `supabase-sandbox/xfrxvpzmderenmudegqt/supabase/config.toml` fija el proyecto `xfrxvpzmderenmudegqt`; la ruta estándar del repositorio no las descubre accidentalmente.

`bash scripts/supabase-sandbox-migrations.sh --check` solo valida localmente el workdir. No se aplicó ninguna migración remota durante este cambio: ambas ya están registradas en Sandbox. Una futura aplicación autorizada requiere `SUPABASE_PROJECT_REF=xfrxvpzmderenmudegqt` y `SIREVYA_SANDBOX_MIGRATIONS_CONFIRM=xfrxvpzmderenmudegqt`, además de ejecutar el script con `--apply`. El script fija tanto `--workdir` como `--remote` al ref Sandbox y falla ante cualquier discrepancia; el CLI conserva `supabase_migrations.schema_migrations` y omite versiones ya aplicadas. No usar un `db push` desde la raíz ni `--include-all` para estas migraciones.

## Qué valida la RPC antes de tocar inventario

La RPC toma los bloqueos consultivos `storefront-wompi-reference:<pedido>` y `wompi-approved-recovery:<transacción>` y, después, bloquea con `FOR UPDATE` el pedido, el intento, la solicitud, el bloqueo de checkout, el registro de conciliación, las reservas (ordenadas por id) y los productos (ordenados por id). Rechaza la operación si falla cualquiera de estas condiciones:

1. La evidencia del proveedor coincide con el `transaction_id` solicitado, procede de `WOMPI_SANDBOX_API` en entorno `test`, tiene estado `APPROVED`, moneda `COP`, importe entero y `created_at`, y fue leída hace menos de 15 minutos.
2. El pedido es Wompi y está en `PENDING`/`NUEVO`, con `wompi_reconciliation_required=true`, el mismo `transaction_id` (o nulo) y sin cupón ni conciliación de cupón pendiente.
3. El intento pertenece al pedido, es el intento vigente, está en `APPROVED` o `APPROVED_LATE`, es de entorno `test`, su `wompi_reference` coincide con la referencia del proveedor y su importe coincide con el del proveedor y con el total del pedido. El código nunca convierte un intento `PENDING`, `ERROR`, `DECLINED` o `VOIDED` en aprobado.
4. La transacción no está asociada a otro pedido, otro intento ni otro registro de conciliación. Además, no hay otra conciliación pendiente del mismo pedido ni eventos de webhook contradictorios (`DECLINED`, `VOIDED`, `ERROR`, otro importe u otra referencia).
5. La solicitud y el bloqueo de checkout corresponden al mismo pedido, intento, carrito y teléfono (hash), y no están cancelados ni completados.
6. Existe la reserva original del pedido. Sus líneas están en `EXPIRED` o en `active` con el TTL ya vencido, no tienen duplicados, se crearon antes del intento, y seguían vigentes cuando se crearon el intento y la transacción de Wompi. Si la reserva sigue viva, la operación corresponde al flujo normal y se rechaza.
7. Las líneas del pedido y las de la reserva coinciden en producto, cantidad, color, talla y variante existente.
8. El stock actual, descontando las retenciones vivas de otros checkouts, alcanza para la cantidad reservada.

Si todo coincide, la RPC reactiva de forma transitoria las líneas originales y llama al finalizador existente `finalize_inventory_reservation`. Después restaura el `expires_at` original (el TTL de 600 s no cambia) y comprueba que cada producto bajó exactamente la cantidad reservada. En la misma transacción marca el pedido `APPROVED`, deja el intento en estado terminal, la solicitud en `terminal`, el bloqueo en `completed`, el registro de conciliación en `RESOLVED` y los eventos `APPROVED` del inbox en `processed`. Cualquier error revierte todo el bloque y queda registrado como `REJECTED`. Las repeticiones responden `SBX_EXC_ALREADY_PROCESSED` sin efectos.

## Compatibilidad con el reconciliador y las reservas

No se modificó ningún mecanismo existente. El finalizador sigue sin procesar `EXPIRED`: la RPC solo reactiva, dentro de su propia transacción bloqueada, las líneas originales ya validadas. La limpieza sigue requiriendo `sirevya.inventory_cleanup_mode='maintenance'` y no toca reservas `CONVERTED`. El reconciliador `wompi-expiry-reconciler` solo examina bloqueos `active`, `terminal_grace` o `expired` vencidos, así que no ve los bloqueos `pending` ni los `completed`. Las pruebas verifican que, tras la recuperación, `finalize`, `confirm`, `cleanup` (en modo mantenimiento) y `release` no producen dobles descuentos, liberaciones ni reservas nuevas.

## Registro de despliegue y recuperación (2026-11-30)

La instalación excepcional se realizó únicamente en Sandbox, después de autorización expresa:

- Migración aplicada en el proyecto `xfrxvpzmderenmudegqt`; el historial remoto registra la versión `20261129210613`, nombre `sandbox_wompi_exceptional_recovery_20261129`. El archivo del repositorio se alinea con esa versión para evitar divergencia de historial.
- Edge Function `admin-wompi-exceptional-recovery-sandbox`: ACTIVE, versión 4, `verify_jwt=true`.
- Edge Function de consulta de solo lectura `admin-wompi-transaction-read-sandbox`: ACTIVE, versión 6, `verify_jwt=true`.
- La allowlist CORS de recuperación admite únicamente el storefront canónico y el origen exacto del preview privado utilizado para esta operación. No acepta comodines.
- CI en el commit de corrección del panel: workflows `Sirevya Sandbox regressions` y `Wompi Sandbox exceptional recovery PostgreSQL 17 scratch` finalizaron en SUCCESS.

### Resultado del caso recuperado

La recuperación del pedido `SBX-3086EB92C2A246DCAB8FB4058717DA11` se ejecutó una sola vez y quedó verificada en la base de datos Sandbox:

- Wompi Sandbox: transacción `12193743-1794853192-78441`, estado `APPROVED`, moneda COP, importe 600000 centavos.
- Pedido: `payment_status=APPROVED`, `order_status=NUEVO`, `wompi_reconciliation_required=false`.
- Reserva original: una fila, 3 unidades, estado `CONVERTED`; se conservó el `expires_at` original.
- Inventario: 15 antes y 12 después; descuento exacto de 3 unidades.
- Auditoría: exactamente un registro `RECOVERED`, código `SBX_EXC_RECOVERED`.
- Ledger de conciliación: `RESOLVED`; checkout terminal y bloqueo `completed`.

**No volver a ejecutar esta recuperación ni repetir el POST.** La fila de auditoría y el estado `CONVERTED` son la evidencia de que ya se completó. Cualquier comprobación posterior debe ser de solo lectura.

### Estado de Producción

No se desplegó ninguna de estas funciones en Producción, no se aplicó esta migración en el proyecto Production `hnlbbtnfmbnbkcgegufa`, no se activaron pagos online y no se modificó el webhook normal de Producción.

### Estado del cambio en GitHub

El PR #142 permanece abierto en Draft para revisión e integración del código y documentación. Los checks SUCCESS no equivalen a aprobación ni a merge. Antes de fusionarlo, revisar el diff final y confirmar que el historial de migraciones local y Sandbox permanezca alineado.
