const SANDBOX_PROJECT_REF = "xfrxvpzmderenmudegqt";
const SANDBOX_SUPABASE_ORIGIN = `https://${SANDBOX_PROJECT_REF}.supabase.co`;
const SANDBOX_BUCKET_NAME = "sirevya-sandbox-images";
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const IMMUTABLE_CACHE = "public, max-age=31536000, immutable";
const LEGACY_ADMIN_PREVIEW_ORIGIN = "https://sandbox-preview.sirevya-sandbox-preview.pages.dev";
const PRODUCT_SECTIONS = new Set(["gallery", "variants", "size-guide"]);
const READ_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/x-icon",
  "image/vnd.microsoft.icon",
]);
const BRAND_UPLOAD_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/x-icon",
  "image/vnd.microsoft.icon",
]);

function json(body, status = 200, headers = {}) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Content-Type", "application/json; charset=utf-8");
  responseHeaders.set("Cache-Control", "no-store");
  responseHeaders.set("X-Content-Type-Options", "nosniff");
  return new Response(JSON.stringify(body), { status, headers: responseHeaders });
}

function configuredManusAdminPreviewOrigin(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" ||
        !/^\d+-[a-z0-9-]+\.us5\.manus\.computer$/i.test(parsed.hostname) ||
        parsed.origin !== raw ||
        parsed.pathname !== "/" ||
        parsed.search ||
        parsed.hash ||
        parsed.username ||
        parsed.password) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function isAllowedAdminOrigin(origin, env = null) {
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol === "https:" &&
        (parsed.origin === LEGACY_ADMIN_PREVIEW_ORIGIN ||
         parsed.origin === configuredManusAdminPreviewOrigin(env?.ADMIN_PREVIEW_ORIGIN))) return true;
    return parsed.protocol === "http:" &&
      ["localhost", "127.0.0.1"].includes(parsed.hostname) &&
      ["4173", "5173", "8080", "4180"].includes(parsed.port);
  } catch {
    return false;
  }
}

function corsHeaders(request, publicRead = false, env = null) {
  const headers = new Headers({
    "Access-Control-Allow-Methods": "GET, HEAD, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, Content-Length",
    "Access-Control-Max-Age": "600",
    "X-Content-Type-Options": "nosniff",
  });
  const origin = request.headers.get("Origin");
  if (origin && isAllowedAdminOrigin(origin, env)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Vary", "Origin");
  }
  return headers;
}

function configuredForSandbox(env) {
  if (env?.DEPLOYMENT_ENV !== "sandbox" ||
      env?.SUPABASE_PROJECT_REF !== SANDBOX_PROJECT_REF ||
      typeof env?.SUPABASE_URL !== "string" ||
      typeof env?.SUPABASE_ANON_KEY !== "string" ||
      !env.SUPABASE_ANON_KEY.trim() ||
      !env?.IMAGES || typeof env.IMAGES.put !== "function") return false;
  try {
    const url = new URL(env.SUPABASE_URL);
    return url.protocol === "https:" &&
      url.hostname === `${SANDBOX_PROJECT_REF}.supabase.co` &&
      url.pathname === "/" && !url.search && !url.hash;
  } catch {
    return false;
  }
}

function decodePathKey(pathname) {
  if (!pathname.startsWith("/") || pathname.length > 1200 || /%(?:2f|5c)/i.test(pathname)) return null;
  const rawParts = pathname.slice(1).split("/");
  if (!rawParts.length || rawParts.some(part => !part)) return null;
  let parts;
  try {
    parts = rawParts.map(part => decodeURIComponent(part));
  } catch {
    return null;
  }
  if (parts.some(part => part === "." || part === ".." || /[\\\u0000-\u001f\u007f]/.test(part))) return null;
  const key = parts.join("/");
  return key.length <= 1024 ? key : null;
}

function isSafeOwnerId(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(value) && value !== "." && value !== "..";
}

