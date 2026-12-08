# Sirevya — control de calidad de referencias de imágenes

Fecha: 8 de diciembre de 2026

## Cambio funcional

El panel de salud del catálogo ahora diferencia entre:
- Fotografía principal ausente.
- Referencia de imagen presente pero con esquema inseguro/inválido.

La segunda incidencia detecta referencias `http:`, `javascript:`, `vbscript:`, `file:`, `blob:`, `ftp:`, `about:`, `filesystem:`, `data:` no permitidas, protocolo relativo `//...` y otros esquemas explícitos no autorizados.

Se aceptan:
- URLs HTTPS con host.
- Rutas relativas/locales del catálogo.
- Data URI de imagen raster con base64 (PNG, JPEG, WebP, AVIF o GIF).

No se hacen peticiones HTTP, comprobaciones de existencia en R2 ni cambios en los productos. Es un análisis estático, de solo lectura, sobre las referencias que proporciona el adaptador actual. La comprobación no garantiza que una imagen HTTPS esté disponible.

## Archivos

- `admin/catalog-health-panel.js`: nueva incidencia `invalid_image` y métrica de resumen.
- `tests/admin_catalog_health_module_regression.mjs`: prueba HTTPS, HTTP, javascript, ruta relativa, data URI y URL protocol-relative.
- `.github/workflows/catalog-admin-toolkit-check.yml`: ejecuta el test en esta rama apilada.

## Seguridad

- No modifica `admin.html` ni el guard de autenticación.
- No llama RPC, REST, Storage, R2 ni browser storage.
- No expone la URL completa en el resumen; muestra nombre/referencia del producto y la etiqueta de incidencia.
- Conserva el adaptador explícito `onOpenProduct` para que Manus reutilice el editor de producto existente.

## Integración

Cargar el módulo dentro del administrador Sandbox autenticado, pasar el catálogo actual al adaptador y reutilizar `onOpenProduct`. No copiar ni consultar productos de Producción para generar el informe. El módulo no debe cargar antes de que la sesión administrativa esté validada.


## Validación

- CI #48148886085: sintaxis de módulos, regresión del filtro COP y regresión de calidad de catálogo **SUCCESS**.
- Se corrigió un matcher HTTPS sobreescapado detectado por la primera ejecución de CI; la versión final acepta HTTPS con host y mantiene rechazados HTTP/script/protocolo relativo.
