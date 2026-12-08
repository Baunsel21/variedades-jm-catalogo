# Sirevya — visual de portada y categorías Sandbox (08-dic-2026)

## Trabajo añadido a PR #159

Esta entrega amplía la implementación de portada ya existente sin editar los HTML privados del administrador ni el checkout.

### Previsualización visual aislada

- La ruta Sandbox puede activar el diseño local mediante el parámetro explícito `?visual-demo=1`.
- El modo requiere el marcador de entorno `sirevya-environment=sandbox`; Production no lo renderiza.
- No consulta Supabase ni necesita que `homepage_config` tenga banners/categorías guardados; se renderiza al cargar el DOM, aunque el catálogo todavía no haya terminado.
- El Hero utiliza el fondo editorial original `sandbox/assets/homepage-demo-hero.webp` (WebP optimizado, sin texto ni fotografía de producto) con texto editable encima y fallback accesible ante error de carga.
- Construye cuatro mosaicos de categorías y bloques de Más vendidos, Promociones y Ofertas especiales. Cada bloque incluye tres tarjetas visuales de demostración con texto «Producto por vincular», «Fotografía comercial pendiente» y «Precio pendiente del catálogo».
- En este modo se ocultan exclusivamente el catálogo técnico vacío, la pestaña `SANDBOX`, el contador de cero productos, la búsqueda, los filtros, los accesos a menú/carrito y el carrito. El pie de página y contacto siguen disponibles.
- No crea SKUs, productos, precios, stock, descuentos ni acciones de carrito/checkout. Los placeholders están marcados como demostración.
- Favoritos no se muestra como sección editorial en esta demo; se conserva la regla de mantenerlo oculto hasta que el comprador tenga favoritos reales.
- Las cuatro tarjetas de categoría siguen siendo ilustraciones vectoriales CSS, no fotografías de producto. Las imágenes comerciales aprobadas deben cargarse desde el administrador antes de publicar la portada final.
- Los bloques editoriales no simulan ofertas o productos: indican qué contenido debe configurarse y vincularse.

Archivos:
- `sandbox/storefront-homepage.js`
- `sandbox/storefront-homepage.css`
- `tests/storefront_homepage_visual_demo_regression.mjs`
- `.github/workflows/homepage-admin-layout-preview-check.yml`

### Metadatos de categorías en Sandbox

La tabla `public.categories` de Sandbox antes tenía únicamente la categoría técnica `Sandbox`, por lo que el selector del editor de portada no ofrecía las categorías reales del negocio.

Se añadieron solo cuatro nombres de categoría que ya existen en el catálogo comercial, sin copiar productos:

| ID Sandbox | Categoría | Orden |
|---:|---|---:|
| 1 | Sandbox (técnica) | 0 |
| 8 | CORSET | 100 |
| 7 | CINTURILLA | 200 |
| 5 | CADENA DE CUERPO | 300 |
| 6 | CAMISONES | 400 |

La categoría técnica `Sandbox` se conservó. No se copiaron productos, fotografías, inventario, precios, costos, clientes, pedidos ni movimientos.

Se añadió el script idempotente:
`supabase-sandbox/xfrxvpzmderenmudegqt/seeds/20261208_homepage_demo_categories.sql`

Este es un seed explícitamente Sandbox-only, no una migración. No debe moverse a `supabase/migrations` ni ejecutarse en Production.

**Importante:** agregar metadatos a `categories` solo habilita esos nombres para el selector administrativo de mosaicos. No crea inventario ni hace que aparezcan productos en la tienda pública. El catálogo Sandbox conserva únicamente sus dos SKU sintéticos de prueba, ambos en categoría `Sandbox`, y deben seguir excluidos de la experiencia comercial.

## Evidencia de CI

HEAD validado antes del seed SQL/documental:
`2943c8e24ea4ed19a70133cbe7488b82b64b4dda`

- Push #47994402304 — SUCCESS.
- PR #47994411285 — SUCCESS.
- Sandbox R2 regressions PR #47994411146 — SUCCESS.
- La ejecución de portada completó ambos jobs: `homepage-admin-regression` y `homepage-sql-scratch`.
- La nueva regresión `storefront_homepage_visual_demo_regression.mjs` pasó junto con las pruebas existentes de portada, almacenamiento, menú, filtros, accesibilidad y el validador general.
- El scratch SQL de portada y los tests de vida de imagen R2 pasaron en CI aislada.

HEAD probado de la rama: `192e07ea9ecbec3494ed7180adb2b272c41626d7`.

- Push #47996144739 — SUCCESS.
- PR #47996151944 — SUCCESS (incluye `storefront_homepage_visual_demo_regression.mjs`, `sandbox_homepage_category_seed_regression.mjs` y `node scripts/validate.mjs`).
- Sandbox R2 lifecycle #47996152027 — SUCCESS.
- Ambos jobs de portada (`homepage-admin-regression` y `homepage-sql-scratch`) terminaron en verde. El seed también pasó la regresión idempotente; los archivos se mantuvieron fuera de la ruta de migraciones de Producción.

Los commits de documentación posteriores no cambian la lógica probada. La rama no está fusionada ni desplegada.

## Activación de la vista

En un Preview que sirva los archivos actualizados de esta rama, abrir la URL Sandbox agregando:

`?visual-demo=1`

Ejemplo de ruta relativa:
`/sandbox/?visual-demo=1`

Si el Preview temporal todavía sirve los 12 archivos de staging antiguos, actualizar el staging para incluir los commits actuales de esta rama antes de esperar ver los cambios. No se modifica ni reinicia el Preview desde este commit.

## Pendientes para el cierre real

1. Manus debe entregar sus HTML privados de administrador Sandbox y la URL autenticada del puerto administrativo; esta rama no modifica esos archivos.
2. Probar que el panel autenticado cargue las categorías recién agregadas, elegir sus mosaicos y guardar/leer configuración persistente con las imágenes aprobadas.
3. Sustituir el fondo editorial de demostración del Hero por la campaña/fotografía final aprobada y cargar fotos comerciales reales de categorías desde el administrador; las ilustraciones CSS de categorías y las tarjetas skeleton no son mercancía.
4. Vincular productos reales únicamente después de que exista un catálogo comercial aprobado y un procedimiento seguro para datos Sandbox. No exponer precios, inventario o fotos de Production directamente en el Preview.
5. Actualizar el staging del Preview temporal desde el HEAD actual de PR #159 y abrir `/sandbox/?visual-demo=1`; el código está versionado y pasa CI, pero no se ha demostrado aún que el job temporal de Manus lo esté sirviendo.
6. Completar verificación E2E de administrador, PUT/DELETE autenticado R2 y Android físico.

## Límites

- No se modificó Production ni se consultó su información personal.
- No se copiaron datos de clientes, pedidos, costos, precios o inventario a Sandbox.
- No se cambiaron pagos online, Wompi, Telegram, secretos, DNS, Pages ni Worker.
- La configuración persistida de portada permaneció sin banners ni productos comerciales; el diseño de demostración se activa únicamente por parámetro explícito.
