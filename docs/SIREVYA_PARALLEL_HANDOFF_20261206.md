# Sirevya — handoff de trabajo paralelo (06-12-2026)

Este documento registra el trabajo de ChatGPT en la rama aislada `assist/sirevya-homepage-admin-layout-preview-20261206` para que Manus pueda continuar sin duplicar ni sobrescribir cambios. La rama/PR no está fusionada ni desplegada.

- PR: https://github.com/Baunsel21/variedades-jm-catalogo/pull/159
- Rama base de integración: `integrate/sirevya-unified-closure-20261203`
- Producción: sin cambios.

## Trabajo ya realizado en esta rama

### Tema visual y navegación
- Se restauró `sandbox/storefront-ruby.css`, que la página Sandbox enlazaba pero no estaba presente en la rama base.
- CTA principales unificados en rojo rubí; controles secundarios blancos con borde/texto rubí; texto principal en carbón neutro.
- Se neutralizaron tokens heredados de la paleta anterior para evitar marrones/dorados no deseados.
- Se conservan colores semánticos funcionales (WhatsApp verde, estados de validación).
- Tarjetas de producto: referencia interna oculta; nombre y precio conservados; corazón de favoritos como única acción.
- Menú móvil: se ocultan enlaces generales y el acceso duplicado al carrito; se conserva el carrito del encabezado.
- **Importante sobre filtros:** el único `#filterPanel` funcional sigue dentro del drawer. Se retiraron las reglas que lo ocultaban para no dejar la tienda sin filtros. No ocultarlo de nuevo hasta que exista un control real en catálogo y se haya movido el panel original (sin duplicar IDs, estado ni handlers).

### Portada y PWA
- Vista previa local del editor de portada con estructura DEMO cuando Sandbox no tiene contenido comercial: Hero, categorías, Más vendidos, Promociones, Favoritos y Ofertas especiales. Los placeholders no crean ni publican productos.
- Manifiesto PWA Sandbox en rubí/blanco; `start_url` y `scope` se mantienen en `/sandbox/`.
- Pruebas verifican que los iconos declarados existen, Sandbox carga su propio manifiesto y los recursos locales enlazados existen.
- El workflow verifica que Pages siga siendo manual y solo desde `main`.

### Resiliencia de imágenes del administrador
- Regresiones simuladas para el fallback de FileReader cuando el proveedor Android no permite `arrayBuffer()`, lectura concurrente, lectura incompleta/cancelada, reintento, deduplicación de conversión WebP y rechazo de archivo >15 MB, MIME falso, GIF animado, contenido corrupto y resolución >24 MP.
- Las pruebas usan mocks; no sustituyen una prueba física en Android.
- El HTML privado de administración Sandbox no está versionado en el repositorio, por lo que su validación end-to-end debe realizarse en la sesión administrativa real.

### Cobertura de regresión conectada a CI
El workflow de esta rama ejecuta Node 22, comprobación sintáctica de los módulos de portada, el validador estático del repositorio y regresiones de:
- portada del administrador y comportamiento dinámico;
- PWA, aislamiento del HTML Sandbox y guard de despliegue Pages;
- paleta rubí, recursos locales, jerarquía de acciones y navegación móvil;
- almacenamiento Wompi por entorno;
- accesibilidad de menú/ficha, presentación móvil y WhatsApp contextual;
- historial de navegación, preview de imágenes de tarjetas y toggle de cupones;
- resiliencia de subida Android y galería WebP;
- regresiones administrativas y de checkout ya existentes invocadas por `scripts/validate.mjs`.

La regresión del límite de reservas cliente/servidor comprueba que el navegador no ejecute RPCs privilegiados de inventario y que la liberación quede en el servidor. Se corrigió su VM de prueba para proporcionar stubs explícitos de `selectWompiCheckoutRequest` y `cancelActiveWompiCheckoutRequest`; son dependencias del simulador, no cambios del checkout real.
También se añadieron stubs del simulador para `updateWompiCheckoutRequestStatus`, `saveWompiCheckoutAttempt` y `markWompiReturnNotice`. La regresión de copia de envíos recibió el mock ausente de `storefrontRpcWithTimeout`; con ello el validador avanzó hasta las comprobaciones Wompi sin cambiar la lógica de producción.

Hallazgo del primer validador (histórico): la aserción Wompi buscaba llamadas directas a las RPC lock/prepare/claim y un POST directo a `/orders`. La revisión de implementación confirmó que la Edge Function utiliza `advance_storefront_wompi_checkout_request`, una máquina de estados SQL que delega internamente en `reserve_storefront_wompi_checkout_lock`, `prepare_storefront_wompi_checkout`, `claim_storefront_wompi_checkout` y `create_storefront_wompi_pending_order`. Por tanto, la discrepancia era del contrato de la prueba estática, no evidencia suficiente de una rotura Edge↔SQL. Se actualizó la validación en esta rama para comprobar la orquestación real y el orden `reserve_lock → prepare → claim → create_order`, además de los bloqueos/holds ante resultado ambiguo. No se modificó la Edge Function ni SQL.

