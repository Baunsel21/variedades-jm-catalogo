\echo 'Verificando que el worker sintético mantuvo la misma fila >60 s con lease renovado.'
SELECT (
  count(*)=1
  AND bool_and(status='processing')
  AND bool_and(attempts=1)
  AND bool_and(lease_token=:'test_token'::uuid)
  AND bool_and(lease_until>clock_timestamp())
) AS first_lease_survived
  FROM private.admin_push_outbox
 WHERE id=:'test_id'
\gset
\if :first_lease_survived
  \echo 'PASS: primer worker conserva lease/token tras más de 60 s.'
\else
  \echo 'FAIL: lease del primer worker no se mantuvo.'
  \quit 1
\endif

-- Simula en forma determinista el fin de un worker sin renovar: ya vencido,
-- puede reclamarse con un token nuevo, pero el token anterior queda cercado.
UPDATE private.admin_push_outbox
   SET lease_until=clock_timestamp()-interval '1 second'
 WHERE id=:'test_id' AND status='processing' AND lease_token=:'test_token'::uuid;

SELECT lease_token::text AS replacement_token
  FROM public.admin_push_claim_outbox(1,60)
 WHERE id=:'test_id'
\gset

SELECT (
  count(*)=1
  AND bool_and(status='processing')
  AND bool_and(attempts=2)
  AND bool_and(lease_token=:'replacement_token'::uuid)
  AND bool_and(lease_token<>:'test_token'::uuid)
) AS replacement_claimed
  FROM private.admin_push_outbox
 WHERE id=:'test_id'
\gset
\if :replacement_claimed
  \echo 'PASS: fila vencida solo se reclama con un token/época nuevo.'
\else
  \echo 'FAIL: no se estableció un token de fencing nuevo.'
  \quit 1
\endif

SELECT NOT public.admin_push_renew_outbox_lease(:'test_id'::bigint,:'test_token'::uuid,60) AS stale_renew_rejected
\gset
\if :stale_renew_rejected
  \echo 'PASS: token vencido no puede renovar.'
\else
  \echo 'FAIL: token vencido renovó el lease.'
  \quit 1
\endif

SELECT count(*)=0 AS stale_subscription_read_rejected
  FROM public.admin_push_get_delivery_subscription(:'test_id'::bigint,:'test_token'::uuid)
\gset
\if :stale_subscription_read_rejected
  \echo 'PASS: token vencido no puede obtener el sobre de suscripción.'
\else
  \echo 'FAIL: token vencido obtuvo el sobre de suscripción.'
  \quit 1
\endif

SELECT NOT public.admin_push_finish_outbox(:'test_id'::bigint,:'test_token'::uuid,:'test_generation'::uuid) AS stale_finish_rejected
\gset
\if :stale_finish_rejected
  \echo 'PASS: token vencido no puede finalizar.'
\else
  \echo 'FAIL: token vencido finalizó la fila.'
  \quit 1
\endif

SELECT public.admin_push_retry_outbox(:'test_id'::bigint,:'test_token'::uuid,:'test_generation'::uuid,5,false,'synthetic_stale_worker') IS NULL AS stale_retry_rejected
\gset
\if :stale_retry_rejected
  \echo 'PASS: token vencido no puede reintentar ni alterar backoff.'
\else
  \echo 'FAIL: token vencido alteró el reintento.'
  \quit 1
\endif

SELECT public.admin_push_finish_outbox(:'test_id'::bigint,:'replacement_token'::uuid,:'test_generation'::uuid) AS current_finish_succeeded
\gset
\if :current_finish_succeeded
  \echo 'PASS: el token vigente finaliza su notificación sintética.'
\else
  \echo 'FAIL: el token vigente no pudo finalizar.'
  \quit 1
\endif

SELECT (
  count(*)=1
  AND bool_and(status='accepted')
  AND bool_and(attempts=2)
  AND bool_and(payload='{}'::jsonb)
  AND bool_and(lease_until IS NULL)
  AND bool_and(lease_token IS NULL)
) AS final_state_clean
  FROM private.admin_push_outbox
 WHERE id=:'test_id'
