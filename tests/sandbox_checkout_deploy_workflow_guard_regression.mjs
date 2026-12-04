import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const deploy = readFileSync(new URL('../.github/workflows/deploy-wompi-create-checkout-sandbox.yml', import.meta.url), 'utf8');
const ci = readFileSync(new URL('../.github/workflows/sandbox-regressions.yml', import.meta.url), 'utf8');
const commercialCi = readFileSync(new URL('../.github/workflows/sandbox-commercial-regressions.yml', import.meta.url), 'utf8');
const reconcilerDeploy = readFileSync(new URL('../.github/workflows/deploy-wompi-expiry-reconciler-sandbox.yml', import.meta.url), 'utf8');
const branch = 'sandbox/wompi-exceptional-approved-recovery-20261129';
const taskBranch = 'fix/sandbox-wompi-reference-read-20261202';

assert.match(deploy, /workflow_dispatch:/, 'El despliegue de checkout debe ser siempre manual');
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
assert.equal((deploy.match(/supabase functions deploy/g) ?? []).length, 1, 'El workflow de checkout solo puede desplegar una función');
assert.equal((ci.match(/'\.github\/workflows\/deploy-wompi-create-checkout-sandbox\.yml'/g) ?? []).length, 2, 'El workflow de checkout debe activar CI para PR y push');
assert.equal((ci.match(/'tests\/sandbox_checkout_deploy_workflow_guard_regression\.mjs'/g) ?? []).length, 2, 'La prueba debe activar CI en pull_request y push');
assert.match(ci, /name: Sandbox checkout deployment workflow scope\n\s+run: node tests\/sandbox_checkout_deploy_workflow_guard_regression\.mjs/);
assert.match(deploy, /test -s "\$function_dir\/expired-session-recovery\.mjs"/);
assert.match(deploy, /expired-session-recovery\.mjs index\.ts/);

assert.match(reconcilerDeploy, /workflow_dispatch:/, 'El reconciliador solo se ejecuta por despacho manual');
assert.match(reconcilerDeploy, /if: github\.ref == 'refs\/heads\/main'/, 'El job no admite la rama de integración');
assert.match(reconcilerDeploy, /test "\$GITHUB_REF" = "refs\/heads\/main"/);
assert.match(reconcilerDeploy, /test "\$\(git rev-parse HEAD\)" = "\$GITHUB_SHA"/);
assert.match(reconcilerDeploy, /SUPABASE_PROJECT_REF: xfrxvpzmderenmudegqt/);
assert.match(reconcilerDeploy, /test "\$SUPABASE_PROJECT_REF" = "xfrxvpzmderenmudegqt"/);
assert.match(reconcilerDeploy, /test "\$SUPABASE_PROJECT_REF" != "hnlbbtnfmbnbkcgegufa"/);
assert.match(reconcilerDeploy, /FUNCTION_SLUG: wompi-expiry-reconciler/);
assert.match(reconcilerDeploy, /source_dir="sandbox\/functions\/\$FUNCTION_SLUG"/);
assert.match(reconcilerDeploy, /for f in index\.ts reconciliation-candidates\.mjs; do/);
assert.match(reconcilerDeploy, /git show "\$GITHUB_SHA:\$source_dir\/\$f" > "\$stage_dir\/supabase\/functions\/\$FUNCTION_SLUG\/\$f"/);
assert.match(reconcilerDeploy, /cmp --silent "\$source_dir\/\$f" "\$stage_dir\/supabase\/functions\/\$FUNCTION_SLUG\/\$f"/);
assert.match(reconcilerDeploy, /\[functions\.\$FUNCTION_SLUG\]\s+verify_jwt = false/);
assert.match(reconcilerDeploy, /\(cd "\$stage_dir" && supabase functions deploy "\$FUNCTION_SLUG"[\s\S]*?--project-ref "\$SUPABASE_PROJECT_REF" --no-verify-jwt --use-api\)/);
assert.match(reconcilerDeploy, /\(cd "\$download_dir" && supabase functions download "\$FUNCTION_SLUG"[\s\S]*?--project-ref "\$SUPABASE_PROJECT_REF" --use-api\)/);
assert.match(reconcilerDeploy, /cmp --silent "\$stage_dir\/supabase\/functions\/\$FUNCTION_SLUG\/\$f" "\$download_dir\/supabase\/functions\/\$FUNCTION_SLUG\/\$f"/);
assert.equal((reconcilerDeploy.match(/supabase functions deploy/g) ?? []).length, 1, 'El workflow del reconciliador solo despliega un slug');
assert.doesNotMatch(reconcilerDeploy, /refs\/heads\/integrate\/sirevya-unified-closure-20261203/);
assert.match(reconcilerDeploy, /! grep -Fq 'https:\/\/production\.wompi\.co' "\$function_dir\/index\.ts"/,
  'El preflight debe rechazar código del reconciliador que apunte al endpoint Wompi de Producción.');
assert.match(ci, /'\.github\/workflows\/deploy-wompi-expiry-reconciler-sandbox\.yml'/);
assert.match(ci, /name: Sandbox checkout deployment workflow scope\n\s+run: node tests\/sandbox_checkout_deploy_workflow_guard_regression\.mjs/);
assert.match(commercialCi, /tests\/wompi_sandbox_checkout_quote_integration_regression\.mjs/);
assert.match(commercialCi, /run: node tests\/wompi_sandbox_checkout_quote_integration_regression\.mjs/);
assert.match(commercialCi, /run: node tests\/checkout_cedula_regression\.mjs/);

console.log('PASS sandbox_checkout_deploy_workflow_guard_regression: checkout and reconciler deploy scope; manual main-only Sandbox target; exact-SHA staging; function pin; byte-for-byte post-download verification; no Production target.');
