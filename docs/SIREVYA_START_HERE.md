# Sirevya — lee aquí primero

Última actualización verificada: 8 de diciembre de 2026 (Colombia). Estado de integración ampliado en `docs/SIREVYA_PARALLEL_HANDOFF_20261208.md` (sección «Continuación ChatGPT — 8 dic 2026»).

## Si vienes de una conversación nueva

El usuario puede decir solamente: **«Lee el contexto de Sirevya y continúa»**.

1. Lee [CONTEXTO MAESTRO](SIREVYA_CONTEXT.md).
2. Lee el último bloque de [BITÁCORA TÉCNICA](SIREVYA_PARALLEL_HANDOFF_20261206.md).
3. Verifica en GitHub HEAD, PR #159, PR #160 y las Actions más recientes.
4. No pidas al usuario que vuelva a explicar el proyecto.
5. No repitas tareas ni pruebas ya marcadas como completadas.
6. Continúa con el siguiente pendiente seguro.

El CONTEXTO MAESTRO es la fuente canónica de objetivos, decisiones, arquitectura, tareas hechas, pendientes y límites de seguridad. Este archivo solo sirve como entrada rápida.

## Estado GitHub actual

- Repositorio: [Baunsel21/variedades-jm-catalogo](https://github.com/Baunsel21/variedades-jm-catalogo)
- PR principal: [#159 — Draft](https://github.com/Baunsel21/variedades-jm-catalogo/pull/159), abierto, no fusionado.
- Rama: `assist/sirevya-homepage-admin-layout-preview-20261206`.
- Base: `integrate/sirevya-unified-closure-20261203`.
- HEAD remoto verificado al cierre de esta continuación: `192e07ea9ecbec3494ed7180adb2b272c41626d7` (código/seed y pruebas visuales; el HEAD puede avanzar con documentación posterior).
- GitHub Actions para el HEAD `192e07e`: **PASS** en [PR #47996151944](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/47996151944), [push #47996144739](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/47996144739) y [R2 #47996152027](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/47996152027). Incluyen la regresión de preview visual, seed de categorías, validador general y SQL scratch de portada.
- PR Android separado: [#160 — Draft](https://github.com/Baunsel21/variedades-jm-catalogo/pull/160), base `main`. Se solapa con #159 en `admin.html`; no integrar ambos acumulativamente.

## Hecho y verificado

- Portada dinámica Sandbox: Hero imagen/video, categorías destacadas y secciones Más vendidos, Promociones, Favoritos y Ofertas especiales.
- Modo de previsualización visual local para Sandbox (`/sandbox/?visual-demo=1`): Hero con fondo WebP editorial original `sandbox/assets/homepage-demo-hero.webp`, cuatro categorías, 9 tarjetas de demostración y bloques Más vendidos/Promociones/Ofertas especiales; no consulta RPC ni muestra productos/precios/checkout ficticios. Oculta el catálogo técnico vacío y el carrito únicamente en ese modo.
- Metadatos de categorías creados en Sandbox para Corset (id 8, sort_order 100), Cinturilla (id 7, sort_order 200), Cadena de cuerpo (id 5, sort_order 300) y Camisones (id 6, sort_order 400). La categoría técnica `Sandbox` se conserva aparte con sort_order 0. Solo nombres/orden; no se copiaron productos, imágenes, inventario ni precios. Seed reproducible: `supabase-sandbox/xfrxvpzmderenmudegqt/seeds/20261208_homepage_demo_categories.sql`.
- Estilo boutique blanco/carbón/rojo rubí; WhatsApp conserva verde.
- Catálogo simplificado: nombre, precio y corazón; sin carrito individual ni referencia interna visible.
- Drawer móvil centrado en categorías, sin estrellas decorativas ni accesos duplicados; filtros reales permanecen en el panel del catálogo (fuera del drawer).
- Accesibilidad del drawer: grupo con nombre, `aria-pressed`, foco restaurado al cerrar.
- Favoritos: filtro oculto con cero elementos, visible después del primer favorito.
- Fallbacks visuales para imágenes ausentes o fallidas.
- Aislamiento de claves de navegador Production/Sandbox para favoritos, COD y promociones; claves legacy de Producción preservadas.
- Worker R2 Sandbox y migración de guard/lock versionados en la rama; las regresiones de Worker y PostgreSQL 17 scratch cubren concurrencia, referencias, leases, permisos y fallos fail-closed.
- Worker `sirevya-images-sandbox` desplegado exclusivamente en Sandbox: versión 2 `74272adf-4abf-495c-a756-2802cd295520`, 100% de tráfico; el módulo activo coincide byte por byte (23.049 bytes, SHA-256 `6b37fcfe1b218e82b851f96a7a78b8139ba301c2d3c89fafb44f2b88fb147342`). `/health` respondió 200 con el proyecto y bucket Sandbox.
- El Worker restringe CORS al origen exacto de Preview (preflight permitido 204; origen parecido rechazado 403); la ruta administrativa exacta exige autenticación (401 sin token) y una ruta parecida se rechaza (405).
- El módulo del editor de portada y los RPC administrativos están implementados; el código vuelve a leer la configuración persistida y compara el resultado antes de confirmar. La vista previa local incluye mapa DEMO no publicable. Falta E2E en el HTML privado autenticado que Manus mantiene fuera del repositorio.
- Mejoras posteriores: control de filtros real en el catálogo, corazones de favoritos y marca WhatsApp corregidos, fallbacks accesibles de imágenes rotas/ausentes, drawer móvil con `aria-pressed` y retorno de foco.
- CI remoto verificado en HEAD de código `12af4385c2ee997217bb80a794eb7ac0537ab9a6`: push #47997304417 y PR #47997312551 SUCCESS (homepage-admin-regression y homepage-sql-scratch); R2 Sandbox #47997312585 SUCCESS. Incluye el seed de categorías validado con PostgreSQL 17 scratch.

## Pendientes reales — no declarar el proyecto terminado

1. La migración R2 ya estaba aplicada exclusivamente en Sandbox como versión remota `20261207033159_sandbox_r2_image_deletion_serialization`; el archivo local se alineó a ese prefijo y conserva exactamente el mismo SQL (SHA-256 `73735ea916056047c91e97b657b8d73c254115bf1606f3a6e5e9a3cdd67b072c`). No se reaplicó.
2. Ejecutar PUT/DELETE autenticado real en R2 Sandbox con objeto sintético: **pendiente**, porque esta sesión no dispone de una sesión administrativa ni de autorización para crear una referencia de prueba. Las pruebas de HTTP hechas fueron negativas y no tocaron R2.
3. Prueba física Android: seleccionar, reemplazar y eliminar imágenes principales, galerías, guías y variantes.
4. Revisar y conciliar el HTML privado del administrador Sandbox que Manus no versionó aquí.
5. Verificar el guardado y la lectura autenticada de la portada desde el administrador privado en navegador real.
6. Crear preview realmente aislado por origen, no solo `/sandbox/` en el mismo origen.
7. Cargar contenido comercial real aprobado; no mostrar SKU sintéticos ni inventar productos/promociones.
8. Actualizar el staging del Preview temporal desde el HEAD vigente de PR #159 para que se pueda abrir `/sandbox/?visual-demo=1`; la ruta demo está versionada y probada, pero aún no se ha demostrado que el proceso temporal de Manus esté sirviendo esta revisión.
9. Sustituir el fondo editorial y las ilustraciones de demo por fotografías de producto/campaña aprobadas desde el panel; las tarjetas de muestra no son inventario real.

## Límites

No merge, publicación de la tienda, Pages/DNS ni despliegue a Producción. En esta continuación se desplegó solamente el Worker Sandbox `sirevya-images-sandbox`; la migración ya aplicada no se volvió a ejecutar. No hubo PUT/DELETE autenticado ni operación de objeto R2. No tocar secretos, Wompi/pagos, compras, pedidos, reservas ni inventario. No tocar Producción. No sobrescribir archivos privados de Manus; integrar diffs por hunks. No confundir CI remota previa con las pruebas scratch o con una prueba física Android.

## Para Manus

Usar Manus 2.0. Antes de tocar nada, leer CONTEXTO MAESTRO y BITÁCORA, verificar HEAD y comparar diffs. No repetir lo ya completado. Concentrarse solo en Worker R2, administrador privado Sandbox, preview aislado y pruebas reales Android/R2. Devolver patch/diff exacto, SHA por archivo, evidencia de pruebas y confirmación de que Producción no fue tocada.


## Estado de auditoría — 07-dic-2026
- Organización Supabase Variedades JM: plan Free, dos proyectos activos (límite de dos).
- Producción `hnlbbtnfmbnbkcgegufa`: ACTIVE_HEALTHY, DB ~43 MB, Supabase Storage ~77.2 MB.
- Sandbox `xfrxvpzmderenmudegqt`: ACTIVE_HEALTHY, DB ~39 MB, Supabase Storage ~0.05 MB.
- No aparecieron HTTP 402 en los logs consultados de las últimas 24 h; ambos proyectos están saludables. El panel no expone a esta sesión el consumo mensual exacto de egress, Edge Functions o Realtime; revisar Usage Dashboard y cualquier aviso/grace period anterior.
- Telegram Producción: enabled/ready, 70 enviados, 2 dead, última entrega 29-nov; Sandbox disabled y outbox vacío. Falta envío real reciente autorizado.
- WebP: conversión implementada para fotos, galerías, guías y variantes; CI PASS. Falta prueba física Android y subida R2 real.
- Combos: tablas/RPC/UI implementadas, pero 0 combos configurados en ambos proyectos. Producción tiene 4 categorías y 90 productos; Sandbox mantiene 2 SKU sintéticos y 5 filas de categorías (4 etiquetas de metadatos comerciales más la categoría técnica Sandbox). No se copiaron productos ni medios.
- Wompi Producción: pagos online siguen deshabilitados; 123 pedidos PENDING antiguos, 119 sin intento enlazado al ledger nuevo. Sandbox: 11 APPROVED, 16 PENDING y 6 webhooks procesados. No limpiar ni cancelar pendientes sin conciliación con Wompi.
- Sin hallazgos críticos de Supabase; persisten avisos del linter sobre funciones SECURITY DEFINER y protección de contraseñas filtradas deshabilitada.
- PR #159 sigue Draft/no merge; PR #160 sigue Draft y se solapa en `admin.html`. No desplegar ni integrar sin conciliar.