\gset
\if :final_state_clean
  \echo 'PASS admin_push_lease_renewal_regression: retención >60s, reclamación exclusiva, fencing, accepted y limpieza de payload.'
\else
  \echo 'FAIL: estado final inesperado.'
  \quit 1
\endif

-- Una suscripción renovada en el mismo id no debe ser revocada por una respuesta
-- tardía del endpoint/ciphertext que el worker leyó antes de la renovación.
INSERT INTO private.admin_push_outbox(subscription_id,event_key,payload,expires_at)
SELECT subscription_id,'synthetic-generation-fence',jsonb_build_object('type','sirevya-admin-order'),clock_timestamp()+interval '1 day'
  FROM private.admin_push_outbox WHERE id=:'test_id'::bigint
RETURNING id::text AS generation_test_id
\gset

SELECT lease_token::text AS generation_test_token
  FROM public.admin_push_claim_outbox(1,60)
 WHERE id=:'generation_test_id'::bigint
\gset

SELECT delivery_state='ready' AS generation_delivery_ready,
       subscription_generation::text AS original_subscription_generation
  FROM public.admin_push_get_delivery_subscription(:'generation_test_id'::bigint,:'generation_test_token'::uuid)
\gset
\if :generation_delivery_ready
  \echo 'PASS: RPC devolvió generación/updated_at de la suscripción vigente.'
\else
  \echo 'FAIL: RPC no devolvió el sobre de suscripción vigente.'
  \quit 1
\endif

UPDATE private.admin_push_subscriptions
   SET updated_at=clock_timestamp()
 WHERE id=(SELECT subscription_id FROM private.admin_push_outbox WHERE id=:'generation_test_id'::bigint);
SELECT subscription_generation=:'original_subscription_generation'::uuid AS metadata_change_keeps_generation
  FROM private.admin_push_subscriptions
 WHERE id=(SELECT subscription_id FROM private.admin_push_outbox WHERE id=:'generation_test_id'::bigint)
\gset
\if :metadata_change_keeps_generation
  \echo 'PASS: cambios de updated_at no rotan la generación estable.'
\else
  \echo 'FAIL: updated_at cambió la generación de suscripción.'
  \quit 1
\endif

SELECT public.admin_push_upsert_subscription(
  '10000000-0000-0000-0000-000000000001',repeat('a',64),
  '{"iv":"synthetic-rotated","ciphertext":"synthetic-rotated"}'::jsonb,1,
  clock_timestamp()+interval '1 day'
);
SELECT subscription_generation<>:'original_subscription_generation'::uuid AS upsert_rotated_generation
  FROM private.admin_push_subscriptions
 WHERE id=(SELECT subscription_id FROM private.admin_push_outbox WHERE id=:'generation_test_id'::bigint)
\gset
\if :upsert_rotated_generation
  \echo 'PASS: el upsert rotó la generación UUID.'
\else
  \echo 'FAIL: el upsert no rotó la generación UUID.'
  \quit 1
\endif
SELECT public.admin_push_revoke_subscription_for_lease(
  :'generation_test_id'::bigint,:'generation_test_token'::uuid,:'original_subscription_generation'::uuid
)= 'generation_changed' AS stale_subscription_revocation_rejected
\gset
\if :stale_subscription_revocation_rejected
  \echo 'PASS: respuesta tardía no revoca la generación nueva de la suscripción.'
\else
  \echo 'FAIL: se revocó o no se cercó una suscripción actualizada.'
  \quit 1
\endif

SELECT revoked_at IS NULL AND subscription_envelope->>'ciphertext'='synthetic-rotated' AS renewed_subscription_preserved
  FROM private.admin_push_subscriptions
 WHERE id=(SELECT subscription_id FROM private.admin_push_outbox WHERE id=:'generation_test_id'::bigint)
\gset
\if :renewed_subscription_preserved
  \echo 'PASS: la suscripción rotada permanece activa.'
