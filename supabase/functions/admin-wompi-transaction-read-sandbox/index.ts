const EXPECTED_PROJECT_ID = "xfrxvpzmderenmudegqt";
const ALLOWED_ORIGINS = new Set<string>([
  "https://xfrxvpzmderenmudegqt.supabase.co",
  "https://8765-iruz6enbbvbz3yret8sx2-a320424f.us3.manus.computer",
  "http://localhost:4180",
  "http://127.0.0.1:4180",
]);
const WOMPI_SANDBOX_TRANSACTIONS = "https://sandbox.wompi.co/v1/transactions/";
const TX_PATTERN = /^[A-Za-z0-9_-]{1,120}$/;
const WOMPI_REFERENCE_PATTERN = /^SW-[A-F0-9]{32}$/;
const ORDER_PATTERN = /^(?:SBX-[A-Z0-9]{32}|JMRES-[A-Z0-9-]{20,120})$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TRUSTED_INBOX_STATES = new Set(["captured", "bound", "retryable", "provider_verified", "processed"]);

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

const env = (name: string) => Deno.env.get(name)?.trim() ?? "";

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

function serviceHeaders(serviceKey: string) {
  return { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, Accept: "application/json" };
}

async function readRows(
  projectUrl: string,
  serviceKey: string,
  table: string,
  select: string,
  filters: Record<string, string>,
): Promise<any[] | null> {
  const url = new URL(`${projectUrl}/rest/v1/${table}`);
  url.searchParams.set("select", select);
  for (const [key, value] of Object.entries(filters)) url.searchParams.set(key, value);
  const result = await fetchJson(url.toString(), { method: "GET", headers: serviceHeaders(serviceKey) });
  return result.ok && Array.isArray(result.data) ? result.data : null;
}

function localResult(
  code: string,
  state: "UNKNOWN" | "UNVERIFIED",
  localEvidence: Record<string, unknown>,
) {
  return { ok: false, code, state, localEvidence, transactionId: null as string | null };
}

