# Continuación de Sirevya basada en PR #180 — 9 de diciembre de 2026

La rama `sandbox/sirevya-issue179-continuation-20261209` parte del SHA `4734e58391e1443375e7f3fada22a89e53c1a8bd`, el head actual de PR #180 [1]. El commit principal de implementación es `ed1b843e593541583dbfd96662ce0b26672266e5`; la continuación está abierta como PR Draft #181, basada en esa rama [3]. El Preview offline muestra cuatro productos y cuatro categorías sintéticas; el builder comercial no incluye la fixture ni el enhancer. PR #180 permanece intacta. No se fusionó, desplegó ni modificó Producción. No hubo escrituras ni migraciones remotas.

## Cambios de código

- El builder `scripts/build_sandbox_preview.mjs` inserta la fixture JSON solo en `dist/sandbox-preview`. La activación requiere las marcas compiladas `sandbox`, `preview-offline` y `noindex,nofollow`; `?visual-demo=1` no activa la DEMO. El fixture tiene cuatro productos y precios ficticios, todos marcados `DEMO`, sin inventario, compra, contacto ni persistencia.
- `sandbox/storefront-homepage.js`, `sandbox/storefront-reference-demo.js` y su CSS añaden tarjetas, filtros locales, favoritos temporales, estado vacío, precios claramente rotulados y un menú móvil con el encabezado por encima del panel. El acceso de WhatsApp conserva su señal visual, pero queda inerte en esta vista. La página DEMO no llama a Supabase.
- `scripts/build_sandbox_commerce.mjs` rechaza la ruta de activación por query string y elimina el target del Preview y el renderer DEMO del artefacto comercial. El build en copia temporal produjo 23 archivos sin fixture ni enhancer; el Preview offline produjo 36 archivos. Ningún `dist/` se añadió a la rama.
- `scripts/private_sandbox_admin_variant_patch.mjs` canoniza el alias legacy «Sin color» únicamente en el admin privado Sandbox. `admin.html` raíz permanece idéntico a HEAD, SHA-256 `620f762bc5c5ae4813cafa7f3d5ad52ed6c867a4567190e44d1b449ad53c081a`. El archivo de referencia `sandbox/admin.html` no existe en los worktrees disponibles; no se creó, copió ni reemplazó.
- Se añadieron casos simulados a `tests/sirevya_images_sandbox_worker_regression.mjs` para reintento tras fallo PUT, resultado incierto PUT/HEAD y timeout al finalizar la carga R2. No se llamó al Worker ni al bucket real.

## Estado por módulo

| Módulo | Estado | Evidencia y límite actual |
|---|---|---|
| Portada y Preview | Implementado y verificado | Cuatro tarjetas DEMO y cuatro categorías en el bundle offline. Búsqueda, filtros, detalle, vacíos y navegación móvil respondieron en Playwright. El build comercial quedó sin fixture. |
| Catálogo Sandbox y filtro COP | Parcial | La lectura limitada de `public.products` encontró solo `SBX-WOMPI-001` y `SBX-WOMPI-002`, productos de prueba en categoría `Sandbox`, a COP 2.000 y COP 3.000 [2]. El filtro puro devolvió los resultados esperados en los límites y rangos probados. No se invocó `get_public_catalog()` porque su definición ejecuta limpieza de reservas; no hay productos publicables distintos de esas dos filas para validar el storefront real. |
| Favoritos | Verificado en UI DEMO | El corazón cambia con clic, Favoritos elimina los filtros incompatibles y retirar el último corazón muestra el vacío. Los favoritos de esta fixture son temporales y no se escriben en DB. Las regresiones heredadas del catálogo siguen en PASS; no se repitieron. |
| Carrito y checkout | Sin compra en Preview | El contador DEMO permanece en cero y el botón es informativo. Las regresiones locales heredadas de carrito/COD quedaron en PASS; no se creó pedido ni reserva. |
| Envíos, umbral gratis, COD y ciudades | PASS heredado | Las regresiones locales/scratch existentes quedaron aprobadas y no se repitieron. No se cambió configuración de tarifas, ciudades ni condiciones de pago y no se hizo checkout autenticado. |
| Cédula | PASS heredado | Las pruebas locales de validación y tipo de cédula quedaron aprobadas. No se ingresó ni modificó información personal real. |
| Variantes, combos y editor | Corrección privada verificada | «Sin color» comparte clave con el color vacío en el builder privado. Pasaron las regresiones de alias, integración del admin privado y seguridad de variantes. El HTML raíz no cambió. No se completó CRUD autenticado en el admin privado. |
| Configuración dinámica del storefront | Parcial | Las pruebas heredadas de contrato y scratch están en PASS. No se guardó ni releyó configuración con una sesión privada autenticada; hace falta esa sesión para confirmar persistencia real. |
| Cupones y promociones | PASS heredado | Las suites locales/scratch quedaron aprobadas; no se activaron cupones ni promociones ni se escribieron filas. El historial remoto incluye versiones de migración cuyo SQL fuente local no está disponible; véase la sección de migraciones. |
| Tracking | PASS heredado | La UI y los contratos de auditoría local/scratch quedaron aprobados. No se consultaron pedidos reales ni se alteró tracking. |
| Ventas | PASS heredado | Las regresiones de períodos y panel quedaron aprobadas con datos de prueba. No se leyeron ventas reales. |
| Inventario | PASS heredado | Las pruebas de permisos, reserva, idempotencia y variantes en scratch quedaron aprobadas. No se cambió stock, reservas ni ledger remoto. |
| Notificaciones Telegram | PASS sintético; envío real pendiente | Las pruebas de outbox/worker quedaron aprobadas. Se recuperó el SQL original de cuarentena y coincide byte por byte con el blob de origen; no se aplicó. No se envió ningún mensaje real. |
| Wompi y PSE | PASS local; E2E pendiente | `/sandbox/` usa la clave `pub_test_` y el endpoint Sandbox. El flujo abre checkout hospedado y no fuerza PSE. No se abrió checkout, no se autorizó pago y no se creó pedido. |
| Imágenes R2 y Android | 3/3 simuladas; prueba física bloqueada | Los tres casos nuevos del Worker pasan con mocks. Falta Android físico, sesión autenticada y origen privado aprobado; seguir `ANDROID_R2_TEST_PROCEDURE.md`, pasos 7–11 y 15–22. |

