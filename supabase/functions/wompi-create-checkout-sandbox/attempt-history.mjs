const VERIFIED_TERMINAL_STATUSES = new Set(["ERROR", "DECLINED", "VOIDED", "APPROVED"]);

/**
 * Determines whether one prior attempt is safe to include when reusing a terminal
 * order. This is a read-only eligibility check; provider verification still runs
 * separately in the Edge Function for every eligible attempt.
 */
export function classifyTerminalAttemptEvidence(attempt, now = Date.now(), graceMs = 15 * 60 * 1000) {
  const status = String(attempt?.status ?? "").trim().toUpperCase();
  const transactionId = String(attempt?.transaction_id ?? "").trim();
  const manualDisposition = String(attempt?.manual_disposition ?? "").trim();
  const terminalAt = Date.parse(String(attempt?.terminal_at ?? ""));
  const updatedAt = Date.parse(String(attempt?.updated_at ?? ""));
  const manualVerifiedAt = Date.parse(String(attempt?.manual_verified_at ?? ""));

  if (status === "INITIATED" && manualDisposition === "NO_TRANSACTION_VERIFIED" && !transactionId) {
    return {
      eligible: Number.isFinite(manualVerifiedAt) && manualVerifiedAt + graceMs <= now,
      verificationAt: manualVerifiedAt,
      evidence: "manual_no_transaction",
    };
  }
  if (status === "EXPIRED_BEFORE_SUBMISSION" &&
      manualDisposition === "EXPIRED_BEFORE_SUBMISSION" && !transactionId) {
    return {
      eligible: Number.isFinite(terminalAt) && terminalAt + graceMs <= now,
      verificationAt: terminalAt,
      evidence: "expired_before_submission",
    };
  }
  if (VERIFIED_TERMINAL_STATUSES.has(status) && transactionId) {
    const verificationAt = Number.isFinite(terminalAt) ? terminalAt : updatedAt;
    return {
      // A provider-verified APPROVED transaction is already terminal. Do not impose
      // the late-approval grace on it: the caller re-queries Wompi by transaction ID
      // and separately verifies the completed lock and converted inventory.
      eligible: Number.isFinite(verificationAt) &&
        (status === "APPROVED" || verificationAt + graceMs <= now),
      verificationAt,
      evidence: "provider_terminal_transaction",
    };
  }
  return { eligible: false, verificationAt: NaN, evidence: "unverified_or_nonterminal" };
}
