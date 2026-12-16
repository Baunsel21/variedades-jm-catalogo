import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const MAX_BATCH = 5;
const MAX_ATTEMPTS = 10;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ATTEMPT_PATTERN = /^SW-[A-F0-9]{32}$/;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

function getServiceKey(): string | null {
  const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (raw) {
    try {
      const keys = JSON.parse(raw);
      if (typeof keys?.default === "string" && keys.default.trim()) return keys.default.trim();
    } catch {
      console.error("Could not parse Supabase secret-key configuration.");
    }
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim() || null;
}

function serviceHeaders(key: string) {
  return {
    apikey: key,
    ...(key.startsWith("sb_secret_") ? {} : { authorization: "Bearer " + key }),
    "content-type": "application/json",
  };
}

async function readJson(response: Response): Promise<any> {
  const text = await response.text();
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}

async function rpc(url: string, key: string, name: string, args: Record<string, unknown>) {
  const response = await fetch(url + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: serviceHeaders(key),
    body: JSON.stringify(args),
  });
  return { ok: response.ok, status: response.status, body: await readJson(response) };
}

async function patchInbox(url: string, key: string, eventKey: string, patch: Record<string, unknown>): Promise<boolean> {
  const target = new URL(url + "/rest/v1/storefront_wompi_webhook_inbox");
  target.searchParams.set("event_key", "eq." + eventKey);
  target.searchParams.set("processing_state", "neq.processed");
  const response = await fetch(target.toString(), {
    method: "PATCH",
    headers: { ...serviceHeaders(key), Prefer: "return=representation" },
    body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }),
  });
  if (!response.ok) return false;
  const rows = await readJson(response);
  if (Array.isArray(rows) && rows.length === 1 && rows[0]?.event_key === eventKey &&
      rows[0]?.processing_state === patch.processing_state) return true;

  const verify = new URL(url + "/rest/v1/storefront_wompi_webhook_inbox");
  verify.searchParams.set("event_key", "eq." + eventKey);
  verify.searchParams.set("select", "event_key,processing_state");
  verify.searchParams.set("limit", "1");
  const check = await fetch(verify.toString(), { headers: serviceHeaders(key) });
  if (!check.ok) return false;
  const current = await readJson(check);
  return Array.isArray(current) && current.length === 1 &&
    current[0]?.event_key === eventKey && current[0]?.processing_state === "processed";
}

function retryDelaySeconds(attempts: number): number {
  return Math.min(15 * 60, 30 * (2 ** Math.max(0, Math.min(attempts - 1, 5))));
}

