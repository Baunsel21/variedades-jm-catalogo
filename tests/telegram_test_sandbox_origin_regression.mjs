import assert from 'node:assert/strict';
import {
  createTelegramTestHandler,
  TELEGRAM_TEST_MESSAGE,
} from '../supabase-sandbox/xfrxvpzmderenmudegqt/supabase/functions/telegram-test/core.mjs';

const OFFICIAL_ORIGIN = 'https://8767-iruz6enbbvbz3yret8sx2-a320424f.us3.manus.computer';
const PRIVATE_PREVIEW_ORIGIN = 'https://8768-iruz6enbbvbz3yret8sx2-a320424f.us3.manus.computer';
const ARCHIVED_PREVIEW_ORIGIN = 'https://8799-iruz6enbbvbz3yret8sx2-a320424f.us3.manus.computer';
const PRIVATE_ADMIN_ORIGINS = ['http://localhost:4180', 'http://127.0.0.1:4180'];
const AUTHORIZED_TEST_ORIGINS = new Set([OFFICIAL_ORIGIN, PRIVATE_PREVIEW_ORIGIN, ARCHIVED_PREVIEW_ORIGIN, ...PRIVATE_ADMIN_ORIGINS]);
const SANDBOX_PROJECT_URL = 'https://xfrxvpzmderenmudegqt.supabase.co';
const ANON_KEY = 'sandbox-anon-fixture-only';
const ACCESS_TOKEN = 'eyJhbGciOiJub25lIn0.eyJzdWIiOiJzYW5kYm94LWZpeHR1cmUifQ.fixture-signature';
const BOT_TOKEN = '123456:unit_test_only_fake_token_abcdefghijklmnopqrstuvwxyz';
const CHAT_ID = '-1009876543210';
assert.equal(TELEGRAM_TEST_MESSAGE, 'SIREVYA SANDBOX - NOTIFICACIÓN DE PRUEBA');
const ENV = {
  SUPABASE_URL: SANDBOX_PROJECT_URL,
  SUPABASE_ANON_KEY: ANON_KEY,
  TELEGRAM_BOT_TOKEN: BOT_TOKEN,
  TELEGRAM_CHAT_ID: CHAT_ID,
};

function makeRequest({
  origin = OFFICIAL_ORIGIN,
  omitOrigin = false,
  authorization = `Bearer ${ACCESS_TOKEN}`,
  body = { action: 'test' },
  contentType = 'application/json',
} = {}) {
  const headers = { 'Content-Type': contentType };
  if (!omitOrigin) headers.Origin = origin;
  if (authorization) headers.Authorization = authorization;
  if (!omitOrigin && AUTHORIZED_TEST_ORIGINS.has(origin)) headers.apikey = ANON_KEY;
  return new Request('https://functions-fixture.example/telegram-test', {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function makePreflight({ origin = OFFICIAL_ORIGIN, omitOrigin = false } = {}) {
  const headers = {};
  if (!omitOrigin) headers.Origin = origin;
  return new Request('https://functions-fixture.example/telegram-test', {
    method: 'OPTIONS',
    headers,
  });
}

function mockFetch({
  isAdmin = true,
  authOk = true,
  telegramOk = true,
  telegramThrows = false,
  telegramInvalidJson = false,
  calls = [],
} = {}) {
  return async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, init });

    if (url === `${SANDBOX_PROJECT_URL}/auth/v1/user`) {
      return new Response(JSON.stringify(authOk ? { id: 'sandbox-fixture-admin-id' } : { message: 'fixture JWT rejected' }), {
        status: authOk ? 200 : 401,
      });
    }
    if (url === `${SANDBOX_PROJECT_URL}/rest/v1/rpc/is_store_admin`) {
      assert.equal(init.method, 'POST');
      assert.equal(init.body, '{}');
      assert.equal(init.headers.Authorization, `Bearer ${ACCESS_TOKEN}`);
      assert.equal(init.headers.apikey, ANON_KEY);
      return new Response(JSON.stringify(isAdmin), { status: 200 });
    }
    if (url === `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`) {
      if (telegramThrows) {
        throw new Error(`fixture-only transport diagnostic ${BOT_TOKEN} ${CHAT_ID}`);
      }
      if (telegramInvalidJson) return new Response(`invalid fixture ${BOT_TOKEN} ${CHAT_ID}`, { status: 200 });
      return new Response(JSON.stringify(telegramOk
        ? { ok: true, result: { message_id: 456, chat: { id: CHAT_ID } } }
        : { ok: false, description: `fixture remote diagnostic ${BOT_TOKEN} ${CHAT_ID}` }), {
        status: telegramOk ? 200 : 400,
      });
    }

    assert.fail(`Unexpected outbound request (fixture-only test): ${url}`);
  };
}

