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
