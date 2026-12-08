// Sandbox-only manual attestation endpoint for Wompi attempts without a transaction ID.
// This records an administrator's dashboard check; it is NOT a Wompi API response.
// It never queries Wompi and never prepares/starts a payment. The existing checkout flow
// reuses the order after the database-enforced safety window and inventory/quote revalidation.
const EXPECTED_PROJECT_ID = "xfrxvpzmderenmudegqt";
const ALLOWED_ORIGINS = new Set([
  "https://sirevya.com.co",
  "https://8765-iruz6enbbvbz3yret8sx2-a320424f.us3.manus.computer",
  "http://localhost:4180",
  "http://127.0.0.1:4180",
]);
const ORDER_PATTERN = /^(SBX-[A-Z0-9]{32}|JMRES-[A-Z0-9-]{20,120})$/;
const ATTEMPT_PATTERN = /^SW-[A-F0-9]{32}$/;
const SUPPORT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/;
const USER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RESULT_CODE_PATTERN = /^WOMPI_[A-Z0-9_]{1,80}$/;

function isAllowedOrigin(origin: string | null): origin is string {
  return origin !== null && ALLOWED_ORIGINS.has(origin);
}
function cors(origin: string | null): Record<string, string> {
  if (!isAllowedOrigin(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}
function json(payload: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...cors(origin), "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}
const env = (name: string): string => Deno.env.get(name)?.trim() ?? "";
function serviceHeaders(key: string): Record<string, string> {
  return {
    apikey: key,
    ...(key.startsWith("sb_secret_") ? {} : { Authorization: `Bearer ${key}` }),
    Accept: "application/json",
    "Content-Type": "application/json",
  };
}
async function fetchJson(url: string, init: RequestInit): Promise<{ ok: boolean; status: number; data: any }> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(10000) });
  let data: any = null;
  try { data = await response.json(); } catch { /* Fail closed; never echo upstream bodies. */ }
  return { ok: response.ok, status: response.status, data };
}

