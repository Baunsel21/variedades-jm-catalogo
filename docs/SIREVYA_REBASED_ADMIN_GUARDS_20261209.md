# Sirevya — guardas administrativas para el cierre actual de Sandbox

Fecha: 9 de diciembre de 2026
Rama de trabajo apilada sobre la línea de cierre de PR #187.

## Alcance implementado

### Confirmación de escrituras administrativas
El bundle privado ahora exige confirmación de filas afectadas al:
- crear clientes;
- crear proveedores;
- eliminar proveedores;
- crear y editar gastos;
- eliminar gastos.

Si PostgREST devuelve error o no devuelve la fila esperada, el flujo conserva el formulario y no muestra un mensaje de éxito. La restauración compensatoria de la fotografía principal sigue bajo el parche de orden/galería existente para evitar dos transformaciones sobre el mismo bloque.

### Protección ante edición concurrente de productos
Antes del primer UPDATE, el editor consulta una instantánea fresca de los campos editables y la compara con la instantánea abierta:
- cambio de SKU, nombre, categoría, stock, precios/costos, colores, tallas, variantes, ubicación, descripción, guía o imágenes;
- producto eliminado;
- fallo de lectura;
- sesión administrativa que dejó de ser vigente.

En cualquiera de estos casos se conserva el formulario y se bloquea el guardado para evitar sobrescribir datos de otra sesión. Los objetos JSON se comparan con claves ordenadas; los arrays conservan el orden porque puede representar orden de variantes/colores.

**Límite:** es una prelectura optimista, no un bloqueo transaccional. Sigue existiendo una ventana entre SELECT y UPDATE. Para garantizar ausencia total de carreras se necesitaría una columna de versión/ETag o una RPC de UPDATE condicional.

### Confirmación del perfil de costos
La respuesta de `admin_upsert_product_cost` se valida contra producto, variante, compra, importación, otros costos y fecha de vigencia. No se muestra éxito si el servidor no devuelve exactamente el perfil solicitado.

### Limpieza R2 con reintentos locales
Después de confirmar la eliminación del producto:
- se guarda una tarea local para UUID válido;
- la autoridad sigue siendo el Worker, que debe revalidar referencias y leases en cada reintento;
- respuestas parciales, negativas o malformadas permanecen pendientes;
- se aplica cooldown y se evita que una sesión autenticada dispare reintentos duplicados;
- si el Worker confirma pero falla la eliminación de la tarea en localStorage, el panel no informa una limpieza cerrada y conserva el registro local para reintentar.

**Límite:** la cola es local a ese navegador, no un outbox durable compartido del servidor. Si el navegador pierde su almacenamiento local, no se puede afirmar que el servidor conservará esa tarea.

### Estado vacío de portada en el administrador privado
El builder crea una copia privada de `storefront-homepage-admin.js` con un aviso accesible cuando no hay:
- banners activos con imagen HTTPS válida o video HTTPS válido;
- categorías activas con imagen HTTPS válida;
- secciones activas que referencien productos existentes en el catálogo comercial.

La comprobación usa `productOptions()`, preservando la exclusión de SKU sintéticos. El catálogo DEMO continúa reservado al Preview offline. El archivo fuente compartido `storefront-homepage-admin.js` y `admin.html` raíz permanecen sin cambios.

### Disponibilidad de variantes “Única”
Se añadió la migración Sandbox pendiente:
`20261209100000_sandbox_public_catalog_unique_size_alias_fix.sql`.

Corrige los dos literales mojibake `Ãºnica` que impedían que la reserva con talla vacía y la variante “Única” se descontaran mutuamente. La migración:
- exige encontrar exactamente dos anclajes antes de reemplazar;
- conserva el resto de la definición SQL, propietario y ACL;
- se registra como pendiente en `tests/fixtures/sandbox_pending_migrations.manifest`;
- no se ejecutó contra Supabase remoto.

El runner `tests/run_sandbox_public_catalog_unique_alias_scratch.sh` ejecuta casos sintéticos en una base PostgreSQL 17 que se crea y elimina al finalizar.

## Integración con el builder privado

El orden de parches ahora es explícito:
1. preparación del administrador Sandbox;
2. confirmación de guardado de productos y variantes;
3. confirmación de mutaciones de clientes/proveedores/gastos;
4. confirmación del perfil de costos;
5. guardia de doble envío de guardado de producto existente;
6. detección de conflictos de edición;
7. validación de respuestas R2;
8. cola de reintentos R2;
9. verificación fotográfica, idempotencia de inventario y orden de galería ya existentes.

El orden fue corregido después de que CI revelara dos anclajes superpuestos. La transformación de galería mantiene la responsabilidad de confirmar el rollback de la foto principal.

## Validación

GitHub Actions run #48321258038 — **SUCCESS**. Pasaron:
- sintaxis de todos los parches y builder;
- confirmación de mutaciones CRUD;
- conflictos de edición de productos;
- confirmación de perfiles de costo;
- reintentos y respuestas R2;
- build integrado del administrador privado;
- preservación del hash del `admin.html` raíz;
- seguridad de variantes;
- estado vacío de portada privada;
- aislamiento de migraciones pendientes;
- PostgreSQL 17 scratch de talla vacía/“Única”;
- `git diff --check`.

No hubo despliegue, merge, escrituras remotas, ejecución de migraciones en Supabase, pagos, compras ni cambios de inventario real.

## Pendiente de validación externa

- CRUD del administrador con la sesión autenticada real del propietario.
- Prueba física Android de subida/eliminación R2.
- PSE bancario en Sandbox.
- Telegram real de prueba con autorización del propietario.
- Recuperación de los nueve SQL históricos faltantes.

Esta rama es una entrega de integración Draft; no se debe publicar como administrador público ni mezclar sus fixtures con datos comerciales.
