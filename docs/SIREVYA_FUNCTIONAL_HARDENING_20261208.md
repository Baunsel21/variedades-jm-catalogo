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

The build regression checks the three packaged WebP assets (homepage hero, reference hero, and category/product atlas) and verifies:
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


## 4. Resolved asset-integrity blocker

The first CI run correctly found that `sandbox/assets/reference-demo/category-product-atlas.webp` was truncated (about 5.7 KB while the RIFF header declared about 12.7 KB). I replaced it with a complete 2×2 WebP atlas, preserving the existing crop/layout contract. The updated Preview workflow now passes both artifact completeness and safety checks.

Validation: run **#48134321336 — SUCCESS**. The dedicated catalog regression run **#48134321321 — SUCCESS**. The current PR #168 head is `e89758dd6f8df95a9aff6472c27040d2350f56d7`.

The regression accepts valid RIFF payloads with trailing container data but rejects truncated payloads (declared length greater than the actual file length). Do not weaken this check.

**Publication remains intentionally separate:** the CI deploy job is skipped for pull requests. A maintainer/Manus must trigger the approved Sandbox-only deployment after integrating the stack; this does not authorize Production deployment.

The workflow filters include the consolidated PR #167 base so PR #168's catalog and Preview regressions run while stacked.


## 5. Catálogo DEMO ampliado — controles de uso y navegación

La capa visual del Preview ahora incorpora controles funcionales adicionales en sandbox/storefront-reference-demo.js y sandbox/storefront-reference-demo.css:

- Barra de catálogo con selector de categoría (Todas, Corsets, Lencería, Bodys y Conjuntos).
- Orden local por destacados, nombre A–Z, nombre Z–A y categoría.
- Acción «Limpiar filtros» que restablece búsqueda, categoría y favoritos temporales.
- Contador accesible de tarjetas visibles.
- Sincronización entre las tarjetas de categoría y el selector de la barra.
- Botón flotante para volver al inicio, con soporte para movimiento reducido.
- Pruebas de regresión para verificar que los controles se incluyan en el bundle.

Estos controles solo operan sobre tarjetas ilustrativas del Preview. No agregan productos reales, no inventan precios, no habilitan compra ni modifican carrito, inventario, cuenta o datos persistentes. El botón de carrito sigue siendo informativo hasta conectar el catálogo comercial real.

Los nuevos cambios están cubiertos por tests/sandbox_preview_build_regression.mjs. El build y la verificación de seguridad del artefacto pasaron en run #48137503251 (**SUCCESS**). La suite de módulos del catálogo pasó en run #48137503340 (**SUCCESS**). El push build #48137487567 también terminó **SUCCESS**; su job deploy quedó **SKIPPED** de forma intencional.


## 5. Asset repair verified in the packaged artifact

PR #168 HEAD `a843815061121020b7423509d5a58c775e445bb2` replaces the broken homepage hero and extends the regression to validate all three WebP assets. Run #48137806355 completed successfully: build, artifact integrity/safety, and artifact upload all **SUCCESS**; deploy remained **SKIPPED** because publication is deliberately gated. I downloaded and inspected the exact artifact: all four packaged WebP files (including the logo) decode successfully, and each RIFF declared length matches the actual file size. The new editorial hero is 800×450. This is a static design preview, not proof of live catalog data, admin persistence, Android device behavior, or checkout.
