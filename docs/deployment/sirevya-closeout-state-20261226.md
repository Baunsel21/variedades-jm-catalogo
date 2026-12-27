# Sirevya — estado consolidado de cierre
Fecha de corte: 26-dic-2026

## Rama de continuación

- Rama: `assist/sirevya-whatsapp-human-reply-20261226`
- Base de referencia de `main`: `c2f1df8a8a1cbbd34c2745d8697c737a498d5490`.
- La rama incorpora el trabajo posterior a PR #326 y permanece separada de `main`; consulta el enlace de GitHub para el HEAD actual.
- PR #321 y #326 siguen abiertos, sin merge. Esta rama no tiene PR.
- No se hizo merge, deploy, publicación, push a `main`, aplicación de migraciones ni cambio de secretos.

## Lo que ya está preparado o confirmado

### Catálogo y experiencia pública
- La regla de disponibilidad pública ya está en `main` desde PR #320: tarjetas no comprables/agotadas se excluyen del catálogo público y de las secciones editoriales; se conserva el catálogo interno del administrador, carrito, variantes y checkout.
- PR #320 dejó CI PASS para móvil de dos columnas, tarjetas imagen/nombre/precio, filtros/orden y galerías. La regresión de catálogo también valida reservas propias, reservas ajenas, variantes agotadas y liberación tras vencimiento.
- PR #326 contiene la corrección de gestos de galería: un toque abre la ficha; swipe horizontal cambia la foto; scroll vertical no altera la imagen; transición de 720 ms conservada. Su regresión de Chromium está preparada para repetición intensiva. La ejecución de Chromium fue declarada PASS por Manus en el PR; no se repitió en esta rama.
- La ruta de recuperación `404.html` está preparada para URLs directas de categorías y productos UUID, preservando parámetros/hash y rechazando rutas inválidas. La comprobación dinámica de la lógica de redirección pasó 8 escenarios; la publicación de GitHub Pages para esas rutas aún no se ha verificado.

### Portada y administrador
- PR #321/326 contienen persistencia de borradores por usuario, respaldo local/session, recuperación explícita, rechazo de referencias huérfanas sin confirmación y guardado de portada mediante RPC con lectura de verificación.
- El editor conectado evita reconstruir todos los controles en cada cambio, conserva la diapositiva elegida al actualizar copia y conserva un borrador recibido si falla la lectura de red.
- La regresión PostgreSQL 17 del editor en scratch pasó en el workflow de PR #321 (run `51968461832`); usó datos sintéticos y rollback/limpieza. No fue un guardado en Producción.
- No se reintroducen pausa ni puntos del carrusel. Favoritos/corazones y filtro público de disponibilidad permanecen retirados.

### WhatsApp — trabajo local nuevo
- El worker carga el catálogo público al detectar intención de compra; construye enlace de ficha canónico y pregunta qué producto desea cuando falta contexto.
- Se añadió fallback de rutas profundas en `404.html`.
- Se preparó respuesta manual desde el panel: solo el administrador asignado puede encolarla; se cifra en servidor; se verifica el handoff y la ventana original de 24 horas; no se llama directamente a Meta.
- El timestamp de ventana se toma del evento original de Meta, no del momento de proceso del worker.
- Los reintentos de una respuesta manual usan clave idempotente; repetir la misma solicitud no crea otra salida. Cambiar el texto genera otra clave.
- El manejo de `STOP`, `BAJA` y `UNSUBSCRIBE` ya está implementado: registra la baja por HMAC, encola una sola confirmación dentro de la ventana, bloquea salidas nuevas, pone en cuarentena salidas anteriores y suprime mensajes posteriores. `START`/`INICIAR`/`REANUDAR` solo restablece respuestas de soporte iniciadas por el cliente, con auditoría; no concede permiso de marketing. Los detectores pasaron 15 casos directos; la regresión Node y el runner SQL sintético PostgreSQL 17 están preparados, pero no se ejecutaron completos en esta etapa.
- Añadí un aviso Push genérico para nuevas solicitudes de WhatsApp, dirigido a suscripciones administrativas con opt-in. No contiene número, texto, ID de conversación ni adjuntos. Tiene outbox, RPCs y dispatcher separados de las notificaciones de pedidos; no cambia la outbox ni el dispatcher existentes. El código y la migración `20261227025915_20261226140000_whatsapp_ai_handoff_admin_push.sql` están preparados, con runner y job manual de PostgreSQL 17. Las comprobaciones estáticas y sintácticas pasaron; el workflow no se ejecutó y no se probó en un dispositivo. Su runbook está en `whatsapp-handoff-push-runbook-20261226.md`.
- La migración `20261227025905_20261226120000_whatsapp_ai_customer_opt_out.sql` y la `20261227025912_20261226130000_whatsapp_ai_inbox_enqueue_ordering.sql` ya están en la rama. La primera bloquea envíos tras `STOP`/`BAJA` y registra reactivación explícita de soporte; la segunda serializa eventos entrantes frente al inicio de envíos. El runner de PostgreSQL 17 está preparado, pero no se ejecutó durante esta etapa.
- La regresión aislada de respuesta humana y su workflow están añadidos; la sintaxis del panel, service worker, test y dispatcher TypeScript pasó las comprobaciones disponibles, junto con las aserciones de contrato. El workflow no se ha ejecutado en Actions y la migración SQL no se ha probado contra PostgreSQL en esta sesión.