function assertNoWildcardCors(response, label) {
  const allowOrigin = response.headers.get('access-control-allow-origin');
  assert.notEqual(allowOrigin, '*', `${label}: CORS must not use a wildcard origin`);
  for (const [name, value] of response.headers) {
    if (name.startsWith('access-control-')) {
      assert.equal(value.includes('*'), false, `${label}: ${name} must not contain a wildcard`);
    }
  }
}

function assertNoCredentialLeak(value, label) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  assert.equal(text.includes(BOT_TOKEN), false, `${label}: bot token must not be disclosed`);
  assert.equal(text.includes(CHAT_ID), false, `${label}: chat ID must not be disclosed`);
}

function assertOnlySandboxAuthAndAdminCheck(calls, expectedCount = 2) {
  assert.equal(calls.length, expectedCount);
  const expectedUrls = [
    `${SANDBOX_PROJECT_URL}/auth/v1/user`,
    `${SANDBOX_PROJECT_URL}/rest/v1/rpc/is_store_admin`,
  ];
  assert.deepEqual(calls.map(({ url }) => url), expectedUrls.slice(0, expectedCount));
  for (const call of calls) {
    assert.equal(call.init.headers.apikey, ANON_KEY, 'Only the fixture publishable/anon key is sent to Sandbox auth');
    assert.equal(call.init.headers.Authorization, `Bearer ${ACCESS_TOKEN}`);
    assert.equal(JSON.stringify(call.init.headers).includes('service_role'), false);
  }
  assert.equal(calls.some(({ url }) => /\/rest\/v1\/(?:orders|[^/]+\/orders)(?:\?|$)/i.test(url)), false,
    'The test handler must not write to orders or other REST tables.');
}

// Only the two explicit private Sandbox origins get precise CORS grants; lookalikes and absent/null origins are denied.
const preflightCalls = [];
const preflightHandler = createTelegramTestHandler({ env: ENV, fetcher: mockFetch({ calls: preflightCalls }) });
const allowedPreflight = await preflightHandler(makePreflight());
assert.equal(allowedPreflight.status, 204);
assert.equal(allowedPreflight.headers.get('access-control-allow-origin'), OFFICIAL_ORIGIN);
assertNoWildcardCors(allowedPreflight, 'allowed preflight');
assert.equal(preflightCalls.length, 0);

const privatePreviewPreflight = await preflightHandler(makePreflight({ origin: PRIVATE_PREVIEW_ORIGIN }));
assert.equal(privatePreviewPreflight.status, 204);
assert.equal(privatePreviewPreflight.headers.get('access-control-allow-origin'), PRIVATE_PREVIEW_ORIGIN);
assertNoWildcardCors(privatePreviewPreflight, 'private preview preflight');
assert.equal(preflightCalls.length, 0);
for (const origin of [ARCHIVED_PREVIEW_ORIGIN, ...PRIVATE_ADMIN_ORIGINS]) {
  const response = await preflightHandler(makePreflight({ origin }));
  assert.equal(response.status, 204, `${origin}: explicit Sandbox origin is accepted`);
  assert.equal(response.headers.get('access-control-allow-origin'), origin);
  assertNoWildcardCors(response, `preflight ${origin}`);
  assert.equal(preflightCalls.length, 0, 'preflight must not contact Supabase or Telegram');
}

const deniedOrigins = [
  { label: 'production origin', origin: 'https://sirevya.com.co' },
  { label: '8765 sibling origin', origin: 'https://8765-iruz6enbbvbz3yret8sx2-a320424f.us3.manus.computer' },
  { label: 'attacker suffix', origin: `${OFFICIAL_ORIGIN}.attacker.example` },
  { label: 'attacker prefix', origin: 'https://attacker.8767-iruz6enbbvbz3yret8sx2-a320424f.us3.manus.computer' },
  { label: 'HTTP instead of HTTPS', origin: 'http://8767-iruz6enbbvbz3yret8sx2-a320424f.us3.manus.computer' },
  { label: 'unlisted localhost port', origin: 'http://localhost:4181' },
  { label: 'unlisted 127.0.0.1 port', origin: 'http://127.0.0.1:4181' },
  { label: 'null origin', origin: 'null' },
  { label: 'absent origin', omitOrigin: true },
];
for (const denied of deniedOrigins) {
  const calls = [];
  const response = await createTelegramTestHandler({ env: ENV, fetcher: mockFetch({ calls }) })(makePreflight(denied));
  assert.equal(response.status, 403, `${denied.label}: preflight must be rejected`);
  assert.equal(response.headers.get('access-control-allow-origin'), null, `${denied.label}: no CORS grant`);
  assertNoWildcardCors(response, denied.label);
  assert.equal(calls.length, 0, `${denied.label}: denied origin must not trigger outbound calls`);
}

