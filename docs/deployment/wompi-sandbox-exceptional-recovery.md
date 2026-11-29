# Recuperación excepcional Wompi Sandbox (pago APPROVED con reserva vencida)

Esta operación existe solo para el proyecto Supabase Sandbox `xfrxvpzmderenmudegqt`. No forma parte del webhook normal, no se instala en Producción (`hnlbbtnfmbnbkcgegufa`) y no reutiliza ni generaliza `20261117171300_wompi_one_time_approved_recovery.sql`.

## Componentes

| Componente | Archivo | Función |
|---|---|---|
| Migración | `supabase/migrations/20261129130000_sandbox_wompi_exceptional_approved_recovery.sql` | Crea `recover_storefront_wompi_exceptional_approved_sandbox(text,text,jsonb,uuid)` (SECURITY DEFINER, propietario `postgres`, `search_path` fijo, EXECUTE solo `service_role`) y la tabla de evidencia `sandbox_wompi_exceptional_recovery_audit` (RLS, sin acceso para `anon`/`authenticated`, solo lectura para `service_role`). Se niega a ejecutarse si `storefront_wompi_webhook_inbox` no está restringido a `environment='test'`. Es repetible. |
| Edge Function | `sandbox/functions/admin-wompi-exceptional-recovery-sandbox/index.ts` | Exige sesión de administrador Sandbox (`auth/v1/user` + `is_store_admin()`), origen `https://sirevya.com.co`, proyecto Sandbox y llave `prv_test_`. Consulta `GET https://sandbox.wompi.co/v1/transactions/{transaction_id}` con `WOMPI_PRIVATE_KEY_TEST` y entrega a la RPC solo campos no personales. |
| Pruebas | `tests/run_wompi_sandbox_exceptional_recovery_scratch.sh`, `tests/wompi_sandbox_exceptional_recovery_assertions.sql`, `tests/fixtures/wompi_sandbox_exceptional_recovery_schema.sql`, `tests/wompi_sandbox_exceptional_recovery_edge_regression.mjs` | PostgreSQL 17 desechable (solo loopback) y Edge con `fetch` simulado. No se conectan a Supabase ni a Wompi. |
| CI | `.github/workflows/wompi-sandbox-exceptional-recovery-scratch.yml` | Servicio `postgres:17` aislado. |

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

## Instalación en Sandbox (requiere autorización expresa)

1. Fusionar el PR o seleccionar su commit y aplicar únicamente `20261129130000_sandbox_wompi_exceptional_approved_recovery.sql` en `xfrxvpzmderenmudegqt`. Debe fallar con `Sandbox-only migration refused` en cualquier otro proyecto.
2. Desplegar `admin-wompi-exceptional-recovery-sandbox` solo en `xfrxvpzmderenmudegqt`, con `verify_jwt=true`. Usa los secretos ya existentes `SUPABASE_URL`, `SUPABASE_ANON_KEY` (o `SUPABASE_PUBLISHABLE_KEY`), `SUPABASE_SERVICE_ROLE_KEY` y `WOMPI_PRIVATE_KEY_TEST`; no se crea ningún secreto nuevo.
3. Ejecutarla con una sesión de administrador Sandbox:
   `POST /functions/v1/admin-wompi-exceptional-recovery-sandbox` con el cuerpo `{"transaction_id":"…","order_reference":"…","confirm_exceptional_recovery":true}`.
4. Revisar `sandbox_wompi_exceptional_recovery_audit` y el registro de conciliación.

## Caso candidato identificado (no ejecutado)

Una lectura de Sandbox del 2026-11-29 muestra estos datos. El pedido `SBX-3086EB92C2A246DCAB8FB4058717DA11` tiene el intento `SW-54A2B1427EE042ABA249A43438B1A916` y la transacción `12193743-1794853192-78441`. El intento figura en `APPROVED`, entorno `test`, COP, por 600000 centavos. El pedido está en `PENDING` con `wompi_reconciliation_required=true`. Tiene una sola reserva `EXPIRED` (3 unidades de `SBX-WOMPI-001`, creada antes del intento, con 600 s). El bloqueo de checkout está en `pending` y no hay inbox ni registro de conciliación. Por su forma, el caso cumple las precondiciones de la RPC. Aun así, solo la lectura de Wompi Sandbox por ID, hecha por la Edge con `WOMPI_PRIVATE_KEY_TEST`, puede confirmar el estado, el importe y el `created_at` reales. La recuperación no se ejecutó y requiere autorización.

Los cinco intentos antiguos `JMRES-…` sin `transaction_id` no son elegibles: la RPC exige una transacción verificada.