function classifyKey(key) {
  const parts = key.split("/");
  if (parts[0] === "products" && parts.length === 4 &&
      isSafeOwnerId(parts[1]) && PRODUCT_SECTIONS.has(parts[2]) &&
      /^[A-Za-z0-9_-]{1,120}\.(?:webp|jpe?g|png|gif|avif)$/i.test(parts[3])) {
    return { type: "product", ownerId: parts[1], section: parts[2], extension: parts[3].split(".").pop().toLowerCase() };
  }
  if (parts[0] === "branding" && parts.length === 2 &&
      /^[A-Za-z0-9_-]{1,80}\.(?:webp|jpe?g|png|gif|avif|ico)$/i.test(parts[1])) {
    return { type: "legacy-branding", ownerId: "", extension: parts[1].split(".").pop().toLowerCase() };
  }
  if (parts[0] === "branding" && parts.length === 3 && isSafeOwnerId(parts[1]) &&
      /^[A-Za-z0-9_-]{1,120}\.(?:webp|jpe?g|png|gif|avif|ico)$/i.test(parts[2])) {
    return { type: "branding", ownerId: parts[1], extension: parts[2].split(".").pop().toLowerCase() };
  }
  return null;
}

function contentTypeFromExtension(extension) {
  return ({
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    gif: "image/gif",
    avif: "image/avif",
    ico: "image/x-icon",
  })[extension] || "application/octet-stream";
}

function hasImageSignature(bytes, mime) {
  if (mime === "image/webp") return bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" && String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP";
  if (mime === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === "image/png") return bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((x, i) => bytes[i] === x);
  if (mime === "image/gif") return bytes.length >= 6 && ["GIF87a", "GIF89a"].includes(String.fromCharCode(...bytes.subarray(0, 6)));
  if (mime === "image/avif") return bytes.length >= 12 && String.fromCharCode(...bytes.subarray(4, 8)) === "ftyp" && ["avif", "avis", "mif1"].includes(String.fromCharCode(...bytes.subarray(8, 12)));
  if (mime === "image/x-icon" || mime === "image/vnd.microsoft.icon") return bytes.length >= 4 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0;
  return false;
}

async function readLimitedBody(request) {
  const contentLength = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_UPLOAD_BYTES) return { tooLarge: true };
  if (!request.body) return { bytes: new Uint8Array() };
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_UPLOAD_BYTES) {
      try { await reader.cancel(); } catch {}
      return { tooLarge: true };
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes };
}

