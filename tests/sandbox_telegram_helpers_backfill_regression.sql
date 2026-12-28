\set ON_ERROR_STOP on
-- Huellas de md5(prosrc) en Producción (consultadas el 28/12/2026, solo lectura).
SELECT md5(prosrc) = 'ff6fe9a7a48cd184ec53dd760442fb7c' AS ct FROM pg_proc WHERE oid = 'public._sirevya_telegram_clean_text(text,integer)'::regprocedure \gset
SELECT md5(prosrc) = 'b30df7cdeb677162aaf085c8963d252e' AS cr FROM pg_proc WHERE oid = 'public._sirevya_telegram_clean_reference(text)'::regprocedure \gset
SELECT md5(prosrc) = 'c9d95caba01b114dfa23164661d6df07' AS os FROM pg_proc WHERE oid = 'public._sirevya_telegram_order_product_summary(jsonb)'::regprocedure \gset
SELECT md5(prosrc) = '805c543b5e00ff509710065158538b8b' AS rs FROM pg_proc WHERE oid = 'public._sirevya_telegram_reservation_product_summary(text)'::regprocedure \gset
SELECT :'ct'::boolean AND :'cr'::boolean AND :'os'::boolean AND :'rs'::boolean AS md5_matches_production \gset
\if :md5_matches_production
\else
  \echo 'TELEGRAM_HELPERS_DIFFER_FROM_PRODUCTION'
  \quit 1
\endif
-- Comportamiento esperado (idéntico a Producción) y sin permisos para anon/authenticated.
SELECT public._sirevya_telegram_clean_text(E'\t a  b\n'::text, 10) = 'a b'
   AND public._sirevya_telegram_clean_text(repeat('x', 600), 5000) = repeat('x', 500)
   AND public._sirevya_telegram_clean_reference('11111111-1111-1111-1111-111111111111') IS NULL
   AND public._sirevya_telegram_clean_reference(' WEB-12 / 3 ') = 'WEB-123'
   AND NOT has_function_privilege('anon', 'public._sirevya_telegram_clean_text(text,integer)', 'EXECUTE')
   AND NOT has_function_privilege('authenticated', 'public._sirevya_telegram_order_product_summary(jsonb)', 'EXECUTE') AS behavior_ok \gset
\if :behavior_ok
\else
  \echo 'TELEGRAM_HELPERS_BEHAVIOR_MISMATCH'
  \quit 1
\endif
INSERT INTO public.products (id, code, name) VALUES ('22222222-2222-2222-2222-222222222222', ' C1 ', '  Corset  ');
INSERT INTO public.inventory_reservations (reference, product_id, quantity) VALUES ('R-1', '22222222-2222-2222-2222-222222222222', 2);
SELECT public._sirevya_telegram_reservation_product_summary('R-1')->'products' = '[{"code":"C1","name":"Corset","quantity":2}]'::jsonb
   AND (public._sirevya_telegram_order_product_summary('[{"code":"C1","name":"Corset","qty":2}]'::jsonb) ? 'products') AS summaries_ok \gset
\if :summaries_ok
\else
  \echo 'TELEGRAM_HELPERS_SUMMARY_MISMATCH'
  \quit 1
\endif
SELECT 'helpers de Telegram en Sandbox idénticos a Producción (md5, comportamiento, permisos)' AS result;
