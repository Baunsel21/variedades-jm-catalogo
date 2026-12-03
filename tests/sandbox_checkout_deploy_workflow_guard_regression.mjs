import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const deploy = readFileSync(new URL('../.github/workflows/deploy-wompi-create-checkout-sandbox.yml', import.meta.url), 'utf8');
const ci = readFileSync(new URL('../.github/workflows/sandbox-regressions.yml', import.meta.url), 'utf8');
const branch = 'sandbox/wompi-exceptional-approved-recovery-20261129';
const taskBranch = 'fix/sandbox-wompi-reference-read-20261202';

assert.match(deploy, /workflow_dispatch:/, 'El despliegue debe ser siempre manual');
assert.match(deploy, new RegExp(`github\\.ref == 'refs/heads/main' \\|\\| github\\.ref == 'refs/heads/${branch}' \\|\\| github\\.ref == 'refs/heads/${taskBranch}'`), 'Solo refs exactos permitidos pueden habilitar el job');
assert.match(deploy, new RegExp(`refs/heads/main\\|refs/heads/${branch}\\|refs/heads/${taskBranch}`), 'El shell debe volver a validar la allowlist de refs');
assert.match(deploy, /SUPABASE_PROJECT_REF: xfrxvpzmderenmudegqt/);
assert.match(deploy, /FUNCTION_SLUG: wompi-create-checkout-sandbox/);
assert.match(deploy, /test "\$SUPABASE_PROJECT_REF" = "xfrxvpzmderenmudegqt"/);
assert.match(deploy, /test "\$FUNCTION_SLUG" = "wompi-create-checkout-sandbox"/);
assert.match(deploy, /\[functions\.\$\{FUNCTION_SLUG\}\]\s+verify_jwt = false/);
assert.match(deploy, /supabase functions deploy "\$FUNCTION_SLUG"[\s\S]*?--no-verify-jwt[\s\S]*?--use-api/);
assert.match(deploy, /printf '%s\\n' attempt-history\.mjs cedula\.mjs diagnostics\.mjs expired-session-recovery\.mjs index\.ts/);
assert.match(deploy, /test -s "\$function_dir\/diagnostics\.mjs"/);
assert.match(deploy, /for f in index\.ts cedula\.mjs attempt-history\.mjs diagnostics\.mjs expired-session-recovery\.mjs; do/);
assert.match(deploy, /sha256sum[^\n]*diagnostics\.mjs/);
assert.match(deploy, /cmp --silent "\$expected\/\$f" "\$actual\/\$f"/);
assert.equal((deploy.match(/supabase functions deploy/g) ?? []).length, 1, 'El workflow solo puede desplegar una función');
assert.equal((ci.match(/'\.github\/workflows\/deploy-wompi-create-checkout-sandbox\.yml'/g) ?? []).length, 2, 'El workflow debe activar CI para PR y push');
assert.equal((ci.match(/'tests\/sandbox_checkout_deploy_workflow_guard_regression\.mjs'/g) ?? []).length, 2, 'La prueba debe activar CI en pull_request y push');
assert.match(ci, /name: Sandbox checkout deployment workflow scope\n\s+run: node tests\/sandbox_checkout_deploy_workflow_guard_regression\.mjs/);
assert.match(deploy, /test -s "\$function_dir\/expired-session-recovery\.mjs"/);
assert.match(deploy, /expired-session-recovery\.mjs index\.ts/);
console.log('PASS sandbox_checkout_deploy_workflow_guard_regression: manual dispatch, exact ref allowlist, Sandbox project, single function, preserved JWT setting, and byte-compare verification.');