\else
  \echo 'FAIL: el estado de la suscripción rotada no se conservó.'
  \quit 1
\endif

SELECT NOT public.admin_push_finish_outbox(:'generation_test_id'::bigint,:'generation_test_token'::uuid,:'original_subscription_generation'::uuid) AS stale_generation_finish_rejected
\gset
\if :stale_generation_finish_rejected
  \echo 'PASS: worker antiguo no finaliza una fila después de rotar subscription_generation.'
\else
  \echo 'FAIL: finish aceptó una generación de suscripción obsoleta.'
  \quit 1
\endif

SELECT public.admin_push_retry_outbox(:'generation_test_id'::bigint,:'generation_test_token'::uuid,:'original_subscription_generation'::uuid,5,false,'synthetic_stale_generation') IS NULL AS stale_generation_retry_rejected
\gset
\if :stale_generation_retry_rejected
  \echo 'PASS: worker antiguo no altera el retry/backoff tras rotar subscription_generation.'
\else
  \echo 'FAIL: retry aceptó una generación de suscripción obsoleta.'
  \quit 1
\endif

SELECT subscription_generation::text AS current_subscription_generation
  FROM private.admin_push_subscriptions
 WHERE id=(SELECT subscription_id FROM private.admin_push_outbox WHERE id=:'generation_test_id'::bigint)
\gset

SELECT public.admin_push_retry_outbox(:'generation_test_id'::bigint,:'generation_test_token'::uuid,:'current_subscription_generation'::uuid,5,false,'synthetic_generation_changed')='retryable' AS retry_state_confirmed
\gset
\if :retry_state_confirmed
  \echo 'PASS: retry devuelve y conserva el estado retryable.'
\else
  \echo 'FAIL: retryable no fue confirmado por la RPC.'
  \quit 1
\endif

UPDATE private.admin_push_outbox
   SET attempts=7,status='pending',available_at=clock_timestamp(),lease_until=NULL,lease_token=NULL
 WHERE id=:'generation_test_id'::bigint;
SELECT lease_token::text AS terminal_token,subscription_generation::text AS terminal_generation
  FROM public.admin_push_claim_outbox(1,60)
 WHERE id=:'generation_test_id'::bigint
\gset
SELECT public.admin_push_retry_outbox(:'generation_test_id'::bigint,:'terminal_token'::uuid,:'terminal_generation'::uuid,5,false,'synthetic_attempt_limit')='quarantined' AS quarantine_state_confirmed
\gset
\if :quarantine_state_confirmed
  \echo 'PASS: el límite de intentos devuelve y conserva el estado quarantined.'
\else
  \echo 'FAIL: quarantine no fue confirmado por la RPC.'
  \quit 1
\endif
SELECT status='quarantined' AND attempts=8 AND payload='{}'::jsonb AND lease_token IS NULL AS terminal_quarantine_clean
  FROM private.admin_push_outbox WHERE id=:'generation_test_id'::bigint
\gset
\if :terminal_quarantine_clean
  \echo 'PASS admin_push_lease_renewal_regression: lease >60 s, exclusión, fencing, generación, retry/quarantine y estado accepted.'
\else
  \echo 'FAIL: estado de cuarentena final inesperado.'
  \quit 1
\endif

INSERT INTO private.admin_push_outbox(subscription_id,event_key,payload,expires_at)
SELECT subscription_id,'synthetic-crashed-final-attempt',jsonb_build_object('type','sirevya-admin-order'),clock_timestamp()+interval '1 day'
  FROM private.admin_push_outbox WHERE id=:'generation_test_id'::bigint
RETURNING id::text AS crashed_final_id
\gset
UPDATE private.admin_push_outbox
   SET status='processing',attempts=8,lease_until=clock_timestamp()-interval '1 second',lease_token=gen_random_uuid()
 WHERE id=:'crashed_final_id'::bigint;
SELECT count(*)=0 AS no_claim_for_exhausted_worker
  FROM public.admin_push_claim_outbox(1,60)
 WHERE id=:'crashed_final_id'::bigint
