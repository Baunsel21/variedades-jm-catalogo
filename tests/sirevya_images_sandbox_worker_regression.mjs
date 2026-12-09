import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import worker from "../infra/cloudflare/sirevya-images-sandbox.mjs";

const REPO = resolve(import.meta.dirname, "..");
const SOURCE_ROOT = resolve(process.env.SIREVYA_SOURCE_ROOT || REPO);
const WORKER_SOURCE = await readFile(resolve(REPO, "infra/cloudflare/sirevya-images-sandbox.mjs"), "utf8");
const BINDINGS = JSON.parse(await readFile(resolve(REPO, "infra/cloudflare/sirevya-images-sandbox.bindings.json"), "utf8"));
const SUPABASE_URL = "https://xfrxvpzmderenmudegqt.supabase.co";
const ADMIN_USER = "0baebef1-92ad-4e67-bc1f-8b753b274fc0";
const PRODUCT_KEY = "products/0baebef1-92ad-4e67-bc1f-8b753b274fc0/gallery/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.webp";
const PREVIEW_ORIGIN = "https://sandbox-preview.sirevya-sandbox-preview.pages.dev";
const MANUS_PREVIEW_ORIGIN = "https://4180-sirevya-admin.us5.manus.computer";
const UPLOAD_LEASE_MS = 15 * 60 * 1000;

class MemoryBucket {
  constructor() {
    this.objects = new Map();
    this.putAttempts = 0;
    this.successfulPuts = 0;
    this.deletes = [];
    this.deleteAttempts = 0;
    this.failPut = false;
    this.timeoutAfterPutCommit = false;
    this.failDelete = false;
    this.failHead = false;
    this.lastPutOptions = null;
  }
  async put(key, value, options = {}) {
    this.putAttempts += 1;
    this.lastPutOptions = options;
    if (this.failPut) throw new Error("R2 PUT failed");
    const condition = new Headers(options.onlyIf).get("If-None-Match");
    if (condition === "*" && this.objects.has(key)) return null;
    const bytes = value instanceof Uint8Array ? new Uint8Array(value) : new Uint8Array(value);
    const object = {
      key,
      bytes,
      size: bytes.byteLength,
      etag: options.customMetadata?.sha256 || "test-etag",
      httpEtag: `"${options.customMetadata?.sha256 || "test-etag"}"`,
      httpMetadata: { ...options.httpMetadata },
      customMetadata: { ...options.customMetadata },
      uploaded: new Date("2026-12-05T00:00:00.000Z"),
    };
    this.objects.set(key, object);
    this.successfulPuts += 1;
    if (this.timeoutAfterPutCommit) {
      this.timeoutAfterPutCommit = false;
      throw new DOMException("mock R2 PUT timeout after commit", "TimeoutError");
    }
    return object;
  }
  async head(key) {
    if (this.failHead) throw new Error("R2 HEAD failed");
    const object = this.objects.get(key);
    if (!object) return null;
    return {
      ...object,
      writeHttpMetadata(headers) {
        for (const [name, value] of Object.entries(object.httpMetadata || {})) {
          if (value) headers.set(name, value);
        }
      },
    };
  }
  async get(key) {
    const object = this.objects.get(key);
    if (!object) return null;
    const meta = await this.head(key);
    return { ...meta, body: new Response(object.bytes).body };
  }
  async delete(keyOrKeys) {
    const keys = Array.isArray(keyOrKeys) ? keyOrKeys : [keyOrKeys];
    this.deleteAttempts += keys.length;
    if (this.failDelete) throw new Error("R2 delete failed");
    this.deletes.push(...keys);
    for (const key of keys) this.objects.delete(key);
  }
  async list({ prefix, cursor, limit }) {
    assert.equal(cursor, undefined);
    assert.ok(limit <= 1000);
    const objects = [...this.objects.values()]
      .filter(object => object.key.startsWith(prefix))
      .map(object => ({ key: object.key }));
    return { objects, truncated: false, cursor: undefined };
  }
}

function validWebp(value = 0x31) {
  return new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x01, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, value]);
}

function envWith(bucket = new MemoryBucket(), overrides = {}) {
  const env = {
    DEPLOYMENT_ENV: "sandbox",
    SUPABASE_PROJECT_REF: "xfrxvpzmderenmudegqt",
    SUPABASE_URL,
    SUPABASE_ANON_KEY: "sandbox-publishable-test-placeholder",
    IMAGES: bucket,
    ...overrides,
  };
  return { env, bucket };
}