## Validación de esta continuación

- Las regresiones de respuesta humana, opt-out, handoff Push y carga del catálogo por intención de compra pasaron al ejecutar sus aserciones en un harness de fuente con los archivos reales de esta rama. No sustituye la ejecución del runner Node/CI completo.
- Los detectores directos de STOP/BAJA y reactivación pasaron 15 casos.
- Sintaxis: los scripts JS del panel/portada/service worker y los tests relacionados pasaron parseo; el nuevo dispatcher TypeScript produjo 0 diagnósticos de sintaxis en TypeScript transpile.
- bash -n pasó para el runner PostgreSQL 17 del handoff Push.
- No se ejecutaron los scratch PostgreSQL 17 de opt-out ni handoff Push, no se ejecutó Playwright de galería y no se disparó ningún workflow de Actions en esta continuación.
## Supabase — bloqueo para despliegue
Consulta de solo lectura:
- Producción `hnlbbtnfmbnbkcgegufa`: ACTIVE_HEALTHY, PostgreSQL 17.6.1, 101 filas en historial.
- En Producción se verificó en solo lectura que existen `admin_save_homepage_config(jsonb)`, `admin_get_homepage_config_v2()` y `get_public_catalog()`. `store_settings.id=1` contiene una configuración versión 1 con 2 banners, 3 categorías y 4 secciones; `updated_at` remoto es 2026-12-18 10:31 UTC. No se hizo un guardado real para no alterar la portada activa. También se comprobó que `authenticated` tiene EXECUTE en las dos RPC administrativas y `anon` no; ambas exigen además sesión autenticada y `is_store_admin()` dentro de la función. El catálogo público concede EXECUTE a `anon` y `authenticated` y la RPC es `SECURITY DEFINER`.
- El editor `admin-homepage.html` está fijado explícitamente al proyecto de Producción. Sandbox no tiene `admin_get_homepage_config_v2()` en este momento; eso no bloquea el editor fijado a Producción, pero sí limita usar ese RPC en Sandbox.
- En el inventario de Edge Functions de Producción aparece `whatsapp-reserve-order` (versión 13), pero no están desplegados `whatsapp-ai-webhook`, `whatsapp-ai-worker`, el dispatcher AI ni el nuevo `whatsapp-handoff-push-dispatcher`. No se tocó `whatsapp-reserve-order`; el bot nuevo sigue siendo preparación de GitHub, no servicio activo.
- Sandbox `xfrxvpzmderenmudegqt`: ACTIVE_HEALTHY, PostgreSQL 17.11, 109 filas en historial.
- El directorio local de Producción tiene 109 archivos; los timestamps/prefijos y nombres del historial remoto están ampliamente desalineados. Producción solo tiene 17 coincidencias exactas por versión; se encontraron 54 nombres locales equivalentes con otra versión remota. Sandbox tiene una coincidencia exacta y 2 nombres equivalentes con otra versión.
- Existen colisiones históricas de prefijos locales `20261114010000` y `20261210180000`. Las migraciones nuevas de respuesta humana, opt-out, orden de inbox y aviso Push usan los prefijos únicos `20261226110000`, `20261226120000`, `20261226130000` y `20261226140000`.
- No ejecutar `db push`, `migration up`, `migration repair` ni aplicar todo el directorio hasta reconciliar cada archivo contra el historial real. La documentación específica está en `supabase-migration-history-state-20261226.md`.

