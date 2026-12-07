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
- HEAD de código verificado en esta continuación: `8abda2e10509a1cf2c76257fb4d570baa5642aaa`.
- Push run [#47738022765](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/47738022765) y PR run [#47738028152](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/47738028152): **SUCCESS** en `homepage-admin-regression` y `homepage-sql-scratch` para HEAD `8abda2e`.
- El gate `r2-sandbox-regressions` pasó en el HEAD previo `fa92539a` (run [#47742504925](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/47742504925)): 36/36 pruebas Worker y PostgreSQL 17 scratch PASS. No se repitió tras los commits visuales posteriores porque no modificaron Worker ni migración.
- PR Android separado: [#160 — Draft](https://github.com/Baunsel21/variedades-jm-catalogo/pull/160), base `main`. Se solapa con #159 en `admin.html`; no integrar ambos acumulativamente.

## Hecho y verificado

- Portada dinámica Sandbox: Hero imagen/video, categorías destacadas y secciones Más vendidos, Promociones, Favoritos y Ofertas especiales.
- Estilo boutique blanco/carbón/rojo rubí; WhatsApp conserva verde.
- Catálogo simplificado: nombre, precio y corazón; sin carrito individual ni referencia interna visible.
- Drawer móvil centrado en categorías, sin estrellas decorativas ni accesos duplicados; filtros reales permanecen en el panel del catálogo (fuera del drawer).
- Accesibilidad del drawer: grupo con nombre, `aria-pressed`, foco restaurado al cerrar.
- Favoritos: filtro oculto con cero elementos, visible después del primer favorito.
- Fallbacks visuales para imágenes ausentes o fallidas.
- Aislamiento de claves de navegador Production/Sandbox para favoritos, COD y promociones; claves legacy de Producción preservadas.
- Worker R2 Sandbox y migración de guard/lock versionados en la rama; 36 regresiones de Worker y PostgreSQL 17 scratch verifican concurrencia, referencias, leases, permisos y fallos fail-closed.
- El Worker restringe CORS al origen exacto de preview previsto y la ruta de borrado individual exige coincidencia exacta; regresión adicional rechaza rutas parecidas.
- El editor de portada ya carga y guarda mediante RPC administrativas autenticadas, vuelve a leer la configuración persistida y compara el resultado antes de confirmar. La vista previa local incluye mapa DEMO no publicable.
- Mejoras posteriores: control de filtros real en el catálogo, corazones de favoritos y marca WhatsApp corregidos, fallbacks accesibles de imágenes rotas/ausentes, drawer móvil con `aria-pressed` y retorno de foco.
- CI de push y ambos gates principales de PR #159 aprobados en HEAD `8abda2e`.

## Pendientes reales — no declarar el proyecto terminado

1. Aplicar la migración R2 `20261207022000` mediante el flujo oficial de migraciones de Sandbox. **No está aplicada**: la consulta de solo lectura confirma que aún no existen el esquema privado, las tablas de estado ni los RPC de claim.
2. Desplegar el Worker `sirevya-images-sandbox` con el binding exclusivo `sirevya-sandbox-images` y verificar `/health`; todavía no hay evidencia de despliegue desde esta sesión.
3. Ejecutar PUT/DELETE autenticado real en R2 Sandbox después de aplicar migración y desplegar Worker.
4. Prueba física Android: seleccionar, reemplazar y eliminar imágenes principales, galerías, guías y variantes.
5. Revisar y conciliar el HTML privado del administrador Sandbox que Manus no versionó aquí.
6. Verificar el guardado y la lectura autenticada de la portada desde el administrador privado en navegador real.
7. Crear preview realmente aislado por origen, no solo `/sandbox/` en el mismo origen.
8. Cargar contenido comercial real aprobado; no mostrar SKU sintéticos ni inventar productos/promociones.

## Límites

No merge, deploy, publicación, Pages/DNS/Cloudflare ni migraciones remotas por el conector de esta sesión. La migración R2 se validó en scratch y el preflight de esquema Sandbox pasó en lectura; su aplicación debe realizarse con el flujo oficial y revisión final de Manus. No tocar secretos, Wompi/pagos, compras, pedidos, reservas ni inventario. No tocar Producción. No sobrescribir archivos privados de Manus; integrar diffs por hunks. No confundir CI simulada con prueba física o con validación del entorno real.

## Para Manus

Usar Manus 2.0. Antes de tocar nada, leer CONTEXTO MAESTRO y BITÁCORA, verificar HEAD y comparar diffs. No repetir lo ya completado. Concentrarse solo en Worker R2, administrador privado Sandbox, preview aislado y pruebas reales Android/R2. Devolver patch/diff exacto, SHA por archivo, evidencia de pruebas y confirmación de que Producción no fue tocada.