## Pendientes que debe resolver Manus en su rama

1. **Persistencia administrativa autenticada:** verificar guardar, recargar y recuperar cambios con sesión válida y permisos correctos.
2. **Contenido comercial real:** validar que Hero, categorías, secciones y promociones se guardan y se recuperan desde la fuente persistente; no confundir placeholders DEMO con contenido publicado.
3. **Dos HTML privados:** entregar/revisar los dos HTML que no están versionados en el repo. No sustituirlos por una reconstrucción ni eliminar funciones existentes.
4. **Aislamiento de almacenamiento entre Producción y Sandbox:** ambas rutas usan el mismo origen, por lo que comparten localStorage/sessionStorage. Se identificaron claves compartidas para favoritos (`sirevya_catalog_favorites_v1`), borrador COD (`jm_cod_order_draft_v1`), dismissal de promoción flotante (`sirevya_floating_promo_dismissed_v1`) y popup estacional (`sirevya_seasonal_promo_shown_v2:<updated_at>`). Añadir namespace por entorno. Solo Production puede migrar valores legacy válidos; Sandbox no debe importar ni borrar valores legacy de Production. No cambiar a ciegas `jm_wompi_checkout_requests_v1`: respetar la recuperación Wompi legacy por retorno exacto y su regresión existente.
5. **Filtro de catálogo:** restaurar botón real fuera del drawer y mover el panel existente conservando IDs, valores y handlers. Después de comprobarlo, se puede ocultar el panel del drawer.
6. **PWA:** `sandbox/index.html` aún tenía `meta theme-color #e7193f`, mientras el manifiesto Sandbox usa `#7b1730`; alinear ambos.
7. **Migraciones Sandbox:** Manus informó que el historial oficial tiene 95 migraciones aplicadas y el manifiesto local esperaba 93; añadió localmente las dos entradas que faltaban y validó PostgreSQL 17/aislamiento. Aún falta recibir y revisar el diff/commit real. No repetir la auditoría ni modificar SQL/lista de pendientes sin causa demostrada.

## Reglas de coordinación

- No copiar archivos completos ni hacer cherry-pick ciego. Comparar cada diff y reconciliar reglas/tests cuando ambos trabajos toquen el mismo archivo.
- Archivos con alto riesgo de solapamiento: `index.html`, `sandbox/index.html`, `admin.html`, `storefront-homepage-admin.js`, `sandbox/storefront-ruby.css`, `scripts/validate.mjs`, pruebas de aislamiento y manifiestos de migraciones.
- Antes de modificar un archivo compartido, consultar el último SHA y comparar su diff con la rama de Manus.
- No tocar pagos/checkout, Wompi, inventario, Telegram, Supabase remoto, secretos, DNS, Pages/Cloudflare ni Producción salvo instrucción explícita y validación específica.
- No fusionar ni desplegar esta rama por sí sola. Primero completar y revisar la entrega de Manus; después ejecutar pruebas combinadas y validar Sandbox.

## Última validación

- CI push #47712421459 (head `41cc4d504887ae0e263b727bd24062343fdcc2f2`): todas las regresiones específicas anteriores al validador completo terminaron en **success** (incluye Android/WebP, tema rubí, portada, accesibilidad, catálogo, Wompi fail-closed/quote, Telegram, SEO, Cloudflare y backup preflight).
- Este resultado quedó superado por la revisión del contrato Wompi documentada al final: el primer fallo provenía de aserciones estáticas obsoletas que no reconocían la RPC state-machine. La validación actual ya pasa.
- La rama continúa aislada y el PR #159 sigue Draft, sin merge ni deploy. La CI no valida aún la integración final con el trabajo pendiente de Manus.
- El head del PR puede avanzar por commits de documentación/test del mismo trabajo; comprobar siempre el SHA más reciente antes de comparar o integrar.


La ejecución histórica verde más reciente antes de incorporar el validador completo fue:
- Push #47707367024: https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/47707367024
- PR #47707370191: https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/47707370191

Después se añadió `node scripts/validate.mjs` al workflow y se detectó un fallo en el harness de `tests/inventory_reservation_client_boundary_regression.mjs`. Se añadieron los stubs de VM faltantes y la nueva ejecución debe terminar antes de considerar verde el estado actual. No declarar PASS basándose en los runs anteriores.


## Estado consolidado de nuestra rama (06-dic, última actualización)

