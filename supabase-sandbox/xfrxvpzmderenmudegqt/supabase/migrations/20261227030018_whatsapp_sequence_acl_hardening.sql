REVOKE ALL ON SEQUENCE
  public.whatsapp_ai_inbox_id_seq,
  public.whatsapp_ai_outbox_id_seq,
  public.whatsapp_ai_human_handoff_queue_id_seq,
  public.whatsapp_ai_provider_status_receipts_id_seq,
  public.whatsapp_ai_consent_events_id_seq,
  private.admin_push_subscriptions_id_seq,
  private.whatsapp_handoff_push_outbox_id_seq
FROM PUBLIC,anon,authenticated;
GRANT USAGE,SELECT ON SEQUENCE
  public.whatsapp_ai_inbox_id_seq,
  public.whatsapp_ai_outbox_id_seq,
  public.whatsapp_ai_human_handoff_queue_id_seq,
  public.whatsapp_ai_provider_status_receipts_id_seq,
  public.whatsapp_ai_consent_events_id_seq,
  private.admin_push_subscriptions_id_seq,
  private.whatsapp_handoff_push_outbox_id_seq
TO service_role;