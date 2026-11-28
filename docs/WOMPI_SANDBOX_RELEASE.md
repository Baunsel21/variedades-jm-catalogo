# Sirevya Sandbox Wompi release

## Route
- Static entry: `/sandbox/index.html` (served at `/sandbox/`).
- Supabase project: `xfrxvpzmderenmudegqt` only.
- Checkout Edge Function: `wompi-create-checkout-sandbox`.
- Wompi environment: test (`pub_test_`).

## Checkout behavior
- The server creates/owns the 600-second reservation and idempotent checkout request.
- A Wompi hosted-checkout return is reconciled only when the provider `id` is captured and associated with the saved request/reference/attempt.
- A generic reload does not restore the previous checkout or reservation UI.
- A browser back-forward-cache `pageshow` may reconcile the same in-memory active checkout; it does not create a new reservation.
- Webhook processing remains authoritative for payment/order finalization. The browser never marks an order paid.
- If a reservation expires without a confirmed payment, server-side expiry/cleanup handles inventory; an ambiguous provider transaction must be reconciled, not treated as a failed payment.

## Production boundary
- Root `index.html`, Production Supabase project, Production Wompi keys/functions, orders and inventory are outside this release.
- Do not run the Sandbox deployment workflow against any project except `xfrxvpzmderenmudegqt`.

## Regression tests
```bash
node tests/catalog_navigation_history_regression.mjs
node tests/wompi_return_reload_policy_regression.mjs
```