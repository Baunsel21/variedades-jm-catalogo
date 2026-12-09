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

## Complemento visual y accesibilidad — revisión paralela

Se añadió una mejora acotada a las páginas SEO generadas, sin tocar la portada principal, el administrador ni los archivos que Manus está modificando:

- La ficha SEO de producto adopta la paleta rubí y blush de Sirevya; elimina el acento dorado/crema anterior.
- Las páginas SEO de producto y categoría muestran indicadores `:focus-visible` de alto contraste para navegación por teclado.
- Se amplió `tests/seo_prerender_regression.mjs` para comprobar la paleta y los estados de foco generados.
- Archivos modificados: `scripts/generate_product_seo.mjs` y `tests/seo_prerender_regression.mjs`.
- Commits: `da7ac74e418b0550caa88a7a4c8a925c9984651c` y `b4a28195ce65320e0cf757777700cb966f3361db`.
- Validación pendiente: el workflow de CI debe volver a ejecutar el test actualizado; no se declara PASS hasta ver el nuevo resultado.

## Seguridad: lectura del catálogo para generación SEO

Durante la revisión de la definición SQL de `public.get_public_catalog()` en el repositorio se confirmó que su cuerpo ejecuta `PERFORM public.cleanup_inventory_reservations()` antes del SELECT. Esa RPC no es de solo lectura y no debe invocarse desde un proceso de generación de páginas.

Se corrigió `scripts/generate_product_seo.mjs` para consultar exclusivamente `public.get_public_catalog_readonly()`. La nueva constante es explícita y la regresión comprueba el endpoint. No se añadió ni desplegó una migración para crear esa RPC: el SQL y sus permisos necesitan una revisión controlada y el gate de respaldo/restauración antes de tocar Producción.

**Consecuencia deliberada:** el build basado en el catálogo remoto fallará de forma segura con HTTP no exitoso mientras no exista una RPC de solo lectura verificada. El build de fixture para PR sigue disponible. No se debe volver a apuntar al RPC mutante como workaround.

Commits: `975d743cbc4fe5c1407744ba07aaeba3162a408b` y `7b5b9f0019ec1fa1367f589249ee3b0441fc263e`.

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


Validación final del gate read-only y landing pages: GitHub Actions run #48246355953 terminó **SUCCESS**. Se aprobaron el build de fixture, las regresiones de SEO y el aislamiento de entorno Wompi. El paso de build basado en catálogo remoto quedó SKIPPED en PR y el deploy también quedó SKIPPED; no se ejecutó ninguna RPC de catálogo remota.


## Datos estructurados enriquecidos en categorías

Las páginas de categoría ahora incluyen SKU cuando el catálogo público lo proporciona y un objeto `Offer` con moneda COP, precio y vendedor únicamente cuando `sale_price` se normaliza como entero COP válido. Los productos sin precio no reciben un `Offer` inventado. Los enlaces canónicos de los objetos Product y Offer apuntan a la misma ficha pública. Se ampliará la regresión JSON-LD para comprobar estos casos.

Commit: `7dbf08d5a3fc2910e6e1a2da52a499fadcac539e`.
