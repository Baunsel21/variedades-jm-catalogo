# SIREVYA — CONTEXTO MAESTRO DEL PROYECTO

Última actualización verificada: 7 de diciembre de 2026 (Colombia).
Repositorio: `Baunsel21/variedades-jm-catalogo`.
Documento canónico para reanudar el trabajo entre conversaciones: este archivo.
Resumen de entrada: `docs/SIREVYA_START_HERE.md`.
Bitácora técnica detallada: `docs/SIREVYA_PARALLEL_HANDOFF_20261206.md`.

> INSTRUCCIÓN PARA NUEVAS CONVERSACIONES: cuando el usuario diga «Lee el contexto de Sirevya y continúa», leer primero este documento y SIREVYA_START_HERE.md desde la rama activa de PR #159; después verificar en vivo el HEAD de la rama, estado del PR y últimas GitHub Actions. No pedir al usuario que repita información ya documentada. No asumir que este documento sustituye la verificación de GitHub: los estados cambian.

## 1. Objetivo y forma de trabajo

Completar y estabilizar la tienda Sirevya (catálogo de corsets, bodys y conjuntos femeninos) con una experiencia boutique elegante, limpia y responsive, paleta blanco + carbón + rojo rubí. WhatsApp conserva su verde reconocible. La portada debe ser administrable y dinámica, con Hero/banner o video, categorías destacadas y secciones de Más vendidos, Promociones, Favoritos y Ofertas especiales.

La prioridad de trabajo reciente es terminar la portada y su administrador, proteger el almacenamiento/las imágenes y cerrar las pruebas reales. No reconstruir partes ya funcionales ni repetir auditorías/regresiones que ya pasaron sin cambios relevantes. Preferir correcciones pequeñas, seguras y verificables con pruebas de regresión específicas.

El usuario quiere que ChatGPT avance directamente en el código cuando las herramientas lo permitan y use Manus para las partes que requieren su entorno privado, preview, Worker real o acciones de navegador autenticado. En los prompts para Manus especificar **Manus 2.0** y explicar brevemente por qué. Manus debe recibir el estado de esta rama antes de tocar archivos compartidos.

## 2. Estado GitHub verificado

