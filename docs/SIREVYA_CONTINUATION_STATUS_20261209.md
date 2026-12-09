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
