# Sirevya — handoff paralelo para consolidación final

Fecha: 8 de diciembre de 2026

Esta guía consolida las entregas auxiliares creadas para reducir el trabajo pendiente de Manus. Revisar los SHA/PR indicados, no rehacer los módulos ni volver a auditar todo el repositorio.

## Orden de integración

1. **PR #159 — base de portada y administrador.** Rama \`assist/sirevya-homepage-admin-layout-preview-20261206\`, HEAD \`4a186cc76382af3817dece517fa1ea93db4d119f\`, base \`integrate/sirevya-unified-closure-20261203\`. Incluye la nueva portada visual y control administrativo. CI: homepage-admin #47997751841 SUCCESS; R2 Sandbox #47997751871 SUCCESS.
2. **PR #162 — Preview aislado.** Rama \`assist/sirevya-isolated-preview-build-20261208\`, HEAD \`385cb6b7ec3b676abfd472b7a802bf4f4eb2db2d\`, basada en #159. Build CI #48001397125 SUCCESS; deploy SKIPPED.
3. **PR #165 — acabado de referencia para el Preview.** Rama \`assist/sirevya-demo-reference-finish-20261208\`, HEAD actual \`8d87ed8037891ba26fbac484534b89eaec2cd52e\`, basada en #162. Código visual ejecutado en HEAD \`73546a4757a33bceaf5dc1a07cf4ac7c464d806b\`; el commit posterior actualiza documentación de integración. CI #48126889925: build SUCCESS, deploy SKIPPED. Artefacto \`sirevya-sandbox-preview-site\` 253,810 bytes, SHA-256 \`48668bde62f127e2b3c59dc693cfce298c9f4ea41bab90b7bec373ae821d08f1\`.
4. **PR #164 — herramientas de catálogo.** Rama \`assist/sirevya-catalog-admin-toolkit-20261208\`, HEAD \`dfcb4266d30777c4457f37a71f6215ea898581df\`, basada en #159. CI #48003274143 SUCCESS. Integra filtro de precio mínimo/máximo COP y panel de salud del catálogo de solo lectura. Guía: \`docs/SIREVYA_CATALOG_ADMIN_TOOLKIT_20261208.md\`.
5. **PR #166 — sistema visual del administrador.** Rama \`assist/sirevya-admin-reference-kit-20261208\`, HEAD \`c692fa21fe86ee3affb2a4854f1de43d5eaa46f5\`, basada en #159. CI #48127828288 SUCCESS (CSS ampliado con dropzone, acciones de imagen, cuadrícula de medios y preview de portada). Añade solo \`admin/catalog-admin-reference.css\` namespaced y guía. No cambia \`admin.html\`, ni JavaScript, permisos o persistencia.

## Contenido importante de #165