export async function handler(request: Request): Promise<Response> {
  const origin = request.headers.get("origin");
  if (request.method === "OPTIONS") {
    return isAllowedOrigin(origin)
      ? new Response("ok", { status: 200, headers: cors(origin) })
      : json({ success: false, code: "ORIGIN_NOT_ALLOWED" }, 403, origin);
  }
  if (!isAllowedOrigin(origin)) return json({ success: false, code: "ORIGIN_NOT_ALLOWED" }, 403, origin);
  if (request.method !== "POST") return json({ success: false, code: "METHOD_NOT_ALLOWED" }, 405, origin);

  try {
    const projectUrl = env("SUPABASE_URL").replace(/\/+$/, "");
    const publicKey = env("SUPABASE_PUBLISHABLE_KEY") || env("SUPABASE_ANON_KEY");
    const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
    if (!projectUrl || !publicKey || !serviceKey) return json({ success: false, code: "SANDBOX_CONFIG_INCOMPLETE" }, 503, origin);
    let parsedProjectUrl: URL;
    try { parsedProjectUrl = new URL(projectUrl); } catch { return json({ success: false, code: "SANDBOX_PROJECT_MISMATCH" }, 503, origin); }
    if (parsedProjectUrl.protocol !== "https:" || parsedProjectUrl.hostname !== `${EXPECTED_PROJECT_ID}.supabase.co` ||
        parsedProjectUrl.pathname !== "/" || parsedProjectUrl.search || parsedProjectUrl.hash || parsedProjectUrl.username || parsedProjectUrl.password) {
      return json({ success: false, code: "SANDBOX_PROJECT_MISMATCH" }, 503, origin);
    }

    const token = (request.headers.get("authorization") ?? "").match(/^Bearer\s+([A-Za-z0-9._~-]{24,4096})$/i)?.[1] ?? "";
    if (!token) return json({ success: false, code: "ADMIN_SESSION_REQUIRED" }, 401, origin);
    const userHeaders = {
      apikey: publicKey,
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    };
    const user = await fetchJson(`${projectUrl}/auth/v1/user`, { method: "GET", headers: userHeaders });
    const adminUserId = typeof user.data?.id === "string" ? user.data.id : "";
    if (!user.ok || !USER_ID_PATTERN.test(adminUserId)) return json({ success: false, code: "ADMIN_SESSION_INVALID" }, 401, origin);

    const admin = await fetchJson(`${projectUrl}/rest/v1/rpc/is_store_admin`, {
      method: "POST", headers: userHeaders, body: "{}",
    });
    const isAdmin = admin.ok && (admin.data === true || (Array.isArray(admin.data) && admin.data[0] === true));
    if (!isAdmin) return json({ success: false, code: "STORE_ADMIN_REQUIRED" }, 403, origin);

    let body: any;
    try { body = await request.json(); } catch { return json({ success: false, code: "INVALID_REQUEST" }, 400, origin); }
    const keys = body && typeof body === "object" && !Array.isArray(body) ? Object.keys(body).sort() : [];
    const allowedKeySets = [
      "attempt_reference,confirm_exact_search,confirm_no_transaction,order_reference",
      "attempt_reference,confirm_exact_search,confirm_no_transaction,order_reference,support_reference",
    ];
    const orderReference = typeof body?.order_reference === "string" ? body.order_reference.trim() : "";
    const attemptReference = typeof body?.attempt_reference === "string" ? body.attempt_reference.trim() : "";
    const rawSupportReference = body?.support_reference;
    const supportReference = rawSupportReference === undefined || rawSupportReference === "" ? null
      : typeof rawSupportReference === "string" ? rawSupportReference.trim() : "";
    if (!allowedKeySets.includes(keys.join(",")) || !ORDER_PATTERN.test(orderReference) || !ATTEMPT_PATTERN.test(attemptReference) ||
        body?.confirm_exact_search !== true || body?.confirm_no_transaction !== true ||
        (supportReference !== null && (!supportReference || !SUPPORT_PATTERN.test(supportReference)))) {
      return json({ success: false, code: "MANUAL_ATTESTATION_INPUT_INVALID" }, 400, origin);
    }

    // Project/environment/method/result and user ID are server-derived, never browser-controlled.
    // The SQL function below checks relationship, latest attempt, test environment, amount/currency,
    // absent transaction IDs, clear lock/reconciliation and no linked Sandbox webhook atomically.
    const rpc = await fetchJson(`${projectUrl}/rest/v1/rpc/verify_storefront_wompi_no_transaction`, {
      method: "POST",
      headers: serviceHeaders(serviceKey),
      body: JSON.stringify({
        p_order_reference: orderReference,
        p_attempt_reference: attemptReference,
        p_admin_user_id: adminUserId,
        p_confirm_exact_search: true,
        p_confirm_no_transaction: true,
        p_support_reference: supportReference,
      }),
    });
    const attestation = Array.isArray(rpc.data) ? rpc.data[0] : rpc.data;
    if (!rpc.ok || attestation?.success !== true) {
      const code = typeof attestation?.code === "string" && RESULT_CODE_PATTERN.test(attestation.code)
        ? attestation.code : "WOMPI_MANUAL_ATTESTATION_FAILED";
      const retryAfterValue = typeof attestation?.retry_after === "string" ? attestation.retry_after : "";
      const retryAfter = Number.isFinite(Date.parse(retryAfterValue)) ? new Date(retryAfterValue).toISOString() : null;
      return json({ success: false, code, ...(retryAfter ? { retry_after: retryAfter } : {}) }, 409, origin);
    }
    return json({
      success: true,
      code: "WOMPI_ADMIN_ATTESTATION_RECORDED",
      attestation_type: "ADMIN_MANUAL_DASHBOARD_ATTESTATION",
      provider_response: false,
      project_id: EXPECTED_PROJECT_ID,
      environment: "test",
      verification_method: "WOMPI_TEST_MERCHANT_DASHBOARD",
      admin_result: "ADMIN_CONFIRMED_NO_TRANSACTION",
      order_reference: orderReference,
      attempt_reference: attemptReference,
      wompi_reference: typeof attestation.wompi_reference === "string" ? attestation.wompi_reference : null,
      amount_in_cents: Number.isSafeInteger(attestation.amount_in_cents) ? attestation.amount_in_cents : null,
      currency: attestation.currency === "COP" ? "COP" : null,
      verified_at: typeof attestation.attested_at === "string" ? attestation.attested_at : null,
      retry_after: typeof attestation.retry_after === "string" ? attestation.retry_after : null,
      idempotent: attestation.idempotent === true,
      order_preserved: attestation.order_preserved === true,
      reservation_released: attestation.reservation_released === true,
      payment_started: false,
    }, 200, origin);
  } catch {
    // Do not log or echo JWTs, secret keys, request bodies or database responses.
    return json({ success: false, code: "WOMPI_ADMIN_RECOVERY_FAILED" }, 500, origin);
  }
}

if (import.meta.main) Deno.serve(handler);
