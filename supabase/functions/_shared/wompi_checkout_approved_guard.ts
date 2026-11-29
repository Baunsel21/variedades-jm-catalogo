export type ApprovedCartDecision =
  | { kind: "clear" }
  | { kind: "already_approved"; existingReference: string }
  | { kind: "confirmation_required"; existingReference: string }
  | { kind: "confirmed_new_purchase"; existingReference: string }
  | { kind: "unverified"; existingReference: string };

const REFERENCE_PATTERN = /^[A-Za-z0-9_-]{1,120}$/;

/**
 * Decide only after the caller has filtered rows to the same normalized phone
 * and canonical cart. A fresh approved order blocks an automatic second payment;
 * an explicit confirmation must name the exact prior reference.
 */
export function decideApprovedCartGuard(
  sameCartRows: unknown,
  currentReference: unknown,
  confirmedApprovedReference: unknown,
): ApprovedCartDecision {
  if (!Array.isArray(sameCartRows)) return { kind: "unverified", existingReference: "" };
  const reference = String(currentReference ?? "").trim();
  const confirmedReference = String(confirmedApprovedReference ?? "").trim();
  const approvedRows = sameCartRows.filter((row: any) =>
    String(row?.payment_status ?? "").trim().toUpperCase() === "APPROVED"
  );
  if (!approvedRows.length) return { kind: "clear" };

  const exactCurrent = approvedRows.find((row: any) => String(row?.reference ?? "").trim() === reference);
  if (exactCurrent) {
    return { kind: "already_approved", existingReference: reference };
  }

  // The RPC returns rows newest-first. Fail closed if the latest matching
  // approval has no safe reference rather than allowing a new payment.
  const existingReference = String(approvedRows[0]?.reference ?? "").trim();
  if (!REFERENCE_PATTERN.test(existingReference)) {
    return { kind: "unverified", existingReference };
  }
  if (confirmedReference === existingReference && reference !== existingReference) {
    return { kind: "confirmed_new_purchase", existingReference };
  }
  return { kind: "confirmation_required", existingReference };
}
