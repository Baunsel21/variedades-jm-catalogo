# Public multifoto ordering and function hardening — 27-dic-2026

## Hallazgo de solo lectura

Production returns eight columns from \`public.get_public_catalog_multifotos()\` and originally aggregated gallery paths by \`sort_order\` only. Production has six duplicate \`sort_order\` groups across five products, so the relative order of photos tied on that field is undefined.

Sandbox has a different established two-column return signature. Its body already orders by \`sort_order, created_at, id\`, but uses \`SECURITY DEFINER SET search_path=public, pg_temp\`.

Both projects have the same \`product_images\` column contract and current grants: EXECUTE for \`anon\`, \`authenticated\` and \`service_role\`, no PUBLIC grant. The exact expanded Production function source was not found in the queried applied migration statements. This is a forward-only repair candidate based on the inspected live contract, not historical-source recovery.

## Candidate correction

The Production and Sandbox migration candidates preserve their environment-specific return signatures and volatility, make gallery ordering deterministic with \`sort_order, created_at, id\`, pin \`search_path=pg_catalog, public, pg_temp\`, and fail closed for unknown signatures. \`CREATE OR REPLACE FUNCTION\` preserves existing owner and grants.

No product, photo, stock, order or R2 rows are changed. Nothing is applied remotely.

## Validation

The PG17 scratch runner creates two isolated databases with the exact current Production and Sandbox signatures, applies only the local candidate SQL, and checks ordering, signature, volatility, SECURITY DEFINER configuration and grants. It performs no connection to either Supabase project and removes its temporary cluster.