## Pruebas ejecutadas

- `node tests/storefront_homepage_visual_demo_regression.mjs` — PASS; incluye rechazo del query param, conteo DEMO, sincronía de favoritos y z-index móvil.
- `node tests/sandbox_preview_build_regression.mjs` — PASS; verifica fixture aislada, marcadores offline y ausencia de DEMO en el builder comercial.
- `node tests/admin_variant_uncolored_alias_regression.mjs` — PASS; confirma el alias privado y que `admin.html` raíz conserva su contenido.
- `node tests/private_sandbox_admin_integration_regression.mjs` y `node tests/private_sandbox_admin_variant_safety_regression.mjs` — PASS.
- `node tests/sirevya_images_sandbox_worker_regression.mjs` — PASS en los mocks nuevos de reintento, estado incierto PUT/HEAD y timeout de finalización; 3/3 casos.
- Playwright en viewports de 1440×1000 y 390×844 — PASS; cuatro productos y categorías, menú abre/cierra, búsqueda vacía y limpieza, Corsets, favoritos, detalle accesible con Escape y carrito en cero. Se registraron 18 recursos, cero solicitudes externas y cero errores de consola o página.
- Fault injection Playwright en móvil — PASS; se retrasó 1,5 s el runtime local y se falló deliberadamente el atlas WebP. Las cuatro tarjetas y sus etiquetas accesibles siguieron disponibles; búsqueda, vacío y recuperación funcionaron, sin errores de página ni solicitudes externas.
- Build comercial aislado — PASS; 23 archivos. Build offline Preview — PASS; 36 archivos. Los artefactos se dejaron fuera del commit.
- Lecturas remotas de Sandbox — solo `SELECT` y metadatos. El filtro COP se contrastó con las dos filas sintéticas. La consulta de historial devolvió 96 migraciones aplicadas [2]. No se consultó Producción.

## Migraciones y seguridad

El historial remoto de Sandbox registra 96 versiones aplicadas, desde `20261116045518` hasta `20261207033159` [2]. El manifiesto local contiene 87 versiones aplicadas y dos pendientes. Los 87 nombres aplicados aparecen en el historial remoto; faltan nueve archivos SQL originales en el worktree, snapshots de recuperación y refs remotas locales consultadas:

- `20261204163529_sandbox_restore_public_coupon_settings_rpc_20261204.sql`
- `20261204163554_sandbox_wompi_pending_reconciliation_throttle_20261204.sql`
- `20261204193515_sandbox_wompi_inventory_finalizer_ledger.sql`
- `20261204211508_sandbox_restore_public_coupon_settings_rpc.sql`
- `20261205043500_sandbox_admin_wompi_reconciliation_read_rpc.sql`
- `20261205060218_20261205060000_sandbox_admin_wompi_orders_read_rpc.sql`
- `20261205181721_sandbox_storefront_shipping_policy_20261205.sql`
- `20261205210347_sandbox_realtime_public_catalog_policies_20261205.sql`
- `20261206212732_sandbox_product_promotions_checkout_quote_20261206.sql`

