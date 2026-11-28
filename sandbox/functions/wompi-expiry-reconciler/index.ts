import "jsr:@supabase/functions-js/edge-runtime.d.ts";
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
  const now = new Date().toISOString();
  const locksUrl = new URL(`${supabaseUrl}/rest/v1/storefront_wompi_checkout_locks`);
  locksUrl.searchParams.set("status", "in.(active,terminal_grace,expired)"); locksUrl.searchParams.set("expires_at", `lte.${now}`); locksUrl.searchParams.set("select", "reference,expires_at,transaction_id,reconciliation_required"); locksUrl.searchParams.set("limit", String(MAX_BATCH));
  const locksResponse = await fetch(locksUrl, { headers: serviceHeaders(serviceKey) });
  if (!locksResponse.ok) return json({ error: "LOCK_SCAN_FAILED", status: locksResponse.status }, 502);
  const locks = await bodyJson(locksResponse); if (!Array.isArray(locks)) return json({ error: "LOCK_SCAN_INVALID" }, 502);
  const results: any[] = [];
  for (const lock of locks.slice(0, MAX_BATCH)) {
    const reference = String(lock?.reference ?? ""); if (!/^[A-Za-z0-9_-]{1,120}$/.test(reference)) continue;
    const attemptsUrl = new URL(`${supabaseUrl}/rest/v1/storefront_wompi_payment_attempts`);
    attemptsUrl.searchParams.set("order_reference", `eq.${reference}`); attemptsUrl.searchParams.set("order", "attempt_number.desc"); attemptsUrl.searchParams.set("select", "attempt_reference,wompi_reference,status,transaction_id,amount_in_cents,currency,environment,attempt_number"); attemptsUrl.searchParams.set("limit", "1");
    const attemptsResponse = await fetch(attemptsUrl, { headers: serviceHeaders(serviceKey) });
    if (!attemptsResponse.ok) { results.push({ reference, action: "attempt_read_failed", status: attemptsResponse.status }); continue; }
    const attempts = await bodyJson(attemptsResponse); const attempt = Array.isArray(attempts) ? attempts[0] : null; const attemptReference = String(attempt?.attempt_reference ?? ""); const tx = String(attempt?.transaction_id ?? "").trim();
    if (!/^SW-[A-F0-9]{32}$/.test(attemptReference)) { results.push({ reference, action: "skipped_invalid_attempt" }); continue; }
    if (!tx) { results.push({ reference, attempt_reference: attemptReference, action: "protected_no_transaction" }); continue; }
    if (String(attempt.environment).toLowerCase() !== "test" || String(attempt.currency).toUpperCase() !== "COP") { results.push({ reference, attempt_reference: attemptReference, action: "skipped_non_sandbox_attempt" }); continue; }
    const providerResponse = await fetch(`https://sandbox.wompi.co/v1/transactions/${encodeURIComponent(tx)}`, { headers: { authorization: `Bearer ${wompiKey}`, accept: "application/json" } });
    const providerPayload = await bodyJson(providerResponse); if (!providerResponse.ok || providerPayload?.data?.id !== tx) { results.push({ reference, attempt_reference: attemptReference, transaction_id: tx, action: "provider_read_failed", status: providerResponse.status }); continue; }
    const provider = providerPayload.data; const status = String(provider.status ?? "").toUpperCase();
    if (!["PENDING", "APPROVED", "DECLINED", "VOIDED", "ERROR"].includes(status)) { results.push({ reference, attempt_reference: attemptReference, transaction_id: tx, action: "unsupported_provider_status", status }); continue; }
    const expectedWompiReference = String(attempt.wompi_reference ?? "").trim();
    if (!expectedWompiReference || String(provider.reference ?? "") !== expectedWompiReference || String(provider.currency ?? "").toUpperCase() !== "COP" || Number(provider.amount_in_cents) !== Number(attempt.amount_in_cents)) { results.push({ reference, attempt_reference: attemptReference, transaction_id: tx, action: "provider_identity_mismatch", status }); continue; }
    const resolved = await rpc(supabaseUrl, serviceKey, "resolve_storefront_wompi_expired_checkout", { p_attempt_reference: attemptReference, p_provider_status: status, p_transaction_id: tx, p_provider_checked_at: new Date().toISOString(), p_verification_source: "WOMPI_API" });
    results.push({ reference, attempt_reference: attemptReference, transaction_id: tx, action: resolved.ok ? "resolved" : "rpc_failed", status, result: resolved.body });
  }
  console.log(JSON.stringify({ sandbox: true, batch_limit: MAX_BATCH, scanned: locks.length, results }));
  return json({ success: true, sandbox: true, batch_limit: MAX_BATCH, scanned: locks.length, results });
});