## Límites protegidos
- Wompi: las implementaciones de pago, secretos, configuración, migraciones y datos no se han modificado por esta continuación. No se ejecutaron pruebas de Wompi ni validadores generales en esta sesión. Los PR #321/#326 no incluyen rutas de archivo llamadas Wompi; cambios de los validadores son solo registros de pruebas del editor/WhatsApp, no cambios de contratos de pago.
- No se iniciaron compras/pagos, no se enviaron mensajes reales y no se modificaron pedidos, clientes, inventario ni objetos R2.
- No se activó Meta, el sender, proveedor de IA ni servicios pagos.

## Pendiente antes del cierre real
1. Reconciliar con cuidado el historial de migraciones por entorno, sin volver a ejecutar DDL histórico.
2. Ejecutar la regresión PostgreSQL 17 de `STOP`/`BAJA`, reactivación explícita y orden de inbox/outbox en un scratch desechable; la implementación ya está preparada, pero aún no se ha verificado con ese runner en esta etapa.
3. Configurar un scheduler seguro para worker/dispatcher y purga, con credenciales autorizadas y pruebas aisladas.
4. Validar el nuevo aviso Push de handoff con PostgreSQL scratch y un navegador de prueba; el aviso genérico ya está preparado. Los adjuntos multimedia siguen sin descargarse ni exponerse al panel.
5. Conectar Meta solo cuando existan credenciales, número, permisos, webhook y autorización de activación.
6. Ejecutar las pruebas aisladas pendientes en un runner seguro. No abrir PR ni activar workflows que disparen las suites históricas que contienen pruebas Wompi sin revisar primero su alcance.
7. Confirmar la publicación de Pages y probar el editor desde una sesión autorizada real. No declarar estas rutas ni el guardado remoto como verificados hasta hacerlo.

**Estado:** trabajo avanzado y preparado en rama; no está integrado a main ni publicado. No declarar WhatsApp listo ni el cierre 100% hasta resolver los pendientes anteriores.


## Continuación integral de hardening — 26-dic-2026

La rama aislada `assist/sirevya-integral-hardening-20261226` deriva de `assist/sirevya-whatsapp-human-reply-20261226` (sin modificar esta última). Añade:

- Procesamiento de STOP/BAJA y START/INICIAR antes del gate de expiración de 24 horas; fuera de ventana no se crea outbox.
- Protección cronológica frente a eventos Meta retrasados: un STOP antiguo no revierte un START posterior, y un START antiguo no borra un STOP posterior. Las solicitudes de baja distintas y más recientes actualizan el registro sin repetir la confirmación.
- Scratch PostgreSQL 17 ampliado para consentimientos vencidos y eventos fuera de orden.
- Regresión de Chromium sobre el `index.html` real del storefront, con Supabase y recursos de imagen simulados, además del fixture de gestos existente.

Validación a este corte:
- El run `52016484831` confirmó PASS de contratos de opt-out, respuesta humana, editor de portada, rutas y carga del catálogo para purchase. El scratch de opt-out anterior pasó en PostgreSQL 17.12. El scratch de Push falló porque el segundo runner intentó recrear roles y esquemas globales ya existentes en el mismo clúster temporal; se corrigió la fixture para hacer esos preparativos idempotentes.
- La prueba de gestos de fixture tuvo un timeout CDP por una variable de scroll no interpolada en la evaluación del navegador; se corrigió para pasar el valor esperado al contexto Chromium. La ejecución posterior aún estaba en curso al escribir este corte.
- Los nuevos casos de consentimiento fuera de orden y el ajuste de fixture Push están incorporados, pero aún no tienen un PASS de PostgreSQL 17 confirmado.

No hay merge, despliegue ni aplicación de migraciones. `main` permanece en `c2f1df8a8a1cbbd34c2745d8697c737a498d5490`. Wompi, Producción, pagos, pedidos, clientes, inventario y objetos de R2 permanecen fuera de esta modificación.

