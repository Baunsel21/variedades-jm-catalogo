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
| Portada y Preview | Implementado y verificado | Cuatro tarjetas DEMO y cuatro categorías en el bundle offline. Búsqueda, filtros, detalle, vacíos y navegación móvil respondieron en Playwright. El build comercial quedó sin fixture. La vista previa del editor ordena banners por `sort_order` con desempate estable; su regresión focalizada pasó. |
| Catálogo Sandbox y filtro COP | Parcial; corrección local en RPC | La lectura limitada de `public.products` encontró solo `SBX-WOMPI-001` y `SBX-WOMPI-002`, productos de prueba en categoría `Sandbox`, a COP 2.000 y COP 3.000 [2]. El filtro puro devolvió los resultados esperados en los límites y rangos probados. Una migración Sandbox pendiente añade `products.image_url` como primera foto de la galería y elimina duplicados; el scratch PostgreSQL 17 pasó. No se invocó `get_public_catalog()` porque su definición ejecuta limpieza de reservas. |
| Favoritos | Verificado en UI DEMO | El corazón cambia con clic, Favoritos elimina los filtros incompatibles y retirar el último corazón muestra el vacío. La rama también desactiva el filtro cuando se quita el último favorito. Los favoritos DEMO son temporales y no se escriben en DB. |
| Carrito y checkout | Sin compra en Preview | El contador DEMO permanece en cero y el botón es informativo. Las regresiones locales heredadas de carrito/COD quedaron en PASS; no se creó pedido ni reserva. |
| Envíos, umbral gratis, COD y ciudades | PASS heredado; normalización nueva en scratch | La nueva migración reutiliza la normalización común de ciudades, incluso con tildes Unicode descompuestas. Pasó PostgreSQL 17 scratch. No se alteró `allowed_cities=['*']` ni otra configuración COD remota; no hubo checkout autenticado. |
| Cédula | PASS heredado | Las pruebas locales de validación y tipo de cédula quedaron aprobadas. No se ingresó ni modificó información personal real. |
| Variantes, combos y editor | Correcciones privadas verificadas | «Sin color» comparte clave con el color vacío. La verificación de foto exige que la ruta persistida coincida con la recién subida. El aviso de guardado aclara que una respuesta ambigua puede seguir el cambio ya aplicado. Pasaron sus pruebas mock. `admin.html` raíz no cambió; falta CRUD autenticado. |
| Configuración dinámica del storefront | Parcial | Las pruebas heredadas de contrato y scratch están en PASS. No se guardó ni releyó configuración con una sesión privada autenticada; hace falta esa sesión para confirmar persistencia real. |
| Cupones y promociones | PASS heredado | Las suites locales/scratch quedaron aprobadas; no se activaron cupones ni promociones ni se escribieron filas. El historial remoto incluye versiones de migración cuyo SQL fuente local no está disponible; véase la sección de migraciones. |
| Tracking | PASS heredado | La UI y los contratos de auditoría local/scratch quedaron aprobados. No se consultaron pedidos reales ni se alteró tracking. |
| Ventas | Idempotencia POS añadida | Un reintento ambiguo conserva `request_id`, payload y fecha automática original. La prueba VM simula commit seguido de timeout, cambio de stock y replay sin segundo descuento. No se consultaron ventas ni se cambió stock remoto. |
| Inventario | Idempotencia de movimientos añadida | Los movimientos conservan el mismo `request_id` y payload después de un timeout. Un cambio de datos se bloquea mientras el resultado siga ambiguo; la prueba confirma que el estado se limpia tras éxito. No se modificó el ledger remoto. |
| Notificaciones Telegram | PASS sintético; envío real pendiente | Las pruebas de outbox/worker quedaron aprobadas. Se recuperó el SQL original de cuarentena y coincide byte por byte con el blob de origen; no se aplicó. No se envió ningún mensaje real. |
| Wompi y PSE | Default de prueba en Sandbox; E2E PSE pendiente | Una migración establece `test` para intentos Wompi nuevos sin tocar filas existentes; el scratch PostgreSQL 17 pasó. `/sandbox/` usa `pub_test_` y endpoint Sandbox. No se abrió checkout, autorizó un pago ni creó pedidos. |
| Imágenes R2 y Android | Mocks y scratch PASS; prueba física bloqueada | El Worker permite re-subir una clave borrada solo con el mismo SHA-256; otros contenidos siguen bloqueados. La galería agrega lotes después del `sort_order` máximo, y la RPC devuelve primero la foto principal sin duplicarla. Pasaron sus pruebas locales. Falta Android físico, sesión autenticada y origen privado aprobado; seguir `ANDROID_R2_TEST_PROCEDURE.md`, pasos 7–11 y 15–22. |

## Pruebas ejecutadas

- `node tests/storefront_homepage_visual_demo_regression.mjs` — PASS; incluye rechazo del query param, conteo DEMO, sincronía de favoritos y z-index móvil.
- `node tests/sandbox_preview_build_regression.mjs` — PASS; verifica fixture aislada, marcadores offline y ausencia de DEMO en el builder comercial.
- `node tests/admin_variant_uncolored_alias_regression.mjs` — PASS; confirma el alias privado y que `admin.html` raíz conserva su contenido.
- `node tests/private_sandbox_admin_integration_regression.mjs` y `node tests/private_sandbox_admin_variant_safety_regression.mjs` — PASS.
- `node tests/sirevya_images_sandbox_worker_regression.mjs` — PASS en los mocks nuevos de reintento, estado incierto PUT/HEAD y timeout de finalización; 3/3 casos.
- Playwright en viewports de 1440×1000 y 390×844 — PASS; cuatro productos y categorías, menú abre/cierra, búsqueda vacía y limpieza, Corsets, favoritos, detalle accesible con Escape y carrito en cero. Se registraron 18 recursos, cero solicitudes externas y cero errores de consola o página.
- Fault injection Playwright en móvil — PASS; se retrasó 1,5 s el runtime local y se falló deliberadamente el atlas WebP. Las cuatro tarjetas y sus etiquetas accesibles siguieron disponibles; búsqueda, vacío y recuperación funcionaron, sin errores de página ni solicitudes externas.
- `node tests/private_sandbox_admin_inventory_idempotency_mock_regression.mjs` — PASS; POS y movimientos reutilizan clave y payload exactos tras commit/timeout, bloquean cambios de payload y limpian el estado tras confirmación.
- `node tests/private_sandbox_admin_gallery_order_mock_regression.mjs` y `node tests/private_sandbox_admin_closeout_patch_integration_regression.mjs` — PASS; los lotes nuevos siguen el último orden y los scripts del admin parcheado compilan. El test verifica también que `admin.html` conserva su hash.
- `node tests/private_sandbox_admin_save_confirmation_behavior_regression.mjs` y `node tests/private_sandbox_variant_photo_verification_mock_regression.mjs` — PASS; incluyen respuesta ambigua y verificación de la ruta de foto persistida.
- `node tests/storefront_homepage_admin_preview_order_regression.mjs` y `node tests/sandbox_migration_isolation_regression.mjs` — PASS.
- `tests/run_homepage_category_delete_postgres17_scratch.sh`, `tests/run_cod_city_normalization_postgres17_scratch.sh`, `tests/run_r2_same_content_reupload_postgres17_scratch.sh`, `tests/run_wompi_test_default_postgres17_scratch.sh` y `tests/run_public_catalog_primary_image_gallery_postgres17_scratch.sh` — PASS. No conectan a Supabase remoto.
- `node --check` para el builder y parches nuevos — PASS. El builder privado se ejecutó con sus guardas; produjo 14 archivos locales y no se incluyó ese bundle en la rama.
- Build comercial aislado — PASS; 23 archivos. Build offline Preview — PASS; 36 archivos. Los artefactos se dejaron fuera del commit.
- Lecturas remotas de Sandbox — solo `SELECT` y metadatos. El filtro COP se contrastó con las dos filas sintéticas. La consulta de historial devolvió 96 migraciones aplicadas [2]. No se consultó Producción.

## Migraciones y seguridad

El historial remoto de Sandbox registra 96 versiones aplicadas, desde `20261116045518` hasta `20261207033159` [2]. El seguimiento local conserva 87 versiones aplicadas y ocho pendientes; las 87 aplicadas aparecen en el historial remoto. Faltan nueve archivos SQL originales en el worktree, snapshots de recuperación y refs remotas locales consultadas:

- `20261204163529_sandbox_restore_public_coupon_settings_rpc_20261204.sql`
- `20261204163554_sandbox_wompi_pending_reconciliation_throttle_20261204.sql`
- `20261204193515_sandbox_wompi_inventory_finalizer_ledger.sql`
- `20261204211508_sandbox_restore_public_coupon_settings_rpc.sql`
- `20261205043500_sandbox_admin_wompi_reconciliation_read_rpc.sql`
- `20261205060218_20261205060000_sandbox_admin_wompi_orders_read_rpc.sql`
- `20261205181721_sandbox_storefront_shipping_policy_20261205.sql`
- `20261205210347_sandbox_realtime_public_catalog_policies_20261205.sql`
- `20261206212732_sandbox_product_promotions_checkout_quote_20261206.sql`

Dos pendientes locales preexistían y no aparecen en el historial remoto: `20261204000400_sandbox_restore_public_coupon_settings_rpc.sql` y `20261204010300_sandbox_wompi_pending_reconciliation_throttle.sql`. La rama añadió seis migraciones bajo `supabase-sandbox/xfrxvpzmderenmudegqt/`: ACL COD heredado, limpieza al borrar categoría, normalización de ciudad, tombstone R2, default Wompi `test` y foto principal de galería. Cada corrección nueva pasó scratch local. Ninguna migración se ejecutó remotamente. Para cerrar el desfase de los nueve originales se necesita recuperar su SQL fuente, no reconstruirlo por nombre.

En los directorios locales se cuentan 55 migraciones raíz con 54 prefijos por una colisión entre `20261114010000_admin_suppliers_expenses.sql` y `20261114010000_web_order_tracking_and_change_log.sql`, además de 95 archivos bajo la copia de Sandbox y dos en `sandbox/migrations`. La colisión histórica no se renombró.

La lectura de ACL en Sandbox cubrió solo `admin_add_category`, `admin_delete_category` y `admin_rename_category`: `EXECUTE` está concedido a `authenticated` y `postgres`, no a `PUBLIC` ni `anon`. RLS está activo en `categories` y `products`; en la primera se observó `categories_admin_read`, y en la segunda una política `ALL` condicionada a administrador y `auth.uid()`. `FORCE ROW LEVEL SECURITY` está desactivado en ambas tablas. La cadena local de esa migración no declara `REVOKE/GRANT`, aunque sus funciones verifican `is_store_admin()` y `auth.uid()`. No se demostró bypass y no se modificaron permisos; la lectura no cubre otras funciones o tablas.

## Bloqueos que requieren intervención

- **CRUD y guardado de admin privado:** abrir una sesión autenticada de Sandbox para guardar y releer la configuración, probar CRUD de productos/variantes y validar después de volver a iniciar sesión. Hasta entonces, la evidencia es de pruebas locales/scratch, no de persistencia real.
- **Android/R2 real:** disponer de un dispositivo Android, sesión autenticada y origen privado Sandbox aprobado. El procedimiento reproducible está en `ANDROID_R2_TEST_PROCEDURE.md`.
- **PSE bancario:** el propietario debe participar y autorizar el flujo con una cuenta de prueba. La prueba debe detenerse antes de autorizar o pagar; no se abrió checkout en esta continuación.
- **Telegram real:** confirmar destinatario de prueba y disponibilidad de secretos exclusivos de Sandbox. No copiar credenciales de Producción ni enviar mensajes hasta tener autorización expresa.
- **Catálogo publicable:** Sandbox solo devolvió dos SKU sintéticos de categoría `Sandbox`. Para comprobar el filtro contra productos legítimos se requiere un origen de lectura que no ejecute `cleanup_inventory_reservations()` o contenido comercial Sandbox aprobado.
- **Nueve SQL faltantes:** se requiere recuperar los archivos originales indicados arriba desde el artefacto o commit que los generó. No se deben reconstruir a partir del nombre ni aplicar migraciones como sustituto.

## Archivos de esta continuación

