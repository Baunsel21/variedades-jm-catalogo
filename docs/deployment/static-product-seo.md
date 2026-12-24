# Páginas SEO estáticas por producto

## Qué genera

`scripts/generate_product_seo.mjs` consume la RPC pública `get_public_catalog_readonly()`, pagina la lectura sin usar service-role y proyecta únicamente los campos públicos permitidos. Construye `/productos/<uuid>/index.html` para cada producto disponible y agrega páginas estáticas `/categorias/<slug>/` con los productos disponibles de cada categoría. La salida incluye título y descripción, canonical absoluto, Open Graph, Twitter metadata, JSON-LD, imagen HTTPS cuando existe y enlace al storefront actual. El generador limita la disponibilidad al menor valor entre el agregado y el stock de variantes; respeta `quantity=0` aunque sobrevivan variantes antiguas positivas.

Las rutas existentes —incluida `/?producto=<uuid>`— no se eliminan ni se redirigen. Las páginas generadas se prueban con fixture sintético; el generador no incorpora campos arbitrarios de la RPC, ni credenciales privadas, ni cambia `sitemap.xml` en la raíz del repositorio durante las pruebas.

## Estado de publicación y dependencia

La API de GitHub Pages informa `build_type=workflow`, dominio `sirevya.com.co` y HTTPS forzado. El run [51524548805](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/51524548805), ejecutado sobre `main` en `b9971449d94f42e1a75518db07273d405bbe71f2`, terminó con build y deploy exitosos. La portada oficial respondió HTTP 200 y su contenido fue byte por byte igual a `main:index.html`. El sitemap publicado contenía 86 URLs y todas respondieron HTTP 200.

`.github/workflows/seo-pages.yml` crea un artifact con la RPC readonly pública y no necesita service-role ni secretos nuevos. Los eventos `pull_request` solo generan páginas con fixture y no despliegan. El schedule diario a las 08:23 UTC genera un artifact, pero no publica por sí solo. El deploy se ejecuta en un `push` a `main` o en `workflow_dispatch`, si `SIREVYA_PAGES_ACTIONS_ENABLED=true` y la API de Pages confirma `build_type=workflow`.

El intento de leer la variable de Actions devolvió HTTP 403; su valor no fue expuesto. El deploy exitoso de `push` confirma que las condiciones del workflow se cumplieron en ese run. Durante Fase B no se cambiaron Pages, DNS, Cloudflare, Supabase ni recursos externos.

## Revisión previa del workflow y artifact

La comprobación histórica de la PR #129 verificó el build de `pull_request`: el job `build` terminó `success`, `deploy` quedó `skipped` y el artifact utilizó productos sintéticos. Ese comportamiento de revisión se conserva. La publicación actual se comprobó por separado con el run de `push` indicado arriba.

El workflow tiene permiso global `contents: read`; solo el job de despliegue solicita `pages: write` e `id-token: write`. El environment `github-pages` restringe ramas a `main`, permite bypass administrativo y no exige aprobación de revisor en los metadatos consultados. No se modificó esa protección.

El run de `push` construyó el catálogo SEO y desplegó Pages. El runbook no asume que el schedule publique cambios de catálogo por sí solo.

## Reversión

Si se requiere revertir Pages a publicación desde rama, primero deshabilitar el gate `SIREVYA_PAGES_ACTIONS_ENABLED` con una cuenta autorizada y cancelar cualquier deploy en curso. Luego cambiar Pages a `Deploy from a branch → main → /(root)`. Mantener el `CNAME` y el dominio; no hace falta tocar DNS, Cloudflare ni eliminar el workflow. Comprobar `/`, `/admin.html`, `/robots.txt`, `/sitemap.xml` y una URL `/?producto=<id>`. Las rutas estáticas `/productos/<uuid>/` y `/categorias/<slug>/` ya no se servirían desde el artifact tras la reversión.

## Pruebas

La regresión `tests/seo_prerender_regression.mjs` comprueba generación de páginas, canonical y metadatos, JSON-LD, escaping, imágenes HTTPS, exclusión de campos ajenos, sitemap y navegación HTTP local. Usa solo fixtures sintéticos. La compilación de JavaScript se valida con Node; no se prueban pagos, pedidos ni escrituras en Supabase.
