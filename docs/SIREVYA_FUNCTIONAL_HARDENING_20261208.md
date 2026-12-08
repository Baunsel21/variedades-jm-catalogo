# Sirevya — functional hardening addendum

Fecha: 8 de diciembre de 2026

This addendum contains small functional and regression improvements that build on the consolidated delivery PR #167. It does not integrate the modules into the private admin HTML or enable production functionality.

## 1. Price filter: invalid input must re-render the host catalog

File: \`sandbox/catalog-price-filter.js\`

Before: the mounted input handler called \`notify()\` only when the range was valid. If a user moved from a valid range to a reversed/invalid range, the module state became fail-open (\`matches()\` returns true), but the host catalog did not rerender. The visible product list could remain filtered by the previous valid render.

Now: every mounted input change updates the accessible status and notifies the host. On invalid ranges, the host render evaluates \`matches()\` as fail-open, restoring all products until the user fixes the range. No products are mutated.

Regression: \`tests/catalog_price_filter_module_regression.mjs\` mounts the component into a small fake DOM, changes a valid range into an invalid range, checks that the host callback runs again and verifies that product matching is fail-open.

## 2. Catalog health summary: show missing product name and reference

File: \`admin/catalog-health-panel.js\`

The read-only dashboard now includes explicit metric tiles for:
- Products with missing/blank names.
- Products with missing SKU/reference.

These issue types were already detected and filterable in the detail list; this change makes them visible in the top-level summary. No product data is edited.

Regression: \`tests/admin_catalog_health_module_regression.mjs\` asserts both summary metrics remain present.

## 3. Preview image integrity

File: \`tests/sandbox_preview_build_regression.mjs\`

In addition to checking that the two reference images exist, the build regression reads both packaged files and verifies:
- File size is greater than 1 KiB.
- RIFF container signature.
- WebP signature.
- RIFF declared payload length equals actual file length.

This catches truncated/incorrectly uploaded reference imagery before the artifact is accepted.

## Safety and integration

- No \`admin.html\`, \`index.html\`, auth/session guard, Supabase, R2, Wompi, PSE, Telegram, orders, reservations, stock or Production changes.
- The price filter remains an isolated module and must be connected by Manus to the existing catalog render predicate as documented in \`SIREVYA_CATALOG_ADMIN_TOOLKIT_20261208.md\`.
- The catalog health panel remains read-only and must be loaded only after the existing admin session/role guard.
- Preview image checks validate packaged file integrity, not final visual rendering on a physical phone.

Run the dedicated GitHub Actions workflows on this addendum branch/PR before integrating it after #167.


## 4. Real asset-integrity blocker found during CI

The new Preview regression correctly found that `sandbox/assets/reference-demo/category-product-atlas.webp` is not complete: its file is about 5.7 KB while its RIFF header declares a payload of about 12.7 KB. The companion hero WebP has a consistent declared payload. This is not a false-positive from trailing bytes; the atlas declares more bytes than are present.

**Do not publish the Preview with the current atlas.** Manus must replace the atlas with a complete valid WebP (four quadrants: corset, lingerie, bodys, sets), then rerun the Preview build regression. The test intentionally remains strict and blocks an incomplete asset instead of weakening the check. The existing CSS expects a 2×2 atlas, so preserve that aspect/coordinate contract or update the CSS and tests together.

The workflow filters now include the consolidated PR #167 base so PR #168's catalog and Preview regressions run while stacked.


## Resolución del atlas y validación final

El atlas WebP truncado fue sustituido en la rama final por un WebP completo 2×2. CI #48134308303 verificó su firma RIFF/WebP y completitud, construyó el Preview y subió un artefacto. La suite de filtro COP y panel de calidad pasó en #48134321321. El artefacto validado pesa 256,658 bytes, SHA-256 `f24c3826f7c419e90858296d45f629141cc2ecdc549effd2fc59072363a3ff74`.

La suite de Preview no debe degradarse: mantiene comprobaciones para que futuros recursos truncados sean rechazados.

## 5. Montaje real del filtro COP en el Preview Sandbox

Se añadió `sandbox/catalog-price-filter-integration.js` y el empaquetador `scripts/build_sandbox_preview.mjs` ahora incorpora el CSS, el módulo y el adaptador en el artefacto aislado.

El adaptador:
- Solo se activa con el marcador explícito `sirevya-environment=sandbox`.
- Inserta el control en el `#filterPanel` ya existente.
- Lee `productPublicUnitPrice(product)`, por lo que toma en cuenta la promoción vigente.
- Envuelve el predicado existente `productMatchesCommercialFilters`; conserva todas las reglas comerciales actuales y suma el criterio de precio.
- Vuelve a ejecutar el `render()` de catálogo en cada cambio, incluido el caso de rango inválido (fail-open) y el botón para quitar rango.

La nueva prueba `tests/catalog_price_filter_integration_regression.mjs` usa un DOM simulado para verificar montaje, precio de promoción, filtrado correcto, fail-open, limpieza y desmontaje. El flujo de Preview la ejecuta antes de subir el artefacto.

No se modifican `index.html`, `sandbox/index.html`, pagos, reservas, Supabase, datos ni Producción. El filtro está activo solamente en el artefacto de Preview Sandbox.
