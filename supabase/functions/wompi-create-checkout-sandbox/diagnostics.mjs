const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const ACTIONS = new Set([
  "checkout",
  "cancel_request",
  "query_return_state",
  "reconcile_return_state",
  "unknown",
]);

const STAGES = new Set([
  "request_parse",
  "return_state_read",
  "return_state_reconciliation",
  "cancel_request_validation",
  "cancel_request_rpc",
  "action_validation",
  "checkout_environment_validation",
  "checkout_input_validation",
  "payment_switch_guard",
  "authoritative_quote",
  "quote_consistency",
  "quote_comparison",
  "expired_session_renewal",
  "request_id_recovery",
  "request_start",
  "request_replay_validation",
  "existing_order_validation",
  "reference_duplicate_guard",
  "existing_order_conflict",
  "same_cart_payment_guards",
  "retry_and_resume_guards",
  "exclusive_reservation_lock",
  "reservation_preparation",
  "reservation_expiry_validation",
  "checkout_claim",
  "order_create_or_link",
  "attempt_registration",
  "request_publication",
  "checkout_unexpected_error",
  "unknown",
]);

// Only machine codes owned by this Edge Function are logged verbatim. Values
// returned by RPCs that are not on this list are replaced by a stage-based code.
const SAFE_INTERNAL_CODES = new Set([
  "CUSTOMER_CEDULA_INVALID",
  "CUSTOMER_CEDULA_REQUIRED",
  "WOMPI_ACTIVE_OTHER_CART",
  "WOMPI_ACTIVE_RESERVATION",
  "WOMPI_ALREADY_APPROVED",
  "WOMPI_ATTEMPT_CREATE_FAILED",
  "WOMPI_ATTEMPT_HISTORY_REQUIRED",
  "WOMPI_ATTEMPT_UNVERIFIED",
  "WOMPI_CHECKOUT_ALREADY_PREPARED",
  "WOMPI_ENVIRONMENT_MISMATCH",
  "WOMPI_ENVIRONMENT_REQUIRED",
  "WOMPI_EXPECTED_TOTAL_REQUIRED",
  "WOMPI_EXPIRED_SESSION_RENEWAL_INVALID",
  "WOMPI_EXPIRED_SESSION_RENEWAL_UNCONFIRMED",
  "WOMPI_LOCK_FAILED",
  "WOMPI_LOCK_NOT_ACTIVE",
  "WOMPI_MANUAL_RECOVERY_REQUIRED",
  "WOMPI_MANUAL_RECOVERY_UNCONFIRMED",
  "WOMPI_MANUAL_RETRY_GRACE",
  "WOMPI_NEW_ORDER_CONFIRMATION_REQUIRED",
  "WOMPI_NEW_REFERENCE_REQUIRED",
  "WOMPI_ORDER_INSERT_UNCONFIRMED",
  "WOMPI_ORDER_REUSE_UNCONFIRMED",
  "WOMPI_PREPARE_FAILED",
  "WOMPI_QUOTE_CHANGED",
  "WOMPI_RECONCILIATION_REQUIRED",
  "WOMPI_REQUEST_ACTION_INVALID",
  "WOMPI_REQUEST_CANCELLED",
  "WOMPI_REQUEST_CANCEL_INPUT_INVALID",
  "WOMPI_REQUEST_CANCEL_ORIGIN_INVALID",
  "WOMPI_REQUEST_CANCEL_UNAVAILABLE",
  "WOMPI_REQUEST_CANCEL_UNCONFIRMED",
  "WOMPI_REQUEST_CART_INVALID",
  "WOMPI_REQUEST_ID_INVALID",
  "WOMPI_REQUEST_NOT_FOUND",
  "WOMPI_REQUEST_NOT_REPLAYABLE",
  "WOMPI_REQUEST_PHONE_INVALID",
  "WOMPI_REQUEST_PUBLISH_UNCONFIRMED",
  "WOMPI_REQUEST_RECOVERY_AMBIGUOUS",
  "WOMPI_REQUEST_RECOVERY_FAILED",
  "WOMPI_REQUEST_RECOVERY_INVALID",
  "WOMPI_REQUEST_RECOVERY_UNCONFIRMED",
  "WOMPI_REQUEST_REPLAY_INVALID",
  "WOMPI_REQUEST_RESUME_UNCONFIRMED",
  "WOMPI_REQUEST_START_FAILED",
  "WOMPI_REQUEST_START_UNCONFIRMED",
  "WOMPI_RETRY_LOCK_UNCONFIRMED",
  "WOMPI_RETRY_REFERENCE_MISMATCH",
  "WOMPI_REFERENCE_CONFLICT",
  "WOMPI_REFERENCE_DUPLICATE",
  "WOMPI_RETURN_EVENT_INBOX_UNAVAILABLE",
  "WOMPI_RETURN_EVENT_INBOX_UNVERIFIED",
  "WOMPI_RETURN_EVENT_TRANSACTION_ID_CONFLICT",
  "WOMPI_RETURN_PROVIDER_CONFIG_UNVERIFIED",
  "WOMPI_RETURN_PROVIDER_MISMATCH",
  "WOMPI_RETURN_PROVIDER_UNAVAILABLE",
  "WOMPI_RETURN_RECONCILIATION_STATE_UNVERIFIED",
  "WOMPI_RETURN_RECONCILIATION_UNAVAILABLE",
  "WOMPI_RETURN_RECONCILIATION_UNCONFIRMED",
  "WOMPI_RETURN_REFERENCE_BINDING_UNVERIFIED",
  "WOMPI_RETURN_RESERVATION_MISMATCH",
  "WOMPI_RETURN_STATE_INPUT_INVALID",
  "WOMPI_RETURN_STATE_UNAVAILABLE",
  "WOMPI_RETURN_STATE_UNVERIFIED",
  "WOMPI_RESERVATION_EXPIRY_INVALID",
  "WOMPI_REUSE_EXISTING_ORDER",
  "WOMPI_TERMINAL_GRACE",
  "WOMPI_TRANSACTION_PENDING",
  "WOMPI_UNRESOLVED_RESERVATION",
]);

