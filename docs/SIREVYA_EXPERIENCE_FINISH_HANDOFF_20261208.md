# Sirevya — experience finish layer handoff

Date: 2026-12-08

## Branch and integration target

- Work branch: `assist/sirevya-experience-finish-20261208`
- Pull request: #177 — `[Draft] Sirevya storefront: integrated Ruby/blush experience finish`
- Original base: `sandbox/sirevya-preview-20261208`, the head branch of PR #174 at the time this work branch was created.
- This is an additive layer on the real commerce storefront, not a replacement storefront or visual-only demo.

Before integrating, fetch the latest Manus branch and compare its current HEAD with this branch's base. Do not reset, force-push, or overwrite Manus' local worktree. If `sandbox/index.html`, `sandbox/storefront-commerce-unified.css`, or `scripts/build_sandbox_commerce.mjs` changed since the base commit, port only the relevant hunks onto the latest version.

## What this branch adds

### Visual finish

- `sandbox/storefront-experience-finish.css` refines the existing Ruby/blush storefront: header and brand, benefits strip, live homepage slider, category navigation, search/filter controls, product cards, product detail, cart drawer, checkout, order confirmation, and footer.
- The new stylesheet is loaded through the first-line `@import` in `sandbox/storefront-commerce-unified.css`. This keeps it attached to the stylesheet already used by the real commercial entry point.

### Small live usability feature

- `sandbox/storefront-back-to-top.js` adds an accessible “Volver arriba” button.
- It is created idempotently, leaves keyboard navigation while hidden, responds to scrolling, and respects `prefers-reduced-motion`.
- It does not read or write commerce state, local storage, payments, inventory or customer data.

### Bundling and regression

- `sandbox/index.html` loads the back-to-top module after the existing homepage and COP price-filter modules.
- `scripts/build_sandbox_commerce.mjs` includes both new assets in `sourceFiles` and `allowedArtifacts`. The builder copies them beside the existing commerce bundle, so the relative CSS import resolves after packaging.
- `tests/sandbox_commerce_integration_regression.mjs` updates the expected public bundle allowlist.
- `tests/storefront_experience_finish_regression.mjs` covers the stylesheet import, page script reference, packaging allowlist, responsive/safe-area/accessibility contracts, the filter panel's native `hidden` state, cart drawer list sizing, idempotence, and reduced-motion behavior.
- `.github/workflows/storefront-experience-finish.yml` is a small isolated test workflow. It is path-filtered and has `contents: read` only.

## Latest mobile-reference adjustments (2026-12-08)

The customer-facing preview reference supplied by the owner has now been translated into the real storefront branch:

- Mobile hero is full-bleed edge-to-edge and taller (responsive target approximately 122vw, bounded between 455px and 640px), rather than a short rounded card.
- Hero text remains supplied by the existing live banner configuration; desktop/mobile images remain sourced from the existing banner image fields.
- Featured category cards now sit immediately below the hero, in a three-column mobile layout with image-led tiles and Ruby labels.
- The public catalog no longer renders the favorites filter or product-card favorite buttons. Homepage editorial sections no longer accept/render a Favorites section. Legacy favorite helper code in the large storefront bundle is now dormant; no favorite control is exposed to customers.
- Existing live banner title/subtitle/button/image fields and featured-category display names/image/alt text remain the editable source of truth. Do not replace them with hardcoded sample copy or sample images.

Owner's exact visual direction: use the taller first reference image, then the category cards directly underneath; remove the heart/favorites option completely. The owner will send the reference image to Manus when its current task finishes. At that point, remind Manus to integrate this branch and preserve all hero/category image and text editability through the admin.

## Required validation in the Manus workspace

Run from the current integrated branch:

```bash
node --check sandbox/storefront-back-to-top.js
node tests/storefront_experience_finish_regression.mjs
```

Then set `SIREVYA_COMMERCE_PREVIEW_ORIGIN` to the exact authorized temporary Sandbox Preview origin (not the commercial Production domain) and run:

```bash
node scripts/build_sandbox_commerce.mjs
node tests/sandbox_commerce_integration_regression.mjs
```

Also run the existing storefront, catalog, preview-builder, and private-admin regressions relevant to the files touched by the latest merge.

## Manual visual verification

Use the actual commerce build in the authorized temporary Preview, not `homepage-controls-preview.html` or the static reference demo:

- Android/mobile viewport: 390 × 844.
- Desktop viewport: 1440 × 1000.
- Check header spacing, benefit strip, live banner text and controls, category wrapping, search and closed/open filters, product card image ratio and price alignment, product detail scrolling, cart drawer item-list scrolling, checkout form scrolling with the virtual keyboard, and footer/policy links.
- Confirm the back-to-top control appears after scrolling, is keyboard-accessible when visible, returns to the top, and does not cover checkout/cart modal actions.

## Safety and boundaries

This branch changes presentation, one small page utility, bundle inclusion, and regression coverage only. It does not change RPCs, database schema, catalog queries, inventory, shipping, cart calculations, Wompi/PSE, reservations, Telegram, R2, authentication, secrets, Production settings, or payment switches.

No merge, deploy, purchase, or Production change is authorized by this PR. Keep it Draft until automated tests and real Preview checks pass. Do not report tests as passed until they have been executed in the integrated Manus/GitHub environment.
