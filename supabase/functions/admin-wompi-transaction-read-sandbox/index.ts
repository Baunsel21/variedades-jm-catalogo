const EXPECTED_PROJECT_ID = "xfrxvpzmderenmudegqt";
const ALLOWED_ORIGINS = new Set<string>([
  "https://xfrxvpzmderenmudegqt.supabase.co",
  "https://8765-iruz6enbbvbz3yret8sx2-a320424f.us3.manus.computer",
]);
const WOMPI_SANDBOX_TRANSACTIONS = "https://sandbox.wompi.co/v1/transactions/";
const WOMPI_SANDBOX_REFERENCE_LOOKUP = "https://api.sandbox.payouts.wompi.co/v1/transactions/";
const TX_PATTERN = /^[A-Za-z0-9_-]{1,120}$/;
const WOMPI_REFERENCE_PATTERN = /^SW-[A-F0-9]{32}$/;

function isAllowedOrigin(origin: string | null): origin is string {
  return origin !== null && ALLOWED_ORIGINS.has(origin);
}

function cors(origin: string | null) {
  if (!isAllowedOrigin(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function json(payload: Record<string, unknown>, status: number, origin: string | null) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...cors(origin),
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

const env = (name) => Deno.env.get(name)?.trim() ?? "";

async function fetchJson(url: string, init: RequestInit) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(10000) });
  let data: any = null;
  try { data = await response.json(); } catch { /* never echo raw upstream content */ }
  return { ok: response.ok, status: response.status, data };
}

function safeText(value: unknown, pattern: RegExp, max = 120): string | null {
  if (typeof value !== "string" || value.length < 1 || value.length > max || !pattern.test(value)) return null;
  return value;
}