export function normalizeDiagnosticAction(value) {
  if (value == null || value === "") return "checkout";
  return typeof value === "string" && ACTIONS.has(value) ? value : "unknown";
}

export function normalizeDiagnosticStage(value) {
  return typeof value === "string" && STAGES.has(value) ? value : "unknown";
}

export function normalizeDiagnosticRequestId(value) {
  if (typeof value !== "string") return null;
  const candidate = value.trim();
  return UUID_PATTERN.test(candidate) ? candidate.toLowerCase() : null;
}

export function buildDiagnosticEvent({ action, stage, internalCode, requestId, traceId, httpStatus }) {
  const safeAction = normalizeDiagnosticAction(action);
  const safeStage = normalizeDiagnosticStage(stage);
  const status = Number.isInteger(httpStatus) && httpStatus >= 400 && httpStatus <= 599 ? httpStatus : 500;
  const code = typeof internalCode === "string" && SAFE_INTERNAL_CODES.has(internalCode)
    ? internalCode
    : `WOMPI_HTTP_${status}_${safeStage.toUpperCase()}_UNCLASSIFIED`;

  return {
    event: "wompi_sandbox_checkout_failure",
    action: safeAction,
    stage: safeStage,
    internal_code: code,
    reason: code,
    request_id: normalizeDiagnosticRequestId(requestId),
    trace_id: normalizeDiagnosticRequestId(traceId),
    http_status: status,
  };
}

export function attachDiagnosticId(body, traceId) {
  const diagnosticId = normalizeDiagnosticRequestId(traceId);
  if (!diagnosticId || body === null || typeof body !== "object" || Array.isArray(body)) return body;
  return { ...body, diagnostic_id: diagnosticId };
}