- Cabecera de marca Sirevya con buscador de demostración, contador de favoritos y carrito informativo.
- Ticker vino, Hero blush, texto de referencia y CTA.
- Categorías Corsets, Lencería, Bodys y Conjuntos.
- Franja de confianza: Envíos, Pagos, Compra segura y Atención.
- Secciones Más vendidos, Promociones, Novedades y Ofertas.
- Tarjetas con arte recortado de la referencia, búsqueda local, filtrado local por categoría, corazones temporales y vista rápida accesible.
- Los recursos del bundle raíz usan \`/assets/reference-demo/reference-hero-model.webp\` y \`/assets/reference-demo/category-product-atlas.webp\`. No poner \`/sandbox/assets/...\` porque el empaquetador mueve el sitio a la raíz.
- No hay consultas backend, persistencia, checkout ni precios falsos. Las fotos son recortes de la maqueta de referencia, no inventario.

## Contenido importante de #164 y #166

- #164: integrar \`sandbox/catalog-price-filter.js/css\` en el predicado actual del catálogo usando el precio público real, y \`admin/catalog-health-panel.js/css\` dentro del admin autenticado con adaptadores reales de stock e imágenes.
- #166: cargar \`admin/catalog-admin-reference.css\` y aplicar clases namespaced a los nodos actuales de admin; el documento explica el esqueleto de adaptación. Mantener los handlers y estado existentes. No duplicar importación CSV, imagen, ordenamiento, controles ni guardado.

## Qué falta para una entrega visual E2E

1. Preservar las 82 rutas del worktree que Manus ya había reportado (33 modificadas y 49 sin seguimiento). No reset, clean ni checkout forzado.
2. Incorporar las ramas #159/#162/#165/#164/#166 por orden y comparar por hunk con los cambios locales del administrador. Resolver #160 por su hunk Android de lectura de archivo; no fusionar la PR completa contra la rama integrada.
3. Verificar la URL del Preview con el SHA del bundle recién construido. El último artefacto CI existe, pero la publicación se mantiene manual y sigue SKIPPED.
4. Confirmar que las rutas de recursos se resuelven, que el Hero y atlas se cargan y que todas las interacciones locales de demo funcionan en móvil/escritorio.
5. Cargar fotos reales aprobadas y asociar productos/precios/inventario existentes en Sandbox antes de afirmar fidelidad fotográfica o compra real.
6. Probar el guardado administrativo con sesión Sandbox existente y verificar nueva lectura tras nuevo login. No simularlo con SQL.
7. Mantener explícito el estado pendiente de prueba Android físico, R2 autenticado y retorno PSE/about:blank. No realizar compras de prueba ni transacciones nuevas sin evidencia.

## No hacer

- No publicar a Producción ni fusionar a \`main\`.
- No activar pagos, cambiar secretos/tokens, dominios, DNS, pedidos, stock, reservas o Telegram.
- No copiar productos, precios, fotos, inventario o datos personales de Producción a Sandbox.
- No declarar prueba física Android por una prueba simulada de File APIs.
- No repetir pruebas CI ya aprobadas si no cambió el código al que corresponden.

## Resultado esperado

Una rama unificada recuperable, Preview Sandbox visualmente accesible y comprobado, portada con datos autorizados, administrador con el tema de referencia y validación honesta de persistencia, Android, R2 y PSE. El Preview DEMO estático por sí solo no representa una tienda comercial completamente operativa.


## Validación de administrador visual — estado final

PR #166 HEAD `016509646c0667794742103c785d1c6f4701170c` incluye:
- Sidebar y navegación lateral, con mobile drawer por clases de estado.
- Cards de configuración y formularios.
- Preview del Hero y media grid.
- Dropzone visual, acciones de cambiar/eliminar e imagen seleccionada.
- Lista de secciones, handles de orden y switch accesible.
- Barra de guardado sticky y estados de respuesta.
- Responsive y reduced-motion.

CI #48127192693: **SUCCESS**. Esta regresión valida el contrato del CSS namespaced, no su montaje en el HTML real. Manus debe aplicar las clases al markup actual y conservar sus handlers/permiso/guardado.


## Último estado de ramas auxiliares

- PR #165 actual HEAD: `3801eb54fb1d241ddb16ed765a7710637cf817f3`; última prueba de bundle: #48127938409 SUCCESS.
- PR #166 actual HEAD: `016509646c0667794742103c785d1c6f4701170c`; última prueba CSS: #48127828288 SUCCESS.


## Nueva sección configurable Novedades — rama de integración auxiliar

Rama: `assist/sirevya-homepage-new-arrivals-20261208` (pendiente PR propia).
- Añade `new_arrivals` como quinta clave del editor y render de portada.
- El botón "Ver más" usa el orden existente `newest`; Más vendidos conserva `best_selling`.
- La migración Sandbox `20261208195000_sandbox_homepage_novedades_section.sql` añade Novedades inactiva, conserva el orden previo y actualiza el RPC writer para exactamente cinco claves.
- La migración está en `sandbox_pending_migrations.manifest` y en la prueba de aislamiento; no entra a Producción.
- El scratch SQL añade cinco secciones, prueba salida pública y banner a Novedades, y rechaza payloads legacy de cuatro claves.
- Guía: `docs/SIREVYA_HOME_NEW_ARRIVALS_20261208.md`.

Aplicar esta migración solo en Sandbox tras integrar la PR y revisar el diff de los dos JS compartidos con Manus. No activar ni llenar Novedades hasta seleccionar productos comerciales reales con stock/fotos confirmados.