// Denial is enforced on ordinary requests too, before any backend or Telegram traffic.
for (const denied of [
  { label: 'production origin POST', origin: 'https://sirevya.com.co' },
  { label: 'unlisted localhost port POST', origin: 'http://localhost:4181' },
  { label: 'unlisted 127.0.0.1 port POST', origin: 'http://127.0.0.1:4181' },
  { label: 'null origin POST', origin: 'null' },
  { label: 'absent origin POST', omitOrigin: true },
]) {
  const calls = [];
  const response = await createTelegramTestHandler({ env: ENV, fetcher: mockFetch({ calls }) })(makeRequest(denied));
  assert.equal(response.status, 403, `${denied.label}: request must be rejected`);
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  assertNoWildcardCors(response, denied.label);
  assert.equal(calls.length, 0);
}

// A valid request can contact only this Sandbox project's auth and admin-check endpoints, then send the fixed test message.
let now = 100_000;
const successCalls = [];
const successHandler = createTelegramTestHandler({
  env: ENV,
  fetcher: mockFetch({ calls: successCalls }),
  now: () => now,
});
const successResponse = await successHandler(makeRequest());
const successPayload = await successResponse.json();
assert.equal(successResponse.status, 200);
assert.equal(successPayload.ok, true);
assert.equal(successPayload.accepted, true);
assert.match(successPayload.message, /verifica su recepción/);
assert.equal(successResponse.headers.get('access-control-allow-origin'), OFFICIAL_ORIGIN);
assertNoWildcardCors(successResponse, 'successful request');
assertNoCredentialLeak(successPayload, 'success payload');
assertOnlySandboxAuthAndAdminCheck(successCalls.slice(0, 2));
assert.equal(successCalls.length, 3, 'Expected Sandbox user auth, Sandbox admin check, and one Telegram send');
assert.deepEqual(successCalls.map(({ url }) => url), [
  `${SANDBOX_PROJECT_URL}/auth/v1/user`,
  `${SANDBOX_PROJECT_URL}/rest/v1/rpc/is_store_admin`,
  `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`,
]);
const telegramCall = successCalls[2];
assert.equal(telegramCall.init.method, 'POST');
assert.deepEqual(JSON.parse(telegramCall.init.body), {
  chat_id: CHAT_ID,
  text: TELEGRAM_TEST_MESSAGE,
  disable_web_page_preview: true,
});
assert.equal(telegramCall.init.headers.Authorization, undefined, 'Bot token is not sent as an Authorization header');
assert.equal(telegramCall.init.headers.apikey, undefined);
for (const origin of PRIVATE_ADMIN_ORIGINS) {
  const calls = [];
  const response = await createTelegramTestHandler({ env: ENV, fetcher: mockFetch({ calls }) })(makeRequest({ origin }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), origin);
  assert.equal(calls.length, 3, 'The loopback admin test uses mocked auth and Telegram requests only.');
  assert.equal(calls[2].url, `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`);
  assert.equal(JSON.parse(calls[2].init.body).text, TELEGRAM_TEST_MESSAGE);
  assert.equal(JSON.stringify(await response.json()).includes(BOT_TOKEN), false);
}

now += 59_999;
const cooldownResponse = await successHandler(makeRequest());
assert.equal(cooldownResponse.status, 429, 'A repeated test is blocked before 60 seconds');
assertNoCredentialLeak(await cooldownResponse.text(), 'cooldown response');
assert.equal(successCalls.filter(({ url }) => url.startsWith('https://api.telegram.org/')).length, 1);
now += 1;
const cooldownBoundaryResponse = await successHandler(makeRequest());
assert.equal(cooldownBoundaryResponse.status, 200, 'The configured cooldown is 60 seconds');
assert.equal(successCalls.filter(({ url }) => url.startsWith('https://api.telegram.org/')).length, 2);

// Foreign and malformed SUPABASE_URL values fail closed with the specified code before any fetch.
for (const foreignUrl of [
  'https://foreign-fixture-project.supabase.co',
  'https://xfrxvpzmderenmudegqt.supabase.co.attacker.example',
  'http://xfrxvpzmderenmudegqt.supabase.co',
  'https://xfrxvpzmderenmudegqt.supabase.co/extra-path',
  'not a valid URL fixture',
]) {
  const calls = [];
  const response = await createTelegramTestHandler({
    env: { ...ENV, SUPABASE_URL: foreignUrl },
    fetcher: mockFetch({ calls }),
  })(makeRequest());
  assert.equal(response.status, 503, `Mismatched or malformed URL must fail closed: ${foreignUrl}`);
  const payload = await response.json();
  assert.equal(payload.code, 'SANDBOX_PROJECT_MISMATCH');
  assert.equal(calls.length, 0, `No external call may occur for ${foreignUrl}`);
  assert.equal(response.headers.get('access-control-allow-origin'), OFFICIAL_ORIGIN);
  assertNoWildcardCors(response, 'Sandbox URL mismatch');
  assertNoCredentialLeak(payload, 'Sandbox URL mismatch response');
}

