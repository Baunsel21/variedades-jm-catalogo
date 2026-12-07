# Sirevya — punto de continuación

Última actualización: 6 de diciembre de 2026 (hora Colombia).  
Repositorio: `Baunsel21/variedades-jm-catalogo`.

## Fuente de verdad del trabajo

- **PR de integración en curso:** [#159](https://github.com/Baunsel21/variedades-jm-catalogo/pull/159)
- Rama: `assist/sirevya-homepage-admin-layout-preview-20261206`
- Base: `integrate/sirevya-unified-closure-20261203`
- Último HEAD de código verificado: `9e78dfe9fb779e8d186de3b1691dee636398f721`
- Estado: Draft, abierta, no fusionada, no desplegada.
- Handoff técnico detallado: [docs/SIREVYA_PARALLEL_HANDOFF_20261206.md](SIREVYA_PARALLEL_HANDOFF_20261206.md). Leer primero este resumen y consultar el handoff solo para detalles de implementación/evidencias.

## Último cambio y validación

Último HEAD verificado de la rama: `65ec4de121ef6bceba7e791d415990d0ac8b4411`.

Se añadió `tests/storefront_homepage_runtime_integration_regression.mjs` y se conectó al workflow de la rama. La prueba protege:
- Integración de la portada en Sandbox: Hero, categorías destacadas y secciones editoriales antes del catálogo.
- Aislamiento: el módulo, CSS y referencia al proyecto Sandbox no se importan en Producción.
- Orden de carga de CSS de portada, pulido visual y tema Ruby; carga única del módulo JS.
- Coincidencia del color Ruby entre la barra del navegador y el manifiesto PWA.
- Contratos de tarjetas editoriales, favoritos, precios, reproducción reducida y controles del Hero.

**Validación de HEAD `65ec4de121ef6bceba7e791d415990d0ac8b4411`:**
- Push run [#47737305161](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/47737305161): **SUCCESS**.
- PR run [#47737310442](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/47737310442): **SUCCESS**.
- Ambos jobs: `homepage-admin-regression` y `homepage-sql-scratch`.
- Nueva regresión de integración, `node scripts/validate.mjs` y SQL scratch con PostgreSQL 17 terminaron correctamente.

También permanece validado el ajuste anterior de desplazamiento bajo cabeceras sticky para acciones del Hero, secciones y catálogo, con respeto a `prefers-reduced-motion`.

El PR continúa Draft, sin merge ni despliegue. Esta validación no reemplaza la comprobación desde Android físico ni desde el administrador privado autenticado.

## Ya implementado en la rama #159

- Portada dinámica Sandbox: Hero con imagen/video, categorías destacadas y secciones configurables de Más vendidos, Promociones, Favoritos y Ofertas especiales.
- Estilo boutique blanco/carbón/rojo rubí; se conserva verde de WhatsApp y colores semánticos de estados.
- Tarjetas de catálogo: nombre, precio y favorito; sin carrito individual ni referencia interna visible.
- Navegación móvil simplificada y panel de filtros accesible desde «Filtros» en el catálogo, conservando controles y handlers existentes.
- Editor de portada Sandbox, validación del guardado mediante lectura posterior y protección frente a cambios concurrentes.
- Carga de banners de imagen y video con snapshots estables, validación de bytes/firma y fallbacks para proveedores Android.
- Protección cliente de R2 fail-closed: referencias de productos, variantes, galerías y pedidos históricos; compensación de subidas fallidas.
- Aislamiento de favoritos, borrador COD, promociones y sesión de métricas entre Producción y Sandbox. Producción conserva claves legacy. Recuperación legacy de Wompi y sus claves de entorno se mantienen intactas.
- Regresiones automatizadas conectadas a CI para portada, tema, filtros, accesibilidad, Android simulado, R2 cliente, almacenamiento, Wompi, Telegram y otros contratos existentes.

## Estado real del proyecto Sandbox (consulta de solo lectura, 06-dic)

Proyecto `xfrxvpzmderenmudegqt`: ACTIVE_HEALTHY, PostgreSQL 17.11. Las migraciones de portada/video `20261204210357`, `20261205033753` y `20261205052759` están registradas como aplicadas. Los buckets `sirevya-sandbox-admin` y `sirevya-sandbox-homepage-video` existen; el de video está limitado a 20 MiB y MP4/WebM.

Sin embargo, el contenido real todavía está vacío:
- Configuración existe, pero hay 0 banners, 0 categorías destacadas y las 4 secciones editoriales están inactivas.
- No hay objetos de imagen/video cargados en las rutas de portada.
- El catálogo Sandbox contiene únicamente 2 productos sintéticos `SBX-WOMPI-001/002` y una categoría `Sandbox`. El módulo público los excluye deliberadamente.

Por eso la portada dinámica se oculta correctamente: no hay datos comerciales aprobados que mostrar. No activar ni mostrar esos SKU como productos reales, ni inventar promociones. Para ver la portada completa, Manus debe abrir el editor privado autenticado y cargar/seleccionar productos, categorías y banners aprobados, o preparar una vista DEMO separada y claramente marcada que nunca alimente la tienda real. La consulta fue de solo lectura; no se modificaron filas ni objetos.

Los RPC también están verificados en el Sandbox: `admin_get_homepage_config()` y `admin_save_homepage_config(jsonb)` existen con `SECURITY DEFINER`, `search_path=pg_catalog` y EXECUTE solo para `authenticated`; `get_public_homepage_config()` existe para `anon`/`authenticated`. Las ACL de estas funciones están correctas.

## Trabajo que sigue pendiente (no declarar terminado)

1. **Worker R2:** falta el guard/lock del lado servidor para cerrar la carrera entre la última comprobación de referencias y DELETE. La fuente del Worker de imágenes no está versionada en este repo; Manus está trabajando con el Worker real.
2. **Prueba real:** falta probar desde el Android físico selección, reemplazo y eliminación de fotos (principal, galería, guía y variantes), además de una carga PUT/DELETE controlada contra R2 Sandbox. CI usa mocks y no sustituye estas pruebas.
3. **Administrador privado Sandbox:** revisar el diff/hash que entregue Manus para `sandbox/admin.sandbox-test.html` y `sandbox/index.sandbox.html`; esos archivos no están versionados en esta rama.
4. **Persistencia autenticada y contenido comercial:** completar/validar desde el administrador Sandbox real el guardado y recuperación de portada, imágenes, categorías, productos y promociones. No publicar placeholders DEMO como contenido comercial.
5. **Vista previa:** para que se pueda revisar en móvil/PC, preparar un origen independiente y protegido. La ruta `/sandbox/` comparte origen y almacenamiento del navegador con `/`; no debe considerarse aislamiento suficiente.
6. **Integración Manus:** recibir el diff/patch exacto y hashes por archivo; comparar primero contra el HEAD vigente. Integrar selectivamente sin reemplazar archivos completos ni duplicar trabajo.
7. **Vista previa visible:** el backend está listo, pero falta contenido comercial aprobado y una URL de preview realmente aislada. No desplegar públicamente ni activar Pages para resolverlo de forma improvisada.

## PR Android independiente

- **PR #160:** [Safe Production admin hotfix for Android product image editing](https://github.com/Baunsel21/variedades-jm-catalogo/pull/160)
- Rama: `fix/sirevya-admin-image-android-hotfix-20261207`, base `main`.
- Draft, sin merge ni despliegue; CI automatizada aprobada.
- Se solapa con el código Android de `admin.html` en PR #159. No fusionar ambos acumulativamente. Comparar/reconciliar una sola vez antes de integrar, porque Pages publica Producción desde `main`.

## Reglas de trabajo y seguridad

- ChatGPT y Manus trabajan sobre la misma referencia Git; antes de modificar un archivo compartido, consultar HEAD, SHA y diff actuales.
- No repetir auditorías o suites que ya pasaron si no cambió su superficie. Ejecutar pruebas focalizadas y luego la CI consolidada cuando corresponda.
- Preservar el comportamiento existente; cambios pequeños, verificables y con regresiones específicas.
- No hacer merge, publicar, desplegar, cambiar Pages/DNS/Cloudflare, aplicar migraciones remotas, alterar secretos, pagos/Wompi, pedidos o inventario sin autorización expresa y validación específica.
- No tratar CI simulada como prueba física o de entorno real.
- No inventar imágenes, precios, productos, promociones ni políticas comerciales. El contenido definitivo debe venir de datos/materiales reales aprobados.

## Próxima acción al recibir a Manus

Leer su respuesta y patch/diff. Comparar sus cambios con el HEAD real de PR #159 y la rama/PR #160; clasificar cada archivo como idéntico, compatible o conflictivo; integrar solo hunks no duplicados. Priorizar el guard Worker R2, el administrador privado, el origen aislado de preview y las pruebas reales. No repetir la auditoría histórica.
