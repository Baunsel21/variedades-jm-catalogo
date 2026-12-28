# Wompi, PSE, checkout y COD: readiness al 28-12-2026

Nada de este frente se aplicó ni se desplegó. Producción no cambió: `store_settings.online_payments_enabled = false` (leído el 28-12).

## 1. Estado del checkout online

- El frontend solo muestra los métodos en línea si `online_payments_enabled = true`; si la consulta falla, los oculta (fail closed). Con el interruptor en `false` solo queda COD.
- `wompi-create-checkout` fija `environment = prod`, `currency = COP` y recalcula la cotización en el servidor; el navegador no puede fijar el monto.
- La firma de integridad se genera en el servidor y el formulario envía `signature:integrity` junto con `expiration-time`, `public-key`, `currency`, `amount-in-cents`, `reference` y `redirect-url` limpio. `expiration-time` se conserva (regresión `wompi_checkout_expiration_signature_contract_regression` PASS).
- **PSE no está integrado en el checkout**: el formulario no envía `payment_method_types`, así que Wompi muestra los medios habilitados en la cuenta. Sirevya no puede forzar PSE; forzarlo requeriría un cambio de producto (selector de medios + validación server-side + webhooks con `payment_method_type = PSE` y estado final). No se hizo: sería un cambio arbitrario sin decisión del propietario.

Regresiones ejecutadas el 28-12 (todas PASS): `checkout_quote_fail_closed`, `checkout_quote_success_contract`, `wompi_checkout_quote_integration`, `wompi_frontend_quote_snapshot`, `wompi_checkout_expiration_signature_contract`, `prelaunch_shipping_copy`, `public_information_and_payment_contract`.

## 2. Envíos y COD: consistencia frontend/servidor

| Regla | Frontend | Servidor (Producción) |
| --- | --- | --- |
| Tarifa nacional | `national_shipping_cost` | 15.000 (settings) |
| Envío gratis | `free_shipping_threshold` | desde 130.000 (settings) |
| Cali | gratis y alias (cali, santiago de cali, cali valle del cauca) | mismos alias (`normalize_storefront_delivery_city` + mapeo a `cali`) |
| Ciudades COD | `get_public_storefront_cod_settings` → `{enabled: true, allowed_cities: {Cali}}`, fail closed | **no se aplica** |

Los montos coinciden. **Hallazgo:** `create_contra_delivery_order_with_quote` es ejecutable por `anon` y `authenticated` y no comprueba la ciudad COD. Cualquier cliente puede crear un pedido "Contra entrega" para Bogotá u otra ciudad (se le cobraría el envío nacional de 15.000). Hoy no hay pedidos en `web_orders` (consulta agregada vacía), así que no hubo abuso.

- Evidencia: `has_function_privilege('anon', …)` = true; `pg_proc.prosrc` sin ninguna referencia a Cali ni a la configuración COD; `create_contra_delivery_order` (la interna) sí está revocada para anon.
- Control negativo en PostgreSQL 17 con `tests/fixtures/wompi_sandbox_pr136_scratch_schema.sql` (schema que contiene el cuerpo de producción, md5 `09f385a8ccdd210353cbd142a5710505`): la llamada con "Bogotá" llega a la creación del pedido.
- Corrección preparada: `docs/deployment/proposals/20261228_cod_cali_server_guard_proposal.sql`. Reemplaza la misma función (no elimina nada), con el cuerpo de Producción byte a byte más un guard tras el bloqueo de settings y antes de cotizar. Mantiene los permisos actuales. El guard llama a `storefront_cod_city_allowed(text)`, que lee `storefront_cod_settings` y comparte la política del panel/frontend: ciudades explícitas, alias de Cali, `*` y `__other__`; futuras selecciones del administrador se respetan sin editar una lista fija en esta RPC. El rechazo no promete pagos en línea porque Producción mantiene `online_payments_enabled=false`.
- Prueba: `tests/run_cod_cali_server_guard_proposal_scratch.sh` (PostgreSQL 17). PASS: rechaza Bogotá/Medellín/"Cali Colón"/vacío sin crear pedidos, acepta los alias de Cali y prueba la configuración dinámica (ciudades concretas, `*`, `__other__` y `enabled=false`), doble aplicación idempotente, md5 instalado = propuesta y permisos intactos. Guarda estática: `tests/cod_cali_server_guard_proposal_regression.mjs`.

## 3. Acciones del propietario

1. Decidir si el guard COD se aplica en Producción (requiere autorización explícita para ejecutarlo en `hnlbbtnfmbnbkcgegufa`). La propuesta ya reutiliza `storefront_cod_city_allowed(text)`, por lo que respeta los cambios que el administrador guarde en `storefront_cod_settings`, incluidos `*` y `__other__`.
2. Para activar pagos online: llaves de producción de Wompi (pública, privada y de integridad) como Edge Function Secrets, validadas en el panel de Wompi (no en el chat ni en el repositorio), y luego cambiar `online_payments_enabled` desde la administración.
3. Para PSE: confirmar en el panel de Wompi que el comercio tiene PSE habilitado y decidir si el checkout debe ofrecerlo explícitamente.
