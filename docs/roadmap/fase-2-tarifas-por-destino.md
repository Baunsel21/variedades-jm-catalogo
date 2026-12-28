# Fase 2 — Tarifas por ciudad y zona

**Estado comprobado (2026-11-10):** Supabase registra la migración `20261108070000_storefront_city_shipping_rules`; existen `admin_list_storefront_shipping_rules()` y `admin_save_storefront_shipping_rule(...)`, con EXECUTE para `authenticated` y no para `anon`. No se cambiaron tarifas reales y no está demostrado un CRUD real de escritura desde una sesión admin. Fase 2 sigue abierta hasta completar la prueba funcional y la regresión COD sobre una copia aislada. (Este párrafo es histórico: ver `docs/deployment/live-activation-checklist-20261227.md` para el estado vigente.)

## Cambios preparados

- Nueva migración `20261108070000_storefront_city_shipping_rules.sql`: reglas administrables por ciudad o zona, destinos y alias normalizados, tarifa y umbral opcional, prioridad de zona, activación/desactivación reversible y eliminación admin-only. La tarifa general existente queda como fallback.
- La resolución server-side mantiene este orden determinista: Cali y sus alias documentados conservan envío gratis; una regla `city` prevalece sobre cualquier zona; entre zonas coincidentes gana la prioridad mayor y luego el UUID estable; si no hay coincidencia se usa la tarifa general. Una ciudad vacía devuelve error; un destino no listado queda explícitamente marcado como `fallback`.
- El admin usa RPCs protegidas por `is_store_admin()`, incluida búsqueda por nombre/destino y un borrado explícito que serializa con cotizaciones, elimina destinos por FK y conserva pedidos/reservas históricos. Logout/cambio de cuenta limpia la colección, el estado de guardado y todo el formulario/edit-id; las respuestas tardías se descartan por usuario/epoch. Las tablas tienen RLS y no exponen lectura/escritura directa. La elegibilidad de contraentrega permanece separada y bajo su configuración actual; editar tarifas no la habilita.
- Catálogo, carrito y checkout consultan las reglas activas; la cotización de Supabase continúa siendo autoritativa. El resumen de carrito no promete un umbral general cuando hay reglas específicas. Cambios entre pestañas y Realtime actualizan también la configuración de destino.
- No se reescriben pedidos ni reservas existentes. El wrapper COD activo fue consultado en modo solo lectura y vuelve a cotizar/actualiza los importes mediante `get_storefront_cart_quote`; la regresión añadida cubre COD por ciudad, su reintento idempotente y una sola reserva, todo dentro de un subbloque con rollback.

## Validación local ejecutada

- `node scripts/validate.mjs`: pasó (sintaxis JavaScript, SRI/SDK, invariantes de seguridad, resolución local, fallback, Cali, Unicode, eventos, COD y contratos estáticos).
- `node tests/admin_city_shipping_ui_regression.mjs`: pasó; búsqueda Unicode, reset de sesión, carreras RPC/reload y delete con mocks, sin llamadas reales.
- `node tests/prelaunch_shipping_copy_regression.mjs`: pasó; copy inicial neutral, carga válida, cotización por destino y RPC fallida.
- `git diff --check`: pasó.
- `pglast`: parseó 25 sentencias de la migración y la sentencia DO de la regresión SQL.
- `tests/run_storefront_city_shipping_local.sh`: pasó en PostgreSQL 17.11 local, con un esquema y producto sintéticos. Ejecutó la migración completa y comprobó tarifa Cali gratis/pagada/umbral, aliases, precedencia city/zone, fallback general, normalización Unicode, ACL y RLS; la base temporal se eliminó. Esta prueba acotada no reproduce todas las relaciones/triggers del esquema Sirevya ni el flujo COD.

El runner local sí ejecuta PL/pgSQL de la migración y sus checks de ACL/RLS, pero solo frente a la fixture mínima. La regresión completa `tests/storefront_city_shipping_regression.sql` **se parseó pero no se ejecutó** porque solo hay un proyecto Supabase disponible y es el de producción. Incluye una comparación JSON del pedido/reserva COD sintéticos antes y después de borrar su regla, y ese contrato requiere el esquema completo en una copia aislada. En la revisión del 2026-11-10, el catálogo de funciones confirmó las dos RPC admin; la consulta de historial no registró la versión `20261108070000`. No se leyeron filas comerciales ni se modificaron tarifas, pedidos o reservas. Pages confirmó el `origin/main` `32fa4cd`; el CRUD real de escritura sigue sin verificarse.

## Validaciones pendientes antes de cerrar Fase 2

1. Con backup restaurable, preparar una copia aislada del esquema base (incluidas `storefront_cod_settings`, `reserve_inventory` y funciones COD) y comparar allí la migración candidata con las RPC observadas. No re-aplicar DDL en producción basándose solo en el historial ausente.
2. Ejecutar `tests/storefront_city_shipping_regression.sql`, además de `tests/shipping_config_regression.sql` y `tests/cod_regression.sql`; revisar grants de `public`, `anon`, `service_role` y `authenticated`, y comprobar que no queden productos, pedidos, reservas o reglas sintéticas. La prueba COD modifica `storefront_cod_settings` solo dentro de un subbloque que se revierte y verifica la restauración.
3. Probar visualmente las tarifas general, ciudad, zona, empate de zonas, Cali, “Otra ciudad”, cambio de regla con checkout abierto, COD elegible e importe Wompi en sandbox. No hacer un pago real.
4. No marcar la fase completa hasta demostrar el contrato de esquema/restauración, el CRUD aislado, el flujo COD y la configuración efectiva sin cambiar reglas reales.
