# Telegram en Producción: diferencia de privacidad del dispatcher y `reservation_unlinked` — 28/12/2026

Revisión de solo lectura del proyecto `hnlbbtnfmbnbkcgegufa`. No se desplegó nada ni se modificó el cron, la cola o los secretos.

## 1. Diferencia remoto ↔ main (`telegram-dispatch`)

El código remoto es la **versión 9** (`4b323969`, `updated_at` 1797181474302 ≈ 13/12/2026). Se descargó con la API de administración y se comparó con `supabase/functions/telegram-dispatch/core.mjs` de `main`: 93 líneas distintas, todas del mismo bloque de minimización.

| Elemento | Remoto v9 | `main` |
|---|---|---|
| `order.created` mensaje | `👤 Cliente`, `📍 Ciudad`, `☎️ Teléfono`, `🏠 Dirección` | Sin nombre, ciudad, teléfono ni dirección |
| `order.created` entrega | `delivery_mode` tal cual | `safeDeliveryMode()`: solo «Envío a domicilio», «Contra entrega», «Mensajería» |
| `order.tracking_*` | `Teléfono`, `Dirección` | No se muestran |
| Botones | «Rastrear envío» (URL arbitraria https) y «Contactar cliente» (`wa.me` con el teléfono) | Solo «Abrir pedido» (admin) |
| Botón admin | `payload.admin_order_id`; acepta cualquier host con `/admin.html` | `source_id` si `source_table='web_orders'`; solo `https://sirevya.com.co/admin.html` |
| Filtro PII | — | `containsLikelyPii()` en `safeSingleLine`/productos (correos, teléfonos, cédulas, direcciones, palabras clave) |

No hay diferencias funcionales en autenticación (`x-sirevya-dispatch-secret` + Vault), claim, lock, cuarentena, reintentos o estados. El código de `main` es **más restrictivo**; desplegarlo no puede aumentar la exposición de datos.

## 2. Estado de la cola (solo lectura, 28/12/2026)

- 94 filas `sent` y 2 `dead` en el último recuento agregado del propietario (no se consultó contenido de payloads).
- Las 2 `dead` son `reservation.created` / `inventory_reservations` / `last_error_code='reservation_unlinked'`, creadas el **15/11/2026** 04:32 y 04:54 UTC, con `attempt_count=0` (nunca se enviaron a Telegram).

**Causa (código, sin datos personales):** `_terminalize_sirevya_telegram_orphaned_reservation_created()` (`20261111010000_telegram_notifications_professional_payload.sql`, líneas 362–429) marca como `dead` un `reservation.created` cuando la reserva terminó en `RELEASED`/`EXPIRED` y nunca se vinculó a un pedido. Es el comportamiento diseñado para no anunciar reservas que caducaron sin compra, ocurrido en los primeros días del outbox. Desde `20261211190000_disable_telegram_reservation_noise.sql` el trigger de reservas está deshabilitado, así que no se generan nuevos. **No deben reintentarse**: son eventos obsoletos y la política indica no tocar notificaciones reales.

## 3. Preparación en esta rama (sin desplegar)

- `.github/workflows/deploy-telegram-dispatch-production.yml`: despliegue **solo manual** (`confirm_production=yes`, Environment `sirevya-supabase-production`), fijado a `hnlbbtnfmbnbkcgegufa` y `telegram-dispatch`, bundle exacto `core.mjs` + `index.ts`, rechaza el formato con PII, ejecuta las regresiones de privacidad, end-to-end sintética y contrato de Producción, despliega con `--no-verify-jwt --use-api`, y descarga el bundle remoto para compararlo byte a byte. No toca cron, secretos, migraciones ni otras funciones.
- `tests/deploy_telegram_dispatch_production_guard_regression.mjs`: verifica esos guards y que `core.mjs` no lea campos personales.
- Registrado en `sirevya-targeted-safety-regressions.yml`.

## 4. Requisitos para ejecutarlo

1. Secret `SUPABASE_ACCESS_TOKEN` y Environment `sirevya-supabase-production` ya configurados (los usa el despliegue Wompi de #381).
2. Revisión del propietario del texto final de `order.created` (sin teléfono ni dirección: el admin abre el pedido desde el botón).
3. Ejecutar *Actions → deploy-telegram-dispatch-production → Run workflow → confirm_production = yes*. El cron cada minuto sigue igual; el nuevo bundle solo minimiza el contenido.

## 5. Riesgos

- Tras el despliegue, el chat de Telegram ya no muestra teléfono ni dirección del cliente; el botón «Abrir pedido» requiere que `SIREVYA_ADMIN_URL` esté configurado en la función (si no, el mensaje llega sin botón).
- Rollback: volver a desplegar la versión 9 desde el panel de Supabase (Functions → telegram-dispatch → Deployments).
