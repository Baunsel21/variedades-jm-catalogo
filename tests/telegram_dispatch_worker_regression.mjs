import assert from "node:assert/strict";
import {
  buildTelegramReplyMarkup,
  createTelegramDispatchHandler,
  formatTelegramNotification,
} from "../supabase/functions/telegram-dispatch/core.mjs";

const dispatchSecret = "a".repeat(64);
const serviceKey = `sb_secret_${"s".repeat(48)}`;
const botToken = `123456:${"T".repeat(32)}`;
const chatId = "-1001234567890";
const claimToken = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const dispatchLockToken = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const env = {
  SUPABASE_URL: "https://xfrxvpzmderenmudegqt.supabase.co",
  SIREVYA_ADMIN_URL: "https://sirevya.com.co/admin.html",
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: serviceKey }),
  TELEGRAM_BOT_TOKEN: botToken,
  TELEGRAM_CHAT_ID: chatId,
};

function request(body = { action: "dispatch", lock_token: dispatchLockToken }, headers = {}) {
  return new Request("https://function.invalid/telegram-dispatch", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-sirevya-dispatch-secret": dispatchSecret,
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

function rpcNameFromUrl(url) {
  return new URL(url).pathname.split("/").at(-1);
}

function rpcFetcher({ rows = [], telegramStatus = 200, telegramJson = { ok: true, result: { message_id: 919191 } }, networkFail = false, projectUrl = env.SUPABASE_URL, claimFailure = false, completeFailure = false, completeResult = true, quarantineFailure = false, malformedTelegramBody = false, env: envOverride = env } = {}) {
  const calls = [];
  const loggerEvents = [];
  const fetcher = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).includes("/rest/v1/rpc/")) {
      const name = rpcNameFromUrl(url);
      const args = options.body ? JSON.parse(options.body) : {};
      if (name === "get_sirevya_telegram_dispatch_secret") return Response.json(dispatchSecret);
      if (name === "get_sirevya_telegram_project_url") return Response.json(projectUrl);
      if (name === "claim_sirevya_telegram_notifications") {
        calls.at(-1).args = args;
        if (claimFailure) return new Response("synthetic claim failure", { status: 503 });
        return Response.json(args.p_dispatch_lock_token === dispatchLockToken ? rows : []);
      }
      if (name === "complete_sirevya_telegram_notification") {
        calls.at(-1).args = args;
        if (completeFailure) return new Response("synthetic completion failure", { status: 503 });
        return Response.json(completeResult && args.p_claim_token === claimToken);
      }
      if (name === "quarantine_sirevya_telegram_notification") {
        calls.at(-1).args = args;
        if (quarantineFailure) return new Response("synthetic quarantine failure", { status: 503 });
        return Response.json("uncertain");
      }
      if (name === "retry_sirevya_telegram_notification") {
        calls.at(-1).args = args;
        return Response.json(args.p_retryable ? "pending" : "dead");
      }
      if (name === "release_sirevya_telegram_dispatch_lock") {
        calls.at(-1).args = args;
        return Response.json(args.p_lock_token === dispatchLockToken);
      }
      return new Response("unknown rpc", { status: 404 });
    }
    if (String(url).startsWith("https://api.telegram.org/")) {
      if (networkFail) throw new TypeError("synthetic transport failure with secret-bearing details");
      const optionsBody = JSON.parse(options.body);
      calls.at(-1).telegramBody = optionsBody;
      if (malformedTelegramBody) return new Response("not-json", { status: telegramStatus, headers: { "Content-Type": "text/plain" } });
      if (telegramStatus >= 400 && !telegramJson.ok) return Response.json(telegramJson, { status: telegramStatus });
      return Response.json(telegramJson, { status: telegramStatus });
    }
    throw new Error("Unexpected network target");
  };
  const handler = createTelegramDispatchHandler({
    env: envOverride,
    fetcher,
    logger: (event, details) => loggerEvents.push({ event, details }),
  });
  return { calls, loggerEvents, handler };
}

