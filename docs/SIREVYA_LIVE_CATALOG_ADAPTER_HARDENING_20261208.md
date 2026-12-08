# Sirevya — hardening del adaptador de catálogo real

Fecha: 8 de diciembre de 2026

## Cambio implementado

Se endureció `sandbox/storefront-live-catalog-adapter.js`, sin conectarlo todavía al render comercial existente:

- Parser COP tolerante a formatos habituales: `50000`, `50.000`, `$50.000`, `50000.00` y `50.000,00`.
- Las cadenas negativas, formatos ambiguos/rotos y valores no numéricos se rechazan como desconocidos.
- Las imágenes HTTPS ahora se validan con URL y deben tener host, sin credenciales embebidas.
- Se mantienen rutas locales relativas y data URI raster permitidas; se rechazan protocolos activos, URL protocol-relative y caracteres de control.
- Se acepta el alias `discounted_price` para precio de oferta.

## Pruebas

La regresión cubre los formatos monetarios, credenciales dentro de URLs, HTTPS malformado, rutas locales, esquema SVG data y casos previos de categorías, búsqueda, favoritos, stock e imágenes.

CI en commit `e465685acf0aed18f382698113143bf91cbcc213`:
- Sintaxis del adaptador: PASS.
- Filtro COP existente: PASS.
- Panel de salud de solo lectura: PASS.
- Adaptador de catálogo: PASS.

Run exitoso: https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48156687407

## Límite de integración

Este módulo sigue siendo un adaptador puro y de solo lectura. Manus debe mapear los campos exactos del catálogo Sandbox, cargarlo después del catálogo actual y mantener como autoridad los handlers de tarjetas, detalle, favoritos, carrito y checkout existentes. No se declara todavía visible ni conectado a la portada.

No modifica datos, RPC, Supabase, pagos, inventario, pedidos, secretos, Producción ni despliegue.
