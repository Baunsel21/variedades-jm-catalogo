# Sirevya — Registro independiente de corrección PWA (9 de diciembre de 2026)

## Estado
- PR: https://github.com/Baunsel21/variedades-jm-catalogo/pull/194
- Rama: `assist/sirevya-pwa-shell-cache-refresh-20261209`
- Base: `main` en `809c60ffc448552e136485c8181faa2dbcc53395`.
- Implementado y CI aprobado; pendiente integración coordinada y publicación.

## Problema detectado
La PR #192 rebrandeó `manifest.webmanifest` con el color rubí y fondo claro, pero el service worker continuaba usando `sirevya-shell-v1`. Como el manifiesto forma parte de la caché del shell y se sirve desde caché, dispositivos instalados podían conservar metadatos antiguos hasta que el service worker instalara una nueva versión.

## Cambio
- Incrementa el nombre de caché a `sirevya-shell-v2`.
- El evento install precarga otra vez offline page, manifest e iconos en una caché nueva.
- El evento activate elimina la caché anterior con el mismo prefijo.
- La navegación HTML de la tienda permanece network-first; el worker no almacena la home.
- No intercepta rutas desconocidas (incluido `/checkout`).

## Archivos exclusivos
1. `sw.js`
2. `tests/pwa_shell_cache_regression.mjs`
3. `.github/workflows/seo-pages.yml`

No modifica `index.html`, `admin.html`, portada, carrito, lógica de pago, Supabase, Edge Functions ni archivos que Manus modificó en PR #187.

## Validación
Workflow `Build product SEO pages`: PASS.
- Contrato de cache v2 y precarga del manifest.
- Limpieza de la caché v1.
- Navegación de tienda usando red.
- Checkout no interceptado.
- Build y regresiones de SEO/Wompi preservados.

Deployment omitido intencionalmente por ser una PR.

## Integración posterior
1. Comparar `sw.js` con main en el momento de integrar.
2. Revalidar CI.
3. Fusionar como bloque PWA separado.
4. Publicar por el flujo autorizado.
5. Verificar desde un dispositivo instalado que el service worker active la versión v2 y reciba los nuevos metadatos PWA.


## Hardening adicional de la regresión — 9 de diciembre de 2026

Se amplió `tests/pwa_shell_cache_regression.mjs` para verificar que el Service Worker no intercepte:

- Navegación de checkout en dominios externos de pago.
- Envíos POST a rutas de checkout.
- Solicitudes del manifiesto con query string, que deben ir a red y no reutilizar una copia posiblemente obsoleta.

Commit: `8eed72e2be75b7281e42d9cb717eaad7d86da571`.

La suite PWA quedó aprobada en GitHub Actions run #48246333601 (SUCCESS); el build y las pruebas del fallback offline, reintento, rutas externas y checkout finalizaron correctamente. El deploy permaneció SKIPPED.


Se añadió además una prueba de navegación offline: cuando falla la petición de la portada, el Service Worker debe servir `offline.html` desde la caché. Commit: `7b3c362a5b601faeb641fb450ee6de73b693f037`. La validación automatizada se ejecuta en el workflow de Pages.


## Acabado visual de la página sin conexión

La página `offline.html` también estaba conservando la identidad anterior (fondo casi negro y rojo intenso), aunque el manifiesto ya utiliza la paleta oficial Sirevya. Se alineó con el tema rubí/blush:

- Fondo claro y tarjeta blanca.
- Título borgoña y aviso suave de disponibilidad.
- Botón accesible «Intentar de nuevo» que recarga la página.
- `theme-color` alineado con el manifiesto (`#7b1730`).
- Se conserva `noindex,follow` y el mensaje que evita mostrar inventario o precios obsoletos.

La regresión PWA ahora inspecciona el contenido de `offline.html`, verifica la acción de reintento y rechaza los colores anteriores. El workflow observa `offline.html` tanto en PR como en push. El mock de Cache API se ajustó para registrar correctamente solicitudes recibidas como URL string.

**CI final:** run #48246333601 — SUCCESS. Build/artifact PASS; deploy SKIPPED.

Commits de implementación y guardas: `1da691ad9ba838a2de5cdebcaee395cec0b5b20e`, `c5b9e0db83d3bc69db69ea34afe17bab578b8a57`, `8d19154655aa9c87e85a509b477213e1571c3531`.


## Consistencia de color de tema PWA

El test del shell comprobará que `theme_color` del manifiesto, el `meta[name=theme-color]` del documento principal y el color de tema de `offline.html` permanezcan alineados. Se agregó `manifest.webmanifest` a los filtros de paths del workflow para ejecutar esta validación cuando cambie el manifiesto.


Última validación tras agregar la comprobación cruzada de color de tema entre `manifest.webmanifest`, `index.html` y `offline.html`: GitHub Actions run #48246859414 — **SUCCESS**; deploy SKIPPED.