Los dos pendientes locales son `20261204000400_sandbox_restore_public_coupon_settings_rpc.sql` y `20261204010300_sandbox_wompi_pending_reconciliation_throttle.sql`; no aparecen en el historial remoto. No se inventó ni ejecutó SQL. Para cerrar el desfase se necesita el archivo original de un artefacto/commit archivado o una copia autorizada de su fuente.

En los directorios locales se cuentan 55 migraciones raíz con 54 prefijos por una colisión entre `20261114010000_admin_suppliers_expenses.sql` y `20261114010000_web_order_tracking_and_change_log.sql`, además de 89 archivos bajo la copia de Sandbox y dos en `sandbox/migrations`. La colisión histórica no se renombró.

La lectura de ACL en Sandbox cubrió solo `admin_add_category`, `admin_delete_category` y `admin_rename_category`: `EXECUTE` está concedido a `authenticated` y `postgres`, no a `PUBLIC` ni `anon`. RLS está activo en `categories` y `products`; en la primera se observó `categories_admin_read`, y en la segunda una política `ALL` condicionada a administrador y `auth.uid()`. `FORCE ROW LEVEL SECURITY` está desactivado en ambas tablas. La cadena local de esa migración no declara `REVOKE/GRANT`, aunque sus funciones verifican `is_store_admin()` y `auth.uid()`. No se demostró bypass y no se modificaron permisos; la lectura no cubre otras funciones o tablas.

## Bloqueos que requieren intervención

- **CRUD y guardado de admin privado:** abrir una sesión autenticada de Sandbox para guardar y releer la configuración, probar CRUD de productos/variantes y validar después de volver a iniciar sesión. Hasta entonces, la evidencia es de pruebas locales/scratch, no de persistencia real.
- **Android/R2 real:** disponer de un dispositivo Android, sesión autenticada y origen privado Sandbox aprobado. El procedimiento reproducible está en `ANDROID_R2_TEST_PROCEDURE.md`.
- **PSE bancario:** el propietario debe participar y autorizar el flujo con una cuenta de prueba. La prueba debe detenerse antes de autorizar o pagar; no se abrió checkout en esta continuación.
- **Telegram real:** confirmar destinatario de prueba y disponibilidad de secretos exclusivos de Sandbox. No copiar credenciales de Producción ni enviar mensajes hasta tener autorización expresa.
- **Catálogo publicable:** Sandbox solo devolvió dos SKU sintéticos de categoría `Sandbox`. Para comprobar el filtro contra productos legítimos se requiere un origen de lectura que no ejecute `cleanup_inventory_reservations()` o contenido comercial Sandbox aprobado.
- **Nueve SQL faltantes:** se requiere recuperar los archivos originales indicados arriba desde el artefacto o commit que los generó. No se deben reconstruir a partir del nombre ni aplicar migraciones como sustituto.

## Archivos de esta continuación

Se incluyen cambios en `sandbox/storefront-homepage.js`, `sandbox/storefront-reference-demo.js`, `sandbox/storefront-reference-demo.css`, `scripts/build_sandbox_preview.mjs`, `scripts/build_sandbox_commerce.mjs` y `scripts/private_sandbox_admin_variant_patch.mjs`. También se incluyen las regresiones `tests/storefront_homepage_visual_demo_regression.mjs`, `tests/sandbox_preview_build_regression.mjs`, `tests/sirevya_images_sandbox_worker_regression.mjs`, `tests/admin_variant_uncolored_alias_regression.mjs` y la fixture `tests/fixtures/sirevya_preview_demo_catalog.json`. Este informe se añade como `docs/SIREVYA_CONTINUATION_STATUS_20261209.md`.

Las capturas se guardan fuera del repositorio para no añadir builds ni datos de sesión: escritorio full-page con viewport 1440×1000, móvil full-page con viewport 390×844, menú móvil abierto y riel horizontal de categorías. La cuarta categoría, Conjuntos, se alcanza desplazando el riel móvil.

## Referencias

[1]: https://github.com/Baunsel21/variedades-jm-catalogo/pull/180 "PR #180 — cierre funcional integrador del Issue #179"
[2]: https://supabase.com/dashboard/project/xfrxvpzmderenmudegqt "Proyecto Supabase Sandbox de Sirevya"
[3]: https://github.com/Baunsel21/variedades-jm-catalogo/pull/181 "PR Draft #181 — continuación Sirevya Sandbox"