---

## Actualización de validación independiente — 26-dic-2026, 23:36 UTC

Esta sección **prevalece sobre los estados de pruebas anteriores** de este documento cuando exista contradicción.

### Ramas y PR

- `main` sigue basado en `c2f1df8a8a1cbbd34c2745d8697c737a498d5490`; PR #321 conserva esa base.
- La candidata integral `assist/sirevya-integral-hardening-20261226` se comparó con `main`: 232 commits ahead, 0 behind en la comprobación de esta etapa.
- El seguimiento independiente `assist/sirevya-test-harness-fixes-20261226` deriva de la candidata y contiene únicamente dos tests y tres workflows de CI; no cambia código de la tienda, worker, pagos ni funciones remotas.
- PR #328 permanece Draft, abierto, con base en la candidata integral; no está destinado a `main`.

### Correcciones de los dos fallos de harness

- La regresión de respuesta humana encuentra la primera instrucción SQL no vacía y que no sea comentario; exige que sea `BEGIN;` y conserva la exigencia de `ROLLBACK;` final. No se cambió el SQL scratch.
- La regresión Chromium de tienda completa desplaza cada tarjeta sintética por separado al viewport antes de exigir que cargue su imagen lazy. Después vuelve a la tarjeta A y mantiene las pruebas de toque, swipe, scroll vertical, modal y consola. No se modificaron los gestos reales ni la transición de galería de 720 ms.

### Resultados verificados

- Run `52021127155` sobre la candidata `dbaa2989ecac7d3b968f91f8ddbc9f185a2369c0`: PASS de los tres grupos scratch PostgreSQL 17 — recibos/leases/cola humana; opt-out y respuesta manual; handoff Push.
- Run `52025399103` sobre la rama independiente: PASS del scratch PostgreSQL 17 del editor de portada, con datos sintéticos y limpieza.
- Los runs de validación integral y Chromium de la rama independiente `52025536749`, `52025769772` y de navegador `52025394054`, `52025769798` estaban en ejecución en el momento de esta actualización. No se declara aún PASS para suite integral ni para Chromium de tienda completa.
- Los runs que se iniciaron antes de corregir la aserción del SQL no se consideran evidencia del estado final del test.

### Protección de Wompi y límites

- El seguimiento independiente no modifica archivos de implementación Wompi, pagos, checkout, webhook Wompi, migraciones Wompi, configuración ni secretos.
- La suite general de contratos incluye pruebas Wompi sintéticas preexistentes. Se inspeccionó su aislamiento: reemplazan `fetch` por mocks, usan el origen reservado `supabase.invalid` y datos/credenciales sintéticos; no se hace una solicitud a Wompi real, no se crea transacción, pedido ni cobro. Las pruebas de esta etapa no modifican ni validan contra Production o Sandbox.
- No se ejecutó DDL remoto, no se aplicaron migraciones, no se cambió Supabase, Meta, Push, IA, sender, inventario, pedidos, clientes ni objetos R2.
- No hubo merge ni despliegue. Wompi productivo permanece fuera del alcance de la modificación.

**Estado actualizado:** correcciones de harness preparadas; scratch de editor de portada y tres grupos scratch de WhatsApp aprobados; suite general y Chromium integral pendientes de conclusión en Actions. No declarar tienda ni bot 100 % operativos en Producción.

### Revisión de Actions posterior — 26-dic-2026, 23:38 UTC

- HEAD de #328: `1ac55969e0bbb8f4163170cbf6bf532cd69de0f4`; PR sigue Draft, abierto y mergeable, base `assist/sirevya-integral-hardening-20261226` en `dbaa2989ecac7d3b968f91f8ddbc9f185a2369c0`.
- Runs del HEAD de PR #328: `52025950737` (suite de contratos/infrastructure) y `52025950722` (fixture Chromium más prueba completa de storefront) seguían `in_progress`. Sus pasos iniciales e instalación de navegador terminaron correctamente; el paso de prueba principal seguía activo.
- `52025769798` fue cancelado por la concurrencia de Actions; no se cuenta como PASS ni como fallo funcional. Los intentos anteriores de la aserción SQL defectuosa tampoco se usan como evidencia.
- El resultado PASS del scratch del editor de portada sigue siendo `52025399103`; los tres grupos scratch WhatsApp PASS siguen siendo los del run candidato `52021127155`.
- No se ha fusionado ningún PR ni desplegado. La rama principal continúa como base `c2f1df8a8a1cbbd34c2745d8697c737a498d5490` según PR #321. Wompi productivo, pagos y checkout no se modificaron ni recibieron llamadas externas.