\gset
SELECT status='quarantined' AND payload='{}'::jsonb AND lease_token IS NULL AND lease_until IS NULL AS abandoned_final_attempt_terminal
  FROM private.admin_push_outbox WHERE id=:'crashed_final_id'::bigint
\gset
\if :abandoned_final_attempt_terminal
  \echo 'PASS admin_push_lease_renewal_regression: intento final abandonado se terminaliza sin conservar payload.'
\else
  \echo 'FAIL: el último intento abandonado no quedó en cuarentena terminal limpia.'
  \quit 1
\endif

-- El claim SQL puede limpiar identificadores almacenados que el worker rechaza.
INSERT INTO private.admin_push_outbox(id,subscription_id,event_key,payload,expires_at)
SELECT 0,subscription_id,'synthetic-invalid-id-'||gen_random_uuid()::text,
       jsonb_build_object('type','sirevya-admin-order'),clock_timestamp()+interval '1 day'
  FROM private.admin_push_outbox WHERE id=:'generation_test_id'::bigint
RETURNING id::text AS malformed_id_test_id
\gset
SELECT count(*)=0 AS malformed_id_not_claimed
  FROM public.admin_push_claim_outbox(1,60)
 WHERE id=:'malformed_id_test_id'::bigint
\gset
SELECT status='quarantined' AND payload='{}'::jsonb AND lease_token IS NULL
       AND lease_until IS NULL AND last_error_code='malformed_claim_row' AS malformed_id_quarantined
  FROM private.admin_push_outbox WHERE id=:'malformed_id_test_id'::bigint
\gset
\if :malformed_id_not_claimed
  \echo 'PASS: un ID no positivo no se devuelve al worker.'
\else
  \echo 'FAIL: un ID no positivo fue reclamado.'
  \quit 1
\endif
\if :malformed_id_quarantined
  \echo 'PASS: el claim SQL terminaliza el ID no positivo y limpia el payload.'
\else
  \echo 'FAIL: el ID no positivo no quedó en cuarentena limpia.'
  \quit 1
\endif

-- Sin UUID de lease no existe un worker fenced que pueda mutar este processing;
-- el claim lo pone en cuarentena sin esperar a confiar en una respuesta Edge.
INSERT INTO private.admin_push_outbox(subscription_id,event_key,payload,expires_at)
SELECT subscription_id,'synthetic-missing-lease-token-'||gen_random_uuid()::text,
       jsonb_build_object('type','sirevya-admin-order'),clock_timestamp()+interval '1 day'
  FROM private.admin_push_outbox WHERE id=:'generation_test_id'::bigint
RETURNING id::text AS missing_token_test_id
\gset
UPDATE private.admin_push_outbox
   SET status='processing',attempts=1,lease_until=clock_timestamp()+interval '5 minutes',lease_token=NULL
 WHERE id=:'missing_token_test_id'::bigint;
SELECT count(*)=0 AS missing_token_not_claimed
  FROM public.admin_push_claim_outbox(1,60)
 WHERE id=:'missing_token_test_id'::bigint
\gset
SELECT status='quarantined' AND payload='{}'::jsonb AND lease_token IS NULL
       AND lease_until IS NULL AND last_error_code='malformed_claim_row' AS missing_token_quarantined
  FROM private.admin_push_outbox WHERE id=:'missing_token_test_id'::bigint
\gset
\if :missing_token_not_claimed
  \echo 'PASS: processing sin token no se devuelve como claim.'
\else
  \echo 'FAIL: processing sin token fue reclamado.'
  \quit 1
\endif
\if :missing_token_quarantined
  \echo 'PASS: processing sin token se pone en cuarentena con payload limpio.'
  \echo 'PASS admin_push_lease_renewal_regression: expiración/reclaim, fencing, generación, retry/quarantine y limpieza de claims malformados.'
\else
  \echo 'FAIL: processing sin token no quedó en cuarentena limpia.'
  \quit 1
\endif
