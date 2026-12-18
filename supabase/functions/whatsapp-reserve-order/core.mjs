const ALLOWED_ORIGINS = new Set([
  "https://sirevya.com.co",
  "https://admin.sirevya.com.co",
]);

function responseHeaders(request) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Vary": "Origin",
  };

  const origin = request.headers.get("origin");
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

export function createRetiredReserveOrderHandler() {
  return async function handleRetiredReserveOrder(request) {
    const headers = responseHeaders(request);

    if (request.method === "OPTIONS") {
      headers["Access-Control-Allow-Methods"] = "POST, OPTIONS";
      headers["Access-Control-Allow-Headers"] =
        "authorization, apikey, content-type, x-client-info";
      return new Response(null, { status: 204, headers });
    }

    return new Response(JSON.stringify({
      success: false,
      error: "WHATSAPP_RESERVATION_ENDPOINT_RETIRED",
      message: "La reserva automática por este endpoint fue descontinuada. Conserva el canal de asesoría de Sirevya por WhatsApp.",
    }), {
      status: 410,
      headers,
    });
  };
}