function toHex(bytes) {
  return [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
}

async function sha256(bytes) {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
}

async function authorizeSandboxAdmin(request, env) {
  if (!configuredForSandbox(env)) return { status: 503, message: "IMAGE_WORKER_SANDBOX_CONFIGURATION_INVALID" };
  const match = /^Bearer\s+([^\s]+)$/i.exec(request.headers.get("Authorization") || "");
  if (!match || match[1].length > 8192) return { status: 401, message: "SANDBOX_AUTH_REQUIRED" };
  const headers = { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${match[1]}` };
  try {
    const userResponse = await fetch(`${SANDBOX_SUPABASE_ORIGIN}/auth/v1/user`, {
      headers,
      signal: AbortSignal.timeout(8_000),
    });
    if (!userResponse.ok) return { status: 401, message: "SANDBOX_SESSION_INVALID" };
    const user = await userResponse.json();
    if (!user?.id) return { status: 401, message: "SANDBOX_SESSION_INVALID" };
    const adminResponse = await fetch(`${SANDBOX_SUPABASE_ORIGIN}/rest/v1/rpc/is_store_admin`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(8_000),
    });
    if (!adminResponse.ok) return { status: 403, message: "SANDBOX_ADMIN_REQUIRED" };
    if (await adminResponse.json() !== true) return { status: 403, message: "SANDBOX_ADMIN_REQUIRED" };
    return { userId: String(user.id), accessToken: match[1] };
  } catch {
    return { status: 503, message: "SANDBOX_AUTH_UNAVAILABLE" };
  }
}

async function callSandboxImageRpc(env, auth, procedure, args) {
  if (!configuredForSandbox(env) || !auth?.accessToken) {
    return { ok: false, status: 503, error: "IMAGE_WORKER_SANDBOX_CONFIGURATION_INVALID" };
  }
  let response;
  try {
    response = await fetch(`${SANDBOX_SUPABASE_ORIGIN}/rest/v1/rpc/${procedure}`, {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_ANON_KEY,
        Authorization: `Bearer ${auth.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    return { ok: false, status: 503, error: "IMAGE_REFERENCE_CHECK_UNAVAILABLE" };
  }
  if (!response.ok) {
    return {
      ok: false,
      status: response.status === 401 ? 401 : response.status === 403 ? 403 : 503,
      error: response.status === 401 ? "SANDBOX_SESSION_INVALID" : response.status === 403 ? "SANDBOX_ADMIN_REQUIRED" : "IMAGE_REFERENCE_CHECK_FAILED",
    };
  }
  let data;
  try { data = await response.json(); } catch {
    return { ok: false, status: 503, error: "IMAGE_REFERENCE_CHECK_INCOMPLETE" };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, status: 503, error: "IMAGE_REFERENCE_CHECK_INCOMPLETE" };
  }
  return { ok: true, data };
}

async function finishProductImageUpload(env, auth, key, operationToken, available, observedSha256 = null) {
  const result = await callSandboxImageRpc(env, auth, "sirevya_finish_r2_product_image_upload", {
    p_object_key: key,
    p_operation_token: operationToken,
    p_available: available,
    p_observed_sha256: observedSha256,
  });
  return result.ok && result.data.verification_complete === true && result.data.completed === true;
}

async function finishProductImageDeletion(env, auth, key, operationToken, deleted) {
  const result = await callSandboxImageRpc(env, auth, "sirevya_finish_r2_product_image_deletion", {
    p_object_key: key,
    p_operation_token: operationToken,
    p_deleted: deleted,
  });
  return result.ok && result.data.verification_complete === true && result.data.completed === true;
}

function methodResponse(request, message = "METHOD_NOT_ALLOWED", env = null) {
  return json({ ok: false, error: message }, 405, corsHeaders(request, false, env));
}

async function readObject(request, env, key, method) {
  const info = classifyKey(key);
  if (!info || !READ_MIMES.has(contentTypeFromExtension(info.extension))) {
    return json({ ok: false, error: "IMAGE_NOT_FOUND" }, 404, corsHeaders(request, true, env));
  }
  let object;
  try {
    object = method === "HEAD" ? await env.IMAGES.head(key) : await env.IMAGES.get(key);
  } catch {
    return json({ ok: false, error: "IMAGE_READ_FAILED" }, 503, corsHeaders(request, true, env));
  }
  if (!object) return json({ ok: false, error: "IMAGE_NOT_FOUND" }, 404, corsHeaders(request, true, env));
  const headers = corsHeaders(request, true, env);
  try { object.writeHttpMetadata(headers); } catch {}
  if (!headers.has("Content-Type")) headers.set("Content-Type", contentTypeFromExtension(info.extension));
  if (!headers.has("Cache-Control")) headers.set("Cache-Control", IMMUTABLE_CACHE);
  if (object.httpEtag || object.etag) headers.set("ETag", object.httpEtag || `"${object.etag}"`);
  if (Number.isFinite(object.size)) headers.set("Content-Length", String(object.size));
  if (object.uploaded instanceof Date) headers.set("Last-Modified", object.uploaded.toUTCString());
  return new Response(method === "HEAD" ? null : object.body, { status: 200, headers });
}

async function uploadObject(request, env, key, classification) {
  const auth = await authorizeSandboxAdmin(request, env);
  if (auth.status) return json({ ok: false, error: auth.message }, auth.status, corsHeaders(request, false, env));
  const mime = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
  if (classification.type === "product") {
    if (classification.extension !== "webp" || mime !== "image/webp") {
      return json({ ok: false, error: "PRODUCT_IMAGES_MUST_BE_WEBP" }, 415, corsHeaders(request, false, env));
    }
  } else if (classification.type === "branding") {
    if (!BRAND_UPLOAD_MIMES.has(mime) || contentTypeFromExtension(classification.extension) !== mime && !(classification.extension === "ico" && mime === "image/vnd.microsoft.icon")) {
      return json({ ok: false, error: "UNSUPPORTED_IMAGE_FORMAT" }, 415, corsHeaders(request, false, env));
    }
  } else {
    return json({ ok: false, error: "LEGACY_BRANDING_PATH_READ_ONLY" }, 409, corsHeaders(request, false, env));
  }
  const body = await readLimitedBody(request);
  if (body.tooLarge) return json({ ok: false, error: "IMAGE_TOO_LARGE", maxBytes: MAX_UPLOAD_BYTES }, 413, corsHeaders(request, false, env));
  if (!body.bytes.length) return json({ ok: false, error: "EMPTY_IMAGE" }, 400, corsHeaders(request, false, env));
  if (!hasImageSignature(body.bytes, mime)) return json({ ok: false, error: "IMAGE_SIGNATURE_MISMATCH" }, 415, corsHeaders(request, false, env));
  const digest = await sha256(body.bytes);
  let operationToken = null;
  if (classification.type === "product") {
    operationToken = crypto.randomUUID();
    const claim = await callSandboxImageRpc(env, auth, "sirevya_begin_r2_product_image_upload", {
      p_object_key: key,
      p_operation_token: operationToken,
      p_sha256: digest,
    });
    if (!claim.ok) return json({ ok: false, error: claim.error }, claim.status, corsHeaders(request, false, env));
    if (claim.data.verification_complete !== true || typeof claim.data.claimed !== "boolean") {
      return json({ ok: false, error: "IMAGE_UPLOAD_STATE_INCOMPLETE" }, 503, corsHeaders(request, false, env));
    }
    if (!claim.data.claimed) {
      const error = claim.data.reason === "tombstoned" ? "IMAGE_KEY_TOMBSTONED" : "IMAGE_OPERATION_IN_PROGRESS";
      return json({ ok: false, error }, 409, corsHeaders(request, false, env));
    }
  }
  const options = {
    onlyIf: new Headers({ "If-None-Match": "*" }),
    httpMetadata: { contentType: mime, cacheControl: IMMUTABLE_CACHE },
    customMetadata: {
      sha256: digest,
      sandboxProjectRef: SANDBOX_PROJECT_REF,
      uploadedBy: auth.userId,
    },
  };
  try {
    const stored = await env.IMAGES.put(key, body.bytes, options);
    if (stored) {
      if (classification.type === "product" &&
          !await finishProductImageUpload(env, auth, key, operationToken, true, digest)) {
        return json({ ok: false, error: "IMAGE_UPLOAD_STATE_FINALIZATION_FAILED" }, 503, corsHeaders(request, false, env));
      }
      return json({ ok: true, key, sha256: digest, contentType: mime, byteLength: body.bytes.length, alreadyExisted: false }, 201, corsHeaders(request, false, env));
    }
    const existing = await env.IMAGES.head(key);
    if (classification.type === "product" &&
        !await finishProductImageUpload(env, auth, key, operationToken, Boolean(existing), existing?.customMetadata?.sha256 || null)) {
      return json({ ok: false, error: "IMAGE_UPLOAD_STATE_FINALIZATION_FAILED" }, 503, corsHeaders(request, false, env));
    }
    if (existing?.customMetadata?.sha256 === digest && existing?.customMetadata?.sandboxProjectRef === SANDBOX_PROJECT_REF) {
      return json({ ok: true, key, sha256: digest, contentType: mime, byteLength: body.bytes.length, alreadyExisted: true }, 200, corsHeaders(request, false, env));
    }
    if (existing) return json({ ok: false, error: "IMAGE_KEY_ALREADY_EXISTS_WITH_DIFFERENT_CONTENT" }, 409, corsHeaders(request, false, env));
    return json({ ok: false, error: "IMAGE_WRITE_NOT_CONFIRMED" }, 503, corsHeaders(request, false, env));
  } catch {
    if (classification.type === "product") {
      let existing;
      try { existing = await env.IMAGES.head(key); } catch {
        // Keep the upload state locked when R2 cannot tell us whether the write completed.
        return json({ ok: false, error: "IMAGE_WRITE_OUTCOME_UNKNOWN" }, 503, corsHeaders(request, false, env));
      }
      const sameSandboxObject = existing?.customMetadata?.sha256 === digest &&
        existing?.customMetadata?.sandboxProjectRef === SANDBOX_PROJECT_REF;
      if (!await finishProductImageUpload(env, auth, key, operationToken, Boolean(existing), existing?.customMetadata?.sha256 || null)) {
        return json({ ok: false, error: "IMAGE_UPLOAD_STATE_FINALIZATION_FAILED" }, 503, corsHeaders(request, false, env));
      }
      if (sameSandboxObject) {
        return json({ ok: true, key, sha256: digest, contentType: mime, byteLength: body.bytes.length, alreadyExisted: true }, 200, corsHeaders(request, false, env));
      }
      if (existing) return json({ ok: false, error: "IMAGE_KEY_ALREADY_EXISTS_WITH_DIFFERENT_CONTENT" }, 409, corsHeaders(request, false, env));
    }
    return json({ ok: false, error: "IMAGE_WRITE_FAILED" }, 503, corsHeaders(request, false, env));
  }
}

async function claimAndDeleteProductImage(request, env, auth, key) {
  const operationToken = crypto.randomUUID();
  const claim = await callSandboxImageRpc(env, auth, "sirevya_claim_r2_product_image_deletion", {
    p_object_key: key,
    p_operation_token: operationToken,
  });
  if (!claim.ok) return { ok: false, kind: "check_failed", error: claim.error };
  if (claim.data.verification_complete !== true || typeof claim.data.claimed !== "boolean") {
    return { ok: false, kind: "incomplete", error: "IMAGE_REFERENCE_CHECK_INCOMPLETE" };
  }
  if (!claim.data.claimed) {
    if (claim.data.reason === "already_deleted") return { ok: true, kind: "already_deleted" };
    if (claim.data.reason === "referenced") return { ok: false, kind: "referenced", error: "IMAGE_IN_USE" };
    return { ok: false, kind: "busy", error: "IMAGE_OPERATION_IN_PROGRESS" };
  }

  let exists = false;
  try {
    const object = await env.IMAGES.head(key);
    exists = Boolean(object);
    if (object) await env.IMAGES.delete(key);
  } catch {
    if (!await finishProductImageDeletion(env, auth, key, operationToken, false)) {
      return { ok: false, kind: "finish_failed", error: "IMAGE_DELETE_FINALIZATION_FAILED" };
    }
    return { ok: false, kind: "r2_failed", error: "IMAGE_DELETE_FAILED" };
  }

  if (!await finishProductImageDeletion(env, auth, key, operationToken, true)) {
    // The persistent claim remains fail-closed; a later retry can repeat R2's idempotent DELETE.
    return { ok: false, kind: "finish_failed", error: "IMAGE_DELETE_FINALIZATION_FAILED" };
  }
  return { ok: true, kind: exists ? "deleted" : "already_missing" };
}

async function deleteSingleImage(request, env, key) {
  const auth = await authorizeSandboxAdmin(request, env);
  if (auth.status) return json({ ok: false, error: auth.message }, auth.status, corsHeaders(request, false, env));
  const classification = classifyKey(key);
  if (!classification || classification.type !== "product") return json({ ok: false, error: "PRODUCT_IMAGE_KEY_REQUIRED" }, 400, corsHeaders(request, false, env));
  const outcome = await claimAndDeleteProductImage(request, env, auth, key);
  if (outcome.ok) return json({ ok: true, deleted: outcome.kind === "deleted" ? 1 : 0, alreadyDeleted: outcome.kind !== "deleted" }, 200, corsHeaders(request, false, env));
  if (outcome.kind === "referenced") return json({ ok: false, error: outcome.error }, 409, corsHeaders(request, false, env));
  if (outcome.kind === "busy") return json({ ok: false, error: outcome.error }, 409, corsHeaders(request, false, env));
  return json({ ok: false, error: outcome.error }, 503, corsHeaders(request, false, env));
}

async function deleteProductImages(request, env, productId) {
  const auth = await authorizeSandboxAdmin(request, env);
  if (auth.status) return json({ ok: false, error: auth.message }, auth.status, corsHeaders(request, false, env));
  if (!isSafeOwnerId(productId)) return json({ ok: false, error: "INVALID_PRODUCT_ID" }, 400, corsHeaders(request, false, env));
  const prefix = `products/${productId}/`;
  let cursor;
  let deleted = 0;
  let preserved = 0;
  const pending = [];
  try {
    do {
      const page = await env.IMAGES.list({ prefix, cursor, limit: 1000 });
      const keys = (page.objects || []).map(object => object.key).filter(key => classifyKey(key)?.type === "product");
      for (const key of keys) {
        const outcome = await claimAndDeleteProductImage(request, env, auth, key);
        if (outcome.ok) {
          if (outcome.kind === "deleted") deleted += 1;
        } else if (outcome.kind === "referenced") {
          preserved += 1;
        } else {
          pending.push({ key, error: outcome.error });
        }
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return json({ ok: pending.length === 0, deleted, preserved, pending }, pending.length ? 503 : 200, corsHeaders(request, false, env));
  } catch {
    return json({ ok: false, error: "PRODUCT_IMAGE_CLEANUP_FAILED", deleted, preserved, pending }, 503, corsHeaders(request, false, env));
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const publicHeaders = corsHeaders(request, true, env);
    if (request.method === "OPTIONS") {
      if (!isAllowedAdminOrigin(request.headers.get("Origin"), env)) return json({ ok: false, error: "ORIGIN_NOT_ALLOWED" }, 403, corsHeaders(request, false, env));
      return new Response(null, { status: 204, headers: corsHeaders(request, false, env) });
    }
    if (url.pathname === "/health") {
      if (request.method !== "GET" && request.method !== "HEAD") return methodResponse(request, "METHOD_NOT_ALLOWED", env);
      if (!configuredForSandbox(env)) return json({ ok: false, error: "IMAGE_WORKER_SANDBOX_CONFIGURATION_INVALID" }, 503, publicHeaders);
      return json({ ok: true, environment: "sandbox", projectRef: SANDBOX_PROJECT_REF, bucket: SANDBOX_BUCKET_NAME, writePolicy: "sandbox-admin-only-create-only" }, 200, publicHeaders);
    }
    if (url.pathname === "/_admin/image") {
      if (request.method !== "DELETE") return methodResponse(request, "METHOD_NOT_ALLOWED", env);
      const key = url.searchParams.get("key") || "";
      const classification = decodePathKey(`/${key}`);
      if (!classification) return json({ ok: false, error: "INVALID_IMAGE_KEY" }, 400, corsHeaders(request, false, env));
      return deleteSingleImage(request, env, classification);
    }
    const productDelete = /^\/_admin\/products\/([^/]+)$/.exec(url.pathname);
    if (productDelete) {
      if (request.method !== "DELETE") return methodResponse(request, "METHOD_NOT_ALLOWED", env);
      let productId;
      try { productId = decodeURIComponent(productDelete[1]); } catch { return json({ ok: false, error: "INVALID_PRODUCT_ID" }, 400, corsHeaders(request, false, env)); }
      return deleteProductImages(request, env, productId);
    }
    if (request.method !== "GET" && request.method !== "HEAD" && request.method !== "PUT") return methodResponse(request, "METHOD_NOT_ALLOWED", env);
    const key = decodePathKey(url.pathname);
    if (!key) return json({ ok: false, error: "INVALID_IMAGE_KEY" }, 400, request.method === "GET" || request.method === "HEAD" ? publicHeaders : corsHeaders(request, false, env));
    const classification = classifyKey(key);
    if (!classification) return json({ ok: false, error: "INVALID_IMAGE_KEY" }, 400, request.method === "GET" || request.method === "HEAD" ? publicHeaders : corsHeaders(request, false, env));
    if (request.method === "GET" || request.method === "HEAD") return readObject(request, env, key, request.method);
    return uploadObject(request, env, key, classification);
  },
};