- Head actual: `44eef688cb8b56419b9c24ada4717030df81391d`.
- PR #159 sigue **Draft**, abierto, sin merge ni deploy.
- GitHub Actions push #47714083697 y PR #47714088706 terminaron en **success**, incluido `node scripts/validate.mjs`.
- En el validador se corrigieron tres expectativas estáticas que estaban desfasadas con la implementación actual: orquestación Wompi a través de `advance_storefront_wompi_checkout_request`, nombre/forma del guard de pedidos pendientes no vinculados, y flags de conciliación divididos en `wompiReconciliationAlreadyRequired` y `couponReconciliationAlreadyRequired`. Se añadió además una comprobación explícita de `SECURITY DEFINER`, `search_path` restringido, locks advisory por solicitud/referencia/teléfono, `FOR UPDATE`, snapshot fencing y ACL exclusiva para `service_role`. Se comprobó el contrato real en Edge y SQL; no se modificó ningún código de checkout, webhook o migración.
- Todas las suites específicas previas al validador también finalizaron en PASS. Los casos Android continúan siendo simulados; todavía falta prueba física del dispositivo.
- La entrega local de Manus sobre 95 migraciones continúa pendiente de un diff/commit para revisión. No repetir el arreglo comunicado; solicitar su evidencia exacta y compararla.
- Pendientes sustantivos que siguen siendo de Manus o requieren integración coordinada: persistencia administrativa autenticada, contenido comercial persistente real, revisión de los dos HTML privados, aislamiento no-Wompi de favoritos/COD/promociones, control real de filtros y alineación del meta-color PWA.
- No hubo escrituras remotas, compras, pagos reales, despliegues ni cambios a Producción.

## Corrección de la validación Wompi (06-dic, revisión del contrato)

- Commit de nuestra rama: `5646f9797c8fe4a5dbdd98d6b5a4a053d8de4741` ajustó la aserción para reconocer el wrapper SQL `advance_storefront_wompi_checkout_request`, comprobar el orden de los cuatro pasos en Edge y delegación SQL y verificar conservación de los holds si la creación de orden es ambigua.
- La siguiente CI falló en una condición adicional obsoleta que buscaba el identificador `pendingAndUnlinked`; la implementación usa `otherUnlinkedPendingOrders.length`. Se ajustó esa condición en el commit `801b5f922bbcb882ad500206c4f5d6f3fd6537c0` sin cambiar código de checkout.
- Las 40 regresiones específicas siguen siendo PASS. La CI del commit `801b5f922bbcb882ad500206c4f5d6f3fd6537c0` estaba en ejecución en el momento de esta actualización; no declarar el validador completo verde hasta ver el resultado final.
- Sigue pendiente recibir y comparar la rama/diff de Manus, especialmente por los archivos de portada, HTML, aislamiento, manifiesto de migraciones y administración privada.

- Última validación de seguridad reforzada (commit `44eef688cb8b56419b9c24ada4717030df81391d`): push y PR checks **success** en los runs #47714083697 y #47714088706. No quedan fallos de `scripts/validate.mjs` en esta rama.


## Trabajo adicional independiente (06-dic)

- El workflow de regresión de la rama quedó endurecido: token `contents: read`, checkout con `persist-credentials: false`, cancelación de ejecuciones obsoletas por grupo rama/PR y timeout de 30 minutos.
- Nueva prueba `tests/homepage_admin_workflow_safety_regression.mjs`: protege permisos read-only, ausencia de `pull_request_target`, ausencia de acciones/comandos de despliegue, Node 22, concurrencia y timeout.
- `tests/storefront_ruby_theme_regression.mjs` ahora exige que el CSS Ruby se cargue después de todos los estilos inline legacy y confirma que las apariencias antiguas de las promociones (`gold`, `solid`, `outline`) continúan cubiertas por los overrides comunes de rubí.
- CI push #47714869499 y PR #47714873563: ambos **success**, incluido el validador completo.
- Ningún cambio se hizo en la lógica de producción, HTML compartidos con Manus, Wompi/webhook/SQL, pagos, inventario o Producción.


## Actualización de coordinación y visibilidad (06-dic, final)

- Se publicó el comentario de handoff detallado en el PR #159 (comentario GitHub #7466876435). Manus debe revisar ese comentario antes de integrar y confirmar su branch/SHA.
- Estado de nuestras últimas ejecuciones consolidadas: push #47714869499 y PR #47714873563 **success**, incluyendo el validador completo. La corrección Wompi del validador ya está incluida; no debe tratarse como bloqueo actual.
- Se confirmó que el PR #159 sigue Draft y que la rama no está desplegada. Por eso los cambios no aparecen aún en la tienda ni en Sandbox. La CI solo prueba código; no publica el sitio.
- No se debe desplegar directamente la rama sobre el dominio actual para dar una vista previa: Production y Sandbox comparten origen, y las claves browser storage de ambos entornos todavía requieren aislamiento completo. Una preview segura debe tener URL/origen independiente (idealmente worker/host preview aislado), sin rutas de checkout ni credenciales reales, y no debe modificar Pages/Cloudflare ni activar pagos sin autorización.
- Solicitud a Manus: preparar una vista previa visual de Sandbox actualizable desde la rama de integración en un origen aislado, con autenticación o protección de acceso y sin apuntar a Production/Supabase Production. Antes de crearla, documentar proveedor, hostname, fuente/branch, proceso de actualización, datos y backend utilizados. No usar un subpath del mismo origen como sustituto del aislamiento de storage.
- Mientras no exista esa preview aislada, la única forma de ver los cambios en el sitio oficial es una publicación controlada tras integración y validación; no hacerla de forma anticipada.
