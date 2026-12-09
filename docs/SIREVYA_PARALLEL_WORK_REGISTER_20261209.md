# Sirevya — Registro de trabajo paralelo (9 de diciembre de 2026)

## Estado

- Trabajo independiente de la PR #187 de Manus.
- PR de este complemento: https://github.com/Baunsel21/variedades-jm-catalogo/pull/193
- Rama: `assist/sirevya-seo-category-landings-20261209`
- Base: `main` en el commit `809c60ffc448552e136485c8181faa2dbcc53395`.
- Estado: implementado y CI aprobado; pendiente integración coordinada.
- No se desplegó ni se modificó Supabase.

## Alcance implementado

Se agregaron landing pages estáticas para cada categoría que realmente tenga productos en el catálogo público:

- Ruta canónica: `/categorias/<slug>/`.
- Agrupación insensible a mayúsculas, espacios repetidos y acentos.
- Rechazo de categorías vacías, slugs inválidos y colisiones de rutas.
- Tarjetas con las imágenes y precios públicos existentes.
- Enlaces a las fichas de producto.
- Enlaces desde fichas de producto de vuelta a su categoría.
- Canonical, Open Graph, Twitter cards y datos estructurados CollectionPage, ItemList y BreadcrumbList.
- Inclusión de rutas de categoría en sitemap.
- Las fichas de producto enlazan de vuelta a su página de categoría.
- La página y su ItemList estructurado muestran como máximo 60 productos; si hay más, enlaza al filtro de categoría existente.
- Categorías con etiquetas que no generan un slug seguro no bloquean la generación de fichas de producto: se omite solo su landing y se conserva el texto de categoría.
- Diseño adaptable a escritorio y móvil.
- Muestra máximo 60 productos por landing; si hay más, ofrece enlace al catálogo filtrado.

## Archivos exclusivos

1. `scripts/generate_product_seo.mjs`
2. `tests/seo_prerender_regression.mjs`

No se modificaron `index.html`, `admin.html`, portada, CSS de tienda, builder Sandbox, carrito, checkout, Wompi, Telegram, Edge Functions ni migraciones.

## Pruebas

Workflow: `Build product SEO pages`

Resultado: PASS.

Incluye:
- Build de fixture para PR.
- Renderizado y navegación HTTP local de páginas de producto y categoría.
- Canonical, metadata y JSON-LD.
- Sanitización de contenido y URLs.
- Inclusión de categorías en sitemap.
- Prueba de aislamiento de almacenamiento Wompi.

El job de deployment queda omitido por diseño al ser una PR; no se publicó el cambio.

## Integración posterior

Cuando Manus termine su bloque de portada y preview:

1. Revisar que `main` no haya cambiado el generador SEO ni la prueba.
2. Revalidar el CI de esta PR.
3. Fusionar #193 como bloque independiente.
4. Ejecutar el workflow de publicación previsto para Pages cuando corresponda.
5. Comprobar una URL real, por ejemplo `https://sirevya.com.co/categorias/<slug>/`, usando una categoría que exista en el catálogo público.

## Límites conocidos

- Solo se generan categorías presentes en el catálogo público devuelto por `get_public_catalog`.
- Categorías sin productos públicos no generan una landing.
- No se agregan categorías ni productos inventados.
- El cambio es de SEO y descubrimiento; no modifica el catálogo dinámico, el administrador ni el flujo de venta.