async function handleEvent(url: string, key: string, row: any): Promise<{ action: string; code?: string }> {
  const eventKey = String(row?.event_key ?? "");
  const transactionId = String(row?.transaction_id ?? "").trim();
  const wompiReference = String(row?.wompi_reference ?? "").trim();
  const attemptReference = String(row?.attempt_reference || wompiReference).trim();
  const amount = Number(row?.amount_in_cents);
  const attempts = Number(row?.reconciliation_attempts) || 0;

  const fail = async (code: string, permanent = false) => {
    const exhausted = attempts >= MAX_ATTEMPTS;
    const state = permanent || exhausted ? "review" : "retryable";
    const delay = state === "retryable" ? retryDelaySeconds(attempts) : 0;
    const patch = {
      processing_state: state,
      last_error_code: code.slice(0, 100),
      reconciliation_claimed_until: null,
      reconciliation_next_attempt_at: new Date(Date.now() + delay * 1000).toISOString(),
    };

    // A transient PostgREST failure must not be silently reported as a saved retry/review state.
    let persisted = false;
    for (let retry = 0; retry < 2; retry++) {
      try {
        persisted = await patchInbox(url, key, eventKey, patch);
      } catch (error) {
        console.error("WOMPI_RECONCILER_INBOX_STATE_PATCH_FAILED", {
          eventKey,
          code,
          intendedState: state,
          retry: retry + 1,
          message: error instanceof Error ? error.message : String(error),
        });
      }
      if (persisted) break;
      if (retry === 0) await new Promise(resolve => setTimeout(resolve, 250));
    }

    if (!persisted) {
      console.error("WOMPI_RECONCILER_INBOX_STATE_PATCH_UNCONFIRMED", {
        eventKey,
        code,
        intendedState: state,
        attempts,
      });
      return { action: "state_update_failed", code: "WOMPI_INBOX_STATE_UPDATE_FAILED" };
    }

    return { action: state, code };
  };

  if (!/^[0-9a-f]{64}$/.test(eventKey) || !/^[A-Za-z0-9_-]{1,128}$/.test(transactionId) ||
      !ATTEMPT_PATTERN.test(attemptReference) || amount <= 0 || !Number.isSafeInteger(amount) ||
      String(row?.currency ?? "").toUpperCase() !== "COP" ||
      String(row?.environment ?? "").toLowerCase() !== "prod") {
    return await fail("WOMPI_INBOX_IDENTITY_INVALID", true);
  }

  const attemptUrl = new URL(url + "/rest/v1/storefront_wompi_payment_attempts");
  attemptUrl.searchParams.set("attempt_reference", "eq." + attemptReference);
  attemptUrl.searchParams.set("wompi_reference", "eq." + wompiReference);
  attemptUrl.searchParams.set("environment", "eq.prod");
  attemptUrl.searchParams.set("currency", "eq.COP");
  attemptUrl.searchParams.set("amount_in_cents", "eq." + String(amount));
  attemptUrl.searchParams.set("is_legacy", "eq.false");
  attemptUrl.searchParams.set("select", "attempt_reference,wompi_reference,order_reference,checkout_request_id,transaction_id,amount_in_cents,currency,environment,is_legacy");
  attemptUrl.searchParams.set("limit", "2");

  let attemptResponse: Response;
  try { attemptResponse = await fetch(attemptUrl.toString(), { headers: serviceHeaders(key) }); }
  catch { return await fail("WOMPI_INBOX_ATTEMPT_LOOKUP_UNAVAILABLE"); }
  if (!attemptResponse.ok) return await fail("WOMPI_INBOX_ATTEMPT_LOOKUP_HTTP_" + attemptResponse.status);

  const attemptRows = await readJson(attemptResponse);
  if (!Array.isArray(attemptRows) || attemptRows.length !== 1) {
    return await fail("WOMPI_INBOX_ATTEMPT_NOT_UNIQUE", true);
  }

  const attempt = attemptRows[0];
  const orderReference = String(attempt?.order_reference ?? "").trim();
  const checkoutRequestId = String(attempt?.checkout_request_id ?? "").trim();
  const linkedTransactionId = String(attempt?.transaction_id ?? "").trim();
  if (String(attempt?.attempt_reference ?? "") !== attemptReference ||
      String(attempt?.wompi_reference ?? "") !== wompiReference ||
      attempt?.is_legacy !== false ||
      !/^JMRES-[A-Z0-9-]{20,120}$/.test(orderReference) ||
      !UUID_PATTERN.test(checkoutRequestId) ||
      (row?.order_reference && String(row.order_reference) !== orderReference) ||
      (row?.attempt_reference && String(row.attempt_reference) !== attemptReference) ||
      (row?.checkout_request_id && String(row.checkout_request_id) !== checkoutRequestId) ||
      (linkedTransactionId && linkedTransactionId !== transactionId)) {
    return await fail("WOMPI_INBOX_ATTEMPT_BINDING_MISMATCH", true);
  }

  // The existing Production webhook performs the authenticated Wompi lookup,
  // ledger transition, and guarded order/inventory processing. This worker
  // never writes orders, payment states, reservations, coupons or stock itself.
  let webhookResponse: Response;
  try {
    webhookResponse = await fetch(url + "/functions/v1/wompi-webhook", {
      method: "POST",
      headers: serviceHeaders(key),
      body: JSON.stringify({
        action: "reconcile_verified_transaction",
        environment: "prod",
        transaction_id: transactionId,
        reference: orderReference,
        checkout_request_id: checkoutRequestId,
        attempt_reference: attemptReference,
      }),
    });
  } catch {
    return await fail("WOMPI_INBOX_WEBHOOK_UNAVAILABLE");
  }

  const result = await readJson(webhookResponse);
  if (webhookResponse.ok && result?.received === true) {
    const saved = await patchInbox(url, key, eventKey, {
      processing_state: "processed",
      order_reference: orderReference,
      attempt_reference: attemptReference,
      checkout_request_id: checkoutRequestId,
      provider_status: String(result.status ?? row.provider_status ?? "UNKNOWN").slice(0, 40),
      processed_at: new Date().toISOString(),
      last_error_code: null,
      reconciliation_claimed_until: null,
      reconciliation_next_attempt_at: new Date().toISOString(),
    });
    return saved ? { action: "processed" } : { action: "close_failed", code: "WOMPI_INBOX_CLOSE_FAILED" };
  }

  const code = "WOMPI_WEBHOOK_RECONCILIATION_HTTP_" + webhookResponse.status;
  return await fail(code, webhookResponse.status >= 400 && webhookResponse.status < 500 && webhookResponse.status !== 429);
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== "POST") return json({ error: "POST_REQUIRED" }, 405);
  const url = Deno.env.get("SUPABASE_URL")?.trim();
  const key = getServiceKey();
  const suppliedSecret = req.headers.get("x-wompi-scheduler-secret")?.trim() ?? "";
  if (!url || !key) return json({ error: "PRODUCTION_CONFIGURATION_INCOMPLETE" }, 500);
  if (!/^[0-9a-f]{64}$/.test(suppliedSecret)) return json({ error: "SCHEDULER_SECRET_REQUIRED" }, 401);

  const auth = await rpc(url, key, "verify_wompi_production_reconciler_scheduler_secret", { p_secret: suppliedSecret });
  if (!auth.ok || auth.body !== true) return json({ error: "SCHEDULER_SECRET_INVALID" }, 401);

  const claimed = await rpc(url, key, "claim_storefront_wompi_webhook_inbox_batch", { p_limit: MAX_BATCH });
  if (!claimed.ok || !Array.isArray(claimed.body)) {
    return json({ error: "WOMPI_INBOX_CLAIM_FAILED", status: claimed.status }, 502);
  }

  const results: Array<{ event_key: string; action: string; code?: string }> = [];
  for (const row of claimed.body) {
    const result = await handleEvent(url, key, row);
    results.push({ event_key: String(row.event_key), ...result });
  }
  const counts = results.reduce<Record<string, number>>((acc, item) => {
    acc[item.action] = (acc[item.action] ?? 0) + 1;
    return acc;
  }, {});
  console.log(JSON.stringify({ environment: "prod", claimed: results.length, counts }));
  return json({ success: true, environment: "prod", claimed: results.length, counts, results });
});
