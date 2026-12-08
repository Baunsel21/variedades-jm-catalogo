# Sirevya — visual handoff specification (Ruby boutique)

This document is the visual acceptance contract for the existing storefront and admin reference assets on this branch. It does not authorize replacing the live page or creating a second storefront implementation.

## Approved art direction

- Boutique/editorial lingerie storefront.
- Primary accent: Ruby `#7B1730`; deep ruby `#5B1024`.
- Main surfaces: pure white `#FFFFFF`; soft blush `#FBF5F6`; borders `#EEE3E7`.
- Typography: neutral charcoal `#2B2830`, muted neutral `#756A70`; serif editorial headings paired with clean sans-serif UI text.
- Avoid brown/beige palettes, gold accents, emoji decoration, excessive gradients, and heavy dark panels in the public storefront.
- Keep WhatsApp green recognizable and separate from the ruby purchase-action palette.

## Homepage hierarchy

1. Header/brand and compact navigation.
2. Large editorial hero with real Sirevya campaign/category photography, readable overlay copy and one primary CTA.
3. Featured category tiles with their own image and clear labels.
4. Best sellers / new arrivals / promotions as separate configurable sections.
5. Product cards: image, product name, current price, optional old price/promo badge, favorite affordance. Do not expose internal references or add a competing cart button to every card.
6. Footer, contact and policy links.

## Product and interaction rules

- All product cards must use the existing product-detail/navigation handler.
- Favorites must use the existing favorites state and persist according to the existing implementation.
- Category tiles must select the actual catalog category, not a hardcoded demo filter.
- Promotions must be backed by real configured/product pricing; never synthesize discounts.
- Missing images need accessible branded placeholders; image failures must not collapse layout.
- Unknown stock remains unknown; do not represent it as zero or available.
- Checkout, COD eligibility, city shipping, Wompi/PSE, reservations and Telegram flows remain owned by existing production-grade handlers and must not be rewritten for visual work.

## Admin visual target

- Keep the existing authenticated admin shell and permissions.
- Use the Ruby/blush/white palette for selected states, primary actions, previews and form focus.
- Sidebar can remain dark charcoal for contrast, with restrained ruby active indicator.
- Organize settings into clear groups: Storefront/Home, Catalog/Categories, Promotions, Shipping/COD, Payments, Orders/Inventory, Support/Policies.
- Each control must be wired to an existing persisted setting or be clearly marked as a preview; no decorative/inert buttons.
- Destructive actions require confirmation; unsaved changes need a visible state.

## Responsive acceptance

- Desktop: hero uses wide editorial crop; four product columns where space allows.
- Tablet: three columns.
- Mobile: two product columns; hero copy/CTA remain readable; category tiles fit without horizontal page overflow; floating WhatsApp stays inside viewport.
- Keyboard focus visible, reduced-motion respected, images have meaningful alt text.

## Existing assets/modules on this branch

- `sandbox/storefront-ruby.css`
- `sandbox/storefront-homepage.css` and `.js`
- `sandbox/storefront-reference-demo.css` and `.js`
- `sandbox/storefront-live-catalog-adapter.js`
- `admin/catalog-admin-reference.css`
- `storefront-homepage-admin.js`

## Integration sequence for Manus

1. Confirm the active Sandbox branch and uncommitted work before cherry-picking/merging anything.
2. Compare the existing homepage/admin implementation with this contract and reuse the above assets where compatible.
3. Map the real catalog schema and existing event handlers; do not invent database fields or routes.
4. Mount the visual layer in the actual Sandbox page only; keep one source of truth for CSS/JS and avoid duplicate listeners.
5. Test authenticated desktop and mobile browser flows, including category selection, product detail, favorites, checkout entry, and admin save/reload.
6. Confirm Wompi/PSE separately with test credentials and webhook evidence. Never enable Production payments or run a live charge as part of visual acceptance.

## Explicit non-goals

This handoff does not merge PRs, deploy, alter Supabase data/schema/secrets, touch Production, initiate orders/payments, or replace existing checkout/inventory logic.