async function resolveLocalAttempt(
  projectUrl: string,
  serviceKey: string,
  attemptReference: string,
) {
  const attempts = await readRows(
    projectUrl,
    serviceKey,
    "storefront_wompi_payment_attempts",
    "attempt_reference,wompi_reference,is_legacy,order_reference,attempt_number,environment,amount_in_cents,currency,status,transaction_id,verified_at,checkout_request_id",
    { or: `(attempt_reference.eq.${attemptReference},wompi_reference.eq.${attemptReference})`, limit: "5" },
  );
  if (!attempts) return localResult("LOCAL_EVIDENCE_READ_FAILED", "UNVERIFIED", { attempt_reference: attemptReference });
  if (attempts.length > 1) return localResult("LOCAL_EVIDENCE_AMBIGUOUS", "UNKNOWN", { attempt_reference: attemptReference, matching_attempt_count: attempts.length });
  const attempt = attempts[0] ?? null;
  const externalReference = attempt && typeof attempt.wompi_reference === "string" ? attempt.wompi_reference : attemptReference;
  if (!TX_PATTERN.test(externalReference)) return localResult("LOCAL_EVIDENCE_MISMATCH", "UNVERIFIED", { attempt_reference: attemptReference, attempt_found: Boolean(attempt) });

  const inboxOr = `(attempt_reference.eq.${attemptReference},wompi_reference.eq.${externalReference})`;
  const events = await readRows(
    projectUrl,
    serviceKey,
    "storefront_wompi_webhook_inbox",
    "transaction_id,wompi_reference,attempt_reference,order_reference,checkout_request_id,provider_status,amount_in_cents,currency,environment,signature_checksum,processing_state,provider_verified_at,received_at",
    { or: inboxOr, limit: "21" },
  );
  if (!events) return localResult("LOCAL_EVIDENCE_READ_FAILED", "UNVERIFIED", { attempt_reference: attemptReference, attempt_found: Boolean(attempt) });
  if (events.length > 20) return localResult("LOCAL_EVIDENCE_AMBIGUOUS", "UNKNOWN", { attempt_reference: attemptReference, matching_event_count: events.length });

  const baseEvidence: Record<string, unknown> = {
    attempt_reference: attemptReference,
    attempt_found: Boolean(attempt),
    webhook_event_count: events.length,
    webhook_processing_states: events.map((event) => String(event.processing_state ?? "unknown")),
  };
  if (!attempt) {
    return localResult(events.length ? "LOCAL_ATTEMPT_NOT_FOUND" : "TRANSACTION_ID_UNAVAILABLE", "UNKNOWN", baseEvidence);
  }

  const orderReference = String(attempt.order_reference ?? "");
  const checkoutRequestId = String(attempt.checkout_request_id ?? "");
  const amount = Number.isSafeInteger(attempt.amount_in_cents) ? attempt.amount_in_cents : null;
  const currency = String(attempt.currency ?? "").toUpperCase();
  const expectedWompiReference = String(attempt.wompi_reference ?? "");
  Object.assign(baseEvidence, {
    order_reference: ORDER_PATTERN.test(orderReference) ? orderReference : null,
    attempt_status: safeText(String(attempt.status ?? ""), /^[A-Z_]{1,40}$/),
    amount_in_cents: amount,
    currency: /^[A-Z]{3}$/.test(currency) ? currency : null,
    environment: String(attempt.environment ?? "").toLowerCase() || null,
    checkout_request_id: UUID_PATTERN.test(checkoutRequestId) ? checkoutRequestId : null,
    transaction_id_present: Boolean(attempt.transaction_id),
    verified_at_present: Boolean(attempt.verified_at),
  });

  if (attempt.is_legacy === true || attempt.attempt_reference !== attemptReference ||
      !ORDER_PATTERN.test(orderReference) || !UUID_PATTERN.test(checkoutRequestId) ||
      !Number.isSafeInteger(amount) || amount <= 0 || currency !== "COP" ||
      String(attempt.environment ?? "").toLowerCase() !== "test" ||
      !TX_PATTERN.test(expectedWompiReference)) {
    return localResult("LOCAL_EVIDENCE_MISMATCH", "UNVERIFIED", baseEvidence);
  }

  const [orders, checkouts] = await Promise.all([
    readRows(projectUrl, serviceKey, "orders", "reference,total,payment_status,order_status,transaction_id", { reference: `eq.${orderReference}`, limit: "2" }),
    readRows(projectUrl, serviceKey, "storefront_wompi_checkout_requests", "request_id,reference,state,attempt_reference,amount_in_cents,published_at", { request_id: `eq.${checkoutRequestId}`, limit: "2" }),
  ]);
  if (!orders || !checkouts) return localResult("LOCAL_EVIDENCE_READ_FAILED", "UNVERIFIED", baseEvidence);
  if (orders.length !== 1 || checkouts.length !== 1) return localResult("LOCAL_EVIDENCE_MISMATCH", "UNVERIFIED", baseEvidence);
  const order = orders[0];
  const checkout = checkouts[0];
  const orderTotal = Number.isSafeInteger(order.total) ? order.total : null;
  const checkoutAmount = Number.isSafeInteger(checkout.amount_in_cents) ? checkout.amount_in_cents : null;
  Object.assign(baseEvidence, {
    order_payment_status: safeText(String(order.payment_status ?? ""), /^[A-Z_]{1,40}$/),
    order_status: safeText(String(order.order_status ?? ""), /^[A-Z_]{1,40}$/),
    checkout_state: safeText(String(checkout.state ?? ""), /^[a-z_]{1,40}$/),
    checkout_published: Boolean(checkout.published_at),
  });

  if (order.reference !== orderReference || orderTotal === null || orderTotal * 100 !== amount ||
      checkout.request_id !== checkoutRequestId || checkout.reference !== orderReference ||
      checkoutAmount !== amount || (checkout.attempt_reference && checkout.attempt_reference !== attemptReference)) {
    return localResult("LOCAL_EVIDENCE_MISMATCH", "UNVERIFIED", baseEvidence);
  }

  const trustedEvents: any[] = [];
  for (const event of events) {
    const processingState = String(event.processing_state ?? "");
    const eventTransactionId = String(event.transaction_id ?? "");
    if (!TRUSTED_INBOX_STATES.has(processingState) ||
        !/^[0-9a-f]{64}$/i.test(String(event.signature_checksum ?? "")) ||
        event.attempt_reference !== attemptReference || event.wompi_reference !== expectedWompiReference ||
        event.order_reference !== orderReference || event.checkout_request_id !== checkoutRequestId ||
        Number(event.amount_in_cents) !== amount || String(event.currency ?? "").toUpperCase() !== currency ||
        String(event.environment ?? "").toLowerCase() !== "test" || !TX_PATTERN.test(eventTransactionId)) {
      return localResult("LOCAL_EVIDENCE_MISMATCH", "UNVERIFIED", baseEvidence);
    }
    trustedEvents.push(event);
  }

  const transactionSources: string[] = [];
  const transactionIds = new Set<string>();
  for (const [source, rawId] of [
    ["attempt", attempt.transaction_id],
    ["order", order.transaction_id],
    ...trustedEvents.map((event) => ["webhook", event.transaction_id]),
  ] as Array<[string, unknown]>) {
    if (rawId === null || rawId === undefined || rawId === "") continue;
    if (typeof rawId !== "string" || !TX_PATTERN.test(rawId)) return localResult("LOCAL_EVIDENCE_MISMATCH", "UNVERIFIED", baseEvidence);
    transactionIds.add(rawId);
    if (!transactionSources.includes(source)) transactionSources.push(source);
  }
  Object.assign(baseEvidence, { transaction_id_sources: transactionSources, transaction_id_present: transactionIds.size > 0 });
  if (transactionIds.size > 1) return localResult("LOCAL_EVIDENCE_CONFLICT", "UNVERIFIED", baseEvidence);
  if (transactionIds.size === 0) return localResult("TRANSACTION_ID_UNAVAILABLE", "UNKNOWN", baseEvidence);

  const transactionId = [...transactionIds][0];
  return {
    ok: true,
    code: "LOCAL_TRANSACTION_ID_RESOLVED",
    state: "UNVERIFIED" as const,
    transactionId,
    expected: {
      attempt_reference: attemptReference,
      order_reference: orderReference,
      wompi_reference: expectedWompiReference,
      amount_in_cents: amount,
      currency,
      environment: "test",
    },
    localEvidence: baseEvidence,
  };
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
    if (!projectUrl || !publicKey) return json({ success: false, code: "SANDBOX_CONFIG_INCOMPLETE", state: "UNVERIFIED" }, 503, origin);
    const parsed = new URL(projectUrl);
    if (parsed.protocol !== "https:" || parsed.hostname !== `${EXPECTED_PROJECT_ID}.supabase.co`)
      return json({ success: false, code: "SANDBOX_PROJECT_MISMATCH", state: "UNVERIFIED" }, 503, origin);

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
    if (!user.ok || !UUID_PATTERN.test(userId)) return json({ success: false, code: "ADMIN_SESSION_INVALID" }, 401, origin);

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

    const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
    let transactionId = lookupByTransactionId ? requestedTransactionId : "";
    let expected: Record<string, unknown> | null = null;
    let localEvidence: Record<string, unknown> | null = null;
    if (lookupByReference) {
      if (!serviceKey) return json({ success: false, code: "LOCAL_EVIDENCE_CONFIG_INCOMPLETE", state: "UNVERIFIED", read_only: true }, 200, origin);
      let resolution;
      try {
        resolution = await resolveLocalAttempt(projectUrl, serviceKey, requestedReference);
      } catch {
        return json({ success: false, code: "LOCAL_EVIDENCE_READ_FAILED", state: "UNVERIFIED", read_only: true, provider_lookup_performed: false }, 200, origin);
      }
      localEvidence = resolution.localEvidence;
      if (!resolution.ok || !resolution.transactionId) {
        return json({
          success: false,
          code: resolution.code,
          state: resolution.state,
          read_only: true,
          provider_lookup_performed: false,
          local_evidence: localEvidence,
        }, 200, origin);
      }
      transactionId = resolution.transactionId;
      expected = resolution.expected;
    }

    const wompiKey = env("WOMPI_PRIVATE_KEY_TEST");
    if (!wompiKey) return json({ success: false, code: "WOMPI_TEST_KEY_MISSING", state: "UNVERIFIED", read_only: true, provider_lookup_performed: false, local_evidence: localEvidence }, 200, origin);
    if (!wompiKey.startsWith("prv_test_")) return json({ success: false, code: "WOMPI_TEST_KEY_PREFIX_INVALID", state: "UNVERIFIED", read_only: true, provider_lookup_performed: false, local_evidence: localEvidence }, 200, origin);

    let provider;
    try {
      provider = await fetchJson(WOMPI_SANDBOX_TRANSACTIONS + encodeURIComponent(transactionId), {
        method: "GET",
        headers: { Authorization: `Bearer ${wompiKey}`, Accept: "application/json" },
      });
    } catch {
      return json({ success: false, code: "WOMPI_TEMPORARY_ERROR", state: "TEMPORARY_ERROR", read_only: true, provider_lookup_performed: true, local_evidence: localEvidence }, 200, origin);
    }
    if (provider.status === 404) return json({
      success: false, code: "WOMPI_404_UNVERIFIED", state: "UNVERIFIED", read_only: true,
      provider_http_status: 404, provider_lookup_performed: true, local_evidence: localEvidence,
    }, 200, origin);
    if (provider.status === 401) return json({
      success: false, code: "WOMPI_AUTHENTICATION_FAILED", state: "UNAUTHORIZED", read_only: true,
      provider_http_status: 401, provider_lookup_performed: true, local_evidence: localEvidence,
    }, 200, origin);
    if (provider.status === 403) return json({
      success: false, code: "WOMPI_ACCESS_DENIED", state: "UNAUTHORIZED", read_only: true,
      provider_http_status: 403, provider_lookup_performed: true, local_evidence: localEvidence,
    }, 200, origin);
    if (provider.status === 429 || provider.status >= 500) return json({
      success: false, code: "WOMPI_TEMPORARY_ERROR", state: "TEMPORARY_ERROR", read_only: true,
      provider_http_status: provider.status, provider_lookup_performed: true, local_evidence: localEvidence,
    }, 200, origin);
    if (!provider.ok) return json({
      success: false, code: "WOMPI_UPSTREAM_ERROR", state: "UNVERIFIED", read_only: true,
      provider_http_status: provider.status, provider_lookup_performed: true, local_evidence: localEvidence,
    }, 200, origin);

    const tx = provider.data?.data;
    const resolvedTransactionId = safeText(String(tx?.id ?? ""), TX_PATTERN);
    const reference = safeText(String(tx?.reference ?? ""), TX_PATTERN);
    if (!tx || !resolvedTransactionId || resolvedTransactionId !== transactionId || !reference)
      return json({ success: false, code: "WOMPI_RESPONSE_MISMATCH", state: "UNVERIFIED", read_only: true, provider_http_status: provider.status, provider_lookup_performed: true, local_evidence: localEvidence }, 200, origin);

    const status = safeText(String(tx.status ?? "").toUpperCase(), /^[A-Z_]{1,32}$/);
    const amount = Number.isSafeInteger(tx.amount_in_cents) ? tx.amount_in_cents : null;
    const currency = safeText(String(tx.currency ?? "").toUpperCase(), /^[A-Z]{3}$/, 3);
    if (!status || amount === null || !currency)
      return json({ success: false, code: "WOMPI_RESPONSE_INVALID", state: "UNVERIFIED", read_only: true, provider_http_status: provider.status, provider_lookup_performed: true, local_evidence: localEvidence }, 200, origin);

    if (expected && (reference !== expected.wompi_reference || amount !== expected.amount_in_cents ||
        currency !== expected.currency || expected.environment !== "test")) {
      return json({ success: false, code: "WOMPI_RESPONSE_MISMATCH", state: "UNVERIFIED", read_only: true, provider_http_status: provider.status, provider_lookup_performed: true, local_evidence: localEvidence }, 200, origin);
    }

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
      provider_lookup_performed: true,
      local_evidence: localEvidence,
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
    return json({ success: false, code: "READ_ONLY_LOOKUP_FAILED", state: "UNVERIFIED" }, 500, origin);
  }
}

if (import.meta.main) Deno.serve(handler);
