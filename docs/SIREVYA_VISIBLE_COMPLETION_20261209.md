# Sirevya visible completion — 2026-12-09

## Base and isolation

- Based on Manus PR #187 head: `737c6373a9fb15b33f8e155b4d6a80d9755453cf`.
- Work branch: `assist/sirevya-visible-completion-20261209-v2`.
- PR #187 was not edited or rebased by this branch after its head was read.
- No merge, Production deployment, database write, secret change, Wompi activation, purchase, or Telegram send was performed.

## User decision: remove Favorites

- No customer heart buttons, favorites-only filters, localStorage favorites controller, or personal favorites view remain in the Production or Sandbox storefront HTML.
- The Sandbox homepage renderer no longer accepts the Favorites editorial section.
- The homepage administrator exposes only Más vendidos, Promociones, and Ofertas especiales; the legacy four-row RPC contract is preserved internally, but its Favorites row is forced inactive, hidden from editor/preview, excluded from banner targets, and saved inactive.
- Product reference text is hidden/removed from customer-facing product cards.
- Existing unrelated browser storage is not cleared or deleted.

## Visible implementation batch

- Added a cohesive visual finish to the official and Sandbox storefront CSS: category controls, search, filters, product cards, image surfaces, product typography, price emphasis, detail/checkout actions, focus states, mobile spacing, and reduced-motion behavior.
- Refined the homepage admin editor's toolbar, cards, form controls, preview, and mobile layout.
- Kept existing catalog data, product/variant selection, inventory, cart, shipping, checkout, and payment handlers intact.

## Validation performed in this branch

- PR #206 was temporarily targeted at PR #187's base branch to exercise the complete Sandbox regression workflow against the combined tree, then retargeted to PR #187's current head. It remains Draft and is mergeable; do not merge until the isolated preview is deployed and visually verified.

- JavaScript syntax parse: PASS for modified homepage/admin scripts and updated regression tests.
- Inline JavaScript syntax parse: PASS for both `index.html` and `sandbox/index.html` (JSON-LD excluded).
- CSS brace balance: PASS for all modified finish/theme stylesheets.
- Static acceptance checks: PASS for absence of customer favorites controls and hidden/inactive legacy RPC row.
- Full Sandbox regression workflow: PASS in GitHub Actions run `48363778377`, including the regressions, Wompi PostgreSQL scratch, and Telegram scratch jobs.
- Isolated preview build workflow: PASS in run `48363778137`; artifact `sirevya-sandbox-preview-site` uploaded.
- Browser E2E on the deployed preview: NOT YET RUN; the deploy job remains skipped until a manual `workflow_dispatch`.
- GitHub Actions isolated preview build run `48363778137`: SUCCESS for build, preview safety/completeness, COP price-filter integration, and the three Favorites-removal regressions. Artifact `sirevya-sandbox-preview-site` was uploaded (7-day retention).

## Sandbox preview

- The isolated preview workflow includes this branch for build/artifact generation. The successful artifact run is [48363778137](https://github.com/Baunsel21/variedades-jm-catalogo/actions/runs/48363778137).
- It runs the preview safety/build checks and the three favorites-removal regressions before uploading the artifact.
- Deployment is manual via `workflow_dispatch`, gated to the dedicated Cloudflare Pages project `sirevya-sandbox-preview` and the environment secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
- The isolated preview builder uses the approved synthetic DEMO fixture (four products/four categories) only in `dist/sandbox-preview`; it is noindex and has no real checkout, contact, or persistence. The connected commercial Sandbox builder does not receive that fixture.
- The deploy job was skipped on the PR/push event. An authorized maintainer must run `workflow_dispatch` on this branch. Do not claim a live preview URL until that deploy job succeeds and the resulting URL is verified.
