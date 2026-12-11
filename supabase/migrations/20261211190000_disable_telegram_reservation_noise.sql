-- Stop Telegram-only reservation lifecycle messages.
-- Inventory reservation creation, expiration, release, and order workflows remain unchanged.
-- The observer trigger is dedicated to the Telegram outbox; keep its function for rollback.
BEGIN;

DROP TRIGGER IF EXISTS sirevya_telegram_reservation_event
  ON public.inventory_reservations;

-- Prevent any already-queued reservation lifecycle rows from being sent after this change.
UPDATE public.sirevya_telegram_outbox
   SET status = 'dead',
       lease_until = NULL,
       claim_token = NULL,
       last_error_code = NULL,
       last_error_at = NULL
 WHERE event_type LIKE 'reservation.%'
   AND status IN ('pending', 'processing');

COMMIT;
