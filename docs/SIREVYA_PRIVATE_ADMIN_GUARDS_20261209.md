# Sirevya — protecciones administrativas y disponibilidad de variantes (Sandbox)

Fecha: 9 de diciembre de 2026

## Alcance

Este paquete se mantiene en una rama Draft apilada sobre PR #187. Sus cambios operan exclusivamente en el bundle privado del administrador Sandbox o en una migración Sandbox pendiente que se prueba en PostgreSQL 17 scratch.

## Administrador privado

### Confirmación de mutaciones
- Crear clientes/proveedores/gastos requiere una fila devuelta y confirmada por PostgREST.
- Editar/eliminar gastos y eliminar proveedores verifica que la fila esperada fue afectada.
- La restauración compensatoria de la foto principal también confirma la fila restaurada.
- Una respuesta vacía o ambigua no se transforma en mensaje de éxito.

### Edición concurrente de productos
- Antes del primer UPDATE se lee una instantánea fresca de los campos editables.
- Se normalizan recursivamente las claves de los objetos JSON antes de comparar; el orden de claves no causa un conflicto falso.
- El orden de arrays se conserva como significativo para cambios de colores y variantes.
- Producto eliminado, cambio simultáneo, lectura fallida o cambio de sesión detiene el guardado y conserva el formulario.
- Límite conocido: la lectura previa no equivale a un UPDATE condicional/transaccional; queda una ventana entre lectura y escritura. Una garantía completa requeriría versión/ETag o RPC condicional.

### Ventas POS idempotentes
- Cada intento crea un UUID seguro y persiste fingerprint/payload en sessionStorage antes de llamar a `admin_register_inventory_sale_secure`.
- El parámetro `p_request_id` se envía a la RPC.
- Doble submit se bloquea mientras la operación está en curso.
- Un error de transporte conserva la clave; repetir el mismo payload reutiliza el mismo request_id.
- Un payload diferente mientras hay una venta no confirmada se bloquea.
- Cuando la fecha fue implícita, se persiste la fecha exacta original y se recupera al reintentar después de recargar incluso si cambió el día; la identidad de producto/cantidad/variante debe seguir coincidiendo.
- La venta se limpia de la cola local solo después de una respuesta del servidor que confirme el resultado de negocio.
- Límite: sessionStorage es por pestaña/sesión del navegador y no es un outbox de servidor. Si el navegador pierde ese almacenamiento, no se afirma que exista una cola durable de backend.

### Limpieza de imágenes R2
- Después de confirmar la eliminación del producto, se registra una tarea de limpieza local para UUID válido.
- El Worker sigue siendo autoridad y revalida referencias/leases en cada ejecución.
- Respuesta malformada/incompleta/negativa o limpieza parcial no se interpreta como éxito.
- Se conserva la tarea tras fallo del Worker o fallo de localStorage al retirarla, y se reintenta con cooldown en otra sesión autenticada.
- Límite: la cola es local al navegador, no un outbox compartido del servidor.

### Estado vacío de portada privada
- Se muestra una explicación accesible solo cuando no hay medios HTTPS válidos o producto comercial referenciado en banner/categoría/sección activa.
- El catálogo DEMO sigue aislado; no se insertan productos ni imágenes ficticias.
- Se parchea solo la copia generada por el builder privado. `storefront-homepage-admin.js` fuente se conserva intacto.

## Catálogo público — equivalencia de talla vacía y “Única”

La función Sandbox `public.get_public_catalog()` contiene dos comparaciones con el literal mojibake `Ãºnica` en vez de `única`. La migración `20261209034000_sandbox_public_catalog_unique_size_alias_fix.sql` comprueba exactamente los dos anclajes esperados y corrige ambos sin reemplazar el resto de la definición, el propietario o los ACL.

La prueba `tests/run_sandbox_public_catalog_unique_alias_scratch.sh` carga el SQL versionado en PostgreSQL 17 descartable y verifica reservas para:
- variante `Única` contra reserva con talla vacía;
- variante vacía contra reserva `Única`;
- talla distinta que no debe ser reducida.

La migración está agregada al manifiesto de pendientes de Sandbox. **No se aplicó a Supabase remoto** y no se ejecutó ningún cambio en Producción.

## Validación CI

- GitHub Actions run #48317942673 — SUCCESS: sintaxis y regresiones dedicadas de confirmación de mutaciones, conflicto de edición, limpieza y respuesta R2, POS idempotente y portada vacía.
- GitHub Actions run #48317942757 — SUCCESS: workflow comercial completo, incluido build del administrador privado, Preview, PostgreSQL 17, alias de talla y regresiones comerciales.
- El workflow comercial ejecutó 29 pasos y todos terminaron SUCCESS.

## Límites pendientes de intervención externa

- CRUD del administrador contra una sesión real autenticada del propietario.
- Prueba física Android del flujo de imágenes y UI.
- Prueba bancaria PSE en Sandbox.
- Mensaje real de Telegram, solo con una sesión de prueba autorizada.
- Verificación del catálogo comercial aprobado y recuperación de los SQL históricos faltantes.

No se hicieron compras, ventas ni cambios de inventario reales; no se enviaron mensajes; no se ejecutaron migraciones remotas; no se activaron pagos; no hubo deploy ni merge.
