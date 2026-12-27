import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync('supabase/functions/sirevya-push-bootstrap-once/index.ts', 'utf8');
assert.match(source, /Deno\.serve\(\(\)\s*=>\s*new Response\(["']Not found["'],\s*\{\s*status:\s*404\s*\}\)\)/);
assert.doesNotMatch(source, /store_sirevya_push_secrets|vault\.create_secret|SUPABASE_SERVICE_ROLE_KEY|x-bootstrap-token/i);
console.log('PASS: the one-time Push bootstrap Edge Function remains a 404-only stub; no secret-writing path is present.');
