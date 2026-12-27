ALTER TABLE private.admin_push_subscriptions
  ADD COLUMN IF NOT EXISTS subscription_generation uuid NOT NULL DEFAULT gen_random_uuid();