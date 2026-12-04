const ATTEMPT_REFERENCE = /^SW-[A-F0-9]{32}$/;
const ORDER_REFERENCE = /^[A-Za-z0-9_-]{1,120}$/;
const OPEN_STATUSES = new Set(["INITIATED", "PENDING"]);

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