// Missing credentials fail closed after Sandbox identity/admin verification and never reach Telegram.
for (const [label, partialEnv] of [
  ['missing bot token', { ...ENV, TELEGRAM_BOT_TOKEN: undefined }],
  ['missing chat ID', { ...ENV, TELEGRAM_CHAT_ID: undefined }],
]) {
  const calls = [];
  const response = await createTelegramTestHandler({
    env: partialEnv,
    fetcher: mockFetch({ calls }),
  })(makeRequest());
  assert.equal(response.status, 503, `${label} must fail closed`);
  assertOnlySandboxAuthAndAdminCheck(calls);
  assert.equal(calls.some(({ url }) => url.startsWith('https://api.telegram.org/')), false);
  assertNoCredentialLeak(await response.text(), label);
}

// Missing, malformed, or backend-rejected JWTs cannot invoke an admin check or Telegram.
for (const [label, requestOptions] of [
  ['missing JWT', { authorization: '' }],
  ['malformed JWT', { authorization: 'Bearer not-a-valid-jwt' }],
]) {
  const calls = [];
  const response = await createTelegramTestHandler({ env: ENV, fetcher: mockFetch({ calls }) })(makeRequest(requestOptions));
  assert.equal(response.status, 401, `${label} must be rejected`);
  assert.equal(calls.length, 0, `${label} must not trigger external calls`);
}
const rejectedJwtCalls = [];
const rejectedJwtResponse = await createTelegramTestHandler({
  env: ENV,
  fetcher: mockFetch({ authOk: false, calls: rejectedJwtCalls }),
})(makeRequest());
assert.equal(rejectedJwtResponse.status, 401, 'Sandbox auth rejection must reject the JWT');
assert.deepEqual(rejectedJwtCalls.map(({ url }) => url), [`${SANDBOX_PROJECT_URL}/auth/v1/user`]);
assert.equal(rejectedJwtCalls.length, 1, 'A rejected JWT must not reach the admin RPC or Telegram');

// Authenticated non-admins are forbidden; payload extensions and wrong content types are rejected before backend calls.
const nonAdminCalls = [];
const nonAdminResponse = await createTelegramTestHandler({
  env: ENV,
  fetcher: mockFetch({ isAdmin: false, calls: nonAdminCalls }),
})(makeRequest());
assert.equal(nonAdminResponse.status, 403);
assertOnlySandboxAuthAndAdminCheck(nonAdminCalls);
assert.equal(nonAdminCalls.some(({ url }) => url.startsWith('https://api.telegram.org/')), false);

const extraPayloadCalls = [];
const extraPayloadResponse = await createTelegramTestHandler({ env: ENV, fetcher: mockFetch({ calls: extraPayloadCalls }) })(makeRequest({
  body: { action: 'test', chat_id: '@attacker', text: 'arbitrary message' },
}));
assert.equal(extraPayloadResponse.status, 400, 'The client cannot select a recipient or message');
assert.equal(extraPayloadCalls.length, 0);
const badContentType = await createTelegramTestHandler({ env: ENV, fetcher: mockFetch() })(makeRequest({ contentType: 'text/plain' }));
assert.equal(badContentType.status, 415);

// Remote rejection, invalid JSON, transport errors, and structured logs never disclose token or chat ID.
for (const [label, options, expectedEvent] of [
  ['Telegram rejection', { telegramOk: false }, 'telegram_test_rejected'],
  ['invalid Telegram response', { telegramInvalidJson: true }, 'telegram_test_invalid_response'],
  ['Telegram transport error', { telegramThrows: true }, 'telegram_test_delivery_unknown'],
]) {
  const calls = [];
  const logs = [];
  const response = await createTelegramTestHandler({
    env: ENV,
    fetcher: mockFetch({ ...options, calls }),
    logger: (event, details) => logs.push({ event, details }),
  })(makeRequest());
  assert.equal(response.status, 502, `${label} must produce a sanitized failure`);
  const responseText = await response.text();
  assertNoCredentialLeak(responseText, `${label} response`);
  assert.equal(logs[0]?.event, expectedEvent);
  assertNoCredentialLeak(logs, `${label} logs`);
  assertOnlySandboxAuthAndAdminCheck(calls.slice(0, 2));
  assert.equal(calls.length, 3, `${label} should only follow the approved auth/admin/send sequence`);
}

console.log('telegram_test_sandbox_origin_regression: PASS');
