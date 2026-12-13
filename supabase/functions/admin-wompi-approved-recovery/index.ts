const allowedOrigin = "https://sirevya.com.co";
const target = {
  orderReference: "JMRES-09940D9B-D81C-4C3D-BAEC-39E0FD7C39A9",
  wompiReference: "SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA",
  transactionId: "1538717-1794948766-44060",
  checkoutRequestId: "15f439d0-a737-4b0d-97db-43c3e20538c1",
  amountInCents: 200000,
};

const corsHeaders = {
  "Access-Control-Allow-Origin": allowedOrigin,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  Vary: "Origin",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function env(name: string): string {
  return Deno.env.get(name)?.trim() ?? "";
}

function serviceKey(): string {
  const raw = env("SUPABASE_SECRET_KEYS");
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (typeof parsed?.default === "string" && parsed.default.trim()) return parsed.default.trim();
    } catch {
      // Fall through without logging secret material.
    }
  }
  return env("SUPABASE_SERVICE_ROLE_KEY");
}

function serviceHeaders(key: string): Record<string, string> {
  return {
    apikey: key,
    ...(key.startsWith("sb_secret_") ? {} : { Authorization: `Bearer ${key}` }),
    Accept: "application/json",
    "Content-Type": "application/json",
  };
}

async function readJson(response: Response): Promise<any> {
  try { return await response.json(); } catch { return null; }
}

function normalizeColombianPhone(value: unknown): string {
  const digits = String(value ?? "").replace(/[^0-9]/g, "");
  if (/^0057[0-9]{10}$/.test(digits)) return digits.slice(4);
  if (/^57[0-9]{10}$/.test(digits)) return digits.slice(2);
  return digits;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function getJson(url: string, init: RequestInit): Promise<{ ok: boolean; status: number; data: any }> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(10000) });
  return { ok: response.ok, status: response.status, data: await readJson(response) };
}

function exactTarget(body: any): boolean {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const allowed = ["order_reference", "wompi_reference", "transaction_id", "checkout_request_id", "amount_in_cents"];
  if (Object.keys(body).some((key) => !allowed.includes(key))) return false;
  return body.order_reference === target.orderReference &&
    body.wompi_reference === target.wompiReference &&
    body.transaction_id === target.transactionId &&
    body.checkout_request_id === target.checkoutRequestId &&
    body.amount_in_cents === target.amountInCents;
}