---

## Cierre de harnesses de validación — 27-dic-2026, 00:09 UTC

Esta sección reemplaza cualquier estado anterior de suite integral, galería o lazy loading que aparezca en los addendums previos.

### Resultado final en la rama de seguimiento

- HEAD validado: `080f87b8f8218c271d3eb76621426644b332af92`.
- PR #328 continúa Draft, abierto, sin merge, base `assist/sirevya-integral-hardening-20261226`.
- Suite integral `node scripts/validate.mjs --suite=all`: **PASS**, run `52028614308`; job `human-manual-reply` success, mensaje final `PASS: suite all completada.`, 16 marcadores PASS y cero líneas de error.
- Suite aislada de compra/catálogo WhatsApp: **PASS**, run `52028614301`.
- Prueba Chromium de catálogo en página completa:
  - run pull_request `52028614323`: **PASS**;
  - run push `52028606924`: **PASS** sobre el commit con el mismo test y una definición anterior del workflow. Ambos reportan las mismas verificaciones del storefront.
- La prueba de galería fixture: 50 repeticiones por escenarios críticos; primer toque, cambio de foto, restauración, secuencia A→B→C, timing, pointercancel, drag, scroll y mouse; transición de 720 ms conservada; cero errores de consola.
- La prueba de storefront completo usó `index.html` real, render y CSS reales, modal real y Supabase simulado; verificó ruta `/categorias/corsets/`, cuadrícula visible, imágenes principales A/B, primer toque en foto principal y secundaria, swipe horizontal en ambos sentidos, scroll vertical nativo, restauración de scroll y apertura con primer toque después de restaurar.
- Scratch PostgreSQL 17 del editor de portada: **PASS**, run `52025399103`.
- Tres grupos scratch PostgreSQL 17 de WhatsApp (recibos/leases/cola humana; consentimiento y respuesta manual; handoff Push): **PASS**, run `52021127155`.
- 15 regresiones aisladas WhatsApp (catálogo/compra, medios, dispatcher simulado, proveedor/status/webhook, CAS/paginación de cola, precio NULL y límites webhook): **PASS**, run `52026727848`.

### Hallazgos de las correcciones de prueba

- El timeout de la segunda imagen no era del Worker: el test usaba la portada `/`, donde el CSS oculta intencionalmente `#grid`; el elemento B quedaba en 0×0. El test ahora reproduce la ruta canónica de categoría y exige que el router active `sirevya-category-view`.
- Chromium calcula `touch-action` como `pan-y pinch-zoom`; la aserción ahora exige `pan-y` y descarta `pan-x`, `auto` o `manipulation`, conservando el zoom accesible.
- El fixture confirma que la transición de galería de 720 ms permanece sin cambios.

### Límites y estado de producción

- Estos resultados son pruebas locales/sintéticas. No demuestran una conexión operativa con Meta ni activan WhatsApp AI, sender, Push o programación automática.
- En las 11 migraciones WhatsApp de la candidata no se encontró `pg_cron`, `cron.schedule` ni llamada de red de scheduler; no se instaló worker/dispatcher periódico.
- No se aplicó SQL ni migración a Supabase remoto; no se cambió inventario, pedidos, clientes, secretos, R2 ni datos productivos.
- Las regresiones Wompi de suite son mockeadas y no llaman al proveedor; ningún archivo/configuración/secret de implementación Wompi, pago o checkout fue modificado.
- `main` permanece en `c2f1df8a8a1cbbd34c2745d8697c737a498d5490`; candidata integral permanece en `dbaa2989ecac7d3b968f91f8ddbc9f185a2369c0`. No hubo merge ni despliegue.
- PR #328 sigue Draft. Su alcance es solo harnesses, workflows y documentación; no es autorización para fusionar la rama funcional candidata.


