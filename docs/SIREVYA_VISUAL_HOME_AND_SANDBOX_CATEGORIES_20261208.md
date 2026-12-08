# Sirevya — visual de portada y categorías Sandbox (08-dic-2026)

## Trabajo añadido a PR #159

Esta entrega amplía la implementación de portada ya existente sin editar los HTML privados del administrador ni el checkout.

### Previsualización visual aislada

- La ruta Sandbox puede activar el diseño local mediante el parámetro explícito `?visual-demo=1`.
- El modo requiere el marcador de entorno `sirevya-environment=sandbox`; Production no lo renderiza.
- No consulta Supabase ni necesita que `homepage_config` tenga banners/categorías guardados.
- Construye Hero editorial, mosaicos de categorías y bloques informativos de Más vendidos, Promociones y Ofertas especiales.
- No crea productos, precios, stock, descuentos ni acciones de carrito/checkout.
- Favoritos no se muestra como sección editorial en esta demo; se conserva la regla de mantenerlo oculto hasta que el comprador tenga favoritos reales.
- Los cuatro mosaicos son ilustraciones vectoriales abstractas en CSS, no fotografías de producto. El administrador debe recibir las fotografías comerciales aprobadas antes de publicar la portada final.
- Los bloques editoriales vacíos muestran que su contenido se debe conectar/configurar, en vez de simular ofertas o productos.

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
| 5 | CADENA DE CUERPO | 200 |
| 6 | CAMISONES | 300 |
| 7 | CINTURILLA | 400 |
| 8 | CORSET | 500 |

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

El seed SQL se añadió en un commit posterior al HEAD anterior; por tanto requiere que el siguiente run confirme el nuevo HEAD. No se debe interpretar el PASS anterior como validación del archivo seed recién añadido.

## Activación de la vista

En un Preview que sirva los archivos actualizados de esta rama, abrir la URL Sandbox agregando:

`?visual-demo=1`

Ejemplo de ruta relativa:
`/sandbox/?visual-demo=1`

Si el Preview temporal todavía sirve los 12 archivos de staging antiguos, actualizar el staging para incluir los commits actuales de esta rama antes de esperar ver los cambios. No se modifica ni reinicia el Preview desde este commit.

## Pendientes para el cierre real

1. Manus debe entregar sus HTML privados de administrador Sandbox y la URL autenticada del puerto administrativo; esta rama no modifica esos archivos.
2. Probar que el panel autenticado cargue las categorías recién agregadas, elegir sus mosaicos y guardar/leer configuración persistente con las imágenes aprobadas.
3. Proporcionar fotos comerciales de Hero y categorías o subirlas desde el administrador; los gráficos CSS de esta demo son solo una maqueta visual.
4. Vincular productos reales únicamente después de que exista un catálogo comercial aprobado y un procedimiento seguro para datos Sandbox. No exponer precios, inventario o fotos de Production directamente en el Preview.
5. Completar verificación E2E de administrador, PUT/DELETE autenticado R2 y Android físico.

## Límites

- No se modificó Production ni se consultó su información personal.
- No se copiaron datos de clientes, pedidos, costos, precios o inventario a Sandbox.
- No se cambiaron pagos online, Wompi, Telegram, secretos, DNS, Pages ni Worker.
- La configuración persistida de portada permaneció sin banners ni productos comerciales; el diseño de demostración se activa únicamente por parámetro explícito.
