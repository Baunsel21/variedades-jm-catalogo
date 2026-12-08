# Sirevya — acabado visual de referencia para Preview Sandbox

Fecha: 8 de diciembre de 2026

## Objetivo

Acercar el modo DEMO del Preview aislado al modelo visual elegido por el propietario: Hero claro rosa/blush con texto vino, navegación de secciones, cuatro mosaicos de categorías (Corsets, Lencería, Bodys, Conjuntos), cuatro tarjetas por bloque y presentación responsive.

## Archivos nuevos

Las imágenes `sandbox/assets/reference-demo/reference-hero-model.webp` y `sandbox/assets/reference-demo/category-product-atlas.webp` son recortes preparados a partir de la imagen de referencia compartida por el propietario. Se usan exclusivamente para evaluar el diseño y no deben confundirse con fotografías comerciales de inventario. Deben reemplazarse por medios de producto autorizados antes de activar catálogo, precio o compra.

- sandbox/storefront-reference-demo.css
- sandbox/storefront-reference-demo.js

## Activación

Estos recursos se inyectan únicamente en el artefacto raíz generado por scripts/build_sandbox_preview.mjs. No se añaden al storefront Production ni alteran el catálogo normal de /sandbox/.

La lógica verifica el marcador meta sirevya-environment=sandbox y el origen de Preview aislado o el parámetro ?visual-demo=1. Solo entonces cambia texto y etiquetas de la vista DEMO; no crea registros ni modifica Supabase.

## Qué cambia visualmente

- Hero con fondo claro, texto color vino, mensaje “Moda íntima que realza tu estilo” y CTA rubí.
- Categorías de referencia: Corsets, Lencería, Bodys y Conjuntos.
- Barra de navegación de secciones: Más vendidos, Promociones, Novedades y Ofertas.
- Nueva sección de Novedades en estado ilustrativo.
- Cuatro tarjetas de muestra por bloque con tratamientos visuales distintos, sin SKU, precio o acciones de compra.
- Ajustes de escritorio/móvil, foco visible y movimiento reducido.
- El panel administrativo y sus HTML permanecen intactos; el editor original de portada se conserva.

## Límite comercial

Las tarjetas e ilustraciones son placeholders. No son fotografías de inventario real ni productos vendibles. La vista DEMO muestra “Precio por configurar” y no introduce carrito ni checkout. Para lograr una coincidencia fotográfica completa con la imagen de referencia, el administrador debe cargar las fotografías comerciales reales aprobadas y vincular categorías/productos existentes. No se copian productos, precios, stock, imágenes ni datos personales de Producción a Sandbox.

## Validación

El empaquetador verifica que los dos archivos existan, que queden incluidos en el bundle y que el HTML aislado los cargue. La regresión también verifica navegación superior, franja de confianza y las cuatro variaciones de tarjeta. La regresión del empaquetado verifica los textos, CSS rubí, responsive y que no se añadan precios ni compra. El workflow que valida esta mejora es el de PR #162.

## Seguridad

No cambia checkout, pagos, Supabase, R2, Worker, Wompi, Telegram, pedidos, inventario, reservas, autenticación, secretos, Producción, Pages de Producción ni DNS. No hace despliegue automático. El Preview sigue noindex/nofollow.

## Elementos de cabecera en modo DEMO

La capa añade una cabecera Sirevya con marca, buscador ilustrativo, contador de favoritos temporales y acceso visual al carrito. El buscador no consulta productos ni inventa resultados: informa que el catálogo se conectará al completar la integración. El carrito no permite comprar en modo DEMO. Los corazones permiten probar la interacción local, pero no persisten entre sesiones.


## Última entrega visual validada

- HEAD de PR #165: `a0fcf1d20d887f028f12f30f68599feb7f7dcb30`.
- Hero: recorte de modelo en `assets/reference-demo/reference-hero-model.webp`.
- Categorías/tarjetas: atlas cuadrado `assets/reference-demo/category-product-atlas.webp`, con cuatro zonas de imagen.
- Cabecera: marca, búsqueda local de tarjetas/etiquetas DEMO, favoritos temporales con contador y carrito informativo sin compra.
- Ticker: compra segura, envíos nacionales y contraentrega en ciudades habilitadas.
- Workflow #48008611997: build y regresión de seguridad/completitud **SUCCESS**; publicación **SKIPPED**.
- Artefacto: `sirevya-sandbox-preview-site`, 252,028 bytes, SHA-256 `3f317d73c18e70900cbcee2e2f99e14a81d47451d629335f1b08422208faa3e0`.

El artefacto es un Preview no comercial. La prueba verifica la construcción y el aislamiento estático, no sustituye navegación visual real ni pruebas con el catálogo de la cuenta.


## Interacciones de demostración terminadas

- Búsqueda de muestra con filtrado local de tarjetas y categorías, contador de coincidencias y botón para limpiar búsqueda.
- Filtro de categorías: Corsets, Lencería, Bodys y Conjuntos; permite activar y quitar la categoría.
- Favoritos: hearts por tarjeta, contador en el encabezado y filtro para mostrar solo los favoritos temporales.
- Vista rápida de producto con diálogo accesible, cierre, retorno de foco y mensaje explícito de no disponibilidad comercial.
- Todas las tarjetas se mantienen como muestras ilustrativas: no existe operación de compra, no se guarda estado y no se consulta backend.

## Rutas de recursos del bundle raíz

El empaquetador #162 mueve el sitio desde /sandbox/ a la raíz del Preview y reescribe las rutas del HTML. Por tanto, los recursos de la capa de referencia usan rutas raíz:
- `/assets/reference-demo/reference-hero-model.webp`
- `/assets/reference-demo/category-product-atlas.webp`

No cambiar estas rutas a `/sandbox/assets/...`; el CSS y el enhancer se copian sin esa reescritura de texto.


## Última iteración funcional — 8 de diciembre

- HEAD actual de PR #165: `3801eb54fb1d241ddb16ed765a7710637cf817f3`.
- Búsqueda local: filtra tarjetas y categorías, permite limpiar, reporta resultados y ofrece estado vacío.
- Categorías: filtra tarjetas de ejemplo por Corsets, Lencería, Bodys y Conjuntos; permite desactivar el filtro.
- Favoritos: contador, toggle de mostrar solo favoritos y combinación segura con el resto de filtros.
- Vista rápida: `dialog` nativo, nombre de tarjeta, arte ilustrativo, aviso no comercial, cierre y restitución del foco.
- Recursos: imágenes en rutas raíz `/assets/reference-demo/...`.
- CI #48127938409: **SUCCESS** build + verificación de aislamiento y completitud; deploy SKIPPED.
- Artefacto `sirevya-sandbox-preview-site`: 254,039 bytes, SHA-256 `597bc1145144076fb81e1051c97c79aaa97946be558168bb6956343cc80ea58a`.

No sustituye validación visual real en navegador ni datos comerciales reales. Búsqueda, filtros y favoritos son locales a la demostración, no llaman backend ni persisten.
