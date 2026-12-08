# Sirevya — readiness de contenido Sandbox (08-dic-2026)

## Propósito

Registrar el diagnóstico de solo lectura realizado para explicar por qué el Preview Sandbox puede abrir, pero mostrar cero productos y no presentar una portada comercial completa. Este documento complementa el trabajo de portada ya existente en PR #159; no reemplaza ni modifica ese código.

## Estado verificado de Sandbox

Consulta de solo lectura al proyecto Supabase Sandbox el 08-dic-2026:

- Proyecto: estado `ACTIVE_HEALTHY`, PostgreSQL 17.11.
- `public.products`: 2 registros; ambos son SKU sintéticos de prueba Wompi (`SBX-WOMPI-001` y `SBX-WOMPI-002`), con categoría `Sandbox`.
- Ambos registros tienen stock positivo y un `image_url`, pero son datos de prueba y no deben aparecer como mercancía vendible.
- `public.categories`: 1 registro correspondiente al contexto Sandbox; no hay categorías comerciales configuradas.
- `public.product_images`: 0 registros.
- `public.storefront_product_combos`: 0 registros.
- `public.storefront_coupons`: 0 registros.
- `public.store_settings.homepage_config`: versión 1, cero banners, cero categorías editoriales y cuatro secciones editoriales desactivadas (`best_sellers`, `promotions`, `favorites`, `special_offers`), todas con listas de productos vacías.

### Interpretación

El catálogo vacío que se ve en el Preview es coherente con las reglas de seguridad del storefront: el código de la portada omite explícitamente los SKU sintéticos Wompi Sandbox. No es correcto hacer que esos dos SKU aparezcan como productos comerciales solo para llenar la pantalla.

La estructura visual/dinámica de la portada ya está implementada en la rama de PR #159. Su configuración de contenido está vacía y el conjunto de datos comerciales de Sandbox no contiene inventario real suficiente para poblarla.

## Categorías comerciales observadas en Producción (solo lectura)

Consulta agregada por categoría sobre `public.products`, sin leer datos de clientes ni transferir registros:

| Categoría | Productos | En stock | Con imagen |
|---|---:|---:|---:|
| CORSET | 53 | 47 | 52 |
| CINTURILLA | 13 | 11 | 13 |
| CADENA DE CUERPO | 22 | 22 | 22 |
| CAMISONES | 2 | 2 | 2 |
| **Total** | **90** | **82** | **89** |

Estos nombres son la clasificación observada en el catálogo real. No se deben convertir automáticamente en datos de Sandbox ni inferir más categorías como Lencería, Bodys o Conjuntos sin revisar los registros reales y la decisión comercial del propietario.

## Qué significa para el Preview

Para que el Preview muestre la experiencia completa sin inventar mercancía, se necesita una fuente de demostración segura y explícita. Opciones aceptables:

1. El administrador Sandbox, autenticado, crea la configuración editorial con nombres de categorías y contenido/medios de demostración aprobados, sin publicar pedidos ni alterar inventario comercial.
2. Se prepara un catálogo demo separado y claramente etiquetado, con productos ficticios sin posibilidad de compra, sin datos personales y sin reutilizar precios/stock como si fueran oferta real.
3. Se realiza una copia sanitizada y aprobada de los datos comerciales solo cuando exista un procedimiento explícito que excluya clientes, pedidos, pagos, movimientos, costos sensibles, credenciales y demás datos no necesarios. No se hizo esa copia en esta tarea.

No usar los dos SKU de prueba Wompi como relleno de la tienda ni habilitar acciones de checkout sobre un catálogo de demostración.

## Trabajo de código ya presente en PR #159

La rama `assist/sirevya-homepage-admin-layout-preview-20261206` contiene, entre otros:

- `sandbox/storefront-homepage.js`: renderer dinámico de Hero, categorías y secciones editoriales; valida URLs, maneja fallbacks de imagen y excluye SKU sintéticos de Wompi.
- `sandbox/storefront-homepage.css`: presentación editorial adaptable en paleta blanco/carbón/rubí.
- `storefront-homepage-admin.js`: módulo de administración de la configuración de portada.
- Migraciones y pruebas aisladas para la configuración de portada y video.
- Pruebas del contrato de portada, editor, fallback visual, filtros, aislamiento de almacenamiento y navegación móvil.

La existencia de esos archivos y pruebas no demuestra por sí sola que el Preview temporal esté sirviendo esa misma revisión ni que una sesión real del administrador haya guardado y recuperado contenido.

## Siguientes pasos técnicos seguros

- Confirmar que el servidor Preview sirve el commit y los archivos exactos de la rama de integración prevista; el job temporal de Manus había reportado 12 archivos de staging, pero no confirmó que fueran el bundle de PR #159.
- En el panel privado Sandbox, comprobar autenticación y permisos antes de guardar.
- Guardar con el administrador una configuración editorial de prueba no comercial, con banners y tarjetas que tengan recursos de demostración aprobados.
- Comprobar lectura posterior de la configuración mediante el RPC público de Sandbox y que el renderer la muestre.
- Validar las categorías reales como nomenclatura de referencia; no copiar automáticamente inventario ni medios desde Producción.
- Mantener `noindex,nofollow`, aislamiento Sandbox y ausencia de rutas/credenciales privadas en el host público.
- No modificar los HTML privados que Manus mantiene fuera del repositorio hasta recibir su diff.

## Límites y seguridad

- Solo se ejecutaron consultas de lectura. No se modificaron tablas, productos, categorías, configuración de portada, inventario ni pedidos.
- No se copiaron datos o imágenes de Producción a Sandbox.
- No se crearon categorías, productos, promociones o combos ficticios en la base de datos.
- No se cambió Wompi, Telegram, pagos, secretos, Storage, Worker, Pages, DNS ni la configuración de Producción.
- Este diagnóstico no es una prueba E2E del panel ni del dispositivo Android; esas verificaciones siguen pendientes.

## Referencias de implementación

- PR #159: https://github.com/Baunsel21/variedades-jm-catalogo/pull/159
- PR #160 (hotfix aislado de lectura de imágenes Android): https://github.com/Baunsel21/variedades-jm-catalogo/pull/160
