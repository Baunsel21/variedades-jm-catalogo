# WhatsApp / Push migration source reconciliation — 2026-12-27

All applied WhatsApp and handoff-Push SQL is now represented by exact-version source files for both Supabase projects. The Production and Sandbox SQL fingerprints are identical for the same logical migration; the project-specific version prefixes differ because the migrations were applied independently.

| Logical migration | Production version | Sandbox version | MD5 |
|---|---:|---:|---|
| WhatsApp inbox/outbox base | 20261227025830 | 20261227025323 | 1987b70eb817800fab037bcbcee19561 |
| Admin Push encrypted subscriptions base | 20261227025833 | 20261227025625 | 2e72a2d336018e1bbb1fa7008c3b819b |
| WhatsApp handoff dispatch | 20261227025836 | 20261227025326 | 3db4284707380a9b1bf0fba90b414f03 |
| Push subscription generation | 20261227025843 | 20261227025630 | fcd2156b0e4e40f0a4491441ef5f6629 |
| WhatsApp sender hash lease | 20261227025846 | 20261227025411 | 84d8a40a5fde095a5c3576c9c1164d7b |
| WhatsApp sender lease fencing | 20261227025851 | 20261227025413 | fe4fb52641f98a78820128d4d9be5218 |
| Provider status receipts | 20261227025854 | 20261227025636 | 8053bca91bd815851a72277d0cbf1a13 |
| Handoff resume | 20261227025857 | 20261227025639 | cd983df28e15adae6c087be020c1ad16 |
| Human manual reply | 20261227025902 | 20261227025642 | 81e078fab8627029b721470097001f77 |
| Customer opt-out / consent | 20261227025905 | 20261227025647 | 036a064fa025e5ac3c8ebe948e503443 |
| Inbox enqueue ordering | 20261227025912 | 20261227025650 | 521de5eb94cdd80ca401aa02f50c2c8a |
| Handoff Push outbox | 20261227025915 | 20261227025654 | 5908b61c0c7d75b0a9f2f3d94a8d2ef6 |
| Sequence ACL hardening | 20261227030016 | 20261227030018 | 1c4c34affa80b6e29558f509efd1b790 |
| Guarded product details RPC | 20261227031747 | 20261227031750 | 0443e4ad965534d295279d6d270301a0 |
| Revoke legacy product-details RPCs | 20261227031849 | 20261227031852 | f0b71fd486a246afa86f982428ad92ca |

The Production and Sandbox source-hash regression tests verify these exact local files against the recorded fingerprints without connecting to Supabase or executing SQL.

## Explicitly not deployable

The three general Admin Push order-notification migrations remain as `.sql.local-only` fixtures. They add triggers on `public.orders` and `public.web_orders`; the orders trigger could enter the Wompi path. They were not applied in either project and are deliberately excluded from the Supabase CLI migration glob. Their scratch tests still read them as local fixtures.

No Wompi checkout, webhook, reservation, payment setting, order, or transaction logic was modified by this reconciliation. The public product-details RPC now filters against the live public catalog and uses a fixed `pg_catalog, public, pg_temp` search path; the unused legacy detail RPCs are no longer executable by anon/authenticated.


## One-time bootstrap history

The two one-time runtime-secret bootstrap migrations are also preserved under `docs/deployment/applied-migration-sources/`, outside active Supabase migration discovery. Their exact MD5 fingerprints are `7651e84c04f019535198d6834c22b402` and `fe32049cde0b36373a5c6bfd70bf05f5`. A third local-only regression checks them. The helper function created by the first migration was dropped by the second; the temporary Edge bootstrap endpoint was subsequently replaced with a 404/JWT-required handler. Neither migration is reapplied.
