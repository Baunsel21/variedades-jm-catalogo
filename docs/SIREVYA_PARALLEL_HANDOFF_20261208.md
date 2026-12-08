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


## PR consolidada de entrega para Manus

Se creó una rama/PR única para evitar que Manus tenga que integrar las ramas auxiliares una por una:

- **PR #167:** [Consolidate Sirevya Preview, catalog and admin reference toolkits](https://github.com/Baunsel21/variedades-jm-catalogo/pull/167)
- Rama: `assist/sirevya-visual-catalog-admin-bundle-20261208`
- HEAD de la consolidación: `4c2f754cb86fc90f591618d04ad4b2eead3dabde`
- Base: `assist/sirevya-homepage-admin-layout-preview-20261206` (PR #159)
- Cambios: 22 archivos; no modifica `admin.html`.
- Integra como ancestros #162 y #165 más los 8 archivos de #164 y 4 archivos de #166. Conserva la guía central y las pruebas.

Validación ejecutada directamente sobre PR #167:
- Run #48128767857 — Preview build **SUCCESS**, deploy **SKIPPED**.
- Run #48128768347 — filtro COP y panel de salud de catálogo **SUCCESS**.
- Run #48128767994 — CSS de referencia del administrador **SUCCESS**.
- Artefacto Preview: 257,104 bytes, SHA-256 `909e045d394896fa1d54cd2098c406d2d703566a293f0414e9d2b1a924e37c42`.

Instrucción para Manus: integrar PR #167 como una unidad en su rama de trabajo #159, preservar las 82 rutas locales reportadas y resolver solo los hunks de `admin.html` frente a su implementación Android. No volver a portar cada rama fuente por separado ni repetir estas tres suites mientras no cambien sus archivos.


## Hardening funcional adicional — PR apilada después de #167

Rama: `assist/sirevya-functional-hardening-20261208`. Contiene:
- Fix del filtro COP: al pasar de un rango válido a uno inválido, vuelve a avisar al catálogo para que renderice en modo fail-open y restituya productos en pantalla.
- Panel de salud: agrega métricas superiores para nombre faltante y referencia/SKU faltante (ya detectados en la lista de incidencias).
- Test del paquete: verifica la firma RIFF/WebP y longitud completa de los dos recursos gráficos del Preview.

Guía: `docs/SIREVYA_FUNCTIONAL_HARDENING_20261208.md`.
Pruebas ampliadas: `tests/catalog_price_filter_module_regression.mjs`, `tests/admin_catalog_health_module_regression.mjs` y `tests/sandbox_preview_build_regression.mjs`.

PR #168 se apila sobre la rama de PR #167; no reemplaza ni cambia los archivos privados del administrador. Esperar sus workflows antes de integrar.


### Bloqueo de publicación encontrado por la nueva prueba de integridad

El asset `sandbox/assets/reference-demo/category-product-atlas.webp` está incompleto: el RIFF declara aproximadamente 12.7 KB, pero el archivo tiene aproximadamente 5.7 KB. La suite lo detectó y detuvo correctamente el empaquetado. **No publicar Preview hasta que Manus sustituya el atlas por un WebP completo 2×2** (corset, lencería, bodys y conjuntos) y vuelva a ejecutar la suite. No debilitar la aserción ni quitar el test. La imagen hero compañera sí declara un tamaño compatible. Ver `docs/SIREVYA_FUNCTIONAL_HARDENING_20261208.md`.


## Consolidación final limpia sobre la última base de portada — 8 dic 2026

Para resolver el desfase de base detectado entre #159 y #167, se creó una nueva rama final basada directamente en el HEAD actual de #159, manteniendo los 23 archivos auxiliares de #167/#168:

- Rama final: `assist/sirevya-final-consolidated-20261208`
- HEAD: `325a9b889b5d15e60bf18d5da28edf62e705910a`
- Base exacta: `assist/sirevya-homepage-admin-layout-preview-20261206` en `3b644ca6dacc41a86ca2556608677b316bfc6b78`
- Archivos auxiliares: 23; `admin.html`, `index.html` y lógica autenticada no fueron reemplazados.
- Esta rama contiene el Preview builder/DEMO, atlas WebP completo, filtro COP, panel de salud, hoja visual admin namespaced, pruebas y guías. Incluye el fix de filtro inválido y métricas nombre/SKU faltantes.

### Últimas pruebas tras corregir el atlas

- Preview build run #48134308303: **SUCCESS**; validación de imágenes WebP, bundle Sandbox y artefacto subido. Deploy **SKIPPED**.
- Catálogo run #48134321321: **SUCCESS**; sintaxis + regresión de filtro COP + panel de calidad.
- Preview artifact: `sirevya-sandbox-preview-site`, 256,658 bytes, SHA-256 `f24c3826f7c419e90858296d45f629141cc2ecdc549effd2fc59072363a3ff74`.
- El WebP de categorías fue reemplazado por un 2×2 completo. La prueba RIFF/WebP ahora pasa; no retirar la aserción.

PR #169 se abre desde esta rama y se apila directamente sobre #159 actual. Preferir #169 como punto único de integración en vez de intentar sincronizar la #167 antigua (su base había quedado atrasada) y #168 por separado.

### Lo que sigue siendo integración real de Manus

- Integrar Preview, filtro y panel de salud en el catálogo/admin existente, reusando handlers y datos auténticos.
- Cargar imágenes autorizadas y productos reales de Sandbox; las imágenes del mockup son ilustrativas, no inventario.
- Montar CSS del administrador solo después del guard de sesión/rol; no cambiar autenticación.
- Publicar manualmente el Preview aislado tras revisar la URL y sesión. No publicar Producción.
- Validar persistencia tras recarga y nuevo login, Android físico y flujos R2/PSE con evidencia; no declarar cerrados por pasar pruebas estáticas.


## Integración efectiva del filtro COP en el Preview — última iteración

Además del módulo reusable y sus tests, el Preview Sandbox ahora lo carga y conecta con el catálogo real de esa vista:
- `sandbox/catalog-price-filter-integration.js` monta el control dentro de `#filterPanel` solo si `meta[name="sirevya-environment"]` indica `sandbox`.
- Usa `productPublicUnitPrice(product)` para filtrar por el precio público actual, incluyendo promociones vigentes.
- Compone el predicado `productMatchesCommercialFilters` existente en vez de reemplazar la función grande `render()`.
- Cuando cambia o se limpia el rango, llama al `render()` existente. Un rango invertido falla abierto, para restaurar resultados al corregir el campo.
- El builder inyecta CSS y scripts solo en el Preview aislado. No se modifica `sandbox/index.html` ni `index.html` de Producción.
- Regression E2E simulada: `tests/catalog_price_filter_integration_regression.mjs` (precio promocional, rango válido, rango inválido, limpiar y teardown).

CI actual de PR #169 (HEAD `0fde8a5c68b68e14f33e1f044df75177bd27d4f3`):
- Preview build + test de integridad + integración de filtro: run #48135557187 **SUCCESS**; deploy **SKIPPED**.
- Catálogo COP + panel read-only: run #48135557614 **SUCCESS**.
- Tema admin namespaced: run #48135557297 **SUCCESS**.
- Artefacto Preview: 257,700 bytes, SHA-256 `e35d12378485ffad693577417d087ffc6501bfc92881f9b93151408587e4b0fe`.
