# Sirevya — lee aquí primero

Última actualización verificada: 7 de diciembre de 2026 (Colombia).

## Si vienes de una conversación nueva

El usuario puede decir solamente: **«Lee el contexto de Sirevya y continúa»**.

1. Lee [CONTEXTO MAESTRO](SIREVYA_CONTEXT.md).
2. Lee el último bloque de [BITÁCORA TÉCNICA](SIREVYA_PARALLEL_HANDOFF_20261206.md).
3. Verifica en GitHub HEAD, PR #159, PR #160 y las Actions más recientes.
4. No pidas al usuario que vuelva a explicar el proyecto.
5. No repitas tareas ni pruebas ya marcadas como completadas.
6. Continúa con el siguiente pendiente seguro.

El CONTEXTO MAESTRO es la fuente canónica de objetivos, decisiones, arquitectura, tareas hechas, pendientes y límites de seguridad. Este archivo solo sirve como entrada rápida.

## Estado GitHub actual

- Repositorio: [Baunsel21/variedades-jm-catalogo](https://github.com/Baunsel21/variedades-jm-catalogo)
- PR principal: [#159 — Draft](https://github.com/Baunsel21/variedades-jm-catalogo/pull/159), abierto, no fusionado.
- Rama: `assist/sirevya-homepage-admin-layout-preview-20261206`.
- Base: `integrate/sirevya-unified-closure-20261203`.
- El HEAD de este archivo es solo una referencia histórica y cambia con cada commit. Consultar siempre el HEAD de la rama en vivo antes de modificar o integrar código.
- Último código y pruebas del drawer: `5f61ff83e6051f7f8ca834b1756a86762a841336`.
- Última CI comprobada: [#47740058462](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/47740058462) **SUCCESS**. Ambos jobs: `homepage-admin-regression` y `homepage-sql-scratch`.
- PR Android separado: [#160 — Draft](https://github.com/Baunsel21/variedades-jm-catalogo/pull/160), base `main`. Se solapa con #159 en `admin.html`; no integrar ambos acumulativamente.

## Hecho y verificado

- Portada dinámica Sandbox: Hero imagen/video, categorías destacadas y secciones Más vendidos, Promociones, Favoritos y Ofertas especiales.
- Estilo boutique blanco/carbón/rojo rubí; WhatsApp conserva verde.
- Catálogo simplificado: nombre, precio y corazón; sin carrito individual ni referencia interna visible.
- Drawer móvil centrado en categorías, sin estrellas decorativas, sin accesos duplicados ni filtros dentro del drawer. Filtros permanecen en el catálogo.
- Accesibilidad del drawer: grupo con nombre, `aria-pressed`, foco restaurado al cerrar.
- Favoritos: filtro oculto con cero elementos, visible después del primer favorito.
- Fallbacks visuales para imágenes ausentes o fallidas.
- Aislamiento de claves de navegador Production/Sandbox para favoritos, COD y promociones; claves legacy de Producción preservadas.
- Protecciones cliente R2, regresiones de Android simulado y compensación de cargas.
- Migraciones de portada/video validadas en PostgreSQL 17 scratch.
- CI #47740058462 aprobó suite administrativa y SQL scratch.

## Pendientes reales — no declarar el proyecto terminado

1. Guard/lock definitivo del lado servidor en Worker Cloudflare R2 para evitar carrera TOCTOU antes de DELETE.
2. PUT/DELETE autenticado real en R2 Sandbox.
3. Prueba física Android: seleccionar, reemplazar y eliminar imágenes principales, galerías, guías y variantes.
4. Revisar y conciliar HTML privado del administrador Sandbox que Manus no versionó aquí.
5. Verificar guardado y lectura autenticada de la portada desde el administrador Sandbox.
6. Crear preview realmente aislado por origen, no solo `/sandbox/` en el mismo origen.
7. Cargar contenido comercial real aprobado; no mostrar SKU sintéticos ni inventar productos/promociones.

## Límites

No merge, deploy, publicación, Pages/DNS/Cloudflare, migraciones remotas, secretos, cambios de Wompi/pagos, compras, pedidos, reservas ni inventario sin autorización expresa y prueba específica. No tocar Producción. No sobrescribir archivos privados de Manus; integrar diffs por hunks. No confundir CI simulada con prueba física o con validación del entorno real.

## Para Manus

Usar Manus 2.0. Antes de tocar nada, leer CONTEXTO MAESTRO y BITÁCORA, verificar HEAD y comparar diffs. No repetir lo ya completado. Concentrarse solo en Worker R2, administrador privado Sandbox, preview aislado y pruebas reales Android/R2. Devolver patch/diff exacto, SHA por archivo, evidencia de pruebas y confirmación de que Producción no fue tocada.