---

## Revisión integral final y relectura remota — 26-dic-2026

Esta actualización reemplaza los estados de ejecución anteriores cuando exista contradicción.

### PR integral #330 y CI del HEAD

- PR #330: abierto, Draft, mergeable, sin merge. Base `main` = `c2f1df8a8a1cbbd34c2745d8697c737a498d5490`; HEAD revisado = `c2d5e9ebf1611c746ef6d13802d8846e9ef40183`.
- Comparación: 259 commits ahead, 0 behind; 80 archivos cambiados.
- Checks del HEAD: **20 success, 0 failure, 0 pending, 1 skipped**. El skipped es el workflow de despliegue; no hubo deploy.
- Tres ejecuciones que estaban pendientes finalizaron correctamente:
  - `52034280441`: suite integral de contratos/infrastructure; log final `PASS: suite all completada.`
  - `52034280575`: regresiones completas Sandbox (65 pasos) y scratch Wompi PostgreSQL 17 (17 pasos), ambos jobs success.
  - `52034280365`: Chromium y storefront; gestos con 50 repeticiones de escenarios críticos, transición 720 ms sin cambios, y `index.html` real con Supabase simulado; swipe horizontal, toque primario/secundario, scroll vertical y restauración estable.
- Las pruebas Wompi incluidas en esta matriz son regresiones aisladas/mockeadas o scratch PostgreSQL 17. El test de compra nueva reemplaza `fetch`; las pruebas de recuperación usan endpoints sintéticos y la scratch usa un contenedor desechable. No hubo requests reales a Wompi, pedidos/cobros ni cambios de inventario.
- Se mantiene Draft; no se ha autorizado ni ejecutado merge o despliegue.

### Supabase — estado remoto comprobado en solo lectura

- Producción `hnlbbtnfmbnbkcgegufa`: `ACTIVE_HEALTHY`, PostgreSQL 17.6.1, 101 registros de migración, 8 Edge Functions activas enumeradas y 44 tablas enumeradas.
- Sandbox `xfrxvpzmderenmudegqt`: `ACTIVE_HEALTHY`, PostgreSQL 17.11, 109 registros de migración, 11 Edge Functions activas enumeradas y 39 tablas enumeradas.
- Las tablas enumeradas tienen RLS habilitado; no se encontró ninguna tabla WhatsApp en ninguno de los dos proyectos.
- No se encontraron Edge Functions `whatsapp-ai-webhook`, `whatsapp-ai-worker`, `whatsapp-ai-dispatcher`, `whatsapp-ai-human-queue` ni `whatsapp-handoff-push-dispatcher` desplegadas en Producción o Sandbox.
- Producción conserva `whatsapp-reserve-order` como función ACTIVE v13 con verify_jwt=true; se descargó su código desplegado y coincide exactamente con los dos archivos del repositorio. Su handler es el endpoint retirado: las peticiones no OPTIONS devuelven HTTP 410 `WHATSAPP_RESERVATION_ENDPOINT_RETIRED`; no hace reservas ni modifica inventario. No se invocó ni se alteró.
- El directorio de migraciones de Producción tiene 109 archivos y 2 colisiones locales de timestamp (`20261114010000`, `20261210180000`); solo 17 versiones coinciden exactamente con el historial remoto de 101. Sandbox tiene 101 archivos para 109 entradas remotas: 94 coincidencias exactas, 15 versiones remotas sin archivo local y 7 archivos locales sin registro remoto. Hay nombres similares con timestamps diferentes. Detalle y listas en `supabase-migration-history-state-20261226.md`.
- **No ejecutar** `db push`, `migration up`, `migration repair` ni aplicar directorios completos. Los historiales deben reconstruirse y conciliarse por entorno antes de desplegar SQL nuevo.

### Security Advisor — revisión de advertencias