Deno.serve(async (request: Request): Promise<Response> => {
  const origin = request.headers.get("origin");
  if (origin !== allowedOrigin) return new Response(JSON.stringify({ error: "Origen no autorizado." }), { status: 403 });
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Método no permitido." }, 405);

  try {
    const supabaseUrl = env("SUPABASE_URL").replace(/\/+$/, "");
    const publicKey = env("SUPABASE_PUBLISHABLE_KEY") || env("SUPABASE_ANON_KEY");
    const key = serviceKey();
    const authorization = request.headers.get("authorization") ?? "";
    const userToken = authorization.match(/^Bearer\s+([A-Za-z0-9._~-]{24,4096})$/i)?.[1] ?? "";
    if (!supabaseUrl || !publicKey || !key || !userToken) return json({ error: "Sesión administrativa requerida." }, 401);

    const userHeaders = { apikey: publicKey, Authorization: `Bearer ${userToken}`, Accept: "application/json" };
    const user = await getJson(`${supabaseUrl}/auth/v1/user`, { method: "GET", headers: userHeaders });
    if (!user.ok || typeof user.data?.id !== "string") return json({ error: "Sesión administrativa inválida." }, 401);
    const admin = await getJson(`${supabaseUrl}/rest/v1/rpc/is_store_admin`, {
      method: "POST", headers: { ...userHeaders, "Content-Type": "application/json" }, body: "{}",
    });
    if (!admin.ok || !(admin.data === true || (Array.isArray(admin.data) && admin.data[0] === true))) {
      return json({ error: "La cuenta no tiene permiso administrativo." }, 403);
    }

    let body: any;
    try { body = await request.json(); } catch { return json({ error: "Solicitud JSON inválida." }, 400); }
    if (!exactTarget(body)) return json({ error: "El objetivo no coincide con la operación autorizada." }, 400);

    // Authoritative server-side verification; no client-supplied status is trusted.
    const wompiKey = env("WOMPI_PRIVATE_KEY");
    if (!wompiKey) return json({ error: "Falta la credencial privada de Wompi en el entorno seguro." }, 503);
    const transaction = await getJson(`https://production.wompi.co/v1/transactions/${encodeURIComponent(target.transactionId)}`, {
      method: "GET", headers: { Authorization: `Bearer ${wompiKey}`, Accept: "application/json" },
    });
    const data = transaction.data?.data;
    if (!transaction.ok || String(data?.id ?? "") !== target.transactionId ||
        String(data?.reference ?? "") !== target.wompiReference ||
        String(data?.currency ?? "").toUpperCase() !== "COP" ||
        Number(data?.amount_in_cents) !== target.amountInCents ||
        String(data?.status ?? "").toUpperCase() !== "APPROVED") {
      return json({ error: "Wompi no confirmó la transacción exacta como APPROVED.", wompiHttpStatus: transaction.status }, 409);
    }

    // This transaction is an approved orphan: the original order row was never
    // created, but Wompi received the customer's checkout and shipping fields.
    // Reconstruct only from the provider's authenticated response; the database
    // RPC independently binds the phone hash, cart, reservation and exact target.
    const customerData = data?.customer_data && typeof data.customer_data === "object" ? data.customer_data : {};
    const shippingAddress = data?.shipping_address && typeof data.shipping_address === "object" ? data.shipping_address : {};
    const customerPhoneRaw = String(customerData.phone_number ?? "").trim();
    const shippingPhoneRaw = String(shippingAddress.phone_number ?? "").trim();
    const shippingPhoneDigits = normalizeColombianPhone(shippingPhoneRaw);
    const customerNameFromWompi = String(customerData.full_name ?? "").replace(/\\s+/g, " ").trim();
    const shippingName = String(shippingAddress.name ?? "").replace(/\\s+/g, " ").trim();
    const customerName = customerNameFromWompi || shippingName;
    const customerCity = String(shippingAddress.city ?? "").trim();
    const customerAddress = String(shippingAddress.address_line_1 ?? "").trim();
    const customerNeighborhood = String(shippingAddress.address_line_2 ?? "").trim();
    const customerCountry = String(shippingAddress.country ?? "").trim().toUpperCase();
    const customerEmail = String(data?.customer_email ?? "").trim().toLowerCase();
    const phoneCandidates = [customerPhoneRaw, shippingPhoneRaw].filter((value, index, all) => {
      const normalized = normalizeColombianPhone(value);
      return normalized.length === 10 && all.findIndex(other => normalizeColombianPhone(other) === normalized) === index;
    });
    if (!customerName || customerName.length > 180 || phoneCandidates.length === 0 ||
        !customerCity || customerCity.length > 100 || !customerAddress || customerAddress.length > 240 ||
        customerNeighborhood.length > 160 || !["CO", "COLOMBIA"].includes(customerCountry) ||
        (customerEmail && (customerEmail.length > 254 || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(customerEmail)))) {
      return json({ success: false, code: "WOMPI_RECOVERY_CUSTOMER_SHIPPING_DATA_UNAVAILABLE" }, 409);
    }

    // Wompi can return checkout and recipient phone numbers separately.
    // Select only the phone whose hash matches the immutable checkout record.
    const candidateHashes = await Promise.all(phoneCandidates.map(async phone => ({
      phone, hash: await sha256Hex(normalizeColombianPhone(phone)),
    })));
    const phoneFilter = candidateHashes.map(candidate => candidate.hash).join(",");
    const hashCheck = await getJson(
      supabaseUrl + "/rest/v1/storefront_wompi_payment_attempts?attempt_reference=eq." + encodeURIComponent(target.wompiReference) +
      "&transaction_id=eq." + encodeURIComponent(target.transactionId) + "&customer_phone_hash=in.(" + phoneFilter + ")&select=customer_phone_hash&limit=1",
      { method: "GET", headers: serviceHeaders(key) },
    );
    const matchedPhoneHash = Array.isArray(hashCheck.data) ? hashCheck.data[0]?.customer_phone_hash : null;
    const matchedPhone = candidateHashes.find(candidate => candidate.hash === matchedPhoneHash)?.phone;
    if (!hashCheck.ok || !matchedPhone) {
      return json({ success: false, code: "WOMPI_RECOVERY_CHECKOUT_PHONE_HASH_MISMATCH" }, 409);
    }
    const rpc = await getJson(`${supabaseUrl}/rest/v1/rpc/recover_storefront_wompi_orphan_approved_payment_once_v2`, {
      method: "POST",
      headers: serviceHeaders(key),
      body: JSON.stringify({
        p_order_reference: target.orderReference,
        p_wompi_reference: target.wompiReference,
        p_transaction_id: target.transactionId,
        p_checkout_request_id: target.checkoutRequestId,
        p_amount_in_cents: target.amountInCents,
        p_admin_user_id: user.data.id,
        p_customer_name: customerName,
        p_customer_phone: matchedPhone,
        p_customer_city: customerCity,
        p_customer_address: customerAddress,
        p_customer_neighborhood: customerNeighborhood,
      }),
    });
    const result = Array.isArray(rpc.data) ? rpc.data[0] : rpc.data;
    if (!rpc.ok || result?.success !== true) {
      return json({ success: false, code: String(result?.code ?? "WOMPI_RECOVERY_FAILED") }, 409);
    }

    // Telegram is verified by observing the trigger-created outbox row only.
    // This function never inserts or re-sends Telegram events.
    const orderId = String(result.order_id ?? "");
    const outbox = orderId ? await getJson(
      `${supabaseUrl}/rest/v1/sirevya_telegram_outbox?dedupe_key=eq.${encodeURIComponent(`order:${orderId}:created`)}&select=id,dedupe_key,event_type,status,payload,attempt_count,sent_at&limit=1`,
      { method: "GET", headers: serviceHeaders(key) },
    ) : { ok: false, status: 0, data: null };
    const notification = Array.isArray(outbox.data) ? outbox.data[0] ?? null : null;
    const telegramTriggerVerified = outbox.ok && notification?.event_type === "order.created" &&
      String(notification?.payload?.payment_status ?? "").toUpperCase() === "APPROVED" &&
      notification?.dedupe_key === `order:${orderId}:created`;
    return json({
      success: true,
      alreadyProcessed: result.already_processed === true,
      orderReused: true,
      inventoryProcessed: result.inventory_processed === true,
      reservationConverted: result.reservation_converted === true,
      reconciliationResolved: result.reconciliation_resolved === true,
      telegramTriggerVerified,
      telegramSent: telegramTriggerVerified && notification?.status === "sent",
      telegramOutbox: notification ? {
        status: notification.status,
        eventType: notification.event_type,
        paymentStatus: notification?.payload?.payment_status ?? null,
        attemptCount: notification.attempt_count,
        sentAt: notification.sent_at,
      } : null,
      paymentStarted: false,
    });
  } catch {
    return json({ error: "La recuperación falló de forma segura; no se inició ningún pago." }, 500);
  }
});
