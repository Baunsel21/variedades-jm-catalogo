import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
function extract(name) {
  const marker = `function ${name}(`;
  const start = html.indexOf(marker);
  assert.notEqual(start, -1, `Missing ${name}`);
  const open = html.indexOf('{', html.indexOf(')', start));
  let depth = 0, quote = '', escaped = false;
  for (let i=open;i<html.length;i++) {
    const ch=html[i];
    if (quote) { if(escaped)escaped=false; else if(ch==='\\\\')escaped=true; else if(ch===quote)quote=''; continue; }
    if(ch==="'"||ch=='"'||ch==='`'){quote=ch;continue;}
    if(ch==='{')depth++;
    else if(ch==='}'&&--depth===0)return html.slice(start,i+1);
  }
  assert.fail(`Unclosed ${name}`);
}
const defer = extract('deferWompiRecoveryUntilCheckout');
assert.match(defer,/status:'verification_required'/);
assert.match(defer,/safeToRetry:false/);
assert.match(defer,/resetWompiButton\(\)/);
assert.doesNotMatch(defer,/ensureWompiRecoveryGate|document\.createElement|classList\.add\('open'/);
const pageshowStart=html.indexOf("window.addEventListener('pageshow',event=>{");
const pageshowEnd=html.indexOf("\\n});",pageshowStart);
const pageshow=html.slice(pageshowStart,pageshowEnd);
assert.match(pageshow,/deferWompiRecoveryUntilCheckout\(\)/);
assert.doesNotMatch(pageshow,/prepareWompiRecoveryGate\(\)/);
assert.match(html,/if\(wompiRecoveryBlocksPayment\(\)\)\{prepareWompiRecoveryGate\(\);/);
assert.match(html,/function payWithWompi\(confirmedSnapshot\)[\\s\\S]*?if\(wompiRecoveryBlocksPayment\(\)\)/);
console.log('PASS wompi_return_nonblocking_ui_regression');
