import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createRetiredReserveOrderHandler } from "./core.mjs";

// This legacy public endpoint used the service role to create permanent
// inventory reservations. It is intentionally retired. Do not restore
// inventory mutation here; official WhatsApp Cloud API is not connected.
Deno.serve(createRetiredReserveOrderHandler());