Se incluyen cambios previos de Preview/DEMO y de esta continuación en `storefront-homepage-admin.js`, `scripts/build_private_sandbox_admin.mjs`, los parches `scripts/private_sandbox_admin_*_patch.mjs` y las migraciones exclusivas de Sandbox. Las regresiones nuevas están en `tests/private_sandbox_admin_*`, `tests/public_catalog_primary_image_gallery_scratch_regression.sql` y los runners PostgreSQL 17. El listado exacto de rutas está en [Files changed de PR #187](https://github.com/Baunsel21/variedades-jm-catalogo/pull/187/files). El artefacto privado `dist/private-sandbox-admin` se mantuvo fuera de los commits.

Las capturas se guardan fuera del repositorio para no añadir builds ni datos de sesión: escritorio full-page con viewport 1440×1000, móvil full-page con viewport 390×844, menú móvil abierto y riel horizontal de categorías. La cuarta categoría, Conjuntos, se alcanza desplazando el riel móvil.

## Revisión de PRs y correcciones de la continuación

PR #180, #181 y #182 siguen abiertas como Draft. #182 parte del head `bfc00f79759b451830f41f4e99dcb47533e8994b` de #181 y confirma filas afectadas al guardar producto y variantes. La revisión estática la consideró compatible con #181; las suboperaciones de producto y fotos siguen sin ser transaccionales [4]. La rama de continuación se publicó como PR Draft #187, apilada sobre el head `732289970042f44c061d09df27b0e9642bc636d8` de #182 [5].

La rama `sandbox/sirevya-issue179-closeout-20261209` parte del head exacto de #182 y contiene cuatro commits de código: `7bebe0f`, `e3cf5b0`, `a012515` y `c4f12b3`. `7bebe0f` cerró el acceso directo a dos RPC COD heredadas, corrigió Favoritos y limita el runner COD a PostgreSQL loopback. Los tres commits siguientes añaden las correcciones de admin, migraciones y previsualización descritas arriba. PR #187 sigue en Draft y usa `sandbox/chatgpt-admin-save-confirmation-20261209` como base.

Pasaron la regresión Favoritos, los scratch COD y Telegram, las nuevas regresiones de admin, galería y migraciones, y el build privado local. El builder tenía una referencia indefinida a `builtAdmin`; se corrigió y el build terminó con 14 archivos. `admin.html` raíz conserva SHA-256 `620f762bc5c5ae4813cafa7f3d5ad52ed6c867a4567190e44d1b449ad53c081a`. `sandbox/admin.html` no existe; el bundle privado quedó fuera de Git y no se publicó. No hubo escrituras remotas, compras, pagos reales ni mensajes de Telegram.

Capturas conservadas: [escritorio, 1440×1000](/tmp/sirevya-recovery/sirevya-preview-final-20261209-DMTYiB/sirevya-preview-desktop-fullpage-1440x1000-confirmed.png) y [móvil, 390×844](/tmp/sirevya-recovery/sirevya-preview-final-20261209-DMTYiB/sirevya-preview-mobile-fullpage-390x844-confirmed.png).

## Referencias

[1]: https://github.com/Baunsel21/variedades-jm-catalogo/pull/180 "PR #180 — cierre funcional integrador del Issue #179"
[2]: https://supabase.com/dashboard/project/xfrxvpzmderenmudegqt "Proyecto Supabase Sandbox de Sirevya"
[3]: https://github.com/Baunsel21/variedades-jm-catalogo/pull/181 "PR Draft #181 — continuación Sirevya Sandbox"
[4]: https://github.com/Baunsel21/variedades-jm-catalogo/pull/182 "PR Draft #182 — confirmación de guardado del admin privado"
[5]: https://github.com/Baunsel21/variedades-jm-catalogo/pull/187 "PR Draft #187 — continuación funcional apilada sobre #182"


## Ajustes visuales del Preview DEMO — 9 de diciembre de 2026

El commit de código `d72946043a584463503d4625725ace670b181078` mejora solo el Preview offline aislado. La cuadrícula de escritorio ahora mantiene Corsets, Lencería, Bodys y Conjuntos en una fila con alturas iguales. En móvil, las cuatro tarjetas conservan el desplazamiento horizontal y una altura uniforme de 118 px. La flecha decorativa de cada categoría vuelve a mostrarse.

Las tarjetas sintéticas muestran nombre y precio; la categoría y el estado de inventario permanecen como metadatos para que la búsqueda siga funcionando. Se conservan el corazón y «Ver detalle», además del sello DEMO. El acceso de Asesoría se mueve debajo de categorías dentro de la vista DEMO y queda inerte. En móvil ya no cubre tarjetas. El tamaño de nombre y precio aumentó para mejorar la lectura.

Se modificaron `sandbox/storefront-reference-demo.css`, `sandbox/storefront-reference-demo.js` y `tests/storefront_homepage_visual_demo_regression.mjs`. La regresión focalizada, `node --check` para ambos archivos JavaScript y `git diff --check` pasaron. El builder produjo un Preview offline de 36 archivos y preservó el bundle privado preexistente de 14 archivos. `admin.html` raíz conserva el SHA-256 `620f762bc5c5ae4813cafa7f3d5ad52ed6c867a4567190e44d1b449ad53c081a`; `sandbox/admin.html` sigue ausente.

Chromium verificó la tienda a 1440×1000 y 390×844. Las cuatro categorías tienen la misma altura; las tarjetas no muestran texto secundario de inventario; la imagen local del hero cargó; carrito DEMO en cero; menú móvil, favoritos, búsqueda por categoría y filtro de Bodys respondieron. La página no tuvo errores de consola, errores de ejecución, overflow horizontal ni solicitudes externas.

Capturas locales nuevas, conservadas fuera de Git:

- Escritorio, página completa: [storefront-desktop-1440x1000-fullpage.png](/tmp/sirevya-preview-visual-closeout-20261209/storefront-desktop-1440x1000-fullpage.png). Viewport: [storefront-desktop-1440x1000-viewport.png](/tmp/sirevya-preview-visual-closeout-20261209/storefront-desktop-1440x1000-viewport.png).
- Móvil, página completa: [storefront-mobile-390x844-fullpage.png](/tmp/sirevya-preview-visual-closeout-20261209/storefront-mobile-390x844-fullpage.png). Viewport: [storefront-mobile-390x844-viewport.png](/tmp/sirevya-preview-visual-closeout-20261209/storefront-mobile-390x844-viewport.png).
- Métricas de Chromium: [visual-validation.json](/tmp/sirevya-preview-visual-closeout-20261209/visual-validation.json).

El dashboard del admin privado no quedó validado. La carga local no autenticada no terminó con el tráfico externo bloqueado, así que no se declara probado el panel real ni su experiencia autenticada. No se usaron credenciales ni se hicieron lecturas o escrituras remotas. La tienda sigue siendo un build local en `dist/sandbox-preview`; no se desplegó ni publicó. El ajuste visual se publicó en la rama de PR #187 mediante `d729460` y `44d57ea`. La PR sigue abierta como Draft, sin fusionar ni desplegar. El bloque funcional de la sección siguiente forma parte de esta misma continuación sobre la rama existente.


## Sección editorial Favoritos y regresiones de portada — 9 de diciembre de 2026

La portada dinámica de Sandbox ahora acepta `favorites`, una sección que el editor privado y el esquema ya permitían guardar. Solo se muestra si el administrador la activa y selecciona productos del catálogo con stock disponible. Si está inactiva o no tiene productos seleccionados, queda oculta. La lista editorial sigue separada de los favoritos personales del comprador; los SKU Wompi de prueba continúan excluidos. No se añadieron datos de catálogo ni se ejecutaron migraciones.

La regresión dinámica ahora verifica esa activación explícita y el enlace del banner a la sección. También se corrigió el harness de `admin_storefront_homepage_regression.mjs`, que ejecutaba `renderPreview` sin inyectar el comparador de orden definido por el propio editor. La prueba pasó tras añadir ese helper; aún omite el HTML privado del admin porque no está disponible en el checkout.

Se corrigió una expectativa obsoleta en `sandbox_preview_build_regression.mjs`: la tarjeta usa una insignia DEMO accesible y conserva el precio visual limpio, mientras el detalle aclara que sus datos y precio son sintéticos. El diseño no se cambió. El Preview DEMO sigue sin contactos, compras ni conexión a Supabase.

Pruebas focalizadas aprobadas: `storefront_homepage_dynamic_regression.mjs`, `storefront_homepage_runtime_integration_regression.mjs`, `admin_storefront_homepage_regression.mjs`, `storefront_homepage_visual_demo_regression.mjs`, `sandbox_preview_build_regression.mjs`, `storefront_favorites_filter_visibility_regression.mjs` y `catalog_favorites_regression.mjs`. También pasaron `node --check` para los JavaScript modificados y `git diff --check`.

El RPC público actual `get_public_catalog()` no expone `created_at`; por eso no se añadió una ordenación automática de «Novedades» que pudiera inventar antigüedad. La portada dinámica requiere configuración activa y catálogo comercial válido. No se guardó configuración con sesión autenticada ni se probó el dashboard privado. La PR #187 sigue en Draft; este bloque no cambia el estado de la PR, no fusiona y no despliega. `dist/` permanece local y fuera de Git.


## URLs públicas y estado remoto observado — 9 de diciembre de 2026

En navegación de solo lectura, `https://sirevya.com.co/sandbox/` cargó el storefront marcado `sandbox`. Mostró dos filas de prueba: `SBX-WOMPI-001` a COP 2.000 y `SBX-WOMPI-002` a COP 3.000, ambas con controles personales de corazón visibles antes del cambio local. La página referenció imágenes bajo `sirevya-images.variedadesjm99.workers.dev`; no se modificó ni se subió ningún archivo a ese host. El enlace es estable, pero su contenido desplegado no se actualiza desde esta rama Draft.

También se abrió `https://sandbox-preview.sirevya-sandbox-preview.pages.dev/?visual-demo=1`. La navegación terminó en `/sandbox/` y mostró cero productos. No se ejecutó el workflow manual de Cloudflare Pages ni se desplegó una versión nueva.

`supabase/list_projects` identificó `xfrxvpzmderenmudegqt` (`sirevya-wompi-sandbox`) activo y saludable, con PostgreSQL 17. `supabase/list_tables` confirmó dos filas en `public.products` y una fila en `public.store_settings`; no se ejecutó SQL de escritura ni migraciones. El valor predeterminado de `homepage_config` contiene la clave editorial `favorites` inactiva.

## Verificación local de catálogo y Preview — 9 de diciembre de 2026

El storefront modificado se abrió solo en `http://127.0.0.1:4174/sandbox/`. Chromium confirmó que `https://xfrxvpzmderenmudegqt.supabase.co/rest/v1/rpc/get_public_catalog` respondió HTTP 200 y entregó dos filas. Ambas son `SBX-WOMPI-001` y `SBX-WOMPI-002`; el filtro comercial vigente las excluye de forma intencional. `tests/storefront_noncommercial_test_product_filter_regression.mjs` pasó. No se cambió inventario ni se ejecutó una mutación remota. La tienda comercial local muestra cero tarjetas comprables porque el catálogo Sandbox actual solo tiene esos dos SKU de prueba.

El Preview offline se compiló en `/tmp/sirevya-preview-validation-QDMJT0V0/dist/sandbox-preview` y produjo 36 archivos. `tests/sandbox_preview_build_regression.mjs` pasó. Su DOM mostró cuatro tarjetas DEMO y cero controles personales de favoritos. Este artefacto local no reemplaza la página publicada en Cloudflare Pages.

Capturas locales generadas: escritorio 1440×1000 en `/home/ubuntu/screenshots/sirevya_sandbox_preview_local_desktop_1440x1000_20261209.png`; móvil 390×844 en `/home/ubuntu/screenshots/sirevya_sandbox_preview_local_mobile_390x844_20261209.png`. El storefront comercial se capturó por separado, pero el filtro no comercial deja el grid vacío; las capturas están en `/home/ubuntu/screenshots/sirevya_sandbox_commercial_local_desktop_1440x1000_20261209.png` y `/home/ubuntu/screenshots/sirevya_sandbox_commercial_local_mobile_390x844_20261209.png`.

## Cierre local de variantes y galería — 9 de diciembre de 2026

- `tests/private_sandbox_admin_variant_reassignment_mock_regression.mjs` — PASS. Ejecuta las funciones reales del parche privado junto con `collectVariantDraft()`: el alias «Sin color» pasa a `color: ""` con stock 4 y foto intactos en una sola entrada; al reasignar una variante oculta a Rojo/M, el stock pasa de 2+4 a 6 y la foto se conserva una sola vez.
- `tests/private_sandbox_admin_gallery_order_mock_regression.mjs` — PASS. La carga nueva sigue al máximo guardado (4→5,6). Si falla la lectura de `sort_order`, no se suben archivos a R2 ni se insertan referencias.
- `tests/private_sandbox_admin_gallery_delete_mock_regression.mjs` — PASS. Supabase debe confirmar una fila eliminada y la consulta paginada debe confirmar cero referencias antes del DELETE físico. Error, cero filas, referencias existentes o consulta de referencias incierta conservan el archivo. `tests/admin_product_image_removal_regression.mjs` también pasó.
- `node --check` para las tres regresiones nuevas/actualizadas y `git diff --check` — PASS.

El builder privado se ejecutó en el clon aislado `/tmp/sirevya-private-admin-validation-dIeSFq/repo/dist/private-sandbox-admin`, con 14 archivos y SHA-256 del `admin.html` generado `4c620caa7b7e77a359d6acc5a1e05e9614711d15742af4b9d4ad371028b3bd61`. `admin.html` raíz conserva el SHA-256 `620f762bc5c5ae4813cafa7f3d5ad52ed6c867a4567190e44d1b449ad53c081a`; `sandbox/admin.html` sigue ausente; el bundle preexistente de `dist/private-sandbox-admin/admin.html` conserva 640236 bytes. El build aislado no sobrescribió `dist/` del worktree.

La prueba autenticada permanece pendiente. El staging correcto no pudo ocupar `127.0.0.1:4180`, porque el puerto ya estaba servido por otro staging previo ubicado en `/tmp/sirevya-preview-integration-20261208/dist/private-sandbox-admin`; su hash no coincide con el bundle actual. No abrí ni usé esa copia antigua para autenticar, no inicié sesión, y no escribí en Supabase o R2. La persistencia autenticada sigue sin verificarse.

Antes del push, GitHub confirmó PR #187 abierta y Draft. Su cabeza remota `ba18fd7e9ebdb42d743188ea470c7684ef4135e0` coincide con el HEAD local de la rama `sandbox/sirevya-issue179-closeout-20261209`. En esta revisión todavía no se había creado commit ni hecho push.

## Estado posterior al push de la PR #187

- **CORREGIDO:** Se retiraron el corazón, la acción y los filtros personales de Favoritos de las tarjetas Sandbox y Preview. Se conserva la sección editorial «Favoritos» configurable. Se ampliaron los mocks de reasignación de variantes y de orden/eliminación de imágenes.
- **PASS:** Las regresiones nuevas de variantes, orden y eliminación de galería, la regresión estática de eliminación, `node --check`, `git diff --check` y el build privado en staging terminaron correctamente. El catálogo Sandbox local devolvió HTTP 200 y dos SKU Wompi de prueba que el filtro comercial excluye.
- **FAIL:** Ninguna de las regresiones ejecutadas en este bloque falló. No hubo CI de GitHub para este push (`statusCheckRollup: []`, lista de ejecuciones vacía).
- **PENDIENTE:** Falta una sesión autenticada para probar CRUD y persistencia real en Supabase/R2. El staging correcto no pudo usar `127.0.0.1:4180` porque lo ocupa un servidor previo con otra copia; no se usó esa copia. También faltan productos comerciales Sandbox aprobados para validar tarjetas reales y la participación autorizada para pruebas E2E de PSE, pagos de prueba y Telegram.

GitHub confirma PR #187 abierta como Draft, con cabeza `342353aabf9af652450e1bc4a862270075e6f591`. El push fue fast-forward desde `ba18fd7e9ebdb42d743188ea470c7684ef4135e0`. No se fusionó ni desplegó. El workflow de Preview no admite esta rama como disparador de despliegue; su job de deploy exige ejecución manual y una rama distinta. `dist/` y `PR177-private-sandbox-editor-review.md` siguen sin seguimiento y fuera del commit.

## Acceso a Cloudflare para el enlace comercial

La configuración de sesión muestra el conector Cloudflare habilitado con token replacement activo; el estado OAuth del servidor figura como desconocido aunque hay un token almacenado. El primer listado de herramientas falló por EOF de transporte y una búsqueda posterior sí devolvió las herramientas de consulta/ejecución de Cloudflare. Aún no se consultaron cuentas, proyectos ni dominios, y no se modificó ni desplegó ningún recurso.

La especificación API consultada identifica `GET /accounts/{account_id}/pages/projects` para listar Pages, `GET /accounts/{account_id}/pages/projects/{project_name}/deployments` para ver deployments y `POST` en esa ruta para crear uno. Solo se hizo búsqueda de esquema; todavía no se consultó Cloudflare con esas rutas ni se desplegó.

La ruta `GET /accounts` de Cloudflare es de solo lectura y ofrece paginación (`page`, `per_page`, con máximo 50) y filtro opcional por nombre. La consulta que sigue se limitará a identificar el proyecto Pages de Sandbox; no se crearán cuentas ni proyectos.

El esquema de `GET /accounts/{account_id}/pages/projects` permite identificar un proyecto con `name`, `subdomain`, `domains`, `production_branch`, `latest_deployment` y `canonical_deployment`; su listado admite hasta 10 proyectos por página. En la respuesta de revisión se excluirán variables de entorno y credenciales. Aún no se llamó a la API de recursos.

La lectura del inventario de cuentas/proyectos Pages respondió `403 insufficient_scope`: el conector requiere el alcance `page.read`. La llamada fue exclusivamente `GET`; no devolvió cuentas ni cambió recursos. Con el permiso actual no se puede comprobar si existe un Pages comercial distinto del Preview DEMO conocido ni confirmar sus dominios/deployments. No se intentará alterar credenciales ni permisos desde esta sesión.

## Verificación al reanudar — 9 de diciembre de 2026

- **CORREGIDO:** El retorno BFCache de Wompi ya usa la solicitud publicada verificable y no depende de `checkoutCart`, que el cierre limpia. La galería confirma que Supabase restauró la foto principal antes de seguir; COD reconoce los aliases configurados de Cali; el control móvil de pausa del carrusel permanece visible. El código de Telegram y R2 cubre ACK durable, reintento 429 sintético y timeout posterior a PUT.
- **PASS:** `node tests/pse_sandbox_bank_selector_cancel_mock_regression.mjs` y `node tests/storefront_homepage_mobile_pause_control_issue179_regression.mjs` pasaron. `node --check` pasó para los siete módulos/regresiones JavaScript cambiados, y para los dos scripts ejecutables extraídos de `sandbox/index.html`. `git diff --check` pasó. Las regresiones Wompi, galería, R2, Telegram y COD scratch ya constan aprobadas en el bloque previo y no se repitieron.
- **FAIL:** No falló ninguna regresión de aplicación. La llamada directa `node --check sandbox/index.html` no es válida porque Node no acepta `.html`; se sustituyó por extracción y comprobación de los dos bloques JavaScript inline, que pasó. GitHub informa que la PR no tiene checks configurados ni reportados.
- **PENDIENTE:** Cloudflare deniega el inventario Pages con `403 insufficient_scope` (falta `page.read`). No se pudo confirmar un proyecto Pages comercial dedicado ni un nuevo enlace estable. El enlace conocido `https://sirevya.com.co/sandbox/` apunta a contenido anterior; `sandbox-preview.sirevya-sandbox-preview.pages.dev` sigue siendo Preview DEMO y no sustituye la tienda comercial. El catálogo Sandbox solo ofrece los dos SKU de prueba excluidos del storefront.

GitHub confirmó que PR #187 sigue `OPEN` y `Draft`, base `sandbox/chatgpt-admin-save-confirmation-20261209`, cabeza remota/local `db582d93e6d227b2ac69ca276e1895abe7849c89`; no se reportaron checks. En esta verificación los cambios nuevos aún estaban locales, sin stage ni commit. No se desplegó, fusionó, publicó el admin, ejecutó pagos ni modificó datos remotos.

## PR #187 después del push — 9 de diciembre de 2026

El commit `0f2047fe974a2d1fb5f970a036f1cd69cde6bd36` quedó publicado en `sandbox/sirevya-issue179-closeout-20261209`. GitHub confirmó que la PR #187 sigue abierta como Draft, basada en `sandbox/chatgpt-admin-save-confirmation-20261209`, con ese mismo SHA como head. `gh pr checks` no reporta checks configurados para esta rama. El árbol rastreado quedó limpio y alineado con `origin`; `dist/` y `PR177-private-sandbox-editor-review.md` siguen intactos y sin seguimiento. No hubo merge, despliegue ni cambio en Producción.

## Reanudación PSE/Wompi cerca del vencimiento — 9 de diciembre de 2026

- **CORREGIDO:** Se reforzó `tests/pse_sandbox_bank_selector_cancel_mock_regression.mjs` para iniciar con un hold sintético que tiene hasta 60 segundos restantes y verificar el mismo `startedAt`, el mismo vencimiento absoluto de 10 minutos después del retorno PSE y de la reentrada al checkout.
- **PASS:** La prueba PSE/Wompi y `tests/wompi_return_reload_policy_regression.mjs` pasaron. Se confirmó la misma referencia, `requestId`, reserva y vencimiento; cero llamadas de red y cero envíos de formulario. `node --check` del test y `git diff --check` pasaron.
- **FAIL:** La primera versión del límite rechazó el caso exacto de 60 segundos por usar `<`. Se cambió a `<=` y la prueba volvió a pasar. El fallo fue de la aserción temporal del mock, no del checkout.
- **PENDIENTE:** Es evidencia sintética local; no se abrió PSE/Wompi, no se envió pago y no se creó ni extendió una reserva remota. Los dos SKU actuales siguen excluidos del storefront comercial.

## Informe de lo listo y lo pendiente — 9 de diciembre de 2026

### Lo listo

- **CORREGIDO:** La recuperación de Wompi vuelve desde BFCache con la solicitud publicada verificable. El retorno/cancelación PSE conserva referencia, `requestId` y vencimiento absoluto de la reserva; una prueba sintética se ejecuta con hasta 60 segundos restantes para detectar cualquier reinicio del TTL de 10 minutos.
- **PASS:** `node tests/pse_sandbox_bank_selector_cancel_mock_regression.mjs`, `node tests/wompi_return_reload_policy_regression.mjs`, la regresión móvil de pausa, las pruebas mock de galería/R2/Telegram y el scratch COD PostgreSQL 17 están aprobados en esta continuación. `node --check` de los scripts modificados y `git diff --check` también pasaron.
- **PASS:** PR #187 permanece abierta como Draft, con base `sandbox/chatgpt-admin-save-confirmation-20261209` y head `74bdc98d5de97abbe123fa6b283ad42ef8d4d1a2`. No hay checks automáticos reportados. El worktree rastreado está limpio.
- **PASS:** `dist/` y `PR177-private-sandbox-editor-review.md` se conservaron sin seguimiento y fuera de la PR. No hubo merge, deploy, pago real, mensaje real, cambio de secretos ni escritura/migración remota.

### Lo pendiente

- **PENDIENTE:** La tarjeta de autorización Cloudflare sigue en estado `waiting`. La usuaria autorizó solo `page.read`; se cerró el token previo para iniciar esa reautorización y el estado actual muestra que no hay token almacenado. No se consultó ningún proyecto Pages. Completar la tarjeta con solo `page.read` permitiría confirmar dominios y deployments, pero no autorizará despliegues.
- **PENDIENTE:** El enlace conocido `https://sirevya.com.co/sandbox/` aún sirve contenido anterior. `sandbox-preview.sirevya-sandbox-preview.pages.dev` sigue siendo DEMO. Falta confirmar un Pages comercial separado y un enlace estable actualizado.
- **PENDIENTE:** El catálogo Sandbox sigue teniendo solo `SBX-WOMPI-001` y `SBX-WOMPI-002`, ambos SKU de prueba que el storefront comercial excluye. No se inventaron productos ni se creó una compra para forzar tarjetas visibles.
- **PENDIENTE:** No se pudo probar el admin autenticado ni la persistencia real de productos/configuración/galería en Supabase y R2. La búsqueda de secretos guardados indicó que no están disponibles en este entorno; el servidor 4180 sigue siendo una copia antigua distinta del bundle privado actual. Las pruebas existentes del editor son mocks y staging local, no CRUD autenticado.
- **PENDIENTE:** Telegram real y el flujo bancario PSE real siguen sin probarse. Requieren credenciales exclusivas de Sandbox, un destinatario de prueba y productos Sandbox comerciales aprobados. Las pruebas actuales son sintéticas y no enviaron mensajes ni pagos.

### Estado

**CORREGIDO:** el retorno PSE/Wompi conserva el hold original y se reforzó su regresión. **PASS:** pruebas focalizadas, validación de sintaxis y PR actualizada. **FAIL:** no hay fallos de aplicación en las pruebas ejecutadas; la primera aserción de 60 segundos se ajustó de `<` a `<=` y luego pasó. **PENDIENTE:** autorización Cloudflare todavía en espera, productos comerciales reales de Sandbox y sesión autenticada del admin.

## Admin privado y autorización Cloudflare — 9 de diciembre de 2026

- **CORREGIDO:** Se preparó el bundle privado vigente, separado de `admin.html` de Producción, con SHA-256 `4c620caa7b7e77a359d6acc5a1e05e9614711d15742af4b9d4ad371028b3bd61`. Se sirvió solo por loopback en el puerto temporal 4181; su `robots.txt` contiene `Disallow: /`.
- **PASS:** `GET /admin.html` respondió HTTP 200 en localhost. Se detuvo el servidor tras la prueba y el puerto 4181 quedó libre. No se publicó el admin ni se hicieron llamadas de escritura.
- **FAIL:** El navegador Sandbox mostró “This page is currently unavailable” al abrir la URL reenviada. No llegó al formulario de login y no se pudo iniciar takeover ni probar autenticación. No se usó el servidor antiguo de 4180.
- **PENDIENTE:** La búsqueda de secretos guardados no está disponible en este entorno. Después de iniciar la reautorización Cloudflare, `auth.status` figura `unknown` y no hay token almacenado; no se consultaron Pages. La tarjeta debe completarse con solo `page.read` para volver a listar proyectos.

El admin autenticado y la persistencia real en Supabase/R2 siguen pendientes de una sesión válida y de un origen local que el navegador pueda alcanzar. La tienda comercial sigue sin productos elegibles. No se cambió Producción, R2, Supabase, DNS, pagos ni Telegram.

## Estado al recibir el prompt de publicación — 9 de diciembre de 2026

GitHub confirmó PR #187 abierta como Draft, base `sandbox/chatgpt-admin-save-confirmation-20261209`, head `b3c06cbd380ac6a6640845c47dc2d577150cab83`; la rama local coincide con `origin`. El descubrimiento de herramientas del servidor Supabase MCP agotó su tiempo de espera antes de listar herramientas; no se ejecutó ninguna lectura SQL ni escritura remota. El siguiente intento de Supabase se hará después del intervalo indicado por el servicio.

## Evidencia GitHub de PR #172 y rama paralela — 9 de diciembre de 2026

La consulta de GitHub muestra PR #172 abierta como Draft, con base `main` y head `assist/wompi-sandbox-webhook-durable-ack-20261208` en `4de9a36d7eec39a4cf5d427cf483290f804022b4`. Los archivos del PR son el workflow `deploy-wompi-webhook-sandbox.yml` (+6 líneas), `sandbox-regressions.yml` (+8), el webhook `index.ts` (+45/−6) y una regresión de ACK durable nueva (+49). El remoto confirma la rama paralela solicitada `assist/wompi-sandbox-durable-ack-fix-20261209` en `c72a34fb1a2c77c5e8a1e6364770a6e16515a2fd`; `main` está en `972dabaeebeb817129dcf147e707144271154ebf`. La comparación de contenido y el estado del webhook desplegado siguen pendientes [6] [7].

[6]: https://github.com/Baunsel21/variedades-jm-catalogo/pull/172 "PR #172 — durable acknowledgement for Sandbox webhook"
[7]: https://github.com/Baunsel21/variedades-jm-catalogo/tree/assist/wompi-sandbox-durable-ack-fix-20261209 "Rama paralela de corrección del webhook Sandbox"

La comparación de objetos Git ya está disponible en local. Entre PR #172 y la rama paralela difieren solo `supabase/functions/wompi-webhook-sandbox/index.ts` (18 inserciones y 25 eliminaciones) y su regresión (33 inserciones y 31 eliminaciones); el workflow de deploy no difiere. Frente a HEAD de PR #187 (`b3c06cbd380ac6a6640845c47dc2d577150cab83`), la rama paralela cambia el workflow (6 líneas), el webhook (85 líneas en el diff) y la regresión (97 líneas en el diff). Se preservó el worktree; solo se descargaron objetos Git y se generaron diffs en `/tmp/sirevya-webhook-compare-ybRBEd` [6] [7].

## Conclusión de revisión de la rama paralela

PR #172 declara en su descripción que su fuente coincide con el webhook Sandbox desplegado v19 al abrirse el PR; no acredita v20 [6]. La rama paralela `c72a34f` reduce la cobertura del ACK durable: deja sin comprobar el resultado de cierre en las ramas de intento anterior y aprobación tardía, elimina cierres requeridos en rutas idempotentes y de estados terminales, y quita del test las aserciones de las rutas de ACK no final. También elimina del workflow la regresión runtime firmada. El único cambio potencialmente correctivo es el escape de backticks en una aserción regex, pero no compensa la pérdida de garantías; no se integrará la rama completa [7].

El segundo intento de listar herramientas Supabase MCP también agotó el tiempo de espera; el servidor indicó volver a intentar tras dos minutos. No se ejecutaron consultas a Producción ni se consultó la versión remota v20. Por tanto, la comparación con el webhook realmente desplegado v20 queda bloqueada por acceso; PR #172 aporta evidencia histórica v19, no una verificación actual [6].

## Alcance de PR #187 frente a main y acceso Cloudflare

La comparación de GitHub muestra que PR #187 (`b3c06cb`) difiere de `main` (`972daba`) en 28 rutas de frontend dentro de `index.html` y `sandbox/`, con 8.283 inserciones y 137 eliminaciones. El conjunto contiene componentes explícitos de Preview/DEMO y varios paneles privados Sandbox. No es seguro desplegar la rama completa al dominio comercial: requiere separar una integración de producción acotada y probarla contra el storefront real [8] [9].

La consulta `auth.status` de Cloudflare agotó el tiempo de espera; el estado actual del token y el alcance efectivo no pudieron confirmarse. No se listaron proyectos Pages ni se inició un despliegue. La autorización anterior de la usuaria cubre `page.read` únicamente; el permiso de publicación aún debe confirmarse antes de cualquier escritura [10].

[8]: https://github.com/Baunsel21/variedades-jm-catalogo/tree/b3c06cbd380ac6a6640845c47dc2d577150cab83 "Head de PR #187"
[9]: https://github.com/Baunsel21/variedades-jm-catalogo/commit/972dabaeebeb817129dcf147e707144271154ebf "Main consultado para la comparación"
[10]: https://developers.cloudflare.com/pages/ "Cloudflare Pages"

## Regresión local del ACK durable en PR #187

`node tests/wompi_sandbox_webhook_inbox_durable_ack_regression.mjs` y `node tests/wompi_sandbox_webhook_runtime_regression.mjs` pasaron en Node 22.23.4. La regresión de runtime simula las solicitudes a Wompi/Supabase, verifica reintentos tras fallos de ACK en aprobación, estados terminales, `APPROVED_LATE` e intentos antiguos, y confirma que inventario/cupones no se duplican. No se hizo ninguna solicitud de red real. `git diff --check` pasó. Estas pruebas validan el código actual de PR #187, no prueban la función desplegada en Supabase.

## Dependencias de PR y mecanismo de publicación

La lista de GitHub muestra que PR #180, #181 y #182 forman una pila de Sandbox, y que #183 y #184 también son Drafts apiladas sobre ramas de normalización/admin. PR #172 es la propuesta de webhook Sandbox con destino `main`; las PRs visuales #177, #178 y #159–#171 apuntan a ramas Sandbox/Preview o de integración, no constituyen una publicación comercial aprobada [11].

El árbol de `main` contiene workflows separados para el webhook Wompi de Producción y para funciones Sandbox, pero no contiene un workflow de despliegue de Cloudflare Pages. La rama actual agrega workflows de Preview y regresiones y modifica `seo-pages.yml`; no existe en Git la ruta de publicación Pages identificada aún. Esto deja el mecanismo oficial de deploy pendiente de confirmar con acceso Pages y evita disparar workflows de funciones de pago [9].

[11]: https://github.com/Baunsel21/variedades-jm-catalogo/pulls "Pull requests abiertas de Sirevya"

## Estado público de la tienda y de Sandbox

El HTML extraído de `https://sirevya.com.co/` muestra la tienda raíz oficial con carrito y formularios de checkout, pagos en línea vía Wompi, contraentrega, contacto y políticas. El catálogo aparece como «Cargando catálogo…» en la extracción, por lo que no se toma como evidencia de productos cargados [12].

`https://sirevya.com.co/sandbox/` expone otro texto de checkout que menciona PSE/Nequi y la sección personal «Favoritos» con contador; la extracción también muestra catálogo en carga, sin tarjetas de producto. Esta ruta aún no refleja los cambios locales de PR #187 y no sustituye la tienda oficial [13]. El dominio raíz es la URL oficial estable observada; Pages todavía no confirmó el mecanismo para actualizarla.

[12]: https://sirevya.com.co/ "Tienda oficial Sirevya"
[13]: https://sirevya.com.co/sandbox/ "Ruta Sandbox pública de Sirevya"

El tercer descubrimiento de herramientas Supabase sí respondió: hay herramientas para enumerar proyectos, ejecutar SQL y leer el código fuente de Edge Functions. Se retomará el procedimiento desde `list_projects`, que debe preceder a cualquier SQL. La función `get_edge_function` permitirá verificar la fuente Sandbox desplegada si el proyecto y la herramienta entregan esa versión. Aún no se ejecutó ninguna consulta a la base de datos.

## Proyectos Supabase identificados — 9 de diciembre de 2026

`list_projects` respondió correctamente y mostró dos proyectos activos saludables. `xfrxvpzmderenmudegqt` está identificado explícitamente como `sirevya-wompi-sandbox`. El otro, `hnlbbtnfmbnbkcgegufa`, tiene un nombre genérico y todavía no se confirmó como Producción de Sirevya. No consultaré pedidos hasta identificar sin ambigüedad el proyecto de Producción. La lectura de la función Sandbox podrá continuar con el proyecto ya identificado [14] [15].

[14]: https://supabase.com/dashboard/project/xfrxvpzmderenmudegqt "Proyecto Supabase Sandbox de Sirevya"
[15]: https://supabase.com/dashboard/project/hnlbbtnfmbnbkcgegufa "Proyecto Supabase de Producción de Sirevya"

## Webhook Sandbox desplegado v20

La herramienta Supabase leyó `wompi-webhook-sandbox` del proyecto Sandbox. Reporta estado `ACTIVE`, versión `20` y SHA-256 `0d3d25f99de37b60cf78184e3c80207d00f8cffda6fcdda1e36974778718d37a`. Se obtuvo el contenido fuente, no se cambió ni desplegó la función. Se comparará byte por byte con PR #172, la rama paralela y PR #187 antes de concluir qué código puede integrarse [14].

La fuente descargada de la versión desplegada v20 tiene SHA-256 calculado `0ca88bde999c96ad9e005920d0bbff020600bebdf98e79002bb295d666743453`, idéntico al archivo local de PR #187. La metadata de Supabase también incluye el valor `ezbr_sha256=0d3d25f99de37b60cf78184e3c80207d00f8cffda6fcdda1e36974778718d37a`; se conserva separado porque el nombre de campo no declara que sea el hash del archivo fuente. La versión remota no se modificó [14].

Hashes de `index.ts`: PR #172 `b0f9126c2dfb55b81c1c62e243c8356e69bac0ad3e8a1e4ce530a892cd602cef`; rama paralela `a4633c57dce4642012109563661d578be3f8792d4440863219b46fa5d46ab73b`; v20 y PR #187 `0ca88bde999c96ad9e005920d0bbff020600bebdf98e79002bb295d666743453`. Entre PR #172 y v20 difieren 92 líneas del webhook, 100 del test y 6 del workflow; entre la rama paralela y v20 difieren 85 líneas del webhook, 97 del test y 6 del workflow. Los tres diffs de comparación quedaron en `/tmp/sirevya-wompi-deployed-v20-7Iv8zZ/` para análisis focalizado [6] [7] [14].


## Tienda raíz, pedidos Wompi y Telegram — 9 de diciembre de 2026

### CORREGIDO: tarjetas comerciales sin favoritos personales

`index.html` ya no presenta el botón de corazón ni el filtro personal «Favoritos». Se retiraron también su estado JavaScript, el listener de almacenamiento y las lecturas/escrituras de `sirevya_catalog_favorites_v1`. La tienda no borra el almacenamiento del navegador, por lo que cualquier valor antiguo queda intacto. Se conservaron búsqueda, categorías, filtros, orden por precio, disponibilidad, precios, variantes y las tarjetas de combos.

La sección editorial `favorites` permanece como opción separada. `sandbox/storefront-homepage.js` solo la muestra cuando está activa y `storefront-homepage-admin.js` conserva su configuración. No se modificó `admin.html` ni `sandbox/admin.html`.

**PASS:** `catalog_favorites_regression.mjs`, `catalog_price_filter_regression.mjs`, `storefront_ruby_theme_regression.mjs`, `storefront_catalog_card_minimal_content_regression.mjs`, `storefront_browser_storage_environment_isolation_regression.mjs`, `storefront_favorites_filter_visibility_regression.mjs`, `storefront_homepage_dynamic_regression.mjs` y `storefront_homepage_runtime_integration_regression.mjs` pasaron. También pasaron seis comprobaciones `node --check` y `git diff --check`. La primera ejecución del test nuevo encontró un anclaje de texto equivocado dentro de la prueba; se corrigió y la suite completa volvió a pasar. **FAIL actual:** ninguno en las suites ejecutadas.

### Comparación final del webhook Sandbox

El archivo local de PR #187 y el código descargado de `wompi-webhook-sandbox` versión 20 tienen el mismo SHA-256: `0ca88bde999c96ad9e005920d0bbff020600bebdf98e79002bb295d666743453`. PR #172 tiene hash distinto y su descripción lo identifica como fuente v19, no como la versión v20 actual [6] [14].

La comparación directa de la rama paralela con PR #172 confirma que el workflow de despliegue no cambia. El webhook omite la comprobación del resultado del cierre durable para un intento antiguo y elimina la comprobación de cierre en la ruta idempotente de aprobación duplicada. Su regresión también quita aserciones sobre el resultado de la lectura del inbox, el fallback de fila procesada y las rutas de cierre. Aunque el cuerpo final aún responde 502 si falla el ACK, no compensa las garantías que se pierden en esas rutas. No se copió la rama paralela ni se desplegó la función [6] [7].

### Clasificación de pedidos Wompi de Producción

El proyecto `hnlbbtnfmbnbkcgegufa` queda identificado como Producción por el workflow que fija ese ID para desplegar `wompi-webhook` y por el inventario de funciones de Producción; Sandbox es `xfrxvpzmderenmudegqt` [14] [15] [16]. Las consultas Supabase fueron de solo lectura, incluyeron `LIMIT` explícito y devolvieron agregados sin valores de cliente ni payloads.

Al 9 de diciembre de 2026, `public.orders` contiene **123** pedidos con `payment_method=wompi` y `payment_status=PENDING`. Los 123 siguen con `order_status=NUEVO`, no tienen `transaction_id` y no tienen marcadas las banderas de conciliación Wompi o cupón. El más antiguo se creó el 20 de septiembre de 2026 y el más reciente el 18 de noviembre de 2026. No hay referencias duplicadas entre ese conjunto.

De esos pedidos, **119** tienen más de 30 días y no conservan un intento Wompi asociado ni un checkout lock. Los otros **4** tienen entre 8 y 30 días; su intento más reciente figura `INITIATED` en ambiente `prod` y tampoco tiene `transaction_id`. Los cuatro locks ya vencieron: tres conservan estado `active` con expiración pasada y uno figura `expired`.

La base no permite confirmar si Wompi llegó a crear o aprobar una transacción para esas órdenes, porque ninguna tiene un ID de transacción enlazado. No se consultó la API de Wompi ni se aprobó, eliminó o modificó ningún pedido. Las 123 quedan clasificadas como **pendientes sin transacción enlazada y sin verificación externa**, no como pagos confirmados.

### Eventos Telegram históricos

La consulta agregada de Producción confirma **dos** eventos `reservation.created` de `inventory_reservations` en estado `dead`, ambos con `last_error_code=reservation_unlinked`, creados el 15 de noviembre de 2026 entre 04:32 y 04:54 UTC. La configuración de Producción tiene `enabled=true` y `dispatcher_ready=true`, sin lease activo. En Sandbox no hay eventos `dead` y el dispatcher está deshabilitado y no preparado.

No se leyó el payload ni se expusieron IDs o datos de clientes. Los eventos no se reencolaron: con el dispatcher de Producción habilitado, un reintento podría enviar mensajes reales. La corrección segura y el envío de prueba quedan **PENDIENTES** hasta disponer de un destino controlado y una ruta que no despache notificaciones a clientes.

### Publicación y trabajo restante

La autorización Cloudflare sigue sin token. Se inició la tarjeta para recuperar `page.read`, que está esperando; no se listaron proyectos Pages ni se hizo un despliegue. El permiso de lectura no autoriza publicar. La URL oficial registrada sigue siendo `https://sirevya.com.co/`; la ruta pública `/sandbox/` y el Pages Preview conocido aún no reflejan este cambio. Se requiere recuperar el acceso `page.read` para identificar el proyecto y dominio Pages, y un permiso de escritura/despliegue de Pages antes de publicar los avances.

PR #187 y la rama existente siguen sin fusionar. Este bloque no modificó Producción, datos, pagos, credenciales, R2, DNS ni funciones remotas. `dist/` y `PR177-private-sandbox-editor-review.md` se conservaron sin seguimiento.

[16]: https://github.com/Baunsel21/variedades-jm-catalogo/blob/972dabaeebeb817129dcf147e707144271154ebf/.github/workflows/deploy-wompi-webhook-production.yml "Workflow de despliegue del webhook de Producción"


## Cierre de la continuación actual — 9 de diciembre de 2026

- **CORREGIDO:** La tienda comercial raíz deja de mostrar corazones, acciones y filtros personales de Favoritos. Se conserva la sección editorial «Favoritos» configurable. El commit `28f3e1e3fdf7bf48705a5d90261fc1e970824f27` se envió como fast-forward a la rama existente de PR #187.
- **PASS:** Las ocho regresiones focalizadas de catálogo, filtros, tarjetas, almacenamiento y portada dinámica pasaron; también seis `node --check` y `git diff --check`. La API fresca de GitHub confirma PR #187 abierta como Draft, base `sandbox/chatgpt-admin-save-confirmation-20261209`, head `28f3e1e3fdf7bf48705a5d90261fc1e970824f27`, sin merge y con estado de merge limpio.
- **PASS / Telegram:** La migración original terminaliza intencionalmente un `reservation.created` sin pedido enlazado cuando las reservas correspondientes se liberaron o vencieron y ya no queda una línea activa. `tests/telegram_outbox_local_regression.sql` codifica ese caso con filas sintéticas. Los dos eventos de Producción `dead` con `reservation_unlinked` concuerdan con esa salvaguarda; no se reencolaron porque podrían originar avisos obsoletos. No se leyó su payload ni se envió ningún mensaje.
- **PASS / Wompi Producción:** La clasificación de los 123 pedidos queda sin cambios y fue solo de lectura: permanecen `PENDING`/`NUEVO`, sin `transaction_id`; no se aprobaron ni modificaron.
- **PENDIENTE:** Cloudflare `page.read` sigue esperando en la tarjeta OAuth; `auth.status` indica `waiting` y no hay token guardado. No se listaron proyectos Pages ni se publicó. La tienda oficial continúa accesible en `https://sirevya.com.co/`, pero no se comprobó un enlace Pages comercial nuevo ni se actualizó el contenido publicado.
- **PENDIENTE:** El admin autenticado y la persistencia real de cambios en Supabase/R2, la carga Android física, el flujo bancario PSE y el despacho Telegram a un destino de prueba requieren sesión, dispositivo o destinatario aislado. No se realizaron pagos ni mensajes reales.

La PR no se fusionó y no hubo despliegues ni cambios en Producción. `dist/` y `PR177-private-sandbox-editor-review.md` permanecen intactos, sin seguimiento y fuera del commit.


## Cierre de regresiones y preview — 9 de diciembre de 2026

### Cambios confirmados

- **IMPLEMENTADO:** La rama conserva la integración selectiva de la portada oficial de PR #192, el tema Ruby/Blush y el manifest. El endurecimiento de guardado se limita al bundle privado de Sandbox; `admin.html` raíz de Producción sigue protegido.
- **CORREGIDO:** `scripts/private_sandbox_admin_variant_patch.mjs` ya no elimina y reinserta la clave canónica de color vacío al recolectar variantes. La cancelación de una asignación conflictiva conserva el orden anterior de `variantMemory`, además del stock y las fotos.
- **CORREGIDO:** `tests/catalog_favorites_regression.mjs` busca el final de `render()` en la siguiente declaración real, `catalogProductSortPrice()`. El marcador previo de almacenamiento había quedado antes del renderer. Se mantuvieron todas las aserciones de tarjetas, precio, disponibilidad, variantes y Favoritos editorial.
- **PASS:** `admin.html` raíz mantiene SHA-256 `620f762bc5c5ae4813cafa7f3d5ad52ed6c867a4567190e44d1b449ad53c081a`. El bundle privado aislado produjo 14 archivos y su `admin.html` generado tiene SHA-256 `62310ca6ae6a7e52ce3f4e96539b61bdebeead3482bf2bd4766a79fb8a271651`.

### Pruebas y CI

- **PASS:** El bundle privado pasó `private_sandbox_admin_integration_regression.mjs`, `private_sandbox_admin_save_confirmation_behavior_regression.mjs`, `variant_hex_persistence_regression.mjs`, `private_sandbox_admin_variant_safety_regression.mjs`, `private_sandbox_admin_variant_reassignment_mock_regression.mjs`, `private_sandbox_variant_photo_verification_mock_regression.mjs`, las regresiones mock de orden y borrado de galería, `admin_product_image_removal_regression.mjs` y `sandbox_migration_isolation_regression.mjs`.
- **PASS:** El build comercial aislado produjo 23 archivos. Pasaron `sandbox_commerce_integration_regression.mjs`, `catalog_favorites_regression.mjs`, `storefront_favorites_filter_visibility_regression.mjs`, `storefront_homepage_dynamic_regression.mjs`, `storefront_homepage_runtime_integration_regression.mjs`, `storefront_back_to_top_regression.mjs` y `storefront_noncommercial_test_product_filter_regression.mjs`.
- **PASS:** El Preview offline produjo 36 archivos y pasó `sandbox_preview_build_regression.mjs`.
- **PASS:** CI final de GitHub, run [48235535056](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48235535056), terminó con `regressions`, `wompi-scratch` y `telegram-scratch` en verde.
- **CORREGIDO:** El run anterior `48234780165` detectó el cambio de orden en variantes. Después de corregirlo, el run `48235200353` señaló el marcador obsoleto del test de Favoritos; se corrigió el límite de extracción y el run final pasó.
- **FAIL:** Ninguna prueba falla en la cabeza actual `621a3c53cba2fd672c1d09add7c2bd0ff3e06990`.

### PR y preview navegable

- **PASS:** [PR #187](https://github.com/Baunsel21/variedades-jm-catalogo/pull/187) sigue abierta como Draft, basada en `sandbox/chatgpt-admin-save-confirmation-20261209`, con HEAD `621a3c53cba2fd672c1d09add7c2bd0ff3e06990` y `mergeStateStatus: CLEAN`. No se fusionó ni desplegó.
- **PASS:** El preview temporal [Sirevya Sandbox en el puerto 4181](https://4181-ij84orp74mv6432u9rco4-6435058c.us5.manus.computer/) respondió HTTP 200, con el título de Sirevya y marcador de entorno Sandbox. Se sirve desde el bundle comercial local; no es una publicación estable.
- **PENDIENTE:** La tienda muestra cero productos porque el catálogo Sandbox sigue limitado a `SBX-WOMPI-001` y `SBX-WOMPI-002`, SKU Wompi de prueba que se excluyen del catálogo comercial. No se inventaron artículos ni precios.

Captura de escritorio del preview temporal: [1440×1000](/home/ubuntu/screenshots/4181-ij84orp74mv6432_2026-12-09_05-07-30_5395.webp). Captura móvil local del storefront comercial: [390×844](/home/ubuntu/screenshots/sirevya_sandbox_commercial_local_mobile_390x844_20261209.png). La vista DEMO offline móvil está separada: [390×844](/home/ubuntu/screenshots/sirevya_sandbox_preview_local_mobile_390x844_20261209.png).

### Pendientes y bloqueos

- **BLOQUEADO:** Cloudflare todavía no entrega el permiso autorizado `page.read`; no se pueden enumerar Pages ni confirmar un dominio estable. `https://sirevya.com.co/sandbox/` sigue mostrando una versión anterior. No se solicitó permiso de escritura ni se desplegó.
- **BLOQUEADO:** Falta una sesión autenticada de Sandbox para probar CRUD y confirmar persistencia real de productos, variantes, configuración y galería en Supabase/R2. La evidencia actual del editor es de build y mocks.
- **BLOQUEADO:** Hace falta contenido comercial Sandbox aprobado para mostrar tarjetas comprables y validar el catálogo con productos reales.
- **PENDIENTE:** PSE bancario, Telegram a un destinatario controlado y prueba física Android/R2 siguen requiriendo participación, credenciales exclusivas de Sandbox o dispositivo. No se inició checkout, no se autorizó pago y no se envió ningún mensaje.
- **BLOQUEADO:** Se mantienen nueve archivos SQL históricos faltantes; no se reconstruyeron ni se aplicaron migraciones remotas.
- **PASS:** No se tocó Producción, secretos, RLS/permisos, DNS, pagos, los 123 pedidos Wompi ni los eventos Telegram `dead`. `dist/` y `PR177-private-sandbox-editor-review.md` siguen locales, sin seguimiento y fuera de los commits.

## Portada oficial en el preview comercial — 9 de diciembre de 2026

### Cambios y estado visual

- **CORREGIDO:** `scripts/build_sandbox_commerce.mjs` incorpora los archivos de la portada oficial al bundle comercial. El helper nuevo `storefront-commercial-catalog.js` aplica el filtro comercial de los SKU Wompi de prueba y deriva las categorías desde productos elegibles. El helper queda fuera del build offline DEMO.
- **CORREGIDO:** `sandbox/storefront-homepage.js` ya no presenta categorías sin productos comerciales válidos. `sirevya-official-homepage.js` oculta portada y categorías oficiales cuando el catálogo elegible está vacío, y coordina su visibilidad con la portada editorial configurable para evitar duplicados.
- **PENDIENTE:** Sandbox sigue sin productos comerciales aprobados. Solo constan `SBX-WOMPI-001` y `SBX-WOMPI-002`, excluidos por el filtro. Por eso el hero y las categorías oficiales permanecen ocultos; no se inventaron artículos, imágenes comerciales ni precios.

### Pruebas y preview

- **PASS:** `tests/sandbox_commerce_integration_regression.mjs`, `tests/storefront_homepage_dynamic_regression.mjs`, `tests/storefront_homepage_runtime_integration_regression.mjs`, `tests/storefront_noncommercial_test_product_filter_regression.mjs`, `tests/sandbox_preview_build_regression.mjs` y `tests/official_sirevya_finish_regression.mjs` pasaron. También pasaron `node --check` y `git diff --check`.
- **PASS:** El builder comercial aislado generó 26 archivos; el Preview offline conservó sus 36. Chromium comprobó los puntos de montaje y que hero/categorías se mantienen ocultos sin productos elegibles. Las consultas externas se bloquearon deliberadamente durante esa prueba; el mensaje de conexión resultante no evalúa el storefront con Supabase conectado.
- **PASS:** El preview temporal [puerto 4182](https://4182-ij84orp74mv6432u9rco4-6435058c.us5.manus.computer/) respondió HTTP 200. No es un enlace estable ni un despliegue. El servicio previo del puerto 4181 no se reemplazó.
- **FAIL:** Ninguna prueba local ni check de CI de esta corrección falló.

Capturas diagnósticas con consultas externas bloqueadas: [escritorio, 1440×1000](/home/ubuntu/screenshots/sirevya_commercial_4182_desktop_1440x1000_20261209.png) y [móvil, 390×844](/home/ubuntu/screenshots/sirevya_commercial_4182_mobile_390x844_20261209.png).

### Rama, PR y publicación

- **PASS:** El commit `66e41c740ea867e2795deb8f6f6e8a9cdbff8115` se envió como fast-forward a la rama existente `sandbox/sirevya-issue179-closeout-20261209`. Incluye solo cinco rutas de código y pruebas; no incluye `dist/`, el informe acumulado ni `PR177-private-sandbox-editor-review.md`.
- **PASS:** Los tres checks de [PR #187](https://github.com/Baunsel21/variedades-jm-catalogo/pull/187) pasaron: regresiones generales, Telegram scratch y Wompi scratch. La PR sigue `OPEN`, `Draft`, basada en `sandbox/chatgpt-admin-save-confirmation-20261209`, con head `66e41c740ea867e2795deb8f6f6e8a9cdbff8115` y estado `CLEAN`.
- **PASS:** PR #192 permanece integrada en `main`. No se fusionó #187, no se desplegó ni se publicó al dominio comercial. `dist/` y el archivo privado sin seguimiento se conservaron intactos.

### Pendientes y bloqueos

- **PENDIENTE:** Para mostrar hero, categorías y tarjetas comerciales se necesitan productos Sandbox aprobados con ID, nombre e imagen. No se consultó ni escribió Supabase durante esta validación.
- **PENDIENTE:** La sesión autenticada para probar CRUD y persistencia real en Supabase/R2, PSE bancario, Telegram a un destinatario aislado y prueba física Android/R2 siguen sin estar disponibles.
- **BLOQUEADO:** No se confirmó permiso de escritura de Cloudflare Pages. La autorización previa fue solo `page.read`; por tanto no se desplegó esta rama ni se actualizó el sitio publicado.
- **BLOQUEADO:** Siguen faltando los nueve SQL históricos originales. No se reconstruyeron ni se aplicaron migraciones remotas.
- **PASS:** No se habilitaron pagos reales, no se cambiaron secretos, pedidos, inventario, RLS, DNS ni datos de Producción. No se enviaron mensajes Telegram ni se reencolaron eventos `dead`.

## Preview visual DEMO y coordinación paralela — 9 de diciembre de 2026

### Preview DEMO separado del catálogo comercial

El build offline de 36 archivos se sirve ahora como preview temporal en [4184 — vista visual DEMO](https://4184-ij84orp74mv6432u9rco4-6435058c.us5.manus.computer/). El artefacto usa exclusivamente la fixture sintética marcada `DEMO`; no contiene productos de Producción, no consulta Supabase y no habilita carrito, compra, contacto ni persistencia. La respuesta externa fue HTTP 200 y los hashes de `index.html`, `catalog-health-preview.js` y la imagen del hero coincidieron con el bundle local validado.

**PASS:** Playwright validó 360×800, 390×844, 412×915, 1366×768, 1440×1000 y 1920×1080. En cada tamaño montó cuatro productos DEMO y cuatro categorías, cargó el hero local de 800 píxeles y no tuvo overflow, solicitudes externas, respuestas HTTP de error, errores de consola ni excepciones de página. No aparecieron controles personales de Favoritos. Las capturas nuevas son [escritorio 1440×1000](/home/ubuntu/screenshots/sirevya_demo_4184_desktop_1440x1000_20261209.png) y [móvil 390×844](/home/ubuntu/screenshots/sirevya_demo_4184_mobile_390x844_20261209.png).

**FAIL de la primera comprobación, corregido en el harness:** el primer selector contó imágenes ocultas sin `src` y una imagen diferida como rotas. La comprobación correcta limitó el conteo a imágenes visibles, con URL y carga completada; volvió a pasar en los seis tamaños. No se cambió código de la tienda. El puerto 4183 estaba ocupado por otro proceso y servía contenido distinto; se dejó intacto y no se comparte su URL.

El preview comercial independiente sigue en [4182](https://4182-ij84orp74mv6432u9rco4-6435058c.us5.manus.computer/). Ahí la portada y las categorías comerciales se ocultan porque los únicos dos productos Sandbox son los SKU de prueba Wompi excluidos. El comentario reciente de PR #187 informa que la definición de `get_public_catalog()` devuelve filas en ambos proyectos, pero esta continuación no ejecutó la RPC: no se asumió que una lectura de producción estuviera libre de efectos laterales.

### Dependencias PR #191, #193 y #194

- **PASS / #193:** PR [#193](https://github.com/Baunsel21/variedades-jm-catalogo/pull/193) sigue abierta, con head `29c185947cc1d259d94c1de9b3bbe7df7a64f826` y `mergeStateStatus: CLEAN`. Su generador de landings SEO y su regresión pasaron el workflow `Build product SEO pages` (run `48238994592`); el deploy se omitió por ser una PR. Su registro independiente está en esa rama. No se copió ni se fusionó.
- **PASS / #194:** PR [#194](https://github.com/Baunsel21/variedades-jm-catalogo/pull/194) sigue abierta, con head `4a214353ec9c2eb678b4dfab199d610f5f72d7cb` y `mergeStateStatus: CLEAN`. El cambio de caché PWA v1→v2 y su regresión pasaron CI; deployment quedó omitido. El registro confirma que el worker sigue network-first para HTML y no intercepta checkout. No se copiaron archivos ni se fusionó.
- **FAIL inicial / #191, bloque paralelo:** PR [#191](https://github.com/Baunsel21/variedades-jm-catalogo/pull/191) estaba Draft, con head `32e52b2b743ef6c51b952d9e05d4b9b1d1f4bce4` y `mergeStateStatus: UNSTABLE`. El run [48218702467](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48218702467) falló en `tests/pwa_shell_regression.mjs:137`: la aserción esperaba literalmente `if (reloadingForWorkerUpdate) return`, pero el código ya usaba `if (reloadingForWorkerUpdate || pendingWorkerUpdateReload) return`. La corrección y el resultado final están documentados en la sección siguiente.

**PENDIENTE:** PR #193 y #194 deben coordinarse como integraciones separadas. No se fusionaron y sus despliegues continúan omitidos. La rama #187 conserva el commit `66e41c740ea867e2795deb8f6f6e8a9cdbff8115`; sus tres checks siguen en PASS. El informe permanece local y fuera del commit; no se modificó `dist/`, no se tocaron otras ramas ni se desplegó.


## Seguimiento de PR #191 y previews aislados — 9 de diciembre de 2026

### Regresión PWA de PR #191

- **CORREGIDO:** La aserción de `tests/pwa_shell_regression.mjs` ahora acepta la guarda actual `if (reloadingForWorkerUpdate || pendingWorkerUpdateReload) return`. No se cambió la lógica PWA de `index.html`.
- **CORREGIDO:** El test intentaba leer `pendingWorkerUpdateReload` fuera del bloque donde se declara. La prueba ahora instrumenta la llamada de recarga en su VM y verifica que la marca pendiente se limpia antes de recargar y que la guarda ya está activa.
- **PASS:** `node tests/pwa_shell_regression.mjs`, `node tests/catalog_lazy_image_observer_lifecycle_regression.mjs`, `node --check tests/pwa_shell_regression.mjs`, `git diff --check` y `git show --check`.
- **PASS:** El commit `119973a773b6b7e395f5b6d861cb6b6d143eb624` contiene solo `tests/pwa_shell_regression.mjs`. Se envió fast-forward a la rama existente `sandbox/chatgpt-pwa-update-refresh-20261209` después de confirmar que el head remoto seguía en el parent probado.
- **PASS:** [PR #191](https://github.com/Baunsel21/variedades-jm-catalogo/pull/191) continúa abierta como Draft, con head `119973a773b6b7e395f5b6d861cb6b6d143eb624` y `mergeStateStatus: CLEAN`. CI terminó con cinco checks aprobados, uno omitido (deploy SEO de PR) y cero fallidos o pendientes. No se fusionó ni se desplegó.

### Otras PR y previews

- **PASS:** [PR #187](https://github.com/Baunsel21/variedades-jm-catalogo/pull/187) sigue abierta como Draft y `CLEAN`, en `66e41c740ea867e2795deb8f6f6e8a9cdbff8115`. Sus tres checks aprobados y el contenido de la rama no cambiaron.
- **PASS:** PR #193 sigue abierta e independiente, `CLEAN`, con head `c7a45ce46f5c5747c118fe88f4128771a9dcb703`. PR #194 también sigue abierta e independiente, `CLEAN`, con head `db4fd32198bc725313469cf35ea3264ec3b0abe1`. Ninguna se modificó.
- **PASS:** Los previews temporales comerciales 4182 y DEMO 4184 respondieron HTTP 200 en la comprobación más reciente. Se mantienen separados y no son publicaciones estables.
- **PENDIENTE:** El preview comercial no muestra productos porque solo existen los dos SKU de prueba Wompi excluidos. La vista DEMO usa únicamente su fixture sintética.

### Bloqueos sin cambios

- **BLOQUEADO:** No hay sesión autenticada de Sandbox ni contenido comercial aprobado para validar CRUD, persistencia real o tarjetas de compra.
- **BLOQUEADO:** La autorización de Cloudflare sigue limitada a `page.read`; no se publicó nada. PSE bancario, Telegram controlado y prueba en Android/R2 siguen requiriendo acceso o dispositivos autorizados.
- **BLOQUEADO:** Siguen faltando los nueve SQL históricos originales. No se reconstruyeron ni ejecutaron migraciones remotas.
- **PASS:** No se tocó Producción, secretos, pagos reales, pedidos, inventario, RLS, DNS ni eventos Telegram `dead`. `dist/` y `PR177-private-sandbox-editor-review.md` permanecen intactos y fuera de seguimiento.


## Requisitos recientes de Issue #179 y PR #180 — 9 de diciembre de 2026

El [Issue #179](https://github.com/Baunsel21/variedades-jm-catalogo/issues/179) se actualizó a las 01:24 UTC. El propietario pidió continuar con implementación verificable y no cerrar el trabajo como E2E cuando solo hay mocks o capturas.

En el comentario del Issue sobre Wompi, se informó que hay solicitudes históricas `started` y `manual_recovery_required` sin intento ni publicación asociados. Son evidencia de auditoría, no pagos pendientes. No se deben reintentar ni borrar; la prueba solicitada debe impedir otro checkout. El mismo comentario informa que los intentos existentes están en `environment=test`.

El comentario de COD/envíos informa que Sandbox tenía `allowed_cities=['*']`, tarifa nacional de 15.000 COP y envío gratis desde 130.000 COP. El dueño pidió verificar la representación de “Todas las ciudades”, la selección exacta `['Cali']`, las ciudades bloqueadas, `__other__` y la concordancia de checkout con la validación del servidor. No autorizó cambiar la configuración ni fijar el requisito histórico de COD solo Cali.

El inventario de cupones, combos y promociones reportó cero fixtures disponibles. El dueño pidió pruebas scratch que cubran límites, fechas, concurrencia, combos por producto/categoría, promociones programadas, popup y frecuencia `once_per_session`, sin dejar fixtures visibles en el catálogo comercial.

En [PR #180, revisión independiente de Edge Functions](https://github.com/Baunsel21/variedades-jm-catalogo/pull/180#issuecomment-7536767202), el propietario reportó paridad desplegado–repositorio de cuatro Edge Functions y controles de secreto/firma. En [el comentario operativo de scheduler](https://github.com/Baunsel21/variedades-jm-catalogo/pull/180#issuecomment-7536930341), informó 1.440 ejecuciones exitosas por job en 24 horas; el reconciliador no encontró candidatos y Telegram estaba desactivado con outbox vacío. No constituye prueba de checkout PSE ni envío Telegram real.

El [hallazgo de guardado del admin privado](https://github.com/Baunsel21/variedades-jm-catalogo/pull/180#issuecomment-7537050824) señala que PostgREST puede devolver cero filas sin error. La rama base #182 ya aplica `.select('id').maybeSingle()` a la edición de producto y a las dos escrituras de variantes. En esta continuación se amplió la regresión para exigir que un resultado no confirmado conserve ID, datos del formulario y modo edición.


## Continuación de cierre: pruebas y bloqueos — 9 de diciembre de 2026

### CORREGIDO

La tienda Sandbox muestra juntos la tarifa nacional vigente y el umbral de envío gratis en la política, el ticker y el progreso del carrito. Se mantiene la excepción gratuita de Cali cuando no hay regla local activa. No se cambió la configuración ni el requisito de COD.

Wompi Sandbox conserva en el ledger solicitudes históricas `started` sin intento/publicación y rechaza su replay. La solicitud `manual_recovery_required` sin intento sigue bloqueada. Se agregaron una migración exclusiva de Sandbox y una regresión SQL; ambas se ejecutaron únicamente dentro de PostgreSQL temporal local. No se aplicaron migraciones remotas.

El guardado del admin privado solo limpia el formulario tras confirmar una fila. Si PostgREST devuelve cero filas, error RLS o una respuesta ambigua después de una escritura potencialmente aplicada, el editor conserva datos e ID de edición y no muestra éxito. La prueba cubre esos tres casos con respuestas simuladas.

### PASS

Pasaron las regresiones Node de COD/envíos, promociones y fixtures, confirmación de guardado del admin, seguridad de variantes, cotización Wompi Sandbox, cancelación por origen y los tests sintético, worker y configuración de Telegram. Los tests de Wompi/Telegram interceptan `fetch`; no contactan proveedores ni envían mensajes.

Pasaron en bases temporales locales `run_cod_city_normalization_postgres17_scratch.sh`, `run_checkout_coupons_cedula_local.sh` (incluye concurrencia global y por cliente), `run_promotion_calendar_local.sh`, `run_storefront_city_shipping_local.sh` y `run_wompi_sandbox_reservation_600s_scratch.sh`. Los runners confirmaron su limpieza; el runner Wompi informa explícitamente que no conecta a Supabase ni a Wompi.

`git diff --check` pasó. Las rutas de Producción `supabase/functions/wompi-create-checkout/index.ts`, `supabase/migrations/` y pruebas de Producción quedaron limpias contra HEAD.

### FAIL

Ninguna de las regresiones ejecutadas falló. Estos resultados no validan sesión autenticada, datos comerciales reales ni servicios externos.

### PENDIENTE

No se probó persistencia CRUD del admin contra Sandbox porque no hay sesión autenticada disponible. Tampoco se hicieron pagos Wompi/PSE de prueba, entrega real de Telegram, carga real en R2 ni prueba desde dispositivo Android. Requieren credenciales, destino autorizado o dispositivo de prueba; no se usaron secretos ni datos remotos.

Las nueve migraciones históricas faltantes siguen bloqueando la reconciliación completa del historial. No se reconstruyeron por nombre. No se ejecutó DDL remoto ni se modificaron COD, inventario, pedidos, permisos o secretos.

### Riesgo de cancelación Wompi

La cancelación de un UUID inexistente en Sandbox crea una tombstone y una fila de auditoría. Esa escritura también protege la carrera legítima donde la cancelación llega antes del inicio del checkout. Se conservó este comportamiento porque no hay una mitigación segura sin validar autorización previa o contar con rate limiting confiable. El código equivalente de Producción permanece intacto y no se modificó.


## Resultado final de esta continuación — 9 de diciembre de 2026

### CORREGIDO

Se corrigió el copy de tarifa nacional y envío gratis de Sandbox sin cambiar valores ni reglas. Se añadió el bloqueo de replay de solicitudes históricas Wompi sin intento/publicación y la prueba de estado manual de recuperación. Se endureció la prueba del admin privado para respuestas no confirmadas; el formulario mantiene la edición y no anuncia éxito. Se agregaron pruebas locales para COD/envíos, combos, promociones, popup y límites concurrentes.

### PASS

Pasaron nueve regresiones Node: COD/envíos, descuentos/promociones, confirmación admin, variantes, Wompi quote, cancelación Wompi por origen, dispatcher Telegram sintético, worker Telegram y configuración Telegram. También pasó `wompi_return_reload_policy_regression.mjs` después de actualizar la aserción del mensaje.

Pasaron cinco runners PostgreSQL temporales: normalización COD, cupones/concurrencia, calendario promocional, reglas de envío y lifecycle/reservas Wompi. La regresión de aislamiento de migraciones también pasó localmente. `git diff --check`, `git show --check` y la comprobación de rutas de Producción quedaron en PASS. No hubo conexiones a Supabase/Wompi en los tests locales ni envío Telegram.

El workflow [48249219740](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48249219740) terminó con sus tres checks en verde: `regressions`, `wompi-scratch` y `telegram-scratch`. Los runs anteriores `48248816263` y `48248996217` detectaron, respectivamente, una aserción de texto Wompi obsoleta y la ausencia de la nueva migración en el manifiesto pendiente. Se corrigieron en `a84977f` y `4b68a11`; el run final aprobó ambas pruebas.

### Archivos modificados en esta continuación

`sandbox/index.html`; `supabase/functions/wompi-create-checkout-sandbox/index.ts`; `supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261209070001_sandbox_wompi_historical_checkout_request_start_guard.sql`; `tests/cod_city_normalization_scratch_regression.sql`; `tests/coupons_concurrency_local_regression.sh`; `tests/coupons_regression.sql`; `tests/fixtures/issue179_coupon_concurrency_local_setup.sql`; `tests/fixtures/sandbox_pending_migrations.manifest`; `tests/issue179_discounts_local_fixtures_regression.mjs`; `tests/issue179_sandbox_cod_shipping_regression.mjs`; `tests/private_sandbox_admin_save_confirmation_behavior_regression.mjs`; `tests/promotion_priority_regression.sql`; `tests/run_checkout_coupons_cedula_local.sh`; `tests/run_wompi_sandbox_reservation_600s_scratch.sh`; `tests/storefront_city_shipping_local_regression.sql`; `tests/wompi_historical_checkout_request_lifecycle_regression.sql`; `tests/wompi_return_reload_policy_regression.mjs`; `tests/wompi_sandbox_checkout_quote_integration_regression.mjs`.

A la cabeza actual, el manifiesto Sandbox contiene nueve migraciones pendientes: dos históricas preexistentes y siete locales nuevas, incluida `20261209070001_sandbox_wompi_historical_checkout_request_start_guard.sql`. La nueva versión figura como pendiente y no se aplicó remotamente. Los nueve SQL históricos ausentes continúan sin reconstruirse.

### FAIL

No quedan fallos en las pruebas locales ni en el CI del head actual. La advertencia de GitHub Actions sobre acciones que aún apuntan a Node.js 20 no impidió los checks; el runner las ejecutó con Node.js 24.

### PENDIENTE

Falta una sesión autenticada de Sandbox para verificar CRUD y persistencia real del admin en Supabase. También faltan credenciales/destino de prueba para PSE y Telegram, un dispositivo Android autorizado y acceso R2 para validar cargas reales. El catálogo comercial Sandbox sigue sin productos aprobados; no se inventaron SKU ni precios. La reconciliación completa de migraciones requiere recuperar los nueve SQL originales ausentes.

Se mantiene sin cambio el riesgo de tombstones al cancelar UUID Wompi inexistentes: protege cancel-before-start, y no hay mitigación segura sin autorización previa o rate limiting confiable. El código de Producción equivalente sigue intacto.

### PR y alcance de publicación

[PR #187](https://github.com/Baunsel21/variedades-jm-catalogo/pull/187) sigue abierta como Draft, basada en `sandbox/chatgpt-admin-save-confirmation-20261209`, con head `4b68a111d9cf16399044afde67e2d63b608c495e`, `mergeStateStatus: CLEAN` y tres checks aprobados. Los commits de esta continuación son `62e5e98`, `a84977f` y `4b68a11`, enviados como fast-forward a la misma rama existente.

No se fusionó ni desplegó. La migración no se aplicó a distancia. `admin.html` de Producción y los paths de Producción se mantienen limpios contra HEAD. `dist/` y `PR177-private-sandbox-editor-review.md` se conservaron intactos y fuera de los commits; el informe permanece local.


## Revisión exacta de PR y portabilidad selectiva — 9 de diciembre de 2026

Revisión de solo lectura de [#180](https://github.com/Baunsel21/variedades-jm-catalogo/pull/180), [#181](https://github.com/Baunsel21/variedades-jm-catalogo/pull/181), [#182](https://github.com/Baunsel21/variedades-jm-catalogo/pull/182), [#187](https://github.com/Baunsel21/variedades-jm-catalogo/pull/187), [#191](https://github.com/Baunsel21/variedades-jm-catalogo/pull/191), [#193](https://github.com/Baunsel21/variedades-jm-catalogo/pull/193) y [#194](https://github.com/Baunsel21/variedades-jm-catalogo/pull/194), completada a las 11:40 UTC. No se fusionó ni desplegó ninguna PR.

### Estado y ascendencia

- **#180:** OPEN, Draft, CLEAN; head `4734e58391e1443375e7f3fada22a89e53c1a8bd`, base `sandbox/sirevya-phase-close-20261208` (`ab18b5c`). Los tres checks reportados terminaron SUCCESS.
- **#181:** OPEN, Draft, CLEAN; head `bfc00f79759b451830f41f4e99dcb47533e8994b`, base #180. El rollup de checks está vacío; CLEAN no acredita CI.
- **#182:** OPEN, Draft, CLEAN; head `732289970042f44c061d09df27b0e9642bc636d8`, base #181. El rollup de checks está vacío; falta la validación autenticada administrativa indicada por la PR.
- **#187:** OPEN, Draft, CLEAN; head `4b68a111d9cf16399044afde67e2d63b608c495e`, base igual al head actual de #182; tiene 27 commits sobre esa base y tres checks SUCCESS (`regressions`, `wompi-scratch`, `telegram-scratch`). La ascendencia verificada es #180 → #181 → #182 → #187. Los cuatro commits supuestamente ausentes no requieren recuperación separada.
- **#191:** OPEN, Draft, CLEAN; head `119973a773b6b7e395f5b6d861cb6b6d143eb624`, base `main` (`f04231c`). Build, regresiones comerciales, regresiones, Wompi scratch y Telegram scratch SUCCESS; deploy SEO SKIPPED.
- **#193:** OPEN, no-Draft, CLEAN; head `d9b696a23efe60948b5cbbf33b6fddc7eb03f466`, base `main` (`809c60f`). Build SUCCESS en run `48246670382`; deploy SKIPPED.
- **#194:** OPEN, no-Draft, CLEAN; head `282f21579f97b70d8b74b96b19d14d485596511a`, base `main` (`809c60f`). Build SUCCESS en run `48247012842`; deploy SKIPPED.

Los tres archivos que el prompt pedía recuperar —`scripts/private_sandbox_admin_save_confirmation_patch.mjs`, `scripts/build_private_sandbox_admin.mjs` y `tests/private_sandbox_admin_variant_safety_regression.mjs`— existen en #187. El test de seguridad conserva el mismo blob que #182; los otros dos archivos evolucionaron en #187 y contienen verificaciones adicionales. No se deben sustituir por copias de #180/#182 ni volver a cherry-pickear #181/#182.

### Integración sin merge

Se portaron en el worktree de #187, por hunks probados contra las bases exactas, el guard de `controllerchange` y el ciclo de observadores de imágenes de #191, `offline.html`/`sw.js` y la regresión PWA de #194, y `scripts/generate_product_seo.mjs` con `tests/seo_prerender_regression.mjs` de #193. No se copiaron sus ramas completas ni registros de estado duplicados.

La identidad PWA queda alineada con `#7b1730`; el acento antiguo `#e7193f` se retira de `offline.html`. El worker usa `sirevya-shell-v2`, elimina la caché v1, conserva HTML network-first y no intercepta checkout, POST ni rutas externas. La recarga por cambio de worker omite la primera asignación y se aplaza durante checkout, confirmación de pedido o pestaña oculta. #193 genera rutas canónicas de categorías y JSON-LD; usa `get_public_catalog_readonly` y falla de forma cerrada si esa RPC no existe.

### Pruebas de navegador y bloqueo de catálogo

Playwright ejecutó la vista DEMO aislada en 360×800, 375×812, 390×844, 412×915, 430×932, 1280×800, 1440×900 y 1920×1080. PASS: no hubo desbordamiento horizontal del documento, errores HTTP, errores de consola ni llamadas externas. En los cinco tamaños móviles el carrusel desplazable permitió mostrar y activar «Conjuntos»; el primer detector que marcó esa tarjeta fuera del viewport fue una falsa alarma, no un defecto.

Se revisó el preview comercial `4182` en móvil y escritorio con escrituras y destinos externos bloqueados. Nueve RPC públicas verificadas localmente como funciones `STABLE`/solo lectura respondieron; ninguna mutación fue permitida. Se bloqueó `get_public_catalog` y su derivada `get_public_product_commercial_attributes`: la migración local `supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261120045201_restore_get_public_catalog_20261119190000.sql` ejecuta `PERFORM public.cleanup_inventory_reservations()` en el getter público. Así que esta página no es estrictamente `page.read` sin revisar y separar primero ese efecto. El preview no expuso SKU sintéticos ni tarjetas falsas y mantuvo el ancho del viewport, pero el catálogo queda sin verificar y muestra su estado de error cuando se bloquea esa RPC.

Capturas nuevas: [DEMO móvil 360×800](/home/ubuntu/screenshots/sirevya_demo_current_360x800_20261209.png), [DEMO escritorio 1440×900](/home/ubuntu/screenshots/sirevya_demo_current_1440x900_20261209.png), [comercial móvil 360×800](/home/ubuntu/screenshots/sirevya_commercial_safe_read_360x800_20261209.png) y [comercial escritorio 1440×900](/home/ubuntu/screenshots/sirevya_commercial_safe_read_1440x900_20261209.png). Las dos capturas comerciales documentan el preview con catálogo deliberadamente bloqueado, no son una validación de productos cargados.

### Resultado de pruebas parciales de la integración

PASS: `tests/catalog_lazy_image_observer_lifecycle_regression.mjs`, `tests/pwa_shell_cache_regression.mjs`, `tests/seo_prerender_regression.mjs` y `git diff --check`. FAIL temporal: `tests/pwa_shell_regression.mjs` conserva expectativas de main sobre el tema `#e7193f` y caché v1; se actualizarán a #187/#194 (`#7b1730` y v2) antes de la siguiente ejecución. Los parches aún no se han comprometido ni enviado. `dist/` y `PR177-private-sandbox-editor-review.md` permanecen intactos y fuera de seguimiento.


## Validación local de la integración seleccionada — 9 de diciembre de 2026

**IMPLEMENTADA Y PROBADA:** El shell PWA usa el color rubí `#7b1730`, la caché `sirevya-shell-v2` y elimina v1. La regresión verifica navegación network-first, fallback offline y exclusión de checkout, POST y destinos externos. La página offline permite reintentar y no presenta datos comerciales guardados como vigentes.

**IMPLEMENTADA Y PROBADA:** El cambio de controller no recarga la primera toma de control ni interrumpe checkout, confirmación de pedido o una pestaña oculta. Se recarga una vez en un punto seguro. El observador de imágenes diferidas se libera al sustituir tarjetas y al terminar la carga.

**PARCIAL:** El generador crea landings de categorías con enlaces, canonical, metadatos, JSON-LD y sitemap. Las pruebas locales cubren categorías inválidas, límites, navegación HTTP local y cierre seguro ante RPC 404. La ejecución con catálogo real está bloqueada: el árbol no contiene `get_public_catalog_readonly`; no se sustituye por `get_public_catalog`, cuya definición conocida limpia reservas.

**PASS:** `node tests/pwa_shell_regression.mjs`, `node tests/pwa_shell_cache_regression.mjs`, `node tests/catalog_lazy_image_observer_lifecycle_regression.mjs`, `node tests/seo_prerender_regression.mjs`, `node --check` de los cinco módulos JavaScript afectados, `git diff --check` y parseo del workflow YAML. El fallo temporal sobre tema y caché se corrigió alineando el test con `#7b1730` y v2.

**PENDIENTE:** CI remoto para el nuevo commit aún no empezó. La consulta previa confirmó #187 OPEN, Draft, CLEAN, con tres checks aprobados en `4b68a111d9cf16399044afde67e2d63b608c495e`. El commit se limitará a código, pruebas, workflow e informe. `dist/` y `PR177-private-sandbox-editor-review.md` quedan fuera del stage.


## CI y estado final de PR #187 — 9 de diciembre de 2026

**PASS:** El push de fast-forward publicó el commit `bb5c40a04d071fea4cacd91a0380f230675b6007` únicamente en `sandbox/sirevya-issue179-closeout-20261209`. El workflow [48295855260](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48295855260) terminó SUCCESS: `regressions` (37 s), `telegram-scratch` (22 s) y `wompi-scratch` (31 s). Hubo cero fallos, cancelaciones, omisiones o jobs pendientes.

**PASS:** La verificación posterior confirma PR [#187](https://github.com/Baunsel21/variedades-jm-catalogo/pull/187) OPEN, Draft y CLEAN. El head remoto coincide con `bb5c40a04d071fea4cacd91a0380f230675b6007`; `gh pr checks` presenta los tres checks aprobados.

No se hizo merge, deploy ni cambio en Producción. `dist/` y `PR177-private-sandbox-editor-review.md` continúan intactos y fuera del commit. El worktree está sincronizado con origin salvo esos dos archivos sin seguimiento.


## Seguimiento de la sincronización final — 9 de diciembre de 2026

**PASS:** La actualización documental quedó en el commit `568f69e0dc575a82ff158506bfa28ca3f20db883`. El run [48296207349](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48296207349), ejecutado sobre ese head, terminó SUCCESS en `regressions` (25 s), `telegram-scratch` (22 s) y `wompi-scratch` (28 s).

La comprobación posterior confirmó que #187 sigue OPEN, Draft y CLEAN, con los tres checks exitosos. El árbol está sincronizado con origin; `dist/` y `PR177-private-sandbox-editor-review.md` siguen sin seguimiento y no se añadieron al repositorio.


## Comparación actual de PR #182 con la rama de #187 — 9 de diciembre de 2026

La revisión actual de GitHub confirma que #182 continúa OPEN y Draft, con head `732289970042f44c061d09df27b0e9642bc636d8`. Sus cuatro commits son `cf88da8d743308306b598c7f14bc841b7c20f06a`, `4715d272c2e33a6f3e0afbd9e74950af70b693d2`, `b7e6e0452b9ecaeeae1c84f24a7fade15cfe0e54` y `732289970042f44c061d09df27b0e9642bc636d8`.

La rama vigente de #187, `sandbox/sirevya-issue179-closeout-20261209`, ya desciende del head actual de #182: los cuatro SHA son ancestros del tip `73b73f21064a2825acb845edbd19dae71700c6b0`; el merge-base es exactamente `732289970042f44c061d09df27b0e9642bc636d8`; `git rev-list --left-right --count #187...#182` devuelve `30 0`. Por eso no hay cuatro commits faltantes que cherry-pickear: hacerlo duplicaría código y reescribiría trabajo ya integrado. No se alteró el historial.

En esta comprobación #187 sigue OPEN, Draft y CLEAN. El run `48296441094` sobre el head vigente terminó con `regressions`, `wompi-scratch` y `telegram-scratch` en SUCCESS.


## Contrato GET del catálogo comercial Sandbox — 9 de diciembre de 2026

### Corrección de la revisión anterior

La sección de la revisión previa que atribuía al catálogo actual la llamada a `cleanup_inventory_reservations()` estaba incompleta. El manifiesto local de historial remoto marca aplicada `20261127133033_separate_inventory_cleanup_maintenance_sandbox.sql`. Una consulta SQL de solo lectura a `xfrxvpzmderenmudegqt` confirmó que el cuerpo instalado de `get_public_catalog()` contiene lecturas `SELECT` y no conserva la llamada al cleanup ni sentencias DML. `get_public_product_commercial_attributes()` está `STABLE` y delega a ese getter. El getter base aún aparece como `VOLATILE`, aunque su cuerpo actual no escribe.

La consulta sólo leyó `pg_proc` y `pg_get_functiondef`; no invocó RPC, no consultó ni alteró filas comerciales y no cambió Producción. La advertencia previa sobre una mutación efectiva del getter queda supersedida. Sigue pendiente habilitar una ruta PostgREST GET explícita y verificable.

### Cambio implementado

**IMPLEMENTADA Y PROBADA:** se creó la migración Sandbox `20261209073800_sandbox_catalog_readonly_get_contract.sql`. Antes de cambiar la volatilidad, rechaza el despliegue si encuentra cleanup, DML, SQL dinámico, `CALL` o `PERFORM` en el getter instalado. Marca el getter verificado como `STABLE` y crea `get_public_catalog_readonly()` con la misma forma de diez columnas. Su `search_path` es fijo; sólo `anon` y `authenticated` reciben `EXECUTE`, no `PUBLIC` ni `service_role`.

**IMPLEMENTADA Y PROBADA:** `sandbox/index.html` llama la nueva RPC y los atributos comerciales en modo GET para carga inicial y refresco de inventario. La paginación PostgREST permanece activa; las demás RPC conservan su transporte actual. No se modificó `index.html`, `supabase/migrations/` ni otro path de Producción.

La migración se añadió al manifiesto de pendientes Sandbox, a la prueba de aislamiento y al job scratch de CI. No se aplicó en Supabase. El storefront publicado tampoco se actualizó.

### Verificación local

**PASS:** `node tests/catalog_readonly_rpc_transport_regression.mjs` confirma que se envía `get:true`, que se recorren páginas de 1.000 filas y que el transporte previo de otras RPC no cambia.

**PASS:** `node tests/sandbox_migration_isolation_regression.mjs` confirma que la migración está en Sandbox y ausente del directorio estándar de Producción.

**PASS:** `tests/run_sandbox_catalog_readonly_rpc_scratch.sh` en PostgreSQL local 17 aplica la migración dos veces, compara filas de base y wrapper, comprueba `STABLE`, ACL y ausencia de `EXECUTE` pública, y rechaza una función con cleanup sin dejar DDL parcial. También pasaron `bash -n` y la lectura YAML del workflow con PyYAML.

### PENDIENTE

La migración sigue pendiente en el manifiesto y en el repositorio. Como no se autorizó aplicar migraciones remotas ni desplegar, la nueva RPC todavía no existe en el servicio Sandbox activo; el cambio del storefront sólo estará operativo después de aprobar e instalar ese SQL junto con el código. No se llamó el getter remoto ni se verificaron productos comerciales en vivo. El catálogo aprobado, las pruebas autenticadas del editor y la persistencia real siguen pendientes de los accesos descritos en las secciones anteriores.


## Prerender SEO GET y CI de la RPC Sandbox — 9 de diciembre de 2026

**PASS:** El workflow [48304515724](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48304515724), ejecutado sobre `a8b48c2ef0b38210ac6ba203ee66b61a4a4a1f78`, terminó SUCCESS en `regressions`, `telegram-scratch` y `wompi-scratch`. La nueva prueba del catálogo pasó en el job principal y en PostgreSQL 17 scratch.

**IMPLEMENTADA Y PROBADA:** `scripts/generate_product_seo.mjs` consulta su RPC explícitamente read-only con HTTP GET y sin cuerpo. El comentario anterior que atribuía cleanup al getter Sandbox fue corregido; el generador no hace fallback al RPC legado. `tests/seo_prerender_regression.mjs` ahora verifica el método GET, ausencia de body, paginación y error cerrado cuando falta la RPC.

**PASS:** `node --check scripts/generate_product_seo.mjs`, `node --check tests/seo_prerender_regression.mjs`, `node tests/seo_prerender_regression.mjs` y `git diff --check`. Las respuestas usadas por esta prueba son fixtures y un servidor HTTP local; no se leyó un catálogo remoto.

**PENDIENTE:** el generador por defecto toma URL y clave pública de `index.html` raíz. No se ejecutó contra Producción ni se cambió su esquema remoto. Su ejecución en vivo requiere que el proyecto configurado ya ofrezca `get_public_catalog_readonly` como función compatible con GET; el nuevo contrato de este PR sólo existe como migración Sandbox pendiente.


## CI final de la RPC de lectura — 9 de diciembre de 2026

**PASS:** El workflow [48305372924](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48305372924), ejecutado sobre `fb44b09531d6ce83c2fe4e605b72da6cbd24156d`, terminó SUCCESS. `regressions`, `telegram-scratch` y `wompi-scratch` terminaron SUCCESS; no hubo fallos ni jobs pendientes.

**PASS:** La consulta posterior confirmó que #187 continúa OPEN, Draft y CLEAN, con head remoto `fb44b09531d6ce83c2fe4e605b72da6cbd24156`. No se fusionó, desplegó, aplicó migración ni modificó Producción.


## Restablecimiento global de filtros y resumen de imágenes — 9 de diciembre de 2026

**IMPLEMENTADA Y PROBADA:** el botón «Limpiar filtros» del storefront Sandbox ahora borra también el rango COP de la integración montada, sincroniza los campos visibles y deja que el flujo haga un solo render. La regresión ejecuta el manejador real con productos sintéticos y confirma que vuelve a aparecer el producto de menor precio.

**IMPLEMENTADA Y PROBADA:** el panel privado separa los productos cuya foto principal está rota de las URLs únicas que sí cargan o no pueden verificarse. Varios productos que comparten una URL rota ya no producen un total negativo ni ocultan URLs sanas.

**PASS:** `node tests/catalog_price_filter_integration_regression.mjs`, `node tests/catalog_price_filter_module_regression.mjs`, `node tests/catalog_price_filter_regression.mjs`, `node tests/private_sandbox_admin_image_health_status_regression.mjs`, `node tests/admin_catalog_health_module_regression.mjs` y `node tests/admin_catalog_health_integration_regression.mjs`. También pasaron `node --check` en los archivos nuevos/modificados, parsing YAML del workflow y `git diff --check`.

**PASS CI:** El workflow [48307124198](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48307124198), ejecutado sobre `014f590650d6aa2c626ee9b070701b03836c9e58`, terminó SUCCESS en `regressions`, `telegram-scratch` y `wompi-scratch`. #187 sigue OPEN, Draft y CLEAN con ese head. No se llamó a Supabase/R2, no se alteró `admin.html`, `dist/` ni el archivo de revisión sin seguimiento, y no se hizo despliegue o escritura remota.


## Verificación final sobre el head de documentación — 9 de diciembre de 2026

**PASS:** El workflow manual [48307460766](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48307460766) terminó SUCCESS sobre `c1f95c3551baecd1b52d0fe54cc95a04a75df116`. Pasaron `regressions`, `telegram-scratch` y `wompi-scratch`.

**PASS:** La consulta final de GitHub confirmó que PR #187 sigue OPEN, Draft y CLEAN, con ese mismo head y tres checks exitosos. El commit `c1f95c3` sólo actualiza este informe respecto al SHA de código ya probado `014f590`; no cambia la aplicación.


## Guardia de guardado, portada responsive y caché PWA — 9 de diciembre de 2026

### Cambios implementados

- **IMPLEMENTADA Y PROBADA:** El bundle privado de Sandbox serializa `guardarProducto()`. Un segundo envío mientras hay otro guardado en curso se rechaza antes de insertar. Un `finally` libera el bloqueo después de éxito, error o retorno temprano. El parche solo se aplica en `scripts/build_private_sandbox_admin.mjs`; `admin.html` raíz sigue sin la guardia y mantiene su hash esperado.
- **IMPLEMENTADA Y PROBADA:** La vista previa de banners de imagen crea un `<picture>` con `<source media="(max-width: 780px)">` cuando existe una URL móvil segura. El `<img>` conserva la imagen de escritorio como fallback; si no hay imagen móvil, el preview sigue usando la URL desktop.
- **CORREGIDO:** Se retiró `aria-live="polite"` de la tarjeta completa del preview local de portada. El render dinámico reemplaza varias categorías y secciones por cada evento `input`; la tarjeta ya no vuelve a anunciar el bloque entero en cada pulsación.
- **IMPLEMENTADA Y PROBADA:** `sw.js` busca los recursos del shell y `/offline.html` solo dentro de `sirevya-shell-v2`. La regresión incluye una respuesta vieja con la misma URL en una caché ajena y confirma que nunca se consulta la búsqueda global.

### Pruebas locales

- **PASS:** `node tests/private_sandbox_admin_save_confirmation_behavior_regression.mjs` prueba una inserción concurrente suspendida, rechaza el segundo envío, confirma una sola inserción y permite un nuevo guardado después de éxito. También verifica que un error libere el guard y permita reintentar.
- **PASS:** `node tests/private_sandbox_admin_integration_regression.mjs` se ejecutó en un clon temporal. El builder incluyó la guardia en el bundle privado, validó el HTML generado y dejó intacto el `dist/` del checkout. No se editó `admin.html` ni se creó `sandbox/admin.html`.
- **PASS:** `node tests/admin_storefront_homepage_regression.mjs` verificó el `srcset` móvil, el breakpoint y el fallback desktop. `node tests/homepage_controls_preview_regression.mjs` confirmó que el prototipo ya no marca toda la tarjeta como live region.
- **PASS:** `node tests/pwa_shell_cache_regression.mjs` y `node tests/pwa_shell_regression.mjs` verificaron lectura desde la caché activa, fallback offline, navegación network-first y exclusión de checkout y métodos no GET.
- **PASS:** `node --check` pasó para los módulos y pruebas JavaScript modificados. `git diff --check` pasó. PyYAML analizó los 18 workflows.
- **FAIL inicial corregido:** El primer pase de `pwa_shell_regression.mjs` encontró que su mock solo implementaba `caches.match`, no el método `Cache.match` usado por el worker endurecido. Se actualizó el mock y la suite pasó; el código del worker no necesitó otro cambio.

### PR #187 y commits

Los commits incrementales `1520a2d` (admin privado), `142674a` (preview y accesibilidad) y `01df141` (PWA) se enviaron como fast-forward a `sandbox/sirevya-issue179-closeout-20261209`. GitHub confirmó el head exacto `01df1417567d758429ec674e96ac9e8ceaff4362`.

El workflow [48312405675](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48312405675) terminó SUCCESS sobre ese SHA. `regressions`, `wompi-scratch` y `telegram-scratch` pasaron; el primero incluyó regresiones del editor de portada y build/aislamiento del admin privado. GitHub emitió una advertencia no bloqueante por acciones que aún declaran Node.js 20; el runner usó Node.js 24.

La consulta posterior confirmó PR [#187](https://github.com/Baunsel21/variedades-jm-catalogo/pull/187) OPEN, Draft y CLEAN, con los tres checks en verde. No se fusionó, desplegó ni modificó Producción. `dist/` y `PR177-private-sandbox-editor-review.md` se conservaron intactos y fuera del commit.

### Pendientes

La persistencia CRUD autenticada de Sandbox, las cargas R2 desde Android, PSE bancario y Telegram real siguen bloqueadas por sesión, dispositivo o destino de prueba. Estas correcciones son validaciones locales y de CI; no se hicieron escrituras en Supabase/R2, pagos ni envíos externos.


## Límites de stock y botones del carrito Sandbox — 9 de diciembre de 2026

**IMPLEMENTADA:** Se corrigió el caso preexistente en que aumentar un producto restaurado con `max=0` podía dejar su cantidad en cero y borrar la línea. El aumento se bloquea antes de invalidar la referencia Wompi, la cotización de cupón o guardar el carrito. El decremento sigue permitiendo retirar el artículo agotado. El storefront raíz no fue modificado.

**IMPLEMENTADA:** `changeCart()` ahora trata un incremento al máximo positivo como no-op, sin invalidar referencias ni reescribir un carrito sin cambios. `addToCart()` también detiene un incremento en el límite, evita render/escritura y no emite un segundo mensaje de éxito. Las cantidades restauradas mayores que el stock se conservan hasta que el cliente las ajuste. `renderCart()` deshabilita el botón `+` cuando `max=0`, cuando el stock no es válido o cuando se llegó al tope; `−` permanece disponible.

**PASS local:** `node tests/cart_restore_reconciliation_regression.mjs`, `node --check tests/cart_restore_reconciliation_regression.mjs`, `git diff --check` y parseo PyYAML de los dos workflows modificados. La regresión invoca las funciones reales extraídas del HTML mediante VM y usa stubs para DOM y persistencia; verifica `max=0`, conservación de referencias, retiro, estado disabled de `+` con `−` activo, tope positivo, incremento normal y ausencia de escritura/render/toast de éxito cuando no hay cambio. No es una prueba E2E de navegador.

**PASS CI:** El workflow [48316015970](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48316015970) terminó SUCCESS sobre el commit de código `ff9b74700727a478d350ac5797538123de9c3e54`. Después, [48316334660](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48316334660) terminó SUCCESS sobre `6bf601984bac94494556a0af71a7fa60d4c8d0b5`; su log confirma el paso de carrito y los jobs `wompi-scratch` y `telegram-scratch` en verde.

**PASS PR:** En la consulta simultánea al run `48316334660`, #187 estaba OPEN, Draft y mergeable, con tres checks exitosos sobre el head `6bf601984bac94494556a0af71a7fa60d4c8d0b5`. El test se añadió al workflow activo `sandbox-regressions.yml`; el workflow de portada no tenía un filtro de base que incluyera esta PR.

**COMMITS:** `3ce9f78`, `bd9f4ff`, `33304c7`, `478ecfe` y `ff9b747` registran código, regresiones y workflow como avances incrementales. `b3eda16` y `6bf6019` actualizan el informe; todos se enviaron como fast-forward a la misma rama.

**PENDIENTE:** No se probó el carrito en navegador con catálogo comercial ni se ejecutó checkout/pago real. No se reconstruyó `dist/`, no se alteraron datos remotos o Producción, y no se desplegó. `dist/` y `PR177-private-sandbox-editor-review.md` siguen fuera de seguimiento y sin cambios.


## Cobertura CI de carreras de sesión del administrador — 9 de diciembre de 2026

**IMPLEMENTADA:** El workflow activo `sandbox-regressions.yml` ahora ejecuta `tests/admin_account_uncovered_races_regression.mjs`, que ya estaba en el filtro de rutas pero no en los pasos del job. La prueba cubre operaciones obsoletas A→B en marca, tokens R2, borrado de producto y mutaciones de categoría. No hace llamadas reales ni modifica `admin.html`.

**PASS local:** `node tests/admin_account_uncovered_races_regression.mjs`, `node --check` del test, `git diff --check` y parseo YAML del workflow.

**PASS CI:** El workflow [48317157783](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48317157783) terminó SUCCESS sobre `4078dcb2afe7ed2fb7d0f33225b08394dd1539b0`. El paso `Admin asynchronous account-session race regression` y los jobs `regressions`, `wompi-scratch` y `telegram-scratch` pasaron.

**PASS PR:** En ese SHA, #187 seguía OPEN, Draft y mergeable, con tres checks exitosos. `4078dcb` se envió como fast-forward a la misma rama.

**PENDIENTE:** La prueba usa stubs y no sustituye una sesión autenticada ni valida persistencia real. CRUD real del administrador, cargas R2 y operaciones de dispositivo siguen pendientes por falta de sesión y acceso propietario.


## Cobertura CI de reasignación de variantes del admin privado — 9 de diciembre de 2026

**IMPLEMENTADA:** Se añadió `tests/private_sandbox_admin_variant_reassignment_mock_regression.mjs` al filtro y al job `Private Sandbox admin build and isolation` del workflow activo. La regresión comprueba el alias legado “Sin color”, el traspaso explícito de stock y foto, y que no se dupliquen datos de variante.

**PASS local:** `node tests/private_sandbox_admin_variant_reassignment_mock_regression.mjs`, `node --check` del test, `git diff --check` y parseo YAML del workflow.

**PASS CI:** El workflow [48317724268](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48317724268) terminó SUCCESS sobre `738368f32928ebed308a3a0fcd9722d510a1bc5b`. Pasaron el grupo de build/aislamiento del admin privado, la regresión de carreras de sesión y los jobs Wompi y Telegram.

**PASS PR:** En ese SHA, #187 estaba OPEN, Draft y mergeable, con tres checks exitosos. `738368f` se envió como fast-forward.

**PENDIENTE:** La regresión de variantes usa VM y mocks; no confirma persistencia real en Supabase ni la edición en una sesión autenticada. Esas validaciones siguen pendientes por falta de sesión del propietario.


## Galería privada, borrado de fotos y exportación CSV — 9 de diciembre de 2026

**IMPLEMENTADA Y PROBADA:** El workflow activo de #187 ahora ejecuta la regresión de orden de galería, la regresión de eliminación de fotos, un test VM para rollback no confirmado, la integración de parches privados y la exportación CSV. El filtro de rutas incluye todos los `scripts/private_sandbox_admin_*_patch.mjs`, para que cambios futuros a esos parches reactiven el CI.

**CORREGIDO:** `admin_product_export_csv_regression.mjs` ya no sustituye `safeCSVCell` por una copia del test. Extrae y ejecuta la función real de `admin.html`. Prueba neutralización de fórmulas con BOM, números negativos, comillas CSV, autorización y galería opcional ausente. No se modificó `admin.html`.

**PASS local:** Pasaron `private_sandbox_admin_gallery_order_mock_regression.mjs`, `admin_product_image_removal_regression.mjs`, `private_sandbox_admin_image_removal_rollback_mock_regression.mjs`, `private_sandbox_admin_closeout_patch_integration_regression.mjs` y `admin_product_export_csv_regression.mjs`. También pasaron `node --check` para los tests cambiados, `git diff --check` y parseo YAML con PyYAML.

**PASS CI:** El run [48319946935](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48319946935) terminó SUCCESS sobre `01d50d0e62448128a4960fafdff769f2f603eaa8`. Sus tres checks —`regressions`, `wompi-scratch` y `telegram-scratch`— finalizaron en verde. En ese SHA, #187 sigue OPEN, Draft y mergeable.

**Límite de evidencia:** Los nuevos casos de orden y rollback usan mocks; la regresión de eliminación también incluye aserciones estáticas sobre el handler. El CSV corre funciones reales con Supabase simulado. Ninguno confirma CRUD autenticado, persistencia remota ni borrado/subida real en R2; no se hicieron escrituras externas.

**PENDIENTE:** Validar edición y borrado en una sesión autenticada de Sandbox, confirmar la persistencia tras volver a cargar y verificar R2 desde el dispositivo/origen autorizado. Se requiere intervención del propietario para esas comprobaciones.


## Empty state del catálogo comercial Sandbox — 9 de diciembre de 2026

**IMPLEMENTADA:** La tienda ahora distingue una consulta exitosa sin productos comerciales elegibles de una búsqueda sin coincidencias. Si solo existen filas de prueba excluidas, o el catálogo cargado está vacío, muestra un aviso accesible en lugar del mensaje incorrecto de filtros. Cuando existen productos comerciales y los filtros los excluyen, muestra el aviso correcto y ofrece “Limpiar filtros”, conectado a `clearCatalogFilters()`.

**CORREGIDO:** El error de conexión permanece separado. Si la carga falla y no hay productos, el grid se limpia y el aviso de conexión de Supabase sigue visible. El nuevo estado usa `role="status"`, `aria-live="polite"` y la capa visual Ruby/blush; no añade productos, botones de compra ni datos DEMO.

**PASS local:** Pasaron `node tests/storefront_noncommercial_test_product_filter_regression.mjs`, que ejecuta la función real `clearCatalogFilters()` con stubs y verifica la separación de errores, `node tests/catalog_availability_filter_regression.mjs`, el build comercial e integración en una copia temporal aislada, `node --check` del test y de los dos bloques JavaScript inline, y `git diff --check`. El build aprobó su allowlist y verificó el SDK Supabase fijado. `dist/` existente y la revisión privada sin seguimiento se preservaron.

**CAPTURAS:** Las vistas se generaron desde el build local con scripts deshabilitados y solo assets estáticos; muestran la composición visual, no una sesión real ni una consulta live. Catálogo sin productos: [escritorio](evidence/sirevya-catalog-empty-state-desktop-20261209.png) y [móvil](evidence/sirevya-catalog-empty-state-mobile-20261209.png). Sin coincidencias y con CTA: [escritorio](evidence/sirevya-catalog-filter-empty-desktop-20261209.png) y [móvil](evidence/sirevya-catalog-filter-empty-mobile-20261209.png).

**PENDIENTE:** No se consultó Supabase ni R2 en esta prueba para evitar eventos automáticos de métricas al abrir la tienda. La lectura live, el CRUD autenticado y la persistencia real siguen sujetos al acceso autorizado del propietario.

**PASS CI:** El workflow [48333232494](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48333232494) terminó SUCCESS sobre `e2be69cb1419330c3b8daebb32a20ef82219f8bf`, antes de añadir la CTA. Pasaron `regressions`, `wompi-scratch` y `telegram-scratch`.

**PASS PR:** #187 sigue OPEN, Draft y CLEAN en `e2be69c`.

**CORREGIDO (ejecución de prueba):** Dos repeticiones del test de integración fallaron por usar el directorio de trabajo equivocado y por dejar dos páginas estáticas de captura dentro del `dist` temporal. Se ejecutó desde la copia aislada y se retiraron únicamente esos fixtures; el test de allowlist y la integración pasaron. El `dist/` del checkout no se tocó.

**FAIL:** Ninguno en el código; las dos invocaciones fallidas quedaron corregidas antes del siguiente commit.

**AVISO CI:** GitHub mostró una advertencia no bloqueante sobre la deprecación de Node.js 20 en `actions/checkout@v4`; el workflow completó con éxito.

**PASS CI:** El run [48335393583](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48335393583), sobre `b3e23ebc992ac7d33122a082712c820dea9065c7`, terminó SUCCESS en `regressions`, `wompi-scratch` y `telegram-scratch`. La CTA quedó verificada en remoto.

## Filtro de categorías para el catálogo comercial — 9 de diciembre de 2026

### Cambio implementado

**CORREGIDO:** `sandbox/index.html` filtra las categorías de la carga inicial, del enriquecimiento y de ambos refrescos de inventario contra los productos comerciales reales. Una categoría respaldada únicamente por `SBX-WOMPI-001` o `SBX-WOMPI-002` ya no aparece en los filtros ni en las categorías sincronizadas. Se conservan categorías que también tienen al menos un producto comercial. El filtro usa todas las filas comerciales y no depende de la selección actual del comprador.

**CORREGIDO:** La normalización de campañas promocionales flotantes usa las mismas categorías comerciales. Un destino que solo existe en los SKU de prueba ya no valida una campaña ni se considera categoría disponible.

El builder comercial conserva sus cuatro patrones de categorías del catálogo y sus dos patrones promocionales. En el artefacto aislado, los seis se transforman a `SirevyaCommercialCatalog.categories(productos)`; la allowlist y los demás archivos del build permanecen sin cambios.

### Pruebas locales

**PASS:** `node tests/storefront_noncommercial_test_product_filter_regression.mjs` ejecuta `catalogCommercialCategoryNames()` con filas sintéticas. Confirma que `Sandbox` desaparece si solo la sostienen los dos SKU Wompi, mientras `Corsets` y `Lencería` conserven soporte comercial. También comprueba que las seis ubicaciones llaman al helper y que siguen existiendo cuatro patrones de catálogo y dos de promociones.

**PASS:** `node tests/catalog_availability_filter_regression.mjs`, `node --check tests/storefront_noncommercial_test_product_filter_regression.mjs`, el parseo de los dos bloques JavaScript inline y `git diff --check`.

**PASS:** El build comercial en una copia temporal produjo 26 archivos. `tests/sandbox_commerce_integration_regression.mjs` pasó y confirmó las seis transformaciones del helper común y la allowlist. La copia está en `/tmp/sirevya-category-validation-final.8XDpiw/repo`; no se tocó `dist/` del checkout.

**CAPTURAS:** No se generaron nuevas capturas porque este incremento corrige la elegibilidad lógica de categorías y no cambia la presentación. Las cuatro capturas estáticas anteriores del estado vacío siguen en `docs/evidence/`; no representan una consulta live.

### PR y límites

**PASS CI previo:** El head publicado `b3e23ebc992ac7d33122a082712c820dea9065c7` tiene tres checks exitosos en el run [48335393583](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48335393583). PR #187 continúa OPEN, Draft y CLEAN en ese SHA.

**PASS CI:** El cambio de categorías se publicó por fast-forward en `217090d`. El run [48338532903](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48338532903) pasó con tres checks. No se consultó Supabase ni R2; no se modificó producto, inventario, promociones, Producción, `dist/`, secretos ni las ramas #197, #193 y #194. No hubo fusión ni despliegue.


## CI del filtro de categorías — 9 de diciembre de 2026

**PASS CI:** El run [48338532903](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48338532903), sobre `217090da4ed405b7e27e15a1e3ea8b1c6e7d9979`, terminó SUCCESS. `regressions`, `wompi-scratch` y `telegram-scratch` finalizaron aprobados.

**PASS PR:** La consulta posterior confirma [PR #187](https://github.com/Baunsel21/variedades-jm-catalogo/pull/187) OPEN, Draft y CLEAN, con el mismo SHA como head. No se fusionó ni desplegó.


## Cobertura runtime de promociones flotantes — 9 de diciembre de 2026

**CORREGIDO:** `tests/storefront_noncommercial_test_product_filter_regression.mjs` ahora ejecuta las funciones reales `normalizeFloatingPromoCampaign()` y `floatingPromoCampaignCategoriesExist()` en una VM. La campaña que apunta a `Sandbox`, respaldada solo por los SKU de prueba, se rechaza. La misma estructura dirigida a `Corsets`, con producto comercial, se acepta.

**PASS local:** La regresión ampliada pasó, al igual que `node --check tests/storefront_noncommercial_test_product_filter_regression.mjs` y `git diff --check`. No se cambió la lógica de campañas, no se escribió configuración y no se llamó a Supabase.

**PASS CI previo:** El run [48339128768](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48339128768), sobre `09c15154fe58c3b54c198cea012a1505b1ad87c7`, completó los tres checks. Ese SHA no contiene todavía esta ampliación de la regresión.

**PASS CI:** La ampliación se publicó como `45f2732`; el run [48339605272](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48339605272) pasó los tres checks. PR #187 sigue OPEN, Draft y CLEAN.


## CI de la cobertura promocional — 9 de diciembre de 2026

**PASS CI:** El run [48339605272](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48339605272), ejecutado sobre `45f273207b937cb9cedd89a298090c9775be994f`, terminó SUCCESS. `regressions`, `wompi-scratch` y `telegram-scratch` pasaron.

**PASS PR:** PR #187 sigue OPEN, Draft y CLEAN con `45f2732` como head. No se fusionó ni desplegó.


## Exclusión unificada de SKU en el storefront — 9 de diciembre de 2026

**CORREGIDO:** `isCommercialCatalogProduct()` evalúa todos los valores presentes en `code`, `product_code` y `sku`. Basta que uno coincida con un SKU Wompi de prueba para excluir el registro, incluso si el código canónico está vacío o los identificadores discrepan. La misma función controla tarjetas, estado vacío, categorías y promociones.

**PASS local:** La regresión VM prueba ambos aliases, el código canónico, un código canónico vacío y valores contradictorios. Pasaron `node tests/storefront_noncommercial_test_product_filter_regression.mjs`, `node tests/catalog_availability_filter_regression.mjs`, `node --check` del test, parseo de dos scripts inline y `git diff --check`.

**PASS build:** El builder aislado produjo 26 archivos y `tests/sandbox_commerce_integration_regression.mjs` pasó. Los seis sets de categorías se compilaron a `SirevyaCommercialCatalog.categories(productos)`; la allowlist y el SDK fijado pasaron sus verificaciones. El artefacto quedó en `/tmp/sirevya-sku-alias-final.NGKusm/repo`; no se tocó `dist/` del checkout.

No se generaron capturas nuevas porque el cambio afecta la elegibilidad de identificadores, no la presentación.

**PASS CI previo:** El run [48339995681](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48339995681), sobre el commit documental `b9cff6d6e774097ebe284175a20ff73fe09e5857`, terminó SUCCESS en los tres jobs.

**PASS CI:** El run [48340857303](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48340857303), ejecutado sobre `3cf18726db492d0faf4d20b910f22eb0808689e5`, terminó SUCCESS. `regressions`, `wompi-scratch` y `telegram-scratch` pasaron.

**PASS PR:** La consulta posterior confirma #187 OPEN, Draft y CLEAN, con `3cf1872` como head. No se consultó ni modificó Supabase/R2 y no hubo despliegue, fusión ni cambios en Producción.


## Cobertura CI de la guía de envío por ciudad — 9 de diciembre de 2026

**CORREGIDO:** El workflow `sandbox-regressions.yml` ahora activa CI cuando cambia `tests/storefront_shipping_city_hint_ui_regression.mjs` y ejecuta la prueba en el job `regressions`. Se añadieron las rutas para PR y push a `main`.

**PASS local:** Pasó `node tests/storefront_shipping_city_hint_ui_regression.mjs`. La prueba comprueba `role="status"`, la asociación por `aria-describedby`, los mensajes para Cali y otras ciudades y la ausencia de red o persistencia. PyYAML confirmó las dos listas de rutas y el paso del workflow; `git diff --check` pasó.

**PASS CI previo:** El commit documental `b5228aea91d23c29e870520b95f0aa0c8a802a02` pasó el run [48341272177](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48341272177). La nueva integración de la prueba se verificará sobre el próximo SHA.

**Límite de evidencia:** La regresión ejecuta funciones en una VM con stubs y verifica el contrato del mensaje. No es E2E de navegador, no consulta la tarifa vigente ni verifica persistencia. No se modificó `index.html` ni se hicieron llamadas externas.

**PENDIENTE CI:** La incorporación al workflow está local y se comprobará después del push fast-forward a #187.


## Regresiones de catálogo, variantes y soporte conectadas al CI — 9 de diciembre de 2026

**CORREGIDO:** `storefront_support_card_copy_regression.mjs` buscaba un `<a>` con `class` antes de `href`; el HTML válido tiene `id`, `class` y `href`. El matcher ahora localiza el enlace por clase y captura `href` sin depender del orden de atributos. No se modificó `index.html` ni se abrió el enlace de WhatsApp.

**CORREGIDO:** `sandbox-regressions.yml` ejecuta 19 pruebas existentes sobre alias y opciones COD, orden y pausa móvil de portada, adaptación del catálogo, promociones, la tarjeta de soporte, colisiones del acceso WhatsApp, disponibilidad y categoría, accesibilidad de galería, fallback de imagen, filtros y orden por precio, referencias y enlaces compartidos, indicadores del carrusel y filtros de variantes. Los globs `tests/storefront_*_regression.mjs` y `tests/catalog_*_regression.mjs` activan el workflow para futuras ediciones de esas pruebas, tanto en PR como en `main`.

**PASS local:** Las 19 regresiones terminaron correctamente tras corregir el selector. También pasaron `node --check tests/storefront_support_card_copy_regression.mjs`, el parseo del YAML, la comprobación de ambos globs y de los 19 comandos del job, y `git diff --check`.

**PASS CI previo:** El run [48341975864](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48341975864), sobre `51bf2c591d3e14f6b3e68a1d39f7d73a6156fad1`, pasó `regressions`, `wompi-scratch` y `telegram-scratch`; incluyó la guía de ciudad. La suite nueva y la guía de ciudad quedaron verificadas en el run 48342843348, detallado abajo.

**Límite de evidencia:** Son regresiones Node/VM y comprobaciones estáticas de contratos; no son Playwright/E2E. No verifican atención real, tarifas live, checkout o persistencia. No se enviaron mensajes ni se hicieron pagos o llamadas remotas.

**PASS CI:** El run [48342843348](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48342843348), sobre `2d273d6cbc651a30970e0fe6dab91bbf5935365f`, terminó SUCCESS. Pasaron `regressions` con la guía de ciudad y las 19 regresiones, además de `wompi-scratch` y `telegram-scratch`.

**PASS PR:** La consulta posterior confirma #187 OPEN, Draft y CLEAN con `2d273d6` como head. No hubo merge ni deploy.


## Regresión SEO de rutas conectada al CI — 9 de diciembre de 2026

**CORREGIDO:** `sandbox-regressions.yml` ejecuta `tests/seo_routes_regression.mjs` junto con PWA y SEO. Los filtros de PR y `main` incluyen esa prueba y los archivos `404.html`, `robots.txt` y `sitemap.xml`, además de los documentos ya cubiertos por el workflow.

**PASS local:** `node tests/seo_routes_regression.mjs` pasó la verificación de noindex para 404/offline/administración, metadatos de la portada, exclusión de contenido privado, robots y sitemap. PyYAML confirmó las rutas y el paso del job; `git diff --check` pasó.

**PASS CI previo:** El run [48343444828](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48343444828), sobre `a0682f78a93474e2ba748f6019d1846d2c6ec2ea`, terminó SUCCESS en los tres jobs. La consulta posterior confirmó #187 OPEN, Draft y CLEAN. Ese SHA todavía no contiene la nueva conexión del test SEO.

**PASS CI:** El run [48343902609](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48343902609), sobre `d92ab43b834570cea7e010f3ca7ab5192687f3ea`, terminó SUCCESS. El paso PWA/SEO y los jobs `regressions`, `wompi-scratch` y `telegram-scratch` pasaron.

**PASS PR:** #187 sigue OPEN, Draft y CLEAN con `d92ab43` como head. No hubo deploy ni merge.

**Límite de evidencia:** Es una regresión estática sobre archivos del repositorio. No solicita páginas publicadas ni demuestra cómo responde el hosting en vivo. No se modificaron metadatos, `robots.txt`, sitemap, Producción o infraestructura; no hubo despliegue.


## Corazones personales en Sandbox y estado del enlace — 9 de diciembre de 2026

**CORREGIDO:** Se restauró el corazón en las tarjetas del catálogo comercial y en las tarjetas de producto de la portada Sandbox. La preferencia se guarda en la clave local namespaced de Sandbox, admite hasta 500 productos y se sincroniza entre pestañas. El clic del corazón no abre el detalle. Limpiar filtros desactiva el filtro personal sin borrar los favoritos guardados. La sección editorial «Favoritos» sigue separada y solo aparece si el administrador la configura.

**PASS local:** La compilación comercial aislada produjo 26 archivos y pasó `sandbox_commerce_integration_regression.mjs`. La compilación del Preview DEMO produjo 36 archivos y pasó `sandbox_preview_build_regression.mjs`. Pasaron las regresiones de entorno y runtime de Favoritos, tarjetas comerciales, filtro COP, disponibilidad, variantes, portada dinámica, almacenamiento namespaced, tema Ruby, estado comercial vacío y Preview DEMO. También pasaron `node --check` para los JavaScript modificados y dos scripts inline, el parseo YAML de los workflows de regresión y Preview, y `git diff --check`. Los builds se ejecutaron en `/tmp/sirevya-commerce-validation.vQareR`; no se modificó el `dist/` local.

**FAIL inicial, corregido:** Dos harnesses de Sandbox que ejecutan `clearCatalogFilters()` en VM no simulaban `updateFavoriteControls()`. Se añadieron los stubs y aserciones correspondientes; las regresiones de filtro e empty state pasaron después. El test de variantes que lee `index.html` raíz se mantuvo sin cambios porque comprueba Producción, no el nuevo filtro de Sandbox.

**PASS CI:** El run [48355515173][18] terminó SUCCESS sobre el commit `31f01b7d2faf531453e9ca42f043964576e9445a`. Pasaron `regressions`, `wompi-scratch` y `telegram-scratch`; el job de regresiones verificó los dos builders. GitHub emitió solo el aviso no bloqueante de acciones que aún declaran Node.js 20.

**PASS PR:** En la verificación posterior a ese run, [PR #187][19] aparecía OPEN, Draft y CLEAN, con `31f01b7d2faf531453e9ca42f043964576e9445a` como head y `sandbox/chatgpt-admin-save-confirmation-20261209` como base. El push fue fast-forward desde `6b0c7d34d3e480e15e56f68738aafca85aaa6a5e`. No se fusionó ni desplegó.

**PENDIENTE — enlace estable actualizado:** La URL estable del proyecto Pages dedicado [abre y redirige a `/sandbox/`][17], pero muestra una página anterior con cero productos y no aporta evidencia de que sirva `31f01b7`. No es un enlace válido para revisar este commit. [La captura tomada al abrir la ruta](/home/ubuntu/screenshots/sandbox-preview_sire_2026-12-09_16-46-07_1382.webp) documenta ese contenido obsoleto.

**BLOQUEADO:** El workflow `sandbox-preview-deploy.yml` solo despliega manualmente desde `assist/sirevya-isolated-preview-build-20261208` al proyecto `sirevya-sandbox-preview`. La rama de #187 no está autorizada por ese gate. El environment `sandbox-preview` requiere `CLOUDFLARE_API_TOKEN` y `CLOUDFLARE_ACCOUNT_ID`, que no están configurados. La autorización disponible es solo `page.read`; no permite publicar. Hace falta que el propietario habilite esos datos y un camino manual limitado al SHA revisado y al proyecto Pages de Sandbox. No se inició sesión ni se ejecutó el deploy.

**PENDIENTE — admin real:** El cambio actual pasa pruebas VM y de integración con stubs. No verifica CRUD autenticado ni persistencia real de Supabase/R2. Se requiere una sesión autenticada de Sandbox. No se hicieron escrituras remotas ni se tocaron Producción, pagos, secretos, DNS, inventario o pedidos. `admin.html` raíz permanece intacto; `dist/` y `PR177-private-sandbox-editor-review.md` siguen locales y fuera del commit.

## Referencias

[17]: https://sandbox-preview.sirevya-sandbox-preview.pages.dev/sandbox/ "Cloudflare Pages Sandbox preview observado el 9 de diciembre de 2026"
[18]: https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48355515173 "GitHub Actions CI de PR #187 sobre 31f01b7"
[19]: https://github.com/Baunsel21/variedades-jm-catalogo/pull/187 "PR #187 de Sirevya Sandbox"


## Estado vigente de favoritos y preview aislado — 9 de diciembre de 2026

Esta actualización supersede para el estado actual la sección anterior «Corazones personales en Sandbox y estado del enlace», que describía una revisión intermedia. El código probado está en `737c6373a9fb15b33f8e155b4d6a80d9755453cf`.

### Favoritos y revisión de PR #205

**CORREGIDO:** El commit `8e09ac3` retira del catálogo Sandbox el corazón y la acción personal, así como el filtro, estado y almacenamiento personal de Favoritos [21]. No se reemplazó esa función con otro controlador. La sección editorial «Favoritos» permanece separada y configurable desde el administrador; solo aparece en la portada cuando se activa.

**IMPLEMENTADO:** Se revisó [PR #205][20] sin integrarla completa. Se conservaron únicamente los estilos compatibles e independientes en `sirevya-official-finish.css` y `admin/catalog-admin-reference.css`. Se excluyeron su controlador de favoritos, corazones, filtros y persistencia personal. El commit `737c637` prepara también el gate de build y publicación manual a un proyecto Cloudflare Pages exclusivo de Sandbox [22].

### Pruebas y preview temporal

**PASS local:** Las regresiones focalizadas de catálogo sin favoritos personales, filtros, portada dinámica y tarjetas pasaron. También pasaron `official_sirevya_finish_regression.mjs`, `sandbox_preview_build_regression.mjs` y `private_sandbox_admin_integration_regression.mjs`, la validación de sintaxis JavaScript y el parseo YAML. Los builds aislados produjeron 26 archivos comerciales, 36 de DEMO offline y 14 del administrador privado; `dist/` no se añadió a Git.

**PASS CI:** Para el SHA de código `737c637`, GitHub reportó cinco checks aprobados, dos jobs de deploy omitidos y cero fallidos. Los runs de regresiones y Preview por push y por PR son [48360210634][23], [48360196830][24] y [48360210613][25].

**PASS navegador:** El preview [temporal DEMO](https://4174-ij84orp74mv6432u9rco4-6435058c.us5.manus.computer/) respondió HTTP 200 y declara el build `preview-offline`. El navegador mostró cuatro tarjetas DEMO sintéticas, cero controles de favoritos personales, ninguna clave personal de Favoritos en `localStorage`, cero recursos externos y ningún desbordamiento horizontal a 1280×1100. La [captura del preview temporal](/home/ubuntu/screenshots/4174-ij84orp74mv6432_2026-12-09_17-22-02_8376.webp) documenta esa vista. Es un servidor temporal, no una URL estable ni una prueba de compra o persistencia comercial.

### PR y bloqueos actuales

En la comprobación del SHA de código, [PR #187][26] seguía abierta como Draft y `CLEAN`. No se fusionó ni se desplegó. El enlace Pages conocido [17] muestra contenido anterior y no debe presentarse como el preview de `737c637`.

**PENDIENTE — enlace estable:** El workflow limita el deploy manual al entorno `sandbox-preview`, al proyecto Pages `sirevya-sandbox-preview` y a la rama `sandbox-preview`. Faltan `CLOUDFLARE_API_TOKEN` con permiso de despliegue limitado a ese proyecto y `CLOUDFLARE_ACCOUNT_ID` en ese entorno; después, el propietario debe autorizar el dispatch manual. La autorización disponible fue solo `page.read`. No se inició sesión ni se desplegó.

**PENDIENTE — pruebas reales:** No se obtuvo una sesión autenticada para el administrador ni se comprobó persistencia real en Supabase/R2. PSE, Android/R2 y Telegram requieren respectivamente participación en Sandbox, dispositivo autenticado y destinatario/credenciales de prueba controlados. El catálogo Sandbox tampoco tiene productos comerciales aprobados; los SKU Wompi de prueba permanecen excluidos. Las pruebas realizadas son regresiones locales, builds, CI y una revisión DOM de la DEMO, no E2E de checkout ni persistencia real.

No se modificaron Producción, DNS, secretos, pagos, pedidos, inventario ni datos remotos. `admin.html` raíz no se modificó; `dist/` y `PR177-private-sandbox-editor-review.md` permanecen locales y fuera de los commits.

## Referencias de esta actualización

[20]: https://github.com/Baunsel21/variedades-jm-catalogo/pull/205 "PR #205 revisada para conservar cambios visuales compatibles"
[21]: https://github.com/Baunsel21/variedades-jm-catalogo/commit/8e09ac3 "Retiro de favoritos personales y preservación de la sección editorial"
[22]: https://github.com/Baunsel21/variedades-jm-catalogo/commit/737c637 "Pulido visual y gate de preview Sandbox aislado"
[23]: https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48360210634 "Regresiones CI para PR #187"
[24]: https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48360196830 "Build de preview por push"
[25]: https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48360210613 "Build de preview por PR"
[26]: https://github.com/Baunsel21/variedades-jm-catalogo/pull/187 "PR #187 de Sirevya Sandbox"


## Verificación GitHub tras el push documental — 9 de diciembre de 2026

El commit documental `619c85519fd33c287a786b760276a04db5fa8e99` se publicó por fast-forward desde `737c637`. Después del push, GitHub confirmó que PR #187 sigue `OPEN`, Draft y `CLEAN`, con `619c855` como head. Sus checks muestran cuatro resultados `SUCCESS` —`regressions`, `build`, `wompi-scratch` y `telegram-scratch`— y un job `deploy` `SKIPPED`. Los runs fueron [48362060786][27] y [48362060711][28]. No hubo fallos ni despliegue.

[27]: https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48362060786 "Regresiones, scratch Wompi y Telegram para el SHA 619c855"
[28]: https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48362060711 "Build aislado de Preview para el SHA 619c855; deploy omitido"