const syntheticId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const orderRow = {
  id: syntheticId,
  claim_token: claimToken,
  event_type: "order.created",
  source_table: "web_orders",
  source_id: syntheticId,
  payload: {
    reference: "JM-TEST-042",
    payment_method: "wompi",
    payment_status: "PENDING",
    order_status: "NEW",
    subtotal_cop: 118000,
    discount_cop: 5000,
    coupon_code: "MODA10",
    coupon_discount_cop: 5000,
    shipping_cop: 12000,
    total_cop: 130000,
    created_at: "2026-11-10T15:00:00Z",
    delivery_mode: "Envío a domicilio",
    customer_name: "NOMBRE PRIVADO",
    city: "Cali",
    customer_phone: "3001112233",
    delivery_address: "Calle Sintetica 12-34, Barrio de Prueba",
    products: [
      { code: "SKU-1", name: "Camisa sintética", quantity: 2, variant: "Negro / M", unit_price_cop: 58000 },
      { code: "SKU-2", name: "Zapatos sintéticos", quantity: 1 },
    ],
    total_units: 3,
    customer_email: "private@example.test",
  },
  attempt_count: 1,
};

// Even a legacy/rich outbox row must not reproduce customer PII in Telegram.
const formatted = formatTelegramNotification(orderRow);
assert.match(formatted, /Nuevo pedido/);
assert.match(formatted, /Pedido: JM-TEST-042/);
assert.match(formatted, /Estado de pago: Pendiente/);
assert.doesNotMatch(formatted, /NOMBRE PRIVADO|Cali|3001112233|Calle Sintetica|Barrio de Prueba/);
assert.match(formatted, /• Camisa sintética.*Negro \/ M.*Cantidad: 2/);
assert.doesNotMatch(formatted, /SKU-1|SKU-2/);
assert.match(formatted, /💰 Resumen/);
assert.match(formatted, /Total de unidades: 3/);
assert.match(formatted, /Fecha y hora: .*\(Colombia\)/);
assert.match(formatted, /58[.,]000.*c\/u/);
assert.match(formatted, /Descuentos: /);
assert.match(formatted, /Cupón: MODA10/);
assert.match(formatted, /Entrega: Envío a domicilio/);
assert.match(formatted, /Subtotal: /);
assert.match(formatted, /Envío: /);
assert.match(formatted, /Total: /);
const unsafeDeliveryMode = formatTelegramNotification({
  event_type: "order.created",
  payload: { order_reference: "DELIVERY-PII-1", delivery_mode: "Envío a domicilio Calle 12 # 34-56" },
});
assert.doesNotMatch(unsafeDeliveryMode, /Entrega:|Calle 12/, "solo se muestran etiquetas exactas de entrega, nunca direcciones embebidas");
for (const privateValue of ["private@example.test", "DIRECCION PRIVADA", "NOMBRE PRIVADO", "3001112233", "Cali"]) {
  assert.equal(formatted.includes(privateValue), false);
}
assert.equal(formatted.includes(syntheticId), false, "el UUID no aparece en el texto del pedido");
const codFormatted = formatTelegramNotification({
  event_type: "order.created",
  payload: { order_reference: "COD-TEST-002", payment_method: "Contra entrega", payment_status: "PENDING", order_status: "PENDIENTE" },
});
assert.match(codFormatted, /Pedido contraentrega recibido/);
assert.match(codFormatted, /Cobro: contraentrega al recibir/);
assert.doesNotMatch(codFormatted, /Estado de pago: PENDING/);
for (const [rawMethod, label] of [["wompi", "Wompi"], ["pse", "PSE"], ["nequi", "Nequi"]]) {
  const paymentFormatted = formatTelegramNotification({
    event_type: "order.created",
    payload: { order_reference: "PAY-TEST-001", payment_method: rawMethod, payment_status: "APPROVED", order_status: "NEW", total_cop: 10000 },
  });
  assert.match(paymentFormatted, new RegExp(`Pago: ${label}`));
  assert.match(paymentFormatted, /Estado de pago: Aprobado/);
  assert.match(paymentFormatted, /Estado del pedido: Nuevo/);
}
assert.deepEqual(buildTelegramReplyMarkup(orderRow, env.SIREVYA_ADMIN_URL), {
  inline_keyboard: [[
    { text: "Abrir pedido", url: `https://sirevya.com.co/admin.html?web_order=${syntheticId}` },
  ]],
});
assert.deepEqual(buildTelegramReplyMarkup({
  event_type: "order.tracking_created",
  source_table: "web_orders",
  source_id: syntheticId,
  payload: {
    customer_phone: "+57 300 111 2233",
    tracking_url: "https://carrier.example.test/track/SAFE123",
  },
}, env.SIREVYA_ADMIN_URL), {
  inline_keyboard: [[
    { text: "Abrir pedido", url: `https://sirevya.com.co/admin.html?web_order=${syntheticId}` },
  ]],
});
assert.equal(buildTelegramReplyMarkup({
  event_type: "order.tracking_created",
  payload: { tracking_url: "https://carrier.example.test/track/SYNTHETIC-PRIVATE-TOKEN" },
}), null, "no expone URLs de seguimiento que puedan contener identificadores o tokens");
const trackingText = formatTelegramNotification({
  event_type: "order.tracking_created",
  payload: {
    order_reference: "COD-TEST-002",
    customer_name: "Cliente de prueba",
    customer_phone: "3001112233",
    city: "Palmira",
    order_status: "PENDIENTE",
    carrier_name: "Transportadora Sintética",
    tracking_number: "GUIA-SYNTH-002",
    products: [{ code: "SKU-10", name: "Camisa sintética", quantity: 1, variant: "Azul / S" }],
    total_units: 1,
    total_cop: 75000,
  },
});
assert.match(trackingText, /Guía de envío generada/);
assert.match(trackingText, /Pedido: COD-TEST-002/);
assert.match(trackingText, /Transportadora Sintética/);
assert.match(trackingText, /GUIA-SYNTH-002/);
assert.doesNotMatch(trackingText, /Cliente de prueba|Palmira|3001112233/);
assert.match(trackingText, /Camisa sintética.*Cantidad: 1/);
assert.doesNotMatch(trackingText, /SKU-10/);
assert.match(trackingText, /Total: /);
assert.doesNotMatch(trackingText, /aaaaaaaa-aaaa/);
const embeddedPiiFormatted = formatTelegramNotification({
  event_type: "order.created",
  payload: {
    reference: "ORD-private@example.test",
    order_reference: "COD-3001112233",
    products: [{
      name: "Camisa customer: Ana Pérez",
      variant: "Calle 12 # 34-56",
      quantity: 1,
    }],
    total_units: 1,
  },
});
assert.doesNotMatch(embeddedPiiFormatted, /private@example\.test|3001112233|Ana Pérez|Calle 12|ORD-private/);
assert.doesNotMatch(embeddedPiiFormatted, /Pedido:|Camisa customer/);
assert.match(embeddedPiiFormatted, /Producto · Cantidad: 1/, "una línea genérica segura puede sustituir el texto de producto contaminado");
const embeddedTrackingPii = formatTelegramNotification({
  event_type: "order.tracking_updated",
  payload: {
    order_reference: "REF-private@example.test",
    carrier_name: "Transportadora customer: Laura",
    tracking_number: "GUIA 300 111 2233",
  },
});
assert.doesNotMatch(embeddedTrackingPii, /private@example\.test|Laura|300 111 2233|GUIA/);
assert.match(formatTelegramNotification({ event_type: "order.shipped", payload: { order_reference: "JM-042", order_status: "ENVIADO" } }), /Pedido enviado.*Pedido: JM-042.*Estado del pedido: Enviado/s);
assert.match(formatTelegramNotification({ event_type: "order.delivered", payload: { order_reference: "JM-042", order_status: "ENTREGADO" } }), /Pedido entregado.*Pedido: JM-042.*Estado del pedido: Entregado/s);
const adminLinkRow = { event_type: "order.created", source_table: "web_orders", source_id: syntheticId, payload: { reference: "JM-SYNTH-001" } };
assert.equal(buildTelegramReplyMarkup(adminLinkRow), null, "sin URL de admin no crea un enlace de pedidos");
assert.equal(buildTelegramReplyMarkup(adminLinkRow, "http://sirevya.com.co/admin.html"), null, "rechaza URL admin sin HTTPS");
assert.equal(buildTelegramReplyMarkup(adminLinkRow, "https://sandbox.sirevya.example/admin.html"), null, "no genera enlaces a hosts sandbox que admin.html no consume");
assert.equal(buildTelegramReplyMarkup(adminLinkRow, "https://evil.example/admin.html"), null, "no genera enlaces a hosts HTTPS arbitrarios");
assert.equal(buildTelegramReplyMarkup(adminLinkRow, "https://sirevya.com.co.attacker.example/admin.html"), null, "rechaza dominios que solo tienen el dominio oficial como prefijo");
assert.equal(buildTelegramReplyMarkup(adminLinkRow, "https://sirevya.com.co/admin.html?redirect=https://evil.example"), null, "no acepta query en configuración admin");
assert.equal(buildTelegramReplyMarkup(adminLinkRow, "https://sirevya.com.co/admin.html").inline_keyboard[0][0].url, `https://sirevya.com.co/admin.html?web_order=${syntheticId}`, "usa el único origen que consume el deep-link administrativo");
assert.equal(buildTelegramReplyMarkup({
  event_type: "order.tracking_created",
  payload: { tracking_url: "javascript:alert(1)", customer_phone: "no-es-un-telefono" },
}), null, "no crea botones con destinos inseguros o datos inválidos");
for (const trackingUrl of ["https://user:pass@carrier.example.test/track", "https://192.168.1.10/track", "http://carrier.example.test/track"]) {
  assert.equal(buildTelegramReplyMarkup({ event_type: "order.tracking_created", payload: { tracking_url: trackingUrl } }), null, `no crea botones con URL de seguimiento: ${trackingUrl}`);
}
// Payment, reservation and fulfillment updates use the same Spanish labels as new-order messages.
const paymentStatusFormatted = formatTelegramNotification({
  event_type: "payment.approved",
  payload: { order_reference: "PAY-STATUS-001", payment_method: "contra_entrega", payment_status: "APPROVED", total_cop: 25000 },
});
assert.match(paymentStatusFormatted, /Medio: Contraentrega/);
assert.match(paymentStatusFormatted, /Estado: Aprobado/);
assert.doesNotMatch(paymentStatusFormatted, /contra_entrega|APPROVED/);

