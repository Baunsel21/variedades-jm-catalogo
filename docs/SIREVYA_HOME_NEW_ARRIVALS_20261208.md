# Sirevya — sección configurable Novedades

Fecha: 8 de diciembre de 2026

## Alcance

Esta entrega añade una quinta sección editorial configurable a la portada comercial: **Novedades**. Completa el conjunto que se muestra en la referencia visual:
- Más vendidos
- Promociones
- Favoritos
- Ofertas
- Novedades

La sección nueva usa el mismo contrato, editor y render que las otras secciones. No incorpora un catálogo independiente ni productos predefinidos.

## Comportamiento

- El administrador permite activar/desactivar Novedades, cambiar su título, posición, diseño rail/grid, cantidad de tarjetas (1–12), botón Ver más y selección manual de productos reales del catálogo.
- Por defecto la migración crea Novedades inactiva, con título "Novedades", límite 8, layout rail, Ver más activo y selección vacía.
- El render público solo muestra secciones activas cuyo producto real cumpla las reglas existentes de comercialidad y stock positivo verificable.
- "Ver más" de Más vendidos conserva el orden `best_selling`; "Ver más" de Novedades selecciona el orden ya existente `newest`. No se añade un valor de orden nuevo.
- Los banners pueden apuntar a Novedades usando el destino interno de tipo `section`.

## Migración Sandbox

Archivo: `supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261208195000_sandbox_homepage_novedades_section.sql`.

La migración:
1. Hace preflight de la configuración actual y solo acepta las cuatro claves antiguas conocidas o las cinco claves nuevas conocidas.
2. Conserva títulos, flags, límites, layout, productos y posiciones existentes; normaliza el orden previo a slots consecutivos y agrega Novedades al final.
3. Mantiene Novedades inactiva hasta que el administrador la configure.
4. Actualiza el default JSONB a cinco claves.
5. Reemplaza `admin_save_homepage_config(jsonb)` para exigir las cinco claves, validar el destino `new_arrivals` de banners y validar slots 0–4 únicos.
6. Conserva SECURITY DEFINER, search_path controlado y permisos de la función; solo `authenticated` puede guardar y la propia función exige usuario y rol de administrador.

Se registra como pendiente en `tests/fixtures/sandbox_pending_migrations.manifest`. No se agrega a historia aplicada ni a `supabase/migrations` de Producción.

## Pruebas añadidas/actualizadas

- `tests/admin_storefront_homepage_regression.mjs`: mapa del editor, cinco claves, normalización, reordenamiento y guardado/readback con Novedades.
- `tests/storefront_homepage_dynamic_regression.mjs`: acepta el nuevo key y verifica que Ver más use newest.
- `tests/storefront_homepage_config_scratch_regression.sql`: guarda cinco secciones, prueba salida pública activa, acepta un banner enlazado a Novedades y rechaza payloads antiguos de solo cuatro claves.
- `tests/sandbox_migration_isolation_regression.mjs`: confirma que la migración nueva está en el workdir Sandbox y no aparece en el camino de Producción.
- `.github/workflows/homepage-admin-layout-preview-check.yml`: ejecuta las suites de portada y SQL scratch en esta rama.

## Integración segura

- Integrar esta rama después de la base de portada #159, por hunks si Manus ha modificado el mismo archivo desde que se creó esta rama.
- Revisar el diff de `storefront-homepage-admin.js` y `sandbox/storefront-homepage.js`; no reemplazar archivos completos.
- Aplicar la migración solo al proyecto Sandbox `xfrxvpzmderenmudegqt` usando el procedimiento explícito de migraciones Sandbox, nunca `supabase/migrations` ni Producción.
- No activar Novedades ni asignar productos hasta que el administrador confirme productos comerciales reales, fotos y stock fiable.
- No copiar productos ni datos desde Producción.

Esta entrega no demuestra todavía una portada live con Novedades: requiere integrar, aplicar la migración aprobada en Sandbox, activar la sección y seleccionar productos reales desde el administrador.
