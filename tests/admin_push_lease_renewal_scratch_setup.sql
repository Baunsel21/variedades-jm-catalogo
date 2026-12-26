INSERT INTO private.admin_push_subscriptions(
  admin_user_id,subscription_hash,subscription_envelope,encryption_key_version,expires_at,revoked_at
) VALUES (
  '10000000-0000-0000-0000-000000000001',repeat('a',64),
  '{"iv":"synthetic-only","ciphertext":"synthetic-only"}'::jsonb,1,
  clock_timestamp()+interval '1 day',NULL
);

INSERT INTO private.admin_push_outbox(subscription_id,event_key,payload,expires_at)
SELECT id,'synthetic-lease-renewal-over-60s',jsonb_build_object('type','sirevya-admin-order'),clock_timestamp()+interval '1 day'
  FROM private.admin_push_subscriptions
 WHERE subscription_hash=repeat('a',64);

SELECT 'PASS admin_push_lease_renewal_scratch_setup: creada una fila sintética; no se configura endpoint real.' AS result;
