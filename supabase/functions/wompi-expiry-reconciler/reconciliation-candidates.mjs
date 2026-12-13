const ATTEMPT_REFERENCE = /^SW-[A-F0-9]{32}$/;
const ORDER_REFERENCE = /^[A-Za-z0-9_-]{1,120}$/;
const OPEN_STATUSES = new Set(["INITIATED", "PENDING"]);

export const WOMPI_RECONCILIATION_POLL_INTERVAL_MS = 2 * 60 * 1000;

function timestampMs(value) {
  if (typeof value !== "string" || value.trim() === "") return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function isWompiExpiryReconciliationCandidate(attempt) {
  const status = String(attempt?.status ?? "").trim().toUpperCase();
  const transactionId = String(attempt?.transaction_id ?? "").trim();
  const environment = String(attempt?.environment ?? "").trim().toLowerCase();
  const currency = String(attempt?.currency ?? "").trim().toUpperCase();
  const manualDisposition = String(attempt?.manual_disposition ?? "").trim();
  const amountInCents = Number(attempt?.amount_in_cents);

  return ATTEMPT_REFERENCE.test(String(attempt?.attempt_reference ?? "")) &&
    ORDER_REFERENCE.test(String(attempt?.order_reference ?? "")) &&
    /^[A-Za-z0-9_-]{1,120}$/.test(String(attempt?.wompi_reference ?? "")) &&
    OPEN_STATUSES.has(status) &&
    transactionId.length > 0 &&
    environment === "test" &&
    currency === "COP" &&
    Number.isSafeInteger(amountInCents) && amountInCents > 0 &&
    attempt?.is_legacy !== true &&
    manualDisposition === "";
}

export function isWompiReconciliationCheckDue(
  attempt,
  nowMs = Date.now(),
  intervalMs = WOMPI_RECONCILIATION_POLL_INTERVAL_MS,
) {
  if (!isWompiExpiryReconciliationCandidate(attempt)) return false;
  const lastCheck = timestampMs(attempt?.last_reconciliation_check_at);
  return lastCheck === null || lastCheck <= nowMs - intervalMs;
}

export function selectDueWompiReconciliationCandidates(
  attempts,
  nowMs = Date.now(),
  limit = 25,
  intervalMs = WOMPI_RECONCILIATION_POLL_INTERVAL_MS,
) {
  if (!Array.isArray(attempts) || !Number.isInteger(limit) || limit <= 0) return [];
  return attempts
    .filter((attempt) => isWompiReconciliationCheckDue(attempt, nowMs, intervalMs))
    .sort((left, right) => {
      const leftChecked = timestampMs(left?.last_reconciliation_check_at) ?? Number.NEGATIVE_INFINITY;
      const rightChecked = timestampMs(right?.last_reconciliation_check_at) ?? Number.NEGATIVE_INFINITY;
      if (leftChecked !== rightChecked) return leftChecked - rightChecked;

      const leftCreated = timestampMs(left?.created_at) ?? Number.NEGATIVE_INFINITY;
      const rightCreated = timestampMs(right?.created_at) ?? Number.NEGATIVE_INFINITY;
      if (leftCreated !== rightCreated) return leftCreated - rightCreated;

      const leftAttempt = Number(left?.attempt_number ?? 0);
      const rightAttempt = Number(right?.attempt_number ?? 0);
      if (leftAttempt !== rightAttempt) return leftAttempt - rightAttempt;
      return String(left?.attempt_reference ?? "").localeCompare(String(right?.attempt_reference ?? ""));
    })
    .slice(0, limit);
}