- Repositorio: `Baunsel21/variedades-jm-catalogo`.
- PR principal: [#159](https://github.com/Baunsel21/variedades-jm-catalogo/pull/159), Draft, abierto, no fusionado.
- Rama de PR #159: `assist/sirevya-homepage-admin-layout-preview-20261206`.
- Rama base: `integrate/sirevya-unified-closure-20261203`.
- Snapshot de HEAD al crear este documento: `d5c00a22b12c20526f228ed7e05aa90e0d05a3d5`. Después se añadieron más commits documentales y de pruebas; **este SHA no es el HEAD actual**. Consultar siempre la rama en vivo antes de actuar.
- Último commit de código/pruebas del drawer: `5f61ff83e6051f7f8ca834b1756a86762a841336`.
- CI base de las mejoras del drawer: [run #47740058462](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/47740058462), **SUCCESS** en `homepage-admin-regression` y `homepage-sql-scratch`.
- CI más reciente al consolidar la continuidad entre chats: [run #47740632400](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/47740632400), **SUCCESS** en ambos jobs. Incluye el nuevo `tests/sirevya_context_docs_regression.mjs`, validador completo y PostgreSQL 17 scratch.
- El workflow ahora también se dispara al modificar `docs/SIREVYA_CONTEXT.md`, `docs/SIREVYA_START_HERE.md` o `docs/SIREVYA_PARALLEL_HANDOFF_20261206.md`, y valida que el contexto y las reglas de seguridad no se pierdan.
- PR Android independiente: [#160](https://github.com/Baunsel21/variedades-jm-catalogo/pull/160), Draft, abierto, sin merge/despliegue. Rama `fix/sirevya-admin-image-android-hotfix-20261207`, base `main`. El código de carga Android de `admin.html` se solapa con PR #159: no fusionar ambos acumulativamente. Comparar y reconciliar una sola vez.
- PR #159 y PR #160 siguen Draft. No interpretar CI verde como autorización de merge, despliegue o publicación.

## 3. Trabajo completado en PR #159

### Portada y catálogo
- Portada dinámica en Sandbox con Hero/banner de imagen o video, categorías destacadas y secciones configurables: Más vendidos, Promociones, Favoritos y Ofertas especiales.
- Orden y contenido de secciones configurables desde el administrador de portada.
- Estilo boutique blanco/carbón/rubí, responsive y con estados accesibles.
- Tarjetas de catálogo simplificadas: nombre, precio y corazón de favoritos; sin carrito individual ni referencia interna visible.
- El filtro «Favoritos» se oculta con cero guardados, aparece al guardar el primer favorito y vuelve a ocultarse al eliminar el último; los corazones de producto permanecen visibles.
- Navegación móvil simplificada: drawer centrado en categorías, sin accesos duplicados a Inicio/Buscar/Carrito ni filtros dentro del drawer. Los filtros siguen accesibles desde el flujo del catálogo.
- Icono de WhatsApp verde reconocible y etiqueta «Asesoría», sin círculo verde envolvente.
- Ajustes de desplazamiento para cabeceras sticky y respeto a `prefers-reduced-motion`.
- Fallbacks visuales y accesibles para imágenes de Hero, categorías y productos cuando la carga falla o no hay imagen.

### Seguridad de imágenes y almacenamiento
- Protecciones cliente R2 fail-closed para referencias de productos, variantes, galerías y pedidos históricos; compensación ante subidas fallidas.
- Protección de flujo de imágenes y endurecimiento de pruebas relacionadas con carga Android, eliminación de imágenes y compensación de cargas.
- Aislamiento del almacenamiento del navegador entre Producción y Sandbox para favoritos, borrador COD, promociones y sesión/métricas.
- Sandbox utiliza claves con prefijo `sandbox:` donde se especifica; Producción conserva las claves legacy. No copiar, migrar ni borrar datos históricos de Producción desde Sandbox.
- El namespace Wompi no fue alterado por los cambios de aislamiento recientes; conservar los prefijos por entorno, claves de reserva/carrito y TTL de reserva de 600 segundos.
- La ruta `/sandbox/` activa namespace Sandbox como defensa adicional, pero comparte origen del navegador con `/`; no equivale a un origen aislado.

### Pruebas/CI
- Regresiones automatizadas para portada, Hero/video, contenido dinámico, tema rubí, filtros, accesibilidad, carga Android simulada, aislamiento de almacenamiento, Wompi, COD, Telegram y contratos existentes.
- Migraciones de portada/video probadas en PostgreSQL 17 scratch; CI valida preflight, rechazo seguro, ACL/RLS y repetibilidad de migraciones aditivas.
- El run #47740058462 en HEAD `d5c00a22...` terminó con ambos jobs en SUCCESS.
- Cambios recientes del drawer: sin estrellas/iconos decorativos, texto legible de 16px, filas consistentes, grupo accesible, `aria-pressed` y restauración del foco al botón que abrió el menú.

## 4. Estado real de Sandbox — no confundir backend listo con tienda cargada

Proyecto Supabase Sandbox: `xfrxvpzmderenmudegqt`, PostgreSQL 17.11. La consulta de solo lectura documentada en el handoff verificó:
- Proyecto activo y saludable.
- Migraciones de portada/video `20261204210357`, `20261205033753` y `20261205052759` registradas como aplicadas en el estado observado.
- Buckets `sirevya-sandbox-admin` y `sirevya-sandbox-homepage-video`; el bucket de video limitado a 20 MiB y MP4/WebM.
- RPC `admin_get_homepage_config()` y `admin_save_homepage_config(jsonb)` con `SECURITY DEFINER`, `search_path=pg_catalog`, EXECUTE para `authenticated`; `get_public_homepage_config()` disponible para `anon`/`authenticated`.
- En la última consulta, la configuración persistida tenía cero banners, cero categorías destacadas y cero filas editoriales guardadas/activas. No había objetos de imagen/video de portada.
- Catálogo Sandbox con solo dos SKU sintéticos `SBX-WOMPI-001/002` y categoría `Sandbox`, excluidos deliberadamente del catálogo público.

Consecuencia: la portada dinámica se oculta cuando no hay contenido comercial válido. No es un fallo que deba “arreglarse” mostrando los SKU sintéticos. No inventar productos, precios, banners, fotos ni promociones. Para una portada completa, cargar desde el administrador Sandbox autenticado contenido comercial real aprobado o preparar una DEMO claramente etiquetada y separada de la tienda real.

## 5. Pendientes reales y propietarios

1. **Worker Cloudflare R2 (Manus):** falta el guard/lock del lado servidor para cerrar la carrera entre la última comprobación de referencias y DELETE. La fuente real del Worker no está versionada en este repo; Manus debe modificar el Worker real y aportar diff/hash/pruebas.
2. **Prueba R2 Sandbox real (Manus/usuario):** PUT/DELETE controlado autenticado, sin afectar objetos reales; confirmar comportamiento del guard y compensación.
3. **Prueba Android física (usuario con Manus):** desde el dispositivo real seleccionar, reemplazar y eliminar fotos principal, galería, guía y variantes. CI con mocks no sustituye esta prueba.
4. **Administrador privado Sandbox (Manus):** revisar y conciliar diff/hash de `sandbox/admin.sandbox-test.html` y `sandbox/index.sandbox.html` si existen en su entorno privado; no versionados en esta rama. No copiar HTML completo sin diff.
5. **Persistencia autenticada y contenido comercial (Manus):** abrir editor de portada en entorno Sandbox autenticado, guardar y releer configuración; validar banners, categorías, secciones, enlaces y video. Cargar solo contenido real aprobado.
6. **Preview aislado (Manus):** preparar origen separado y protegido para PC/móvil. La ruta `/sandbox/` en el mismo origen no ofrece aislamiento completo.
7. **Integración de ramas (ChatGPT + Manus):** recibir patch/diff y hashes exactos, comprobar HEAD actual, clasificar archivos idénticos/compatibles/conflictivos e integrar solo hunks no duplicados.
8. **Contenido comercial final (usuario/administración):** seleccionar imágenes, productos, categorías, precios y promociones reales. No inventar ni activar contenido de prueba como real.

## 6. Historial técnico crítico que debe preservarse

### Wompi / PSE / pedidos / inventario
- Se corrigió el problema histórico de firma de Wompi donde el checkout omitía `expiration-time` aunque la firma lo incluía; checkout debe enviar expiration-time y mantener formato ISO.
- Existió confusión de entornos: webhook de producción mientras endpoint esperaba Sandbox. No volver a mezclar llaves, webhooks ni endpoints de Producción/Sandbox.
- El usuario ha insistido expresamente en no activar pagos online en Producción durante pruebas. No hacer compras reales ni cambiar toggles de pago.
- Funciones/RPC de recuperación y webhook han sido endurecidas en etapas anteriores; no reescribir ni repetirlas sin revisar el estado actual y evidencia.
- La reserva de inventario dura 10 minutos (600 s); respetar la misma reserva/lock y no sumar reservas al reintentar. Preservar idempotencia, request_id y referencias originales.
- Había 16 intentos ambiguos en un punto del diagnóstico histórico; no asumir su estado actual ni modificarlos sin una consulta segura y autorizada.
- Nunca limpiar pedidos, intentos, reservas ni ledger histórico para “hacer pasar” pruebas.

### Backup y Supabase
- Hubo un entorno de restore/scratch aislado. No tocar backups, roles, esquema, datos ni secretos de Producción.
- Las pruebas SQL deben ejecutarse en scratch desechable y PostgreSQL 17, nunca aplicar migraciones remotas por inferencia.
- No reconstruir ni reemplazar `config.toml` completo por un ejemplo simplificado.
- Supabase Production y sus secretos deben permanecer intactos.

### R2 / imágenes
- No eliminar objetos sin guard servidor autoritativo y prueba de referencias.
- No confiar únicamente en el guard cliente; existe carrera TOCTOU pendiente del Worker.
- No usar DELETE real ni limpiar buckets como parte de regresiones.
- Si el archivo fuente del Worker no está disponible en GitHub, pedir el diff/archivo al entorno Manus; no inventar una implementación que no se despliega.

## 7. Restricciones no negociables

- No modificar ni desplegar Producción sin autorización expresa y validación específica.
- No mergear PR #159 o #160 ni publicar GitHub Pages, Cloudflare Pages, DNS o Workers desde esta tarea.
- No cambiar secretos, tokens, llaves, toggles de pagos, webhooks o configuración Wompi.
- No ejecutar compras reales, no enviar pedidos, no alterar inventario ni reservas reales.
- No aplicar migraciones remotas por inferencia. Usar scratch para validaciones.
- No borrar imágenes/objetos reales ni registros históricos.
- No repetir trabajo ya verificado. Antes de editar archivos compartidos: consultar branch HEAD, blob SHA, diff y si Manus está modificando el mismo archivo.
- No sobrescribir archivos enteros de Manus; integrar cambios por hunks tras comparar versiones.
- No declarar “terminado al 100%” mientras falten Worker real, prueba física Android, preview aislado, administrador autenticado y contenido comercial aprobado.
- Mantener botones y acciones con una paleta coherente; botones de acción principales rubí, WhatsApp verde y colores semánticos solo para estados.

## 8. Coordinación obligatoria con Manus

Cuando el usuario comparta una respuesta de Manus:
1. Leer el informe, logs, diff y hashes que entregue.
2. Comparar con HEAD actual de PR #159 y rama/PR #160.
3. No pedirle que repita auditorías, cambios o pruebas ya completadas.
4. Clasificar por archivo: idéntico (no repetir), compatible (integrar), conflictivo (revisar hunk a hunk), externo (Worker/preview).
5. Solicitar a Manus únicamente lo que depende de su entorno: Worker, HTML privado, preview autenticado, Android y carga R2 Sandbox.
6. Especificar modo **Manus 2.0** porque la tarea requiere cambios multiarchivo, herramientas conectadas, pruebas y coordinación con GitHub/Cloudflare/Supabase.
7. Pedir evidencia concreta: commit/branch, SHA por archivo, comandos y resultados de pruebas, y confirmación explícita de que no tocó Producción.
8. No asumir que un mensaje “terminado” significa deploy o prueba real. Diferenciar local, commit, CI, Sandbox remoto, preview y Producción.

## 9. Cómo reanudar en una conversación nueva

El usuario solo necesita escribir: **«Lee el contexto de Sirevya y continúa»**.

Acción del asistente:
- Abrir este documento y `docs/SIREVYA_START_HERE.md` en la rama `assist/sirevya-homepage-admin-layout-preview-20261206`.
- Consultar PR #159, PR #160, HEAD y últimas Actions.
- Leer la última sección de `docs/SIREVYA_PARALLEL_HANDOFF_20261206.md`.
- Resumir en pocas líneas qué está hecho, qué cambió desde la última sesión y cuál es la siguiente acción segura.
- Continuar ejecutando trabajo posible sin pedir al usuario que vuelva a explicar el proyecto.

## 10. Prompt corto para Manus al reanudar

«Modo Manus 2.0. Antes de actuar, lee `docs/SIREVYA_CONTEXT.md`, `docs/SIREVYA_START_HERE.md` y el último bloque de `docs/SIREVYA_PARALLEL_HANDOFF_20261206.md` en la rama `assist/sirevya-homepage-admin-layout-preview-20261206`. Verifica el HEAD actual y compara cada archivo que pienses tocar. No repitas nada marcado como completado ni ejecutes auditorías ya aprobadas sin una razón nueva. Trabaja solo en pendientes asignados a Manus: guard/lock del Worker R2, administrador privado Sandbox, preview aislado y pruebas reales autenticadas Android/R2. Devuelve diff/patch exacto, SHA por archivo, pruebas ejecutadas y resultado. No hagas merge, deploy, publicación, cambios de Producción, secretos, Wompi, pagos, pedidos ni inventario. Si un archivo está siendo editado por ChatGPT, coordina antes de tocarlo.»
