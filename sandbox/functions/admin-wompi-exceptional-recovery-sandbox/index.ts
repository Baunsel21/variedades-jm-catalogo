// Sandbox-only admin endpoint for the exceptional recovery of a Wompi Sandbox payment that
// was APPROVED after its original 600 s reservation expired.
//   * Requires a Sandbox admin session (auth/v1/user + is_store_admin()).
//   * Reads the transaction BY ID from Wompi Sandbox with WOMPI_PRIVATE_KEY_TEST (GET only).
//   * Passes only whitelisted, non-personal provider fields to
//     recover_storefront_wompi_exceptional_approved_sandbox, which revalidates everything.
//   * No hard-coded order/attempt/transaction identifiers. Never deployed to Production.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const EXPECTED_PROJECT_ID = "xfrxvpzmderenmudegqt";
// Exact allowlist: canonical storefront plus this task's private Sandbox preview origin.
const ALLOWED_ORIGINS = new Set([
  "https://sirevya.com.co",
  "https://8765-iruz6enbbvbz3yret8sx2-a320424f.us3.manus.computer",
  "http://localhost:4180",
  "http://127.0.0.1:4180",
]);
const WOMPI_SANDBOX_TRANSACTIONS = "https://sandbox.wompi.co/v1/transactions/";
const TX_PATTERN = /^[A-Za-z0-9_-]{1,120}$/;
const ORDER_PATTERN = /^(SBX-[A-Z0-9]{32}|JMRES-[A-Z0-9-]{20,120})$/;
const RESULT_CODE = /^SBX_EXC_[A-Z0-9_]{1,80}$/;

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
function json(payload: unknown, status: number, origin: string | null) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...cors(origin), "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}
const env = (name: string) => Deno.env.get(name)?.trim() ?? "";
function serviceHeaders(key: string) {
  return { apikey: key, ...(key.startsWith("sb_secret_") ? {} : { Authorization: `Bearer ${key}` }), Accept: "application/json", "Content-Type": "application/json" };
}
async function fetchJson(url: string, init: RequestInit) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(10000) });
  let data: any = null;
  try { data = await response.json(); } catch { /* fail closed; never echo upstream bodies */ }
  return { ok: response.ok, status: response.status, data };
}

export async function handler(request: Request): Promise<Response> {
  const origin = request.headers.get("origin");
  if (request.method === "OPTIONS") {
    return isAllowedOrigin(origin) ? new Response("ok", { status: 200, headers: cors(origin) }) : json({ error: "Origen no autorizado." }, 403, origin);
  }
  if (!isAllowedOrigin(origin)) return json({ error: "Origen no autorizado." }, 403, origin);
  if (request.method !== "POST") return json({ error: "Método no permitido." }, 405, origin);
  try {
    const projectUrl = env("SUPABASE_URL").replace(/\/+$/, "");
    const publicKey = env("SUPABASE_PUBLISHABLE_KEY") || env("SUPABASE_ANON_KEY");
    const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
    const wompiKey = env("WOMPI_PRIVATE_KEY_TEST");
    if (!projectUrl || !publicKey || !serviceKey || !wompiKey) return json({ error: "Configuración Sandbox incompleta." }, 503, origin);
    const parsed = new URL(projectUrl);
    if (parsed.protocol !== "https:" || parsed.hostname !== `${EXPECTED_PROJECT_ID}.supabase.co`) {
      return json({ error: "El endpoint no está configurado para el Sandbox autorizado." }, 503, origin);
    }
    if (!wompiKey.startsWith("prv_test_")) return json({ error: "La llave Wompi no es de pruebas." }, 503, origin);

    const token = (request.headers.get("authorization") ?? "").match(/^Bearer\s+([A-Za-z0-9._~-]{24,4096})$/i)?.[1] ?? "";
    if (!token) return json({ error: "Se requiere una sesión Sandbox válida." }, 401, origin);
    const userHeaders = { apikey: publicKey, Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json" };
    const user = await fetchJson(`${projectUrl}/auth/v1/user`, { method: "GET", headers: userHeaders });
    const adminUserId = typeof user.data?.id === "string" ? user.data.id : "";
    if (!user.ok || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(adminUserId)) {
      return json({ error: "Se requiere una sesión Sandbox válida." }, 401, origin);
    }
    const admin = await fetchJson(`${projectUrl}/rest/v1/rpc/is_store_admin`, { method: "POST", headers: userHeaders, body: "{}" });
    const isAdmin = admin.ok && (admin.data === true || (Array.isArray(admin.data) && admin.data[0] === true));
    if (!isAdmin) return json({ error: "La cuenta no tiene permiso administrativo en Sandbox." }, 403, origin);

    let body: any;
    try { body = await request.json(); } catch { return json({ error: "Solicitud no válida." }, 400, origin); }
    const keys = body && typeof body === "object" && !Array.isArray(body) ? Object.keys(body).sort() : [];
    if (keys.join(",") !== "confirm_exceptional_recovery,order_reference,transaction_id"
      || body.confirm_exceptional_recovery !== true
      || typeof body.transaction_id !== "string" || !TX_PATTERN.test(body.transaction_id)
      || typeof body.order_reference !== "string" || !ORDER_PATTERN.test(body.order_reference)) {
      return json({ error: "Se requieren transaction_id, order_reference y confirmación explícita." }, 400, origin);
    }
    const transactionId: string = body.transaction_id;

    // Read-only provider lookup by transaction ID; a missing transaction is never treated as a decline.
    const provider = await fetchJson(`${WOMPI_SANDBOX_TRANSACTIONS}${encodeURIComponent(transactionId)}`, {
      method: "GET", headers: { Authorization: `Bearer ${wompiKey}`, Accept: "application/json" },
    });
    const tx = provider.data?.data;
    if (!provider.ok || !tx || String(tx.id ?? "") !== transactionId) {
      return json({ success: false, code: "SBX_EXC_PROVIDER_READ_FAILED", providerHttpStatus: provider.status }, 409, origin);
    }
    const evidence = {
      id: String(tx.id),
      reference: String(tx.reference ?? ""),
      amount_in_cents: Number.isSafeInteger(tx.amount_in_cents) ? tx.amount_in_cents : null,
      currency: String(tx.currency ?? ""),
      status: String(tx.status ?? ""),
      created_at: typeof tx.created_at === "string" ? tx.created_at : null,
      finalized_at: typeof tx.finalized_at === "string" ? tx.finalized_at : null,
      environment: "test",
      source: "WOMPI_SANDBOX_API",
      checked_at: new Date().toISOString(),
    };
    const rpc = await fetchJson(`${projectUrl}/rest/v1/rpc/recover_storefront_wompi_exceptional_approved_sandbox`, {
      method: "POST",
      headers: serviceHeaders(serviceKey),
      body: JSON.stringify({ p_transaction_id: transactionId, p_order_reference: body.order_reference, p_provider: evidence, p_admin_user_id: adminUserId }),
    });
    const result = Array.isArray(rpc.data) ? rpc.data[0] : rpc.data;
    const code = typeof result?.code === "string" && RESULT_CODE.test(result.code) ? result.code : "SBX_EXC_RPC_FAILED";
    const success = rpc.ok && result?.success === true;
    return json({
      success,
      code,
      alreadyProcessed: result?.already_processed === true,
      inventoryProcessed: result?.inventory_processed === true,
      providerStatus: evidence.status,
    }, success ? 200 : 409, origin);
  } catch {
    // Never log or echo tokens, keys or request bodies.
    return json({ success: false, code: "SBX_EXC_EDGE_FAILED" }, 500, origin);
  }
}

if (import.meta.main) Deno.serve(handler);
