# Sirevya live catalog adapter — integration handoff

This is a read-only adapter for the authenticated Sandbox storefront. It maps existing product rows to a stable presentation model; it does not write data, invent products, alter prices, create checkout links, or change stock.

## API
- `SirevyaLiveCatalogAdapter.mapProducts(productos)`: normalize supported legacy field aliases.
- `filterProducts(items, filters)`: search, exact category, COP min/max, favorites and known-positive stock.
- `formatCOP(value)`: Colombian peso display, or “Consultar” for unknown values.
- `safeImage(value)`: accepts HTTPS, relative asset paths and supported raster data URIs; rejects protocol-relative and active-content schemes.

## Integration contract
1. Load this script only in the Sandbox storefront after the existing product catalog is available.
2. Pass the existing in-memory `productos` array; do not make a second backend request.
3. Keep existing card actions, product detail navigation, favorites persistence, cart, checkout, and price calculation as the source of truth. This adapter only supplies display fields and predicates.
4. Do not interpret `stockKnown=false` as zero stock. The in-stock filter intentionally excludes unknown stock.
5. Never use the adapter’s `href` as a checkout route; it is a display/navigation hint only. Existing product-opening handlers remain authoritative.
6. Before enabling the live data path, map the actual schema with Manus and run a Sandbox-only browser test against an authenticated session.

## Verification
Run `node tests/storefront_live_catalog_adapter_regression.mjs`. The test uses synthetic rows and makes no network/database calls.
