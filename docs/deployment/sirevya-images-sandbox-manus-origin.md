# Sandbox image Worker — exact Manus admin preview origin

## Purpose

The Sirevya Sandbox image Worker already allowed the legacy Pages preview and a small set of local development ports. A private admin preview hosted by Manus needs its own exact HTTPS origin for browser CORS.

The Worker now accepts an optional plain-text binding named ADMIN_PREVIEW_ORIGIN. Its value must be exactly one origin matching:

https://<port>-<preview-name>.us5.manus.computer

The validation rejects wildcard values, non-Manus hosts, paths, query strings, fragments, credentials and explicit ports. The legacy Pages preview and existing localhost ports remain supported.

## Configuration after Manus creates the preview

On the Cloudflare Worker named sirevya-images-sandbox only, set the non-secret variable ADMIN_PREVIEW_ORIGIN to the exact origin supplied by Manus. Use the same value supplied to the private admin builder as SIREVYA_PRIVATE_ADMIN_ORIGIN.

Do not set it before the origin is known. Do not use wildcard CORS. Do not apply this value to the Production image Worker.

## Security

CORS only controls browser access to responses. It is not authorization. The Worker continues to require a valid Sandbox Supabase bearer token and a positive is_store_admin() check for writes and deletes. The Worker also continues to verify its Sandbox deployment and bucket bindings.

Supabase Auth redirect URLs are a separate setting. Any required redirect entry must be added only to the Sandbox Auth configuration and must use the same exact HTTPS origin.

## Verification

The regression suite covers:
- Exact configured Manus origin preflight acceptance.
- Rejection when the binding is absent.
- Rejection of sibling Manus hosts, suffix attacks, and invalid wildcard bindings.
- Exact Access-Control-Allow-Origin on a mocked authenticated WebP upload.
- Preservation of the legacy Pages preview and localhost ports.

This PR changes source and tests only. It does not modify Cloudflare remotely, set the variable, deploy the Worker, upload to R2, or touch Production. The real origin must be configured after Manus provides it.