function safeDate(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 64 || !Number.isFinite(Date.parse(value))) return null;
  return value;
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
    const wompiKey = env("WOMPI_PRIVATE_KEY_TEST");
    if (!projectUrl || !publicKey || !wompiKey) return json({ success: false, code: "SANDBOX_CONFIG_INCOMPLETE" }, 503, origin);
    const parsed = new URL(projectUrl);
    if (parsed.protocol !== "https:" || parsed.hostname !== `${EXPECTED_PROJECT_ID}.supabase.co`)
      return json({ success: false, code: "SANDBOX_PROJECT_MISMATCH" }, 503, origin);
    if (!wompiKey.startsWith("prv_test_")) return json({ success: false, code: "WOMPI_TEST_KEY_PREFIX_INVALID" }, 503, origin);

    const token = (request.headers.get("authorization") ?? "").match(/^Bearer\s+([A-Za-z0-9._~-]{24,4096})$/i)?.[1] ?? "";
    if (!token) return json({ success: false, code: "ADMIN_SESSION_REQUIRED" }, 401, origin);
    const userHeaders = {
      apikey: publicKey,
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    };
    const user = await fetchJson(`${projectUrl}/auth/v1/user`, { method: "GET", headers: userHeaders });
    const userId = typeof user.data?.id === "string" ? user.data.id : "";
    if (!user.ok || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId))
      return json({ success: false, code: "ADMIN_SESSION_INVALID" }, 401, origin);

    const admin = await fetchJson(`${projectUrl}/rest/v1/rpc/is_store_admin`, {
      method: "POST",
      headers: userHeaders,
      body: "{}",
    });
    const isAdmin = admin.ok && (admin.data === true || (Array.isArray(admin.data) && admin.data[0] === true));
    if (!isAdmin) return json({ success: false, code: "STORE_ADMIN_REQUIRED" }, 403, origin);

    let body: any;
    try { body = await request.json(); } catch { return json({ success: false, code: "INVALID_REQUEST" }, 400, origin); }
    const keys = body && typeof body === "object" && !Array.isArray(body) ? Object.keys(body) : [];
    const requestedTransactionId = body?.transaction_id;
    const requestedReference = body?.reference;
    const lookupByTransactionId = keys.length === 1 && keys[0] === "transaction_id" &&
      typeof requestedTransactionId === "string" && TX_PATTERN.test(requestedTransactionId);
    const lookupByReference = keys.length === 1 && keys[0] === "reference" &&
      typeof requestedReference === "string" && WOMPI_REFERENCE_PATTERN.test(requestedReference);
    if (!lookupByTransactionId && !lookupByReference) {
      const code = keys.length === 1 && keys[0] === "reference" ? "INVALID_WOMPI_REFERENCE"
        : keys.length === 1 && keys[0] === "transaction_id" ? "INVALID_TRANSACTION_ID"
        : "INVALID_TRANSACTION_LOOKUP";
      return json({ success: false, code }, 400, origin);
    }
    const lookupValue = lookupByTransactionId ? requestedTransactionId : requestedReference;
    const lookupUrl = lookupByTransactionId ? WOMPI_SANDBOX_TRANSACTIONS : WOMPI_SANDBOX_REFERENCE_LOOKUP;

    let provider;
    try {
      provider = await fetchJson(lookupUrl + encodeURIComponent(lookupValue), {
        method: "GET",
        headers: { Authorization: `Bearer ${wompiKey}`, Accept: "application/json" },
      });
    } catch {
      return json({ success: false, code: "WOMPI_TEMPORARY_ERROR", state: "TEMPORARY_ERROR" }, 503, origin);
    }
    // Keep provider outcomes in structured data: supabase-js hides non-2xx JSON
    // behind FunctionsHttpError, which the admin panel cannot render as result data.
    if (provider.status === 404) return json({ success: false, code: "TRANSACTION_NOT_FOUND", state: "NOT_FOUND", provider_http_status: 404 }, 200, origin);
    if (provider.status === 401 || provider.status === 403)
      return json({ success: false, code: "WOMPI_CREDENTIAL_INVALID", state: "UNAUTHORIZED", provider_http_status: provider.status }, 200, origin);
    if (provider.status === 429 || provider.status >= 500)
      return json({ success: false, code: "WOMPI_TEMPORARY_ERROR", state: "TEMPORARY_ERROR", provider_http_status: provider.status }, 503, origin);
    if (!provider.ok) return json({ success: false, code: "WOMPI_UPSTREAM_ERROR", state: "UPSTREAM_ERROR", provider_http_status: provider.status }, 200, origin);

    const tx = provider.data?.data;
    const resolvedTransactionId = safeText(String(tx?.id ?? ""), TX_PATTERN);
    const resolvedReference = safeText(String(tx?.reference ?? ""), TX_PATTERN);
    if (!tx || !resolvedTransactionId ||
        (lookupByTransactionId && resolvedTransactionId !== requestedTransactionId) ||
        (lookupByReference && resolvedReference !== requestedReference))
      return json({ success: false, code: "WOMPI_RESPONSE_MISMATCH", state: "UPSTREAM_ERROR", provider_http_status: provider.status }, 200, origin);
    const status = safeText(String(tx.status ?? "").toUpperCase(), /^[A-Z_]{1,32}$/);
    if (!status) return json({ success: false, code: "WOMPI_RESPONSE_INVALID", state: "UPSTREAM_ERROR", provider_http_status: provider.status }, 200, origin);
    const amount = Number.isSafeInteger(tx.amount_in_cents) ? tx.amount_in_cents : null;
    const currency = safeText(String(tx.currency ?? "").toUpperCase(), /^[A-Z]{3}$/i, 3);
    const reference = safeText(String(tx.reference ?? ""), /^[A-Za-z0-9_-]{1,120}$/);
    const classifiedState = status === "APPROVED" ? "APPROVED"
      : status === "PENDING" ? "PENDING"
      : ["DECLINED", "ERROR", "VOIDED", "CANCELLED", "CANCELED"].includes(status) ? "REJECTED"
      : "OTHER_STATUS";
    return json({
      success: true,
      code: classifiedState === "OTHER_STATUS" ? "TRANSACTION_OTHER_STATUS" : `TRANSACTION_${classifiedState}`,
      state: classifiedState,
      read_only: true,
      provider_http_status: provider.status,
      transaction: {
        id: resolvedTransactionId,
        reference,
        status,
        amount_in_cents: amount,
        currency,
        environment: "test",
        created_at: safeDate(tx.created_at),
        finalized_at: safeDate(tx.finalized_at),
        checked_at: new Date().toISOString(),
      },
    }, 200, origin);
  } catch {
    return json({ success: false, code: "READ_ONLY_LOOKUP_FAILED", state: "TEMPORARY_ERROR" }, 500, origin);
  }
}

if (import.meta.main) Deno.serve(handler);