function mockSupabase({ valid = true, admin = true, rpcFailures = new Map(), rpcHandlers = {} } = {}) {
  const requests = [];
  const state = new Map();
  const references = new Set();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    requests.push({ url, init });
    if (!url.startsWith(SUPABASE_URL + "/")) throw new Error("non-sandbox Supabase request");
    if (url.endsWith("/auth/v1/user")) {
      return valid
        ? Response.json({ id: ADMIN_USER }, { status: 200 })
        : Response.json({ message: "invalid" }, { status: 401 });
    }
    if (url.endsWith("/rest/v1/rpc/is_store_admin")) {
      return Response.json(admin, { status: 200 });
    }
    const rpcMatch = /\/rest\/v1\/rpc\/([^/]+)$/.exec(new URL(url).pathname);
    if (rpcMatch) {
      const procedure = decodeURIComponent(rpcMatch[1]);
      const args = JSON.parse(init.body || "{}");
      const fault = rpcFailures.get(procedure);
      if (fault === "timeout") throw new DOMException("mock RPC timeout", "TimeoutError");
      if (fault === "http500") return Response.json({ message: "mock RPC failure" }, { status: 500 });
      if (fault === "malformed") return new Response("not-json", { status: 200 });
      if (rpcHandlers[procedure]) {
        const custom = await rpcHandlers[procedure](args, { state, references, rpcFailures });
        return custom instanceof Response ? custom : Response.json(custom, { status: 200 });
      }
      const key = args.p_object_key;
      const current = state.get(key);
      let data;
      switch (procedure) {
        case "sirevya_begin_r2_product_image_upload": {
          const sameDeletedContent = current?.state === "deleted" && current.contentSha256 === args.p_sha256;
          if (["deleting", "delete_failed"].includes(current?.state) ||
              current?.state === "deleted" && !sameDeletedContent) {
            data = { claimed: false, verification_complete: true, reason: "tombstoned" };
          } else if (current?.state === "uploading" &&
                     (current.leaseUntil == null || current.leaseUntil > Date.now())) {
            data = { claimed: false, verification_complete: true, reason: "upload_in_progress" };
          } else {
            state.set(key, { state: "uploading", token: args.p_operation_token, leaseUntil: Date.now() + UPLOAD_LEASE_MS, contentSha256: args.p_sha256 });
            data = { claimed: true, verification_complete: true, state: "uploading" };
          }
          break;
        }
        case "sirevya_finish_r2_product_image_upload":
          if (current?.state === "uploading" && current.token === args.p_operation_token) {
            state.set(key, { state: args.p_available ? "available" : "upload_failed", token: null, leaseUntil: null, contentSha256: args.p_observed_sha256 || current.contentSha256 || null });
            data = { completed: true, verification_complete: true };
          } else data = { completed: false, verification_complete: true };
          break;
        case "sirevya_claim_r2_product_image_deletion":
          if (references.has(key)) {
            data = { claimed: false, verification_complete: true, reason: "referenced" };
          } else if (current?.state === "deleted") {
            data = { claimed: false, verification_complete: true, reason: "already_deleted" };
          } else if (current?.state === "upload_failed") {
            data = { claimed: false, verification_complete: false, reason: "upload_outcome_unknown" };
          } else if (["uploading", "deleting"].includes(current?.state)) {
            data = { claimed: false, verification_complete: true, reason: "delete_in_progress" };
          } else {
            state.set(key, { state: "deleting", token: args.p_operation_token, contentSha256: current?.contentSha256 || null });
            data = { claimed: true, verification_complete: true, state: "deleting" };
          }
          break;
        case "sirevya_finish_r2_product_image_deletion":
          if (current?.state === "deleting" && current.token === args.p_operation_token) {
            state.set(key, { state: args.p_deleted ? "deleted" : "delete_failed", token: null, contentSha256: current.contentSha256 || null });
            data = { completed: true, verification_complete: true };
          } else data = { completed: false, verification_complete: true };
          break;
        default:
          throw new Error(`unexpected Sandbox RPC: ${procedure}`);
      }
      return Response.json(data, { status: 200 });
    }
    throw new Error("unexpected Supabase endpoint");
  };
  return { requests, state, references, rpcFailures, restore: () => { globalThis.fetch = originalFetch; } };
}

function request(path, { method = "GET", token, origin, headers = {}, body } = {}) {
  const h = new Headers(headers);
  if (token) h.set("Authorization", `Bearer ${token}`);
  if (origin) h.set("Origin", origin);
  return new Request(`https://sirevya-images-sandbox.variedadesjm99.workers.dev${path}`, { method, headers: h, body });
}

async function invoke(req, env) {
  return worker.fetch(req, env);
}

async function responseJson(response) {
  return await response.json();
}

test("binding contract is Sandbox-only and attaches exactly one R2 bucket", () => {
  assert.equal(BINDINGS.script_name, "sirevya-images-sandbox");
  assert.equal(BINDINGS.workers_dev, true);
  assert.deepEqual(BINDINGS.bindings.find(item => item.name === "IMAGES"), {
    type: "r2_bucket", name: "IMAGES", bucket_name: "sirevya-sandbox-images",
  });
  assert.equal(BINDINGS.bindings.filter(item => item.type === "r2_bucket").length, 1);
  assert.equal(BINDINGS.bindings.find(item => item.name === "SUPABASE_URL")?.text, SUPABASE_URL);
  assert.equal(BINDINGS.bindings.find(item => item.name === "SUPABASE_PROJECT_REF")?.text, "xfrxvpzmderenmudegqt");
  assert.equal(BINDINGS.bindings.find(item => item.name === "SUPABASE_ANON_KEY")?.type, "plain_text");
  assert.match(BINDINGS.bindings.find(item => item.name === "SUPABASE_ANON_KEY")?.text_source || "", /sandbox\/admin\.sandbox-test\.html/);
  assert.equal(BINDINGS.binding_contract_only, true);
  assert.doesNotMatch(JSON.stringify(BINDINGS), /hnlbbtnfmbnbkcgegufa|sirevya-images\.variedadesjm99\.workers\.dev/);
  assert.doesNotMatch(WORKER_SOURCE, /hnlbbtnfmbnbkcgegufa|sirevya-images\.variedadesjm99\.workers\.dev/);
});

test("health identifies only the Sandbox project and dedicated bucket", async () => {
  const { env } = envWith();
  const response = await invoke(request("/health"), env);
  assert.equal(response.status, 200);
  assert.deepEqual(await responseJson(response), {
    ok: true,
    environment: "sandbox",
    projectRef: "xfrxvpzmderenmudegqt",
    bucket: "sirevya-sandbox-images",
    writePolicy: "sandbox-admin-only-create-only",
  });
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("refuses a Production Supabase URL before auth or any R2 write", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket, { SUPABASE_URL: "https://example-production.supabase.co" });
  const response = await invoke(request(`/${PRODUCT_KEY}`, { method: "PUT", token: "fake" , origin: PREVIEW_ORIGIN, headers: { "Content-Type": "image/webp" }, body: validWebp() }), env);
  assert.equal(response.status, 503);
  assert.equal(bucket.putAttempts, 0);
  assert.equal(bucket.objects.size, 0);
});

test("requires a Sandbox bearer session before any R2 write", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  const response = await invoke(request(`/${PRODUCT_KEY}`, { method: "PUT", origin: PREVIEW_ORIGIN, headers: { "Content-Type": "image/webp" }, body: validWebp() }), env);
  assert.equal(response.status, 401);
  assert.equal(bucket.putAttempts, 0);
});

