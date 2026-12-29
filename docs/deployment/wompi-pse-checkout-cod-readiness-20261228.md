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
| Cali | gratis y alias (cali, santiago de cali, cali valle del cauca) | mismos alias (helper compartido de ciudad) |
| Ciudades COD | `get_public_storefront_cod_settings` → `{enabled: true, allowed_cities: {Cali}}`, fail closed | `storefront_cod_city_allowed(text)` en la función interna de creación COD |

**Corrección del hallazgo anterior:** no existe un bypass por el wrapper de cupón. La cadena de funciones completa termina en `create_contra_delivery_order_unpriced_20261015`, que ya llama a `storefront_cod_city_allowed(v_city)` antes de reservar inventario y crear `web_orders`. Las rutas con cupón y sin cupón llegan a esa función; el helper usa la misma configuración dinámica que el panel/frontend.

**Problema real encontrado:** el guard estaba situado antes de la rama idempotente `IF v_existing_found THEN`. Si se registraba un pedido Cali y luego el administrador quitaba Cali de la lista, un reintento exacto tras perderse la respuesta podía rechazarse, aunque el pedido ya existía. La propuesta ahora solo reemplaza `create_contra_delivery_order_unpriced_20261015` y reubica el mismo guard después de validar/devolver el pedido existente y antes de `reserve_inventory` y del `INSERT`. No crea un bypass: los pedidos nuevos siguen bloqueados cuando la ciudad no está permitida.

- Producción verificada en modo lectura: `md5(prosrc)=4abfaf05e3a6379c3a88c4fab91fde5e`; el cuerpo sin el guard es `06354bf485a5608e348df805babbad55` (la regresión normaliza CRLF→LF para comparar el snapshot).
- La propuesta permanece en `docs/deployment/proposals/20261228_cod_cali_server_guard_proposal.sql`, fuera de directorios de migraciones. No se aplicó en Producción ni Sandbox.
- El runner PostgreSQL 17 prueba ciudades no autorizadas y vacías, alias de Cali, lista dinámica, `*`, `__other__`, `enabled=false`, creación sintética de una orden permitida, reintento exacto después de quitar Cali de la configuración y rechazo de nuevas órdenes Cali. Comprueba que el replay devuelve el mismo ID y no incrementa ni órdenes ni reservas.
- La regresión estática verifica que el cuerpo de Producción se conserva byte a byte salvo la reubicación del guard, y que el guard queda después de la rama idempotente pero antes de reservar inventario/insertar.
- Los pagos online en Producción siguen desactivados; el texto del checkout no promete Wompi/PSE cuando ese interruptor está en false.

## 3. Acciones del propietario

1. Decidir si el guard COD se aplica en Producción (requiere autorización explícita para ejecutarlo en `hnlbbtnfmbnbkcgegufa`). La propuesta ya reutiliza `storefront_cod_city_allowed(text)`, por lo que respeta los cambios que el administrador guarde en `storefront_cod_settings`, incluidos `*` y `__other__`.
2. Para activar pagos online: llaves de producción de Wompi (pública, privada y de integridad) como Edge Function Secrets, validadas en el panel de Wompi (no en el chat ni en el repositorio), y luego cambiar `online_payments_enabled` desde la administración.
3. Para PSE: confirmar en el panel de Wompi que el comercio tiene PSE habilitado y decidir si el checkout debe ofrecerlo explícitamente.