- No se devolvieron hallazgos críticos en Producción ni Sandbox. Los checks Security, Performance y Health informaron estado complete.
- Producción: advertencias de 23 funciones SECURITY DEFINER ejecutables por anon, 84 ejecutables por authenticated, protección de contraseñas filtradas desactivada y 2 helpers con search_path mutable.
- Sandbox: advertencias de 20 funciones SECURITY DEFINER ejecutables por anon, 67 ejecutables por authenticated y protección de contraseñas filtradas desactivada.
- Las alertas de SECURITY DEFINER no equivalen automáticamente a una vulnerabilidad: incluyen RPC públicas necesarias para catálogo/cotización/COD y RPC administrativas protegidas en su cuerpo. Se verificó que `is_store_admin()` solo devuelve true si existe `auth.uid()` y coincide con `store_settings.admin_user_id`. No se revocaron permisos porque podría romper checkout/panel.
- Los dos helpers de historial de ventas señalados por search_path en Producción son funciones SQL STABLE invoker; su ACL revoca EXECUTE a PUBLIC, anon, authenticated y service_role. Las RPC externas que los llaman verifican `auth.uid()` y `is_store_admin()`. Aun así, el linter conserva la advertencia de search_path mutable y debe quedar como hardening pendiente en una migración futura después de reconciliar el historial.
- La protección de contraseñas filtradas está desactivada en ambos proyectos. La documentación vigente de Supabase indica que este control está disponible en Pro o superior; no se habilitó ni se cambió el plan, respetando la prohibición de activar facturación/Pro.

### Límites sin cambios

- Esta relectura fue de solo lectura: no se ejecutaron mutaciones SQL, aplicación de migraciones, despliegues Edge, cambios Auth, rotación/lectura de secretos, envío Meta/Telegram, compras ni llamadas a Wompi.
- No se tocaron pedidos, clientes, inventario, reservas, productos, datos productivos, archivos R2 ni configuración de pagos.
- WhatsApp sigue sin conexión oficial Meta y sus funciones/tablas no están desplegadas. No declarar bot operativo.
- Supabase continúa sin reconciliación segura de migraciones. No desplegar hasta resolverla.


---

## Actualización de cierre — 27-dic-2026

Esta actualización prevalece sobre los snapshots anteriores de este documento.

- PR #330 y PR #331 fueron integradas; PR #334 también fue integrada en `main` (HEAD `c93538ecc66e51acef735084c1315facb35989c1`). La consolidación de storefront/WhatsApp, la reconciliación Sandbox y la recuperación de fuentes Production quedaron incorporadas.
- Las migraciones de WhatsApp, atención humana, consentimiento/STOP-BAJA, recibos y handoff Push están aplicadas en ambos proyectos; las fuentes versionadas por entorno y sus huellas se están consolidando en PR #335. Las dos migraciones de bootstrap temporal están archivadas, no en el directorio activo.
- Se desplegaron seis Edge Functions de WhatsApp/Push en ambos proyectos. Las pruebas sin credenciales fueron rechazadas con 401; el GET de webhook sin token fue rechazado con 403. Las colas permanecen vacías, no hay jobs pg_cron de WhatsApp/Push y no se enviaron mensajes.
- El canal real sigue sin conectar: faltan credenciales verificadas de Meta/WhatsApp Business y no se confirmó una entrega real. El proveedor de IA tampoco se declara activo.
- Push permanece sin activar: `ADMIN_PUSH_ENABLED` en Vault de Producción está en `false`, no hay suscripciones y el dispatcher no tiene jobs. El endpoint temporal de bootstrap quedó protegido por JWT y devuelve 401 sin autorización.
- El módulo de seguimiento logístico existe en Producción y Sandbox con RLS y RPC administrativas; el panel tiene formulario e historial. No hay filas de seguimiento ni bitácora y falta una prueba autenticada con un pedido web existente.
- La reconciliación de fuentes SQL sigue parcial: 118 registros remotos en Producción y 126 en Sandbox; el workdir Sandbox conserva 118 fuentes aplicadas seguras, 4 pendientes y 8 versiones históricas explícitamente excluidas (6 Wompi protegidas y 2 bootstrap archivadas). No ejecutar db push ni reparar historial global.
- No se modificó Wompi, PSE, checkout, reservas, configuración de pagos, transacciones, pedidos, clientes ni inventario.

**Estado:** código y esquema avanzados e integrados en parte, pero Sirevya no puede declararse 100 % operativo todavía. La conexión Meta, scheduler, prueba real de WhatsApp, prueba admin de tracking y reconciliación histórica restante siguen abiertas.