test("requires the Sandbox database admin RPC to approve the session", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  const supabase = mockSupabase({ admin: false });
  try {
    const response = await invoke(request(`/${PRODUCT_KEY}`, { method: "PUT", token: "sandbox-user-token", origin: PREVIEW_ORIGIN, headers: { "Content-Type": "image/webp" }, body: validWebp() }), env);
    assert.equal(response.status, 403);
    assert.equal(bucket.putAttempts, 0);
    assert.deepEqual(supabase.requests.map(item => new URL(item.url).pathname), ["/auth/v1/user", "/rest/v1/rpc/is_store_admin"]);
    assert.ok(supabase.requests.every(item => item.url.startsWith(SUPABASE_URL + "/")));
  } finally { supabase.restore(); }
});

test("an active upload lease blocks a duplicate attempt before R2", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  const supabase = mockSupabase();
  supabase.state.set(PRODUCT_KEY, { state: "uploading", token: "active-operation", leaseUntil: Date.now() + UPLOAD_LEASE_MS });
  try {
    const response = await invoke(request(`/${PRODUCT_KEY}`, { method: "PUT", token: "sandbox-admin-token", origin: PREVIEW_ORIGIN, headers: { "Content-Type": "image/webp" }, body: validWebp() }), env);
    assert.equal(response.status, 409);
    assert.equal((await responseJson(response)).error, "IMAGE_OPERATION_IN_PROGRESS");
    assert.equal(bucket.putAttempts, 0);
    assert.equal(supabase.state.get(PRODUCT_KEY).token, "active-operation");
  } finally { supabase.restore(); }
});

