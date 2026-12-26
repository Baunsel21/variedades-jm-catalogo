-- Scratch-only fixture inserted before the forward migration to verify legacy
-- Telegram outbox payloads are redacted. All values are synthetic sentinels.
INSERT INTO public.sirevya_telegram_outbox (
  dedupe_key, event_type, source_table, source_id, payload
) VALUES (
  'synthetic:legacy-telegram-pii',
  'order.created',
  'web_orders',
  'synthetic-legacy-order',
  jsonb_build_object(
    'reference', 'SYNTH-LEGACY-ORDER-01',
    'order_reference', 'SYNTH-LEGACY-ORDER-01',
    'customer_name', 'SYNTHETIC-LEGACY-NAME-DO-NOT-KEEP',
    'customer_phone', 'SYNTHETIC-LEGACY-PHONE-DO-NOT-KEEP',
    'city', 'SYNTHETIC-LEGACY-CITY-DO-NOT-KEEP',
    'delivery_address', 'SYNTHETIC-LEGACY-ADDRESS-DO-NOT-KEEP',
    'payment_method', 'Wompi',
    'payment_status', 'PENDING',
    'order_status', 'NUEVO',
    'subtotal_cop', 12345,
    'shipping_cop', 0,
    'total_cop', 12345,
    'products', jsonb_build_array(jsonb_build_object('name', 'Synthetic catalog item', 'quantity', 1))
  )
);

INSERT INTO public.sirevya_telegram_outbox (
  dedupe_key, event_type, source_table, source_id, payload
) VALUES
(
  'synthetic:legacy-telegram-tracking-pii',
  'order.tracking_updated',
  'web_orders',
  'synthetic-legacy-tracking',
  jsonb_build_object(
    'reference', 'SYNTH-LEGACY-TRACK-02',
    'carrier_name', 'Transportadora sintética',
    'tracking_number', 'GUIA-3001112233'
  )
),
(
  'synthetic:legacy-telegram-product-pii',
  'reservation.created',
  'inventory_reservations',
  'synthetic-legacy-reservation',
  jsonb_build_object(
    'reference', 'SYNTH-LEGACY-RES-03',
    'reservation_status', 'ACTIVE',
    'products', jsonb_build_array(jsonb_build_object(
      'code', 'SKU-LEGACY-PII',
      'name', 'Producto para customer: ana@example.test',
      'quantity', 1
    )),
    'total_units', 1
  )
);
