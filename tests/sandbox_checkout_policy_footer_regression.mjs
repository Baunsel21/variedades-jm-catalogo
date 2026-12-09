import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const html=fs.readFileSync(path.join(root,'sandbox/index.html'),'utf8');
const checkoutStart=html.indexOf('<div id="checkoutModal"');
const footerStart=html.indexOf('<footer class="footer"');
const footerEnd=html.indexOf('</footer>',footerStart);
assert.ok(checkoutStart>=0&&footerStart>=0&&footerEnd>footerStart,'checkout modal and footer markup are present');
const footer=html.slice(footerStart,footerEnd);

assert.ok(!html.includes('class="checkoutPrivacyNote"'),'checkout no longer shows a duplicate red privacy/policies paragraph');
assert.ok(!html.includes('Consulta la <a href="/sandbox/politica-privacidad.html"'),'checkout no longer repeats the policy-links sentence');
assert.ok(footer.includes('footerPolicyLinks'),'footer retains the policy/help navigation group');
assert.ok(footer.includes('onclick="openPrivacy(event)"'),'footer keeps the privacy policy action');
assert.ok(footer.includes('/sandbox/cambios-devoluciones.html'),'footer keeps the returns policy destination');
assert.ok(footer.includes('/sandbox/preguntas-frecuentes.html'),'footer keeps the FAQ destination');
assert.ok(footer.includes('Política de privacidad y datos personales'),'footer retains the privacy policy link label');
assert.ok(footer.includes('Cambios, devoluciones y reembolsos'),'footer retains the returns policy link');
assert.ok(footer.includes('Preguntas frecuentes'),'footer retains the FAQ link');

console.log('PASS sandbox_checkout_policy_footer_regression: no duplicated policy paragraph inside checkout; privacy, returns and FAQ destinations remain in the footer.');