test("an expired upload lease is reclaimed with a new token and stale finalization is rejected", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  const supabase = mockSupabase();
  const oldToken = "stale-upload-operation";
  supabase.state.set(PRODUCT_KEY, { state: "uploading", token: oldToken, leaseUntil: Date.now() - 1 });
  try {
    const response = await invoke(request(`/${PRODUCT_KEY}`, { method: "PUT", token: "sandbox-admin-token", origin: PREVIEW_ORIGIN, headers: { "Content-Type": "image/webp" }, body: validWebp() }), env);
    assert.equal(response.status, 201);
    assert.equal(bucket.successfulPuts, 1);
    assert.equal(supabase.state.get(PRODUCT_KEY).state, "available");
    const staleResponse = await globalThis.fetch(`${SUPABASE_URL}/rest/v1/rpc/sirevya_finish_r2_product_image_upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ p_object_key: PRODUCT_KEY, p_operation_token: oldToken, p_available: true, p_observed_sha256: "a".repeat(64) }),
    });
    assert.equal((await staleResponse.json()).completed, false);
    assert.equal(bucket.successfulPuts, 1);
  } finally { supabase.restore(); }
});

test("an unconfirmed upload outcome cannot be deleted until reconciled", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  await bucket.put(PRODUCT_KEY, validWebp(), { customMetadata: {} });
  const supabase = mockSupabase();
  supabase.state.set(PRODUCT_KEY, { state: "upload_failed", token: null, leaseUntil: null });
  try {
    const response = await invoke(request(`/_admin/image?key=${encodeURIComponent(PRODUCT_KEY)}`, { method: "DELETE", token: "sandbox-admin-token" }), env);
    assert.equal(response.status, 503);
    assert.equal((await responseJson(response)).error, "IMAGE_REFERENCE_CHECK_INCOMPLETE");
    assert.equal(bucket.deleteAttempts, 0);
    assert.equal(bucket.objects.has(PRODUCT_KEY), true);
  } finally { supabase.restore(); }
});

test("a confirmed create-only retry reconciles upload_failed before legitimate deletion", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  const supabase = mockSupabase();
  supabase.state.set(PRODUCT_KEY, { state: "upload_failed", token: null, leaseUntil: null });
  try {
    const upload = await invoke(request(`/${PRODUCT_KEY}`, { method: "PUT", token: "sandbox-admin-token", origin: PREVIEW_ORIGIN, headers: { "Content-Type": "image/webp" }, body: validWebp() }), env);
    assert.equal(upload.status, 201);
    assert.equal(supabase.state.get(PRODUCT_KEY).state, "available");
    const deletion = await invoke(request(`/_admin/image?key=${encodeURIComponent(PRODUCT_KEY)}`, { method: "DELETE", token: "sandbox-admin-token" }), env);
    assert.equal(deletion.status, 200);
    assert.equal(bucket.deleteAttempts, 1);
    assert.equal(bucket.objects.has(PRODUCT_KEY), false);
  } finally { supabase.restore(); }
});

test("accepts WebP product images and uses create-only R2 writes", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  const supabase = mockSupabase();
  try {
    const response = await invoke(request(`/${PRODUCT_KEY}`, { method: "PUT", token: "sandbox-admin-token", origin: PREVIEW_ORIGIN, headers: { "Content-Type": "image/webp" }, body: validWebp() }), env);
    assert.equal(response.status, 201);
    const body = await responseJson(response);
    assert.equal(body.ok, true);
    assert.equal(body.key, PRODUCT_KEY);
    assert.equal(body.contentType, "image/webp");
    assert.equal(body.byteLength, 13);
    assert.equal(bucket.successfulPuts, 1);
    assert.equal(new Headers(bucket.lastPutOptions.onlyIf).get("If-None-Match"), "*");
    assert.equal(bucket.lastPutOptions.httpMetadata.contentType, "image/webp");
    assert.equal(bucket.lastPutOptions.customMetadata.sandboxProjectRef, "xfrxvpzmderenmudegqt");
    assert.ok(supabase.requests.every(item => item.url.startsWith(SUPABASE_URL + "/")));
  } finally { supabase.restore(); }
});

test("R2 PUT failure is recorded and a same-key retry can complete", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  const supabase = mockSupabase();
  bucket.failPut = true;
  try {
    const url = `/${PRODUCT_KEY}`;
    const first = await invoke(request(url, { method: "PUT", token: "sandbox-admin-token", origin: PREVIEW_ORIGIN, headers: { "Content-Type": "image/webp" }, body: validWebp() }), env);
    assert.equal(first.status, 503);
    assert.equal((await responseJson(first)).error, "IMAGE_WRITE_FAILED");
    assert.equal(supabase.state.get(PRODUCT_KEY)?.state, "upload_failed");
    assert.equal(bucket.objects.has(PRODUCT_KEY), false);

    bucket.failPut = false;
    const retry = await invoke(request(url, { method: "PUT", token: "sandbox-admin-token", origin: PREVIEW_ORIGIN, headers: { "Content-Type": "image/webp" }, body: validWebp() }), env);
    assert.equal(retry.status, 201);
    assert.equal(supabase.state.get(PRODUCT_KEY)?.state, "available");
    assert.equal(bucket.putAttempts, 2);
    assert.equal(bucket.successfulPuts, 1);
  } finally { supabase.restore(); }
});

test("R2 PUT plus HEAD failure leaves upload outcome unknown and blocks deletion", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  const supabase = mockSupabase();
  bucket.failPut = true;
  bucket.failHead = true;
  try {
    const upload = await invoke(request(`/${PRODUCT_KEY}`, { method: "PUT", token: "sandbox-admin-token", origin: PREVIEW_ORIGIN, headers: { "Content-Type": "image/webp" }, body: validWebp() }), env);
    assert.equal(upload.status, 503);
    assert.equal((await responseJson(upload)).error, "IMAGE_WRITE_OUTCOME_UNKNOWN");
    assert.equal(supabase.state.get(PRODUCT_KEY)?.state, "uploading");
    assert.equal(bucket.objects.has(PRODUCT_KEY), false);

    const deletion = await invoke(request(`/_admin/image?key=${encodeURIComponent(PRODUCT_KEY)}`, { method: "DELETE", token: "sandbox-admin-token" }), env);
    assert.equal(deletion.status, 409);
    assert.equal((await responseJson(deletion)).error, "IMAGE_OPERATION_IN_PROGRESS");
    assert.equal(bucket.deleteAttempts, 0);
  } finally { supabase.restore(); }
});

test("upload finalization RPC timeout leaves the object protected", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  const procedure = "sirevya_finish_r2_product_image_upload";
  const supabase = mockSupabase({ rpcFailures: new Map([[procedure, "timeout"]]) });
  try {
    const upload = await invoke(request(`/${PRODUCT_KEY}`, { method: "PUT", token: "sandbox-admin-token", origin: PREVIEW_ORIGIN, headers: { "Content-Type": "image/webp" }, body: validWebp() }), env);
    assert.equal(upload.status, 503);
    assert.equal((await responseJson(upload)).error, "IMAGE_UPLOAD_STATE_FINALIZATION_FAILED");
    assert.equal(supabase.state.get(PRODUCT_KEY)?.state, "uploading");
    assert.equal(bucket.objects.has(PRODUCT_KEY), true);

    const deletion = await invoke(request(`/_admin/image?key=${encodeURIComponent(PRODUCT_KEY)}`, { method: "DELETE", token: "sandbox-admin-token" }), env);
    assert.equal(deletion.status, 409);
    assert.equal((await responseJson(deletion)).error, "IMAGE_OPERATION_IN_PROGRESS");
    assert.equal(bucket.deleteAttempts, 0);
  } finally { supabase.restore(); }
});

test("same-key same-bytes retry is idempotent and never replaces the object", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  const supabase = mockSupabase();
  try {
    const first = await invoke(request(`/${PRODUCT_KEY}`, { method: "PUT", token: "sandbox-admin-token", origin: PREVIEW_ORIGIN, headers: { "Content-Type": "image/webp" }, body: validWebp(0x32) }), env);
    assert.equal(first.status, 201);
    const originalBytes = Buffer.from(bucket.objects.get(PRODUCT_KEY).bytes);
    const second = await invoke(request(`/${PRODUCT_KEY}`, { method: "PUT", token: "sandbox-admin-token", origin: PREVIEW_ORIGIN, headers: { "Content-Type": "image/webp" }, body: validWebp(0x32) }), env);
    assert.equal(second.status, 200);
    assert.equal((await responseJson(second)).alreadyExisted, true);
    assert.equal(bucket.successfulPuts, 1);
    assert.deepEqual(Buffer.from(bucket.objects.get(PRODUCT_KEY).bytes), originalBytes);
  } finally { supabase.restore(); }
});

test("different bytes at an existing key return conflict without replacement", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  const supabase = mockSupabase();
  try {
    const first = await invoke(request(`/${PRODUCT_KEY}`, { method: "PUT", token: "sandbox-admin-token", origin: PREVIEW_ORIGIN, headers: { "Content-Type": "image/webp" }, body: validWebp(0x33) }), env);
    assert.equal(first.status, 201);
    const originalBytes = Buffer.from(bucket.objects.get(PRODUCT_KEY).bytes);
    const second = await invoke(request(`/${PRODUCT_KEY}`, { method: "PUT", token: "sandbox-admin-token", origin: PREVIEW_ORIGIN, headers: { "Content-Type": "image/webp" }, body: validWebp(0x34) }), env);
    assert.equal(second.status, 409);
    assert.equal(bucket.successfulPuts, 1);
    assert.deepEqual(Buffer.from(bucket.objects.get(PRODUCT_KEY).bytes), originalBytes);
  } finally { supabase.restore(); }
});

test("post-commit R2 PUT timeout reconciles equal and different retries and gates DELETE on confirmed references", async () => {
  const originalBytes = validWebp(0x35);
  const originalDigest = createHash("sha256").update(originalBytes).digest("hex");
  const differentBytes = validWebp(0x36);
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  const supabase = mockSupabase();
  bucket.timeoutAfterPutCommit = true;
  try {
    const url = `/${PRODUCT_KEY}`;
    const first = await invoke(request(url, { method: "PUT", token: "sandbox-admin-token", origin: PREVIEW_ORIGIN, headers: { "Content-Type": "image/webp" }, body: originalBytes }), env);
    assert.equal(first.status, 200, "HEAD must reconcile the committed object after the mocked R2 timeout");
    assert.equal((await responseJson(first)).alreadyExisted, true);
    assert.equal(supabase.state.get(PRODUCT_KEY)?.state, "available");
    assert.equal(supabase.state.get(PRODUCT_KEY)?.contentSha256, originalDigest);

    const sameRetry = await invoke(request(url, { method: "PUT", token: "sandbox-admin-token", origin: PREVIEW_ORIGIN, headers: { "Content-Type": "image/webp" }, body: originalBytes }), env);
    assert.equal(sameRetry.status, 200);
    assert.equal((await responseJson(sameRetry)).sha256, originalDigest);
    assert.equal(bucket.successfulPuts, 1, "same-content retry must not replace the committed object");

    const differentRetry = await invoke(request(url, { method: "PUT", token: "sandbox-admin-token", origin: PREVIEW_ORIGIN, headers: { "Content-Type": "image/webp" }, body: differentBytes }), env);
    assert.equal(differentRetry.status, 409);
    assert.equal((await responseJson(differentRetry)).error, "IMAGE_KEY_ALREADY_EXISTS_WITH_DIFFERENT_CONTENT");
    assert.equal(bucket.successfulPuts, 1, "different-content retry must not replace the committed object");
    assert.deepEqual(Buffer.from(bucket.objects.get(PRODUCT_KEY).bytes), Buffer.from(originalBytes));

    const deletionProcedure = "sirevya_claim_r2_product_image_deletion";
    supabase.rpcFailures.set(deletionProcedure, "timeout");
    const uncertainDelete = await invoke(request(`/_admin/image?key=${encodeURIComponent(PRODUCT_KEY)}`, { method: "DELETE", token: "sandbox-admin-token" }), env);
    assert.equal(uncertainDelete.status, 503);
    assert.equal(bucket.deleteAttempts, 0, "an unconfirmed reference check must never issue R2 DELETE");
    assert.equal(bucket.objects.has(PRODUCT_KEY), true);

    supabase.rpcFailures.delete(deletionProcedure);
    supabase.references.add(PRODUCT_KEY);
    const referencedDelete = await invoke(request(`/_admin/image?key=${encodeURIComponent(PRODUCT_KEY)}`, { method: "DELETE", token: "sandbox-admin-token" }), env);
    assert.equal(referencedDelete.status, 409);
    assert.equal(bucket.deleteAttempts, 0, "a confirmed live reference must preserve the R2 object");
    assert.equal(bucket.objects.has(PRODUCT_KEY), true);

    supabase.references.delete(PRODUCT_KEY);
    const confirmedAbsentDelete = await invoke(request(`/_admin/image?key=${encodeURIComponent(PRODUCT_KEY)}`, { method: "DELETE", token: "sandbox-admin-token" }), env);
    assert.equal(confirmedAbsentDelete.status, 200);
    assert.equal(bucket.deleteAttempts, 1, "R2 DELETE may run only after the mock confirms no references");
    assert.equal(bucket.objects.has(PRODUCT_KEY), false);
  } finally { supabase.restore(); }
});

test("rejects non-WebP product uploads even when the MIME claims WebP", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  const supabase = mockSupabase();
  try {
    const response = await invoke(request(`/${PRODUCT_KEY}`, { method: "PUT", token: "sandbox-admin-token", origin: PREVIEW_ORIGIN, headers: { "Content-Type": "image/webp" }, body: new Uint8Array([1, 2, 3, 4]) }), env);
    assert.equal(response.status, 415);
    assert.equal((await responseJson(response)).error, "IMAGE_SIGNATURE_MISMATCH");
    assert.equal(bucket.putAttempts, 0);
  } finally { supabase.restore(); }
});

test("rejects JPEG, PNG or other non-WebP formats for new product writes", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  const supabase = mockSupabase();
  try {
    const response = await invoke(request(`/${PRODUCT_KEY.replace(/\.webp$/, ".jpg")}`, { method: "PUT", token: "sandbox-admin-token", origin: PREVIEW_ORIGIN, headers: { "Content-Type": "image/jpeg" }, body: new Uint8Array([0xff, 0xd8, 0xff]) }), env);
    assert.equal(response.status, 415);
    assert.equal((await responseJson(response)).error, "PRODUCT_IMAGES_MUST_BE_WEBP");
    assert.equal(bucket.putAttempts, 0);
  } finally { supabase.restore(); }
});

test("enforces the existing 15 MiB admin upload ceiling", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  const supabase = mockSupabase();
  try {
    const oversized = new Uint8Array(15 * 1024 * 1024 + 1);
    const response = await invoke(request(`/${PRODUCT_KEY}`, { method: "PUT", token: "sandbox-admin-token", origin: PREVIEW_ORIGIN, headers: { "Content-Type": "image/webp" }, body: oversized }), env);
    assert.equal(response.status, 413);
    assert.equal((await responseJson(response)).error, "IMAGE_TOO_LARGE");
    assert.equal(bucket.putAttempts, 0);
  } finally { supabase.restore(); }
});

test("rejects traversal, encoded separators and keys outside the image prefixes", async () => {
  const { env } = envWith();
  const traversal = await invoke(request("/products/%2e%2e%2Fsecret/gallery/a.webp"), env);
  assert.equal(traversal.status, 400);
  const outside = await invoke(request("/unrelated/secret.jpg"), env);
  assert.equal(outside.status, 400);
});

test("serves an existing JPEG read-only and preserves its MIME and length", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  const key = "products/c42fab6d-6579-4963-9602-f378eb99f347/gallery/840b51a62ccfc49d1d5052c8edc2d5bd.jpg";
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  await bucket.put(key, bytes, { httpMetadata: { contentType: "image/jpeg", cacheControl: "public, max-age=31536000, immutable" }, customMetadata: {} });
  const response = await invoke(request(`/${key}`), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/jpeg");
  assert.equal(response.headers.get("content-length"), "4");
  assert.equal(response.headers.get("access-control-allow-origin"), null);
  const allowedOriginRead = await invoke(request(`/${key}`, { origin: PREVIEW_ORIGIN }), env);
  assert.equal(allowedOriginRead.headers.get("access-control-allow-origin"), PREVIEW_ORIGIN);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
});

test("HEAD confirms a stored image without returning a body or requiring auth", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  const key = "products/c42fab6d-6579-4963-9602-f378eb99f347/gallery/840b51a62ccfc49d1d5052c8edc2d5bd.jpg";
  await bucket.put(key, new Uint8Array([0xff, 0xd8, 0xff]), { httpMetadata: { contentType: "image/jpeg" }, customMetadata: {} });
  const response = await invoke(request(`/${key}`, { method: "HEAD" }), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/jpeg");
  assert.equal(await response.text(), "");
});

test("blocks disallowed browser origins before preflight succeeds", async () => {
  const response = await invoke(request("/health", { method: "OPTIONS", origin: "https://unrelated.example" }), envWith().env);
  assert.equal(response.status, 403);
  assert.equal((await responseJson(response)).error, "ORIGIN_NOT_ALLOWED");
});

test("allows only the exact private admin loopback port for local R2 operations", async () => {
  const env = envWith().env;
  for (const origin of ["http://localhost:4180", "http://127.0.0.1:4180"]) {
    const response = await invoke(request("/health", { method: "OPTIONS", origin }), env);
    assert.equal(response.status, 204);
    assert.equal(response.headers.get("access-control-allow-origin"), origin);
  }
  for (const origin of ["http://localhost:4181", "http://127.0.0.1:4181", "https://localhost:4180"]) {
    const response = await invoke(request("/health", { method: "OPTIONS", origin }), env);
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("access-control-allow-origin"), null);
    assert.equal((await responseJson(response)).error, "ORIGIN_NOT_ALLOWED");
  }
});

test("rejects sibling preview subdomains instead of allowing a wildcard Pages origin", async () => {
  const response = await invoke(request("/health", {
    method: "OPTIONS",
    origin: "https://attacker.sirevya-sandbox-preview.pages.dev",
  }), envWith().env);
  assert.equal(response.status, 403);
  assert.equal((await responseJson(response)).error, "ORIGIN_NOT_ALLOWED");
});

test("allows only the exact configured Manus HTTPS origin for Sandbox R2 CORS", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket, { ADMIN_PREVIEW_ORIGIN: MANUS_PREVIEW_ORIGIN });

  const preflight = await invoke(request("/health", { method: "OPTIONS", origin: MANUS_PREVIEW_ORIGIN }), env);
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), MANUS_PREVIEW_ORIGIN);

  const unconfigured = await invoke(request("/health", { method: "OPTIONS", origin: MANUS_PREVIEW_ORIGIN }), envWith().env);
  assert.equal(unconfigured.status, 403);
  assert.equal(unconfigured.headers.get("access-control-allow-origin"), null);

  for (const origin of [
    "https://attacker-sirevya-admin.us5.manus.computer",
    "https://4180-sirevya-admin.us5.manus.computer.evil.example",
    "https://4180-other-admin.us5.manus.computer"
  ]) {
    const response = await invoke(request("/health", { method: "OPTIONS", origin }), env);
    assert.equal(response.status, 403, origin);
    assert.equal(response.headers.get("access-control-allow-origin"), null, origin);
  }

  const invalidBinding = envWith(new MemoryBucket(), {
    ADMIN_PREVIEW_ORIGIN: "https://*.us5.manus.computer"
  }).env;
  const invalidConfig = await invoke(request("/health", { method: "OPTIONS", origin: MANUS_PREVIEW_ORIGIN }), invalidBinding);
  assert.equal(invalidConfig.status, 403);
  assert.equal((await responseJson(invalidConfig)).error, "ORIGIN_NOT_ALLOWED");
});

test("Manus-origin R2 upload response includes only the configured CORS origin", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket, { ADMIN_PREVIEW_ORIGIN: MANUS_PREVIEW_ORIGIN });
  const supabase = mockSupabase();
  try {
    const response = await invoke(request(`/${PRODUCT_KEY}`, {
      method: "PUT",
      token: "sandbox-admin-token",
      origin: MANUS_PREVIEW_ORIGIN,
      headers: { "Content-Type": "image/webp" },
      body: validWebp()
    }), env);
    assert.equal(response.status, 201);
    assert.equal(response.headers.get("access-control-allow-origin"), MANUS_PREVIEW_ORIGIN);
  } finally { supabase.restore(); }
});

test("supports only the legacy product deletion contract and deletes within the Sandbox binding", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  const one = "products/0baebef1-92ad-4e67-bc1f-8b753b274fc0/gallery/a.webp";
  const two = "products/0baebef1-92ad-4e67-bc1f-8b753b274fc0/variants/b.webp";
  const other = "products/6bd4bdc0-3b5b-4d3a-99b0-9d4392b226c1/gallery/c.webp";
  for (const key of [one, two, other]) await bucket.put(key, validWebp(), { httpMetadata: { contentType: "image/webp" }, customMetadata: {} });
  const supabase = mockSupabase();
  try {
    const response = await invoke(request("/_admin/products/0baebef1-92ad-4e67-bc1f-8b753b274fc0", { method: "DELETE", token: "sandbox-admin-token", origin: PREVIEW_ORIGIN }), env);
    assert.equal(response.status, 200);
    assert.equal((await responseJson(response)).deleted, 2);
    assert.equal(bucket.objects.has(one), false);
    assert.equal(bucket.objects.has(two), false);
    assert.equal(bucket.objects.has(other), true);
  } finally { supabase.restore(); }
});

test("invalid Sandbox session prevents DELETE before the reference RPC or R2", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  await bucket.put(PRODUCT_KEY, validWebp(), { customMetadata: {} });
  const supabase = mockSupabase({ valid: false });
  try {
    const response = await invoke(request(`/_admin/image?key=${encodeURIComponent(PRODUCT_KEY)}`, { method: "DELETE", token: "expired-token" }), env);
    assert.equal(response.status, 401);
    assert.equal(bucket.deleteAttempts, 0);
    assert.equal(bucket.objects.has(PRODUCT_KEY), true);
    assert.equal(supabase.requests.some(item => item.url.endsWith("sirevya_claim_r2_product_image_deletion")), false);
  } finally { supabase.restore(); }
});

test("admin image deletion route does not match lookalike path prefixes", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  await bucket.put(PRODUCT_KEY, validWebp(), { customMetadata: {} });
  const supabase = mockSupabase();
  try {
    const response = await invoke(request(`/_admin/images?key=${encodeURIComponent(PRODUCT_KEY)}`, {
      method: "DELETE",
      token: "sandbox-admin-token",
      origin: PREVIEW_ORIGIN,
    }), env);
    assert.equal(response.status, 405);
    assert.equal(bucket.deleteAttempts, 0);
    assert.equal(bucket.objects.has(PRODUCT_KEY), true);
    assert.equal(supabase.requests.length, 0);
  } finally { supabase.restore(); }
});

test("product-prefix cleanup preserves every referenced object", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  const removable = "products/0baebef1-92ad-4e67-bc1f-8b753b274fc0/gallery/removable.webp";
  const referenced = "products/0baebef1-92ad-4e67-bc1f-8b753b274fc0/variants/referenced.webp";
  await bucket.put(removable, validWebp(), { customMetadata: {} });
  await bucket.put(referenced, validWebp(), { customMetadata: {} });
  const supabase = mockSupabase();
  supabase.references.add(referenced);
  try {
    const response = await invoke(request("/_admin/products/0baebef1-92ad-4e67-bc1f-8b753b274fc0", { method: "DELETE", token: "sandbox-admin-token", origin: PREVIEW_ORIGIN }), env);
    assert.equal(response.status, 200);
    const body = await responseJson(response);
    assert.equal(body.deleted, 1);
    assert.equal(body.preserved, 1);
    assert.equal(bucket.objects.has(removable), false);
    assert.equal(bucket.objects.has(referenced), true);
  } finally { supabase.restore(); }
});

for (const [fault, label] of [["http500", "RPC error"], ["timeout", "RPC timeout"], ["malformed", "incomplete RPC response"]]) {
  test(`${label} fails closed and preserves the R2 object`, async () => {
    const bucket = new MemoryBucket();
    const { env } = envWith(bucket);
    await bucket.put(PRODUCT_KEY, validWebp(), { customMetadata: {} });
    const procedure = "sirevya_claim_r2_product_image_deletion";
    const supabase = mockSupabase({ rpcFailures: new Map([[procedure, fault]]) });
    try {
      const response = await invoke(request(`/_admin/image?key=${encodeURIComponent(PRODUCT_KEY)}`, { method: "DELETE", token: "sandbox-admin-token" }), env);
      assert.equal(response.status, 503);
      assert.equal(bucket.deleteAttempts, 0);
      assert.equal(bucket.objects.has(PRODUCT_KEY), true);
    } finally { supabase.restore(); }
  });
}

test("a referenced key is never sent to R2 DELETE", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  await bucket.put(PRODUCT_KEY, validWebp(), { customMetadata: {} });
  const supabase = mockSupabase();
  supabase.references.add(PRODUCT_KEY);
  try {
    const response = await invoke(request(`/_admin/image?key=${encodeURIComponent(PRODUCT_KEY)}`, { method: "DELETE", token: "sandbox-admin-token" }), env);
    assert.equal(response.status, 409);
    assert.equal((await responseJson(response)).error, "IMAGE_IN_USE");
    assert.equal(bucket.deleteAttempts, 0);
    assert.equal(bucket.objects.has(PRODUCT_KEY), true);
  } finally { supabase.restore(); }
});

test("two concurrent DELETE requests yield one R2 delete and one busy response", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  await bucket.put(PRODUCT_KEY, validWebp(), { customMetadata: {} });
  const supabase = mockSupabase();
  try {
    const url = `/_admin/image?key=${encodeURIComponent(PRODUCT_KEY)}`;
    const responses = await Promise.all([
      invoke(request(url, { method: "DELETE", token: "sandbox-admin-token" }), env),
      invoke(request(url, { method: "DELETE", token: "sandbox-admin-token" }), env),
    ]);
    assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
    assert.equal(bucket.deleteAttempts, 1);
    assert.equal(bucket.objects.has(PRODUCT_KEY), false);
  } finally { supabase.restore(); }
});

test("failed reference RPC can be retried without an early R2 deletion", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  await bucket.put(PRODUCT_KEY, validWebp(), { customMetadata: {} });
  const procedure = "sirevya_claim_r2_product_image_deletion";
  const supabase = mockSupabase({ rpcFailures: new Map([[procedure, "http500"]]) });
  try {
    const url = `/_admin/image?key=${encodeURIComponent(PRODUCT_KEY)}`;
    const first = await invoke(request(url, { method: "DELETE", token: "sandbox-admin-token" }), env);
    assert.equal(first.status, 503);
    assert.equal(bucket.deleteAttempts, 0);
    supabase.rpcFailures.delete(procedure);
    const retry = await invoke(request(url, { method: "DELETE", token: "sandbox-admin-token" }), env);
    assert.equal(retry.status, 200);
    assert.equal(bucket.deleteAttempts, 1);
    assert.equal(bucket.objects.has(PRODUCT_KEY), false);
  } finally { supabase.restore(); }
});

test("R2 delete failure is recorded and a later retry can complete", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  await bucket.put(PRODUCT_KEY, validWebp(), { customMetadata: {} });
  const supabase = mockSupabase();
  bucket.failDelete = true;
  try {
    const url = `/_admin/image?key=${encodeURIComponent(PRODUCT_KEY)}`;
    const first = await invoke(request(url, { method: "DELETE", token: "sandbox-admin-token" }), env);
    assert.equal(first.status, 503);
    assert.equal((await responseJson(first)).error, "IMAGE_DELETE_FAILED");
    assert.equal(supabase.state.get(PRODUCT_KEY)?.state, "delete_failed");
    assert.equal(bucket.objects.has(PRODUCT_KEY), true);
    bucket.failDelete = false;
    const retry = await invoke(request(url, { method: "DELETE", token: "sandbox-admin-token" }), env);
    assert.equal(retry.status, 200);
    assert.equal(bucket.objects.has(PRODUCT_KEY), false);
    assert.equal(bucket.deleteAttempts, 2);
  } finally { supabase.restore(); }
});

test("R2 HEAD failure leaves the object intact and a later retry can complete", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  await bucket.put(PRODUCT_KEY, validWebp(), { customMetadata: {} });
  const supabase = mockSupabase();
  bucket.failHead = true;
  try {
    const url = `/_admin/image?key=${encodeURIComponent(PRODUCT_KEY)}`;
    const first = await invoke(request(url, { method: "DELETE", token: "sandbox-admin-token" }), env);
    assert.equal(first.status, 503);
    assert.equal((await responseJson(first)).error, "IMAGE_DELETE_FAILED");
    assert.equal(bucket.objects.has(PRODUCT_KEY), true);
    assert.equal(bucket.deleteAttempts, 0);
    assert.equal(supabase.state.get(PRODUCT_KEY)?.state, "delete_failed");
    bucket.failHead = false;
    const retry = await invoke(request(url, { method: "DELETE", token: "sandbox-admin-token" }), env);
    assert.equal(retry.status, 200);
    assert.equal(bucket.objects.has(PRODUCT_KEY), false);
  } finally { supabase.restore(); }
});

test("deleted R2 key permits identical content re-upload but blocks a different SHA", async () => {
  const bytes = validWebp();
  const digest = createHash("sha256").update(bytes).digest("hex");
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  await bucket.put(PRODUCT_KEY, bytes, { customMetadata: { sha256: digest } });
  const supabase = mockSupabase();
  supabase.state.set(PRODUCT_KEY, { state: "available", contentSha256: digest });
  try {
    const deleted = await invoke(request(`/_admin/image?key=${encodeURIComponent(PRODUCT_KEY)}`, { method: "DELETE", token: "sandbox-admin-token" }), env);
    assert.equal(deleted.status, 200);
    const putsBeforeRetry = bucket.putAttempts;
    const sameContent = await invoke(request(`/${PRODUCT_KEY}`, { method: "PUT", token: "sandbox-admin-token", origin: PREVIEW_ORIGIN, headers: { "Content-Type": "image/webp" }, body: bytes }), env);
    assert.equal(sameContent.status, 201);
    assert.equal((await responseJson(sameContent)).sha256, digest);
    assert.equal(bucket.putAttempts, putsBeforeRetry + 1);
    assert.equal(bucket.objects.has(PRODUCT_KEY), true);

    const deletedAgain = await invoke(request(`/_admin/image?key=${encodeURIComponent(PRODUCT_KEY)}`, { method: "DELETE", token: "sandbox-admin-token" }), env);
    assert.equal(deletedAgain.status, 200);
    const putsBeforeDifferent = bucket.putAttempts;
    const differentContent = await invoke(request(`/${PRODUCT_KEY}`, { method: "PUT", token: "sandbox-admin-token", origin: PREVIEW_ORIGIN, headers: { "Content-Type": "image/webp" }, body: validWebp(0x32) }), env);
    assert.equal(differentContent.status, 409);
    assert.equal((await responseJson(differentContent)).error, "IMAGE_KEY_TOMBSTONED");
    assert.equal(bucket.putAttempts, putsBeforeDifferent);
    assert.equal(bucket.objects.has(PRODUCT_KEY), false);
  } finally { supabase.restore(); }
});

test("R2 deletion finalization failure is not reported as success and keeps the claim locked", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  await bucket.put(PRODUCT_KEY, validWebp(), { customMetadata: {} });
  const procedure = "sirevya_finish_r2_product_image_deletion";
  const supabase = mockSupabase({ rpcFailures: new Map([[procedure, "http500"]]) });
  try {
    const response = await invoke(request(`/_admin/image?key=${encodeURIComponent(PRODUCT_KEY)}`, { method: "DELETE", token: "sandbox-admin-token" }), env);
    assert.equal(response.status, 503);
    assert.equal((await responseJson(response)).error, "IMAGE_DELETE_FINALIZATION_FAILED");
    assert.equal(bucket.objects.has(PRODUCT_KEY), false);
    assert.equal(supabase.state.get(PRODUCT_KEY)?.state, "deleting");
  } finally { supabase.restore(); }
});

test("failed R2 DELETE plus failed claim recovery remains locked and never reports success", async () => {
  const bucket = new MemoryBucket();
  const { env } = envWith(bucket);
  await bucket.put(PRODUCT_KEY, validWebp(), { customMetadata: {} });
  const procedure = "sirevya_finish_r2_product_image_deletion";
  const supabase = mockSupabase({ rpcFailures: new Map([[procedure, "http500"]]) });
  bucket.failDelete = true;
  try {
    const response = await invoke(request(`/_admin/image?key=${encodeURIComponent(PRODUCT_KEY)}`, { method: "DELETE", token: "sandbox-admin-token" }), env);
    assert.equal(response.status, 503);
    assert.equal((await responseJson(response)).error, "IMAGE_DELETE_FINALIZATION_FAILED");
    assert.equal(bucket.objects.has(PRODUCT_KEY), true);
    assert.equal(supabase.state.get(PRODUCT_KEY)?.state, "deleting");
  } finally { supabase.restore(); }
});

test("validates the public Sandbox storefront Worker host without requiring private HTML files", async () => {
  const publicStore = await readFile(resolve(SOURCE_ROOT, "sandbox/index.html"), "utf8");
  const workerUrl = "https://sirevya-images-sandbox.variedadesjm99.workers.dev";
  assert.ok(publicStore.includes(workerUrl), "public Sandbox storefront must use the Sandbox image Worker");
  const productionWorkerHost = "sirevya-images.variedadesjm99.workers.dev";
  assert.ok(!publicStore.includes(productionWorkerHost), "public Sandbox storefront must not use the Production image Worker");
});
