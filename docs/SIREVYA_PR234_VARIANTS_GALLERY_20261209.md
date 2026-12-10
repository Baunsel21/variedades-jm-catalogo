# Sirevya: variantes, galería y portada de Sandbox

Fecha: 9 de diciembre de 2026. Rama: `work/sirevya-connected-storefront-20261209`. PR #234 permanece Draft. No se fusionó ni publicó; Production no se modificó.

## Cambios funcionales

La selección de talla vuelve a resolver la imagen de la combinación color/talla y actualiza miniaturas, disponibilidad y aviso de stock. El carrito conserva cada combinación por separado y limita su cantidad al stock de esa combinación.

Se eliminó el manejo duplicado de flechas y Escape. Una pulsación mueve una sola fotografía. Escape cierra la galería sin cerrar al mismo tiempo la ficha. El header de Sandbox queda debajo de ficha, carrito y galería para no interceptar sus controles.

El logotipo vuelve a Inicio con la portada visible, en lugar de dejar el usuario en el catálogo. Las regresiones de navegador recorren inicio, producto, carrito, categoría, filtros y retorno a inicio en escritorio y móvil.

Se reutilizó selectivamente el menú/botón de PR #237: categorías sin estrellas, filtros fuera del menú y botón compacto «Filtrar» junto al contador. `sirevya-catalog-filter.css` coincide con su implementación; no se fusionó la rama #237 ni se modificaron los archivos comerciales de raíz.

La portada conserva hero imagen/vídeo, imágenes desktop/móvil, categorías con foto y las tres secciones comerciales configurables. Se corrigió el fallback cuando solo existe imagen móvil. Las pruebas ejecutan el renderer de tienda y aplican borradores del editor, incluidos productos, textos, orden y visibilidad.

## QA aislada

`/sandbox/qa/` usa seis productos sintéticos, una matriz de stock color/talla y tres imágenes locales de prueba. No representa inventario ni descuentos reales. `/sandbox/` mantiene su cliente y catálogo reales de Sandbox. `/demo/` continúa separado.

QA sustituye el SDK remoto por un adaptador local y bloquea RPC, Storage, Edge Functions y solicitudes externas. Carrito, checkout legacy, borrador contraentrega, promociones y sesión de marketing tienen namespace `sirevya:synthetic-qa:v1:*`; no cargan ni alteran el almacenamiento del Sandbox real. El test siembra centinelas y verifica que sobrevivan a las interacciones y recargas.

## Pruebas locales aprobadas

- Playwright HTTPS: 1440×1000 y 390×844, sin errores de página ni intentos de escritura remota. Fotos locales cargadas, tres secciones visibles, stock cruzado, agotados, imagen por talla, miniaturas, flechas, teclado, gesto táctil sintético, límites/persistencia/eliminación del carrito, menú, filtros, orden y regreso a Inicio.
- Playwright por HTTP local: ambos viewports aprobados con el mismo servidor estático previsto para CI. La comprobación visual de carga de imágenes HTTPS queda separada del recorrido funcional HTTP; no se debilitó el sanitizador.
- `sandbox_detail_variants_gallery_regression.mjs`, `sandbox_gallery_keyboard_integration_regression.mjs` y `sandbox_catalog_filter_drawer_separation_regression.mjs`: PASS.
- `storefront_homepage_runtime_regression.mjs` y `storefront_homepage_presentation_admin_regression.mjs`: PASS; el segundo incluye PostgreSQL 17 scratch de portada.
- `variant_hex_persistence_roundtrip_mock_regression.mjs` y `run_variant_hex_postgres_roundtrip.sh`: PASS. La prueba PostgreSQL usa JSONB sintético en una base local desechable, no Supabase remoto.
- `sandbox_synthetic_qa_build_regression.mjs`, `connected_preview_build_regression.mjs` y `configurable_home_preview_build_regression.mjs`: PASS.
- Build estático, scripts inline de las rutas real y sintética, sintaxis JS/Python, YAML y `git diff --check`: PASS. Sin diff en `index.html`, `admin.html` ni los scripts/estilos comerciales de raíz.

CI incorpora Python 3.12, Playwright 1.65.3, Chromium y el recorrido browser. El estado del SHA publicado en la rama debe consultarse en los checks reales de PR #234, no deducirse de estas pruebas locales.

## Archivos de implementación

`sandbox/index.html`, `sandbox/storefront-homepage.js`, `sandbox/storefront-experience.css`, `sirevya-catalog-filter.css`, `sandbox/_preview/preview-sdk.js` y `scripts/build_configurable_home_preview.mjs`.

Se añaden fixture sintético, cinco regresiones de runtime/build/UI y el test Python. Se actualizan los adaptadores mock/PostgreSQL del test de variantes para respetar el readback de ID que ya exige el guardado real del editor y la aserción de presentación de portada. El workflow solo ejecuta pruebas; no publica.

## Pendientes que requieren datos o intervención

Los dos productos reales de Sandbox no tienen variantes ni fotos adicionales. Su inventario no se alteró para fabricar una prueba. La selección/galería múltiple está validada con fixtures; falta repetirla con datos reales adecuados y comprobar CRUD autenticado de imágenes del editor de productos.

Guardar, recargar y restaurar portada por RPC, subida WebP y readback reales ya pasaron en la ronda autenticada anterior. No se presentan como una nueva prueba de esta fase. Otra ronda remota requiere que el propietario vuelva a iniciar sesión en `/sandbox/_admin.html`.

Promociones y Ofertas especiales reales permanecen inactivas hasta contar con contenido comercial real. Las tres secciones sí se ejercitan activas en QA. PSE/Wompi, Telegram y Android físico conservan sus validaciones externas pendientes; no hubo pedidos ni pagos.

## Revisión de la tienda

Abrir la pestaña Vista previa de la tarea: `/sandbox/` es la tienda conectada, `/sandbox/qa/` es la prueba sintética claramente rotulada y `/sandbox/_admin.html` es el editor privado. La publicación automática permanece desactivada.