const reservationStatusFormatted = formatTelegramNotification({
  event_type: "reservation.released",
  payload: { reference: "RES-STATUS-001", payment_method: "wompi", payment_status: "PENDING", order_status: "IN_TRANSIT", reservation_status: "RELEASED" },
});
assert.match(reservationStatusFormatted, /Medio: Wompi/);
assert.match(reservationStatusFormatted, /Estado de pago: Pendiente/);
assert.match(reservationStatusFormatted, /Estado del pedido: En tránsito/);
assert.match(reservationStatusFormatted, /Estado: Liberada/);
assert.doesNotMatch(reservationStatusFormatted, /RELEASED/);

const fulfillmentStatusFormatted = formatTelegramNotification({
  event_type: "order.shipped",
  payload: { order_reference: "SHIP-STATUS-001", order_status: "IN_TRANSIT", payment_method: "pse" },
});
assert.match(fulfillmentStatusFormatted, /Estado del pedido: En tránsito/);
assert.match(fulfillmentStatusFormatted, /Medio: PSE/);
assert.doesNotMatch(fulfillmentStatusFormatted, /IN_TRANSIT/);

const paymentWithoutContact = formatTelegramNotification({ ...orderRow, event_type: "payment.approved" });
assert.doesNotMatch(paymentWithoutContact, /Teléfono:|Dirección:/, "los estados de pago no repiten datos de entrega");
const reservationFormatted = formatTelegramNotification({
  event_type: "reservation.released",
  payload: {
    reference: "RES-TEST-1",
    order_reference: "COD-TEST-002",
    reservation_status: "RELEASED",
    customer_name: "NOMBRE PRIVADO",
    city: "Cali",
    products: [{ code: "SKU-10", name: "Synthetic Shirt", quantity: 4 }],
    total_units: 4,
    customer_phone: "3001112233",
  },
});
assert.match(reservationFormatted, /Reserva de inventario liberada/);
assert.match(reservationFormatted, /Pedido: COD-TEST-002/);
assert.match(reservationFormatted, /Ref\. interna de reserva: RES-TEST-1/);
assert.ok(reservationFormatted.endsWith('Ref. interna de reserva: RES-TEST-1'), 'la referencia de reserva queda al final como dato secundario');
assert.match(reservationFormatted, /Synthetic Shirt.*Cantidad: 4/);
assert.doesNotMatch(reservationFormatted, /SKU-10/);
assert.equal(reservationFormatted.includes("3001112233"), false);
assert.equal(formatTelegramNotification({ event_type: "reservation.created", payload: { reference: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" } }).includes("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"), false);
const legacyFormatted = formatTelegramNotification({
  event_type: "order.created",
  payload: {
    reference: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    payment_method: "Wompi",
    payment_status: "PENDING",
    order_status: "NEW",
    total_cop: 130000,
  },
});
assert.match(legacyFormatted, /Nuevo pedido/);
assert.doesNotMatch(legacyFormatted, /(?:Pedido|Reserva|Referencia):/);
assert.match(legacyFormatted, /Estado de pago: Pendiente/);
assert.match(legacyFormatted, /Total: /);
assert.equal(legacyFormatted.includes("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"), false);

const commercialReferenceFormatted = formatTelegramNotification({
  event_type: "order.created",
  payload: {
    reference: "JMCOD-PRIVATE-TECH-0001",
    order_reference: "COD-TEST-089",
    customer_name: "CLIENTE DE PRUEBA",
    city: "Cali",
    products: [
      { code: "SKU-TEST-1", name: "Body Chain de prueba", quantity: 2 },
      { code: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "Producto con código UUID de prueba", quantity: 1 },
    ],
    total_units: 3,
  },
});
assert.match(commercialReferenceFormatted, /Pedido: COD-TEST-089/);
assert.match(commercialReferenceFormatted, /Body Chain de prueba.*Cantidad: 2/);
assert.doesNotMatch(commercialReferenceFormatted, /SKU-TEST-1/);
assert.match(commercialReferenceFormatted, /Total de unidades: 3/);
assert.equal(commercialReferenceFormatted.includes("JMCOD-PRIVATE-TECH-0001"), false);
assert.equal(commercialReferenceFormatted.includes("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"), false);

const omittedUuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const truncatedProducts = Array.from({ length: 53 }, (_, index) => ({
  code: index >= 50 ? omittedUuid : `SKU-TRUNC-${index + 1}`,
  name: index >= 50 ? "NOMBRE PRIVADO OMITIDO" : `Producto ${index + 1}`,
  quantity: 1,
}));
const truncatedFormatted = formatTelegramNotification({
  event_type: "order.created",
  payload: {
    reference: "JMCOD-INTERNAL-REFERENCE",
    order_reference: "COD-TRUNC-053",
    products: truncatedProducts,
    total_units: 53,
    omitted_products: 3,
    customer_email: "private@example.test",
  },
});
assert.match(truncatedFormatted, /Producto 1/);
assert.match(truncatedFormatted, /Producto 50/);
assert.doesNotMatch(truncatedFormatted, /SKU-TRUNC-/);
assert.doesNotMatch(truncatedFormatted, /NOMBRE PRIVADO OMITIDO|aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa|private@example\.test/);
assert.match(truncatedFormatted, /Detalle de productos: se muestran 50 de 53 líneas; se omitieron 3 líneas adicionales\./);
assert.match(truncatedFormatted, /Total de unidades: 53/);
assert.equal(truncatedFormatted.includes("JMCOD-INTERNAL-REFERENCE"), false);

const longProductText = formatTelegramNotification({
  event_type: "order.created",
  payload: {
    order_reference: "COD-LONG-DETAIL",
    products: Array.from({ length: 50 }, (_, index) => ({
      code: `SKU-${String(index + 1).padStart(56, "X")}`,
      name: `Nombre de producto ${String(index + 1).padStart(80, "N")}`,
      quantity: 1,
    })),
    total_units: 51,
    omitted_products: 1,
  },
});
assert.ok(longProductText.length < 3800, "el formatter reserva espacio bajo el límite de Telegram");
assert.match(longProductText, /Detalle de productos: se muestran \d+ de 51 líneas; se omitieron \d+ líneas adicionales\./);
assert.match(longProductText, /Total de unidades: 51/);

const legacyReservationFormatted = formatTelegramNotification({
  event_type: "reservation.created",
  payload: {
    reference: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    product_code: "SKU-LEGACY-1",
    product_name: "Body Chain de prueba",
    quantity: 2,
    customer_name: "CLIENTE DE PRUEBA",
    city: "Cali",
    reservation_status: "ACTIVE",
  },
});
assert.match(legacyReservationFormatted, /SKU-LEGACY-1.*Body Chain de prueba.*Cantidad: 2/);
assert.match(legacyReservationFormatted, /Total de unidades: 2/);
assert.equal(legacyReservationFormatted.includes("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"), false);
const technicalInventoryFormat = formatTelegramNotification({
  event_type: "inventory.stockout",
  payload: {
    product_code: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    product_name: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    quantity: 0,
  },
});
assert.doesNotMatch(technicalInventoryFormat, /aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa|Código:|Producto:/);
assert.equal(formatTelegramNotification({ event_type: "unknown.event", payload: {} }), "");

// Invalid origin is rejected before the secret lookup, and cannot produce a send.
{
  const { calls, handler } = rpcFetcher({ rows: [orderRow] });
  const response = await handler(request({ action: "dispatch" }, { origin: "https://evil.example" }));
  assert.equal(response.status, 403);
  assert.equal(calls.length, 0);
}

// Wrong dispatch secret never claims rows or contacts Telegram and is not echoed.
{
  const { calls, handler } = rpcFetcher({ rows: [orderRow] });
  const response = await handler(request({ action: "dispatch" }, { ["x-sirevya-dispatch-secret"]: "b".repeat(64) }));
  assert.equal(response.status, 401);
  assert.equal(calls.length, 1);
  assert.equal(rpcNameFromUrl(calls[0].url), "get_sirevya_telegram_dispatch_secret");
  assert.equal(calls.some((call) => call.url.startsWith("https://api.telegram.org/")), false);
  assert.equal((await response.text()).includes(dispatchSecret), false);
}

// A dispatcher pointed at another Supabase project fails closed before it can claim or send.
{
  const wrongProjectEnv = { ...env, SUPABASE_URL: "https://another-project.supabase.co" };
  const { calls, loggerEvents, handler } = rpcFetcher({ rows: [orderRow], env: wrongProjectEnv });
  const response = await handler(request());
  assert.equal(response.status, 503);
  assert.equal(calls.some((call) => call.url.includes("claim_sirevya_telegram_notifications")), false);
  assert.equal(calls.some((call) => call.url.startsWith("https://api.telegram.org/")), false);
  assert.equal(calls.some((call) => rpcNameFromUrl(call.url) === "release_sirevya_telegram_dispatch_lock"), false);
  assert.equal(loggerEvents.some((entry) => entry.event === "dispatcher_project_mismatch"), true);
}

// Only the fixed dispatch action is accepted; payloads over the byte limit are rejected.
{
  const { calls, handler } = rpcFetcher({ rows: [orderRow] });
  const invalid = await handler(request({ action: "dispatch", lock_token: dispatchLockToken, include: "anything" }));
  assert.equal(invalid.status, 400);
  const oversized = new Request("https://function.invalid/telegram-dispatch", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-sirevya-dispatch-secret": dispatchSecret,
      "Content-Length": "2048",
    },
    body: JSON.stringify({ action: "dispatch", lock_token: dispatchLockToken, padding: "x".repeat(1500) }),
  });
  const tooLarge = await handler(oversized);
  assert.equal(tooLarge.status, 413);
  assert.equal(calls.some((call) => call.url.includes("claim_sirevya_telegram_notifications")), false);
}

// Any post-authentication stop releases the scheduler lock without contacting Telegram.
{
  const invalidCredentialEnv = { ...env, TELEGRAM_BOT_TOKEN: "" };
  const invalidCredentials = rpcFetcher({ rows: [orderRow], env: invalidCredentialEnv });
  const response = await invalidCredentials.handler(request());
  assert.equal(response.status, 503);
  assert.equal(invalidCredentials.calls.some((call) => rpcNameFromUrl(call.url) === "claim_sirevya_telegram_notifications"), false);
  assert.equal(invalidCredentials.calls.filter((call) => rpcNameFromUrl(call.url) === "release_sirevya_telegram_dispatch_lock").length, 1);
  assert.equal(invalidCredentials.calls.some((call) => call.url.startsWith("https://api.telegram.org/")), false);
}

// A claim RPC failure also releases the scheduler lock and never sends a partial batch.
{
  const failedClaim = rpcFetcher({ rows: [orderRow], claimFailure: true });
  const response = await failedClaim.handler(request());
  assert.equal(response.status, 503);
  assert.equal(failedClaim.calls.some((call) => rpcNameFromUrl(call.url) === "claim_sirevya_telegram_notifications"), true);
  assert.equal(failedClaim.calls.filter((call) => rpcNameFromUrl(call.url) === "release_sirevya_telegram_dispatch_lock").length, 1);
  assert.equal(failedClaim.calls.some((call) => call.url.startsWith("https://api.telegram.org/")), false);
}

// A syntactically valid but unowned scheduler token cannot claim or send notifications.
{
  const unownedLockToken = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const unownedLock = rpcFetcher({ rows: [orderRow] });
  const response = await unownedLock.handler(request({ action: "dispatch", lock_token: unownedLockToken }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, claimed: 0, sent: 0, retrying: 0, uncertain: 0, dead: 0, skipped: 0 });
  const claimCall = unownedLock.calls.find((call) => rpcNameFromUrl(call.url) === "claim_sirevya_telegram_notifications");
  assert.deepEqual(claimCall.args, { p_limit: 5, p_lease_seconds: 600, p_dispatch_lock_token: unownedLockToken });
  assert.equal(unownedLock.calls.some((call) => call.url.startsWith("https://api.telegram.org/")), false);
}

// Successful dispatch uses only the two approved secrets, sends allowlisted text, and marks the outbox row.
{
  const { calls, loggerEvents, handler } = rpcFetcher({ rows: [orderRow] });
  const response = await handler(request());
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(result, { ok: true, claimed: 1, sent: 1, retrying: 0, uncertain: 0, dead: 0, skipped: 0 });
  const telegramCall = calls.find((call) => call.url.startsWith("https://api.telegram.org/"));
  const rpcCall = calls.find((call) => call.url.includes("/rest/v1/rpc/"));
  const claimCall = calls.find((call) => rpcNameFromUrl(call.url) === "claim_sirevya_telegram_notifications");
  const completeCall = calls.find((call) => rpcNameFromUrl(call.url) === "complete_sirevya_telegram_notification");
  const releaseCall = calls.find((call) => rpcNameFromUrl(call.url) === "release_sirevya_telegram_dispatch_lock");
  assert.ok(telegramCall);
  assert.ok(releaseCall);
  assert.deepEqual(claimCall.args, { p_limit: 5, p_lease_seconds: 600, p_dispatch_lock_token: dispatchLockToken });
  assert.equal(completeCall.args.p_claim_token, claimToken);
  assert.equal(releaseCall.args.p_lock_token, dispatchLockToken);
  assert.equal(rpcCall.options.headers.apikey, serviceKey);
  assert.equal(rpcCall.options.headers.Authorization, undefined);
  assert.equal(telegramCall.url.endsWith(botToken + "/sendMessage"), true);
  assert.equal(telegramCall.telegramBody.chat_id, chatId);
  assert.equal(telegramCall.telegramBody.disable_web_page_preview, true);
  assert.equal(telegramCall.telegramBody.text.includes("NOMBRE PRIVADO"), false);
  assert.equal(telegramCall.telegramBody.text.includes("Ciudad: Cali"), false);
  assert.equal(telegramCall.telegramBody.text.includes("Camisa sintética"), true);
  assert.equal(telegramCall.telegramBody.text.includes("SKU-1"), false);
  assert.equal(telegramCall.telegramBody.text.includes("3001112233"), false);
  assert.equal(telegramCall.telegramBody.text.includes("Calle Sintetica 12-34"), false);
  assert.equal(telegramCall.telegramBody.text.includes("Barrio de Prueba"), false);
  assert.equal(telegramCall.telegramBody.text.includes("private@example.test"), false);
  assert.equal(telegramCall.telegramBody.text.includes(syntheticId), false);
  assert.equal(telegramCall.telegramBody.reply_markup.inline_keyboard[0][0].text, "Abrir pedido");
  assert.equal(telegramCall.telegramBody.reply_markup.inline_keyboard[0][0].url, `https://sirevya.com.co/admin.html?web_order=${syntheticId}`);
  assert.equal(telegramCall.telegramBody.reply_markup.inline_keyboard[0].length, 1, "no crea un botón con el teléfono del cliente");
  assert.equal(calls.some((call) => rpcNameFromUrl(call.url) === "complete_sirevya_telegram_notification"), true);
  const allDiagnostics = JSON.stringify({ loggerEvents, response: result });
  assert.equal(allDiagnostics.includes(botToken), false);
  assert.equal(allDiagnostics.includes(serviceKey), false);
  assert.equal(allDiagnostics.includes(dispatchSecret), false);
  assert.equal(allDiagnostics.includes(dispatchLockToken), false);
}

// The legacy service_role JWT continues to use both apikey and Authorization headers.
{
  const legacyKey = `eyJhbGciOiJIUzI1NiJ9.${"l".repeat(32)}.${"s".repeat(32)}`;
  const legacyEnv = { ...env, SUPABASE_SECRET_KEYS: "", SUPABASE_SERVICE_ROLE_KEY: legacyKey };
  const { calls, handler } = rpcFetcher({ rows: [orderRow], env: legacyEnv });
  await handler(request());
  const rpcCall = calls.find((call) => call.url.includes("/rest/v1/rpc/"));
  assert.equal(rpcCall.options.headers.apikey, legacyKey);
  assert.equal(rpcCall.options.headers.Authorization, `Bearer ${legacyKey}`);
}

// Telegram 429 is scheduled for bounded automatic retry; the body and description are never logged.
{
  const { calls, loggerEvents, handler } = rpcFetcher({
    rows: [{ ...orderRow, event_type: "payment.approved" }],
    telegramStatus: 429,
    telegramJson: { ok: false, error_code: 429, description: "sensitive response must not be logged", parameters: { retry_after: 30 } },
  });
  const response = await handler(request());
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.retrying, 1);
  const retryCall = calls.find((call) => rpcNameFromUrl(call.url) === "retry_sirevya_telegram_notification");
  assert.equal(retryCall.args.p_claim_token, claimToken);
  assert.equal(retryCall.args.p_error_code, "telegram_rate_limited");
  assert.equal(retryCall.args.p_retryable, true);
  assert.equal(retryCall.args.p_retry_after_seconds, 30);
  assert.equal(JSON.stringify(loggerEvents).includes("sensitive response must not be logged"), false);
}

// A Telegram 5xx is uncertain; permanent 401 remains a definitive rejection.
{
  const transient = rpcFetcher({ rows: [{ ...orderRow, event_type: "payment.rejected" }], telegramStatus: 503, telegramJson: { ok: false } });
  const transientResult = await (await transient.handler(request())).json();
  assert.equal(transientResult.uncertain, 1);
  assert.equal(transient.calls.some((call) => rpcNameFromUrl(call.url) === "retry_sirevya_telegram_notification"), false);
  const transientQuarantine = transient.calls.find((call) => rpcNameFromUrl(call.url) === "quarantine_sirevya_telegram_notification");
  assert.equal(transientQuarantine.args.p_claim_token, claimToken);

  const permanent = rpcFetcher({ rows: [{ ...orderRow, event_type: "payment.error" }], telegramStatus: 401, telegramJson: { ok: false, description: "never log this" } });
  const permanentResult = await (await permanent.handler(request())).json();
  assert.equal(permanentResult.dead, 1);
  const permanentRetry = permanent.calls.find((call) => rpcNameFromUrl(call.url) === "retry_sirevya_telegram_notification");
  assert.equal(permanentRetry.args.p_error_code, "telegram_auth");
  assert.equal(permanentRetry.args.p_retryable, false);
  assert.equal(JSON.stringify(permanent.loggerEvents).includes("never log this"), false);
}

// Transport failures are quarantined without logging provider details or retrying blindly.
{
  const { calls, loggerEvents, handler } = rpcFetcher({ rows: [{ ...orderRow, event_type: "inventory.stockout" }], networkFail: true });
  const result = await (await handler(request())).json();
  assert.equal(result.uncertain, 1);
  const quarantine = calls.find((call) => rpcNameFromUrl(call.url) === "quarantine_sirevya_telegram_notification");
  assert.equal(quarantine.args.p_message_id, null);
  assert.equal(calls.some((call) => rpcNameFromUrl(call.url) === "retry_sirevya_telegram_notification"), false);
  assert.equal(JSON.stringify(loggerEvents).includes("synthetic transport failure"), false);
}

// If Telegram returns success but DB completion fails or rejects the lease, persist uncertainty with the provider message id.
for (const options of [{ completeFailure: true }, { completeResult: false }]) {
  const { calls, handler } = rpcFetcher({ rows: [{ ...orderRow, event_type: "payment.approved" }], ...options });
  const result = await (await handler(request())).json();
  assert.equal(result.sent, 0);
  assert.equal(result.uncertain, 1);
  const quarantine = calls.find((call) => rpcNameFromUrl(call.url) === "quarantine_sirevya_telegram_notification");
  assert.equal(quarantine.args.p_message_id, "919191");
  assert.equal(calls.some((call) => rpcNameFromUrl(call.url) === "retry_sirevya_telegram_notification"), false);
}

// HTTP 200 without a parseable receipt is also quarantined because acceptance cannot be disproved.
{
  const { calls, handler } = rpcFetcher({ rows: [{ ...orderRow, event_type: "payment.approved" }], malformedTelegramBody: true });
  const result = await (await handler(request())).json();
  assert.equal(result.uncertain, 1);
  assert.equal(calls.some((call) => rpcNameFromUrl(call.url) === "quarantine_sirevya_telegram_notification"), true);
  assert.equal(calls.some((call) => rpcNameFromUrl(call.url) === "retry_sirevya_telegram_notification"), false);
}

// A claim without a valid ownership token is never sent or mutated by the worker.
{
  const { calls, handler } = rpcFetcher({ rows: [{ ...orderRow, claim_token: undefined }] });
  const result = await (await handler(request())).json();
  assert.equal(result.skipped, 1);
  assert.equal(calls.some((call) => call.url.startsWith("https://api.telegram.org/")), false);
  assert.equal(calls.some((call) => rpcNameFromUrl(call.url) === "complete_sirevya_telegram_notification"), false);
  assert.equal(calls.some((call) => rpcNameFromUrl(call.url) === "retry_sirevya_telegram_notification"), false);
}

console.log("telegram_dispatch_worker_regression: PASS");
