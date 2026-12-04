import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  isWompiExpiryReconciliationCandidate,
  selectDueWompiReconciliationCandidates,
  WOMPI_RECONCILIATION_POLL_INTERVAL_MS,
} from "./reconciliation-candidates.mjs";

const MAX_BATCH = 25;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
function serviceHeaders(key: string) { return { apikey: key, ...(key.startsWith("sb_secret_") ? {} : { authorization: `Bearer ${key}` }), "content-type": "application/json" }; }
async function bodyJson(r: Response): Promise<any> { const text = await r.text(); try { return text ? JSON.parse(text) : null; } catch { return null; } }
async function rpc(url: string, key: string, name: string, args: Record<string, unknown>) { const r = await fetch(`${url}/rest/v1/rpc/${name}`, { method: "POST", headers: serviceHeaders(key), body: JSON.stringify(args) }); return { ok: r.ok, status: r.status, body: await bodyJson(r) }; }
Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "POST_REQUIRED" }, 405);
  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.trim();
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim();
  const wompiKey = Deno.env.get("WOMPI_PRIVATE_KEY_TEST")?.trim();
  if (!supabaseUrl || !serviceKey || !wompiKey) { console.error("Missing Sandbox reconciler configuration"); return json({ error: "SANDBOX_CONFIGURATION_INCOMPLETE" }, 500); }
  const schedulerSecret = req.headers.get("x-wompi-scheduler-secret")?.trim() ?? "";
  if (!schedulerSecret || schedulerSecret.length < 32) return json({ error: "SCHEDULER_SECRET_REQUIRED" }, 401);
  const authResult = await rpc(supabaseUrl, serviceKey, "verify_wompi_scheduler_secret", { p_secret: schedulerSecret });
  if (!authResult.ok || authResult.body !== true) return json({ error: "SCHEDULER_SECRET_INVALID" }, 401);

  // Server-side filters keep old no-transaction and terminal attempts out of the
  // scan. Valid PENDING transactions are eligible only after the poll interval.
  const scanAtMs = Date.now();
  const dueBefore = new Date(scanAtMs - WOMPI_RECONCILIATION_POLL_INTERVAL_MS).toISOString();
  const attemptsUrl = new URL(`${supabaseUrl}/rest/v1/storefront_wompi_payment_attempts`);
  attemptsUrl.searchParams.set("status", "in.(INITIATED,PENDING)");
  attemptsUrl.searchParams.set("transaction_id", "not.is.null");
  attemptsUrl.searchParams.set("environment", "eq.test");
  attemptsUrl.searchParams.set("currency", "eq.COP");
  attemptsUrl.searchParams.set("is_legacy", "eq.false");
  attemptsUrl.searchParams.set("manual_disposition", "is.null");
  attemptsUrl.searchParams.set("or", `(last_reconciliation_check_at.is.null,last_reconciliation_check_at.lte.${dueBefore})`);
  attemptsUrl.searchParams.set("select", "attempt_reference,wompi_reference,order_reference,status,transaction_id,amount_in_cents,currency,environment,attempt_number,is_legacy,manual_disposition,last_reconciliation_check_at,created_at");
  attemptsUrl.searchParams.set("order", "last_reconciliation_check_at.asc.nullsfirst,created_at.asc,attempt_number.asc");
  attemptsUrl.searchParams.set("limit", String(MAX_BATCH));
  const attemptsResponse = await fetch(attemptsUrl, { headers: serviceHeaders(serviceKey) });
  if (!attemptsResponse.ok) return json({ error: "ATTEMPT_SCAN_FAILED", status: attemptsResponse.status }, 502);
  const attemptRows = await bodyJson(attemptsResponse);
  if (!Array.isArray(attemptRows)) return json({ error: "ATTEMPT_SCAN_INVALID" }, 502);
  const candidates = selectDueWompiReconciliationCandidates(attemptRows, scanAtMs, MAX_BATCH);
  const results: any[] = [];
  if (candidates.length === 0) {
    console.log(JSON.stringify({ sandbox: true, batch_limit: MAX_BATCH, scanned: 0, results }));
    return json({ success: true, sandbox: true, batch_limit: MAX_BATCH, scanned: 0, results });
  }

  // Claim each candidate before any provider request. The database claim applies
  // the same cooldown atomically, so overlapping cron invocations cannot poll twice.
  const claimedCandidates: any[] = [];
  for (const attempt of candidates) {
    const attemptReference = String(attempt.attempt_reference ?? "").trim();
    const claim = await rpc(supabaseUrl, serviceKey, "claim_storefront_wompi_reconciliation_poll", {
      p_attempt_reference: attemptReference,
      p_order_reference: String(attempt.order_reference ?? "").trim(),
      p_wompi_reference: String(attempt.wompi_reference ?? "").trim(),
      p_transaction_id: String(attempt.transaction_id ?? "").trim(),
      p_amount_in_cents: Number(attempt.amount_in_cents),
      p_currency: String(attempt.currency ?? ""),
      p_environment: String(attempt.environment ?? ""),
    });
    if (!claim.ok || claim.body?.success !== true) {
      results.push({ attempt_reference: attemptReference, action: "poll_claim_failed", status: claim.status, result: claim.body });
      continue;
    }
    if (claim.body?.claimed !== true) {
      results.push({ attempt_reference: attemptReference, action: "poll_interval_deferred", retry_after: claim.body?.retry_after ?? null });
      continue;
    }
    claimedCandidates.push(attempt);
  }
  if (claimedCandidates.length === 0) {
    console.log(JSON.stringify({ sandbox: true, batch_limit: MAX_BATCH, scanned: candidates.length, claimed: 0, results }));
    return json({ success: true, sandbox: true, batch_limit: MAX_BATCH, scanned: candidates.length, claimed: 0, results });
  }

  // Fetch only the claimed locks in one bounded request; do not perform one
  // attempts-table GET per expired lock as the old worker did.
  const references = [...new Set(claimedCandidates.map((attempt) => String(attempt.order_reference).trim()))];
  const locksUrl = new URL(`${supabaseUrl}/rest/v1/storefront_wompi_checkout_locks`);
  locksUrl.searchParams.set("reference", `in.(${references.join(",")})`);
  locksUrl.searchParams.set("select", "reference,status,expires_at,transaction_id,reconciliation_required");
  locksUrl.searchParams.set("limit", String(MAX_BATCH));
  const locksResponse = await fetch(locksUrl, { headers: serviceHeaders(serviceKey) });
  if (!locksResponse.ok) return json({ error: "LOCK_SCAN_FAILED", status: locksResponse.status }, 502);
  const lockRows = await bodyJson(locksResponse);
  if (!Array.isArray(lockRows)) return json({ error: "LOCK_SCAN_INVALID" }, 502);
  const lockByReference = new Map(lockRows.map((lock) => [String(lock?.reference ?? ""), lock]));
  const nowMs = Date.now();

  for (const attempt of claimedCandidates) {
    if (!isWompiExpiryReconciliationCandidate(attempt)) continue;
    const reference = String(attempt.order_reference ?? "").trim();
    const attemptReference = String(attempt.attempt_reference ?? "").trim();
    const tx = String(attempt.transaction_id ?? "").trim();
    const status = String(attempt.status ?? "").trim().toUpperCase();
    const lock = lockByReference.get(reference);
    if (!lock) { results.push({ attempt_reference: attemptReference, action: "skipped_missing_lock" }); continue; }
    if (lock.transaction_id && String(lock.transaction_id).trim() !== tx) {
      results.push({ reference, attempt_reference: attemptReference, action: "lock_transaction_mismatch" });
      continue;
    }
    const expiresAtMs = Date.parse(String(lock.expires_at ?? ""));
    const lockExpired = Number.isFinite(expiresAtMs) && expiresAtMs <= nowMs;
    const reconciliationRequired = lock.reconciliation_required === true;
    const lockStatus = String(lock.status ?? "").trim().toLowerCase();
    const expiryLockEligible = ["active", "terminal_grace", "expired"].includes(lockStatus) &&
      (lockExpired || reconciliationRequired);
    const pendingLockEligible = status === "PENDING" && ["active", "pending", "terminal_grace", "expired"].includes(lockStatus);
    if (!expiryLockEligible && !pendingLockEligible) {
      results.push({ reference, attempt_reference: attemptReference, action: "skipped_not_reconciliation_candidate" });
      continue;
    }

    const providerResponse = await fetch(`https://sandbox.wompi.co/v1/transactions/${encodeURIComponent(tx)}`, { headers: { authorization: `Bearer ${wompiKey}`, accept: "application/json" } });
    const providerPayload = await bodyJson(providerResponse);
    if (!providerResponse.ok || providerPayload?.data?.id !== tx) {
      results.push({ reference, attempt_reference: attemptReference, transaction_id: tx, action: "provider_read_failed", status: providerResponse.status });
      continue;
    }
    const provider = providerPayload.data;
    const providerStatus = String(provider.status ?? "").toUpperCase();
    if (!["PENDING", "APPROVED", "DECLINED", "VOIDED", "ERROR"].includes(providerStatus)) {
      results.push({ reference, attempt_reference: attemptReference, transaction_id: tx, action: "unsupported_provider_status", status: providerStatus });
      continue;
    }
    const expectedWompiReference = String(attempt.wompi_reference ?? "").trim();
    if (!expectedWompiReference || String(provider.reference ?? "") !== expectedWompiReference ||
        String(provider.currency ?? "").toUpperCase() !== "COP" ||
        Number(provider.amount_in_cents) !== Number(attempt.amount_in_cents)) {
      results.push({ reference, attempt_reference: attemptReference, transaction_id: tx, action: "provider_identity_mismatch", status: providerStatus });
      continue;
    }

    // Only this RPC records verified_at, after the provider identity checks above.
    // It updates the attempt row only; orders, locks, reservations and stock remain untouched.
    if (providerStatus === "PENDING") {
      const pendingVerification = await rpc(supabaseUrl, serviceKey, "record_storefront_wompi_pending_verification", {
        p_attempt_reference: attemptReference,
        p_order_reference: reference,
        p_transaction_id: tx,
        p_provider_reference: String(provider.reference ?? ""),
        p_amount_in_cents: Number(provider.amount_in_cents),
        p_currency: String(provider.currency ?? ""),
        p_environment: String(attempt.environment ?? ""),
        p_provider_status: providerStatus,
        p_verification_source: "WOMPI_API",
      });
      if (!pendingVerification.ok || pendingVerification.body?.success !== true) {
        results.push({ reference, attempt_reference: attemptReference, transaction_id: tx, action: "pending_verification_record_failed", status: pendingVerification.status, result: pendingVerification.body });
        continue;
      }
      results.push({ reference, attempt_reference: attemptReference, transaction_id: tx, action: "pending_verified_waiting", status: providerStatus, lock_expired: lockExpired, reservation_released: false, result: pendingVerification.body });
      continue;
    }
    if (!lockExpired && !reconciliationRequired) {
      results.push({ reference, attempt_reference: attemptReference, transaction_id: tx, action: "terminal_waiting_for_expiry_or_webhook", status: providerStatus });
      continue;
    }
    const resolved = await rpc(supabaseUrl, serviceKey, "resolve_storefront_wompi_expired_checkout", {
      p_attempt_reference: attemptReference,
      p_provider_status: providerStatus,
      p_transaction_id: tx,
      p_provider_checked_at: new Date().toISOString(),
      p_verification_source: "WOMPI_API",
    });
    results.push({ reference, attempt_reference: attemptReference, transaction_id: tx, action: resolved.ok ? "resolved" : "rpc_failed", status: providerStatus, result: resolved.body });
  }
  console.log(JSON.stringify({ sandbox: true, batch_limit: MAX_BATCH, scanned: candidates.length, results }));
  return json({ success: true, sandbox: true, batch_limit: MAX_BATCH, scanned: candidates.length, results });
});
