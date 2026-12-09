import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');
const sandboxCss = fs.readFileSync(new URL('../sandbox/storefront-experience.css', import.meta.url), 'utf8');
assert.match(sandboxCss, /\.top\s*\{\s*z-index\s*:\s*100!important\s*\}/,
  'Sandbox keeps the shared sticky header below the product detail, cart and gallery overlays');
const handlers = [];
const open = new Set(['galleryModal', 'productDetailModal']);
const elements = Object.fromEntries(['galleryModal', 'productDetailModal', 'cartBar', 'checkoutModal', 'mobileMenu', 'privacyModal', 'orderSuccess'].map(id => [id, { classList: { contains: name => name === 'open' && open.has(id) } }]));
let moves = 0;
let detailClosed = 0;
let otherClosed = 0;
const document = { addEventListener: (type, handler) => { assert.equal(type, 'keydown'); handlers.push(handler); } };
const context = vm.createContext({
  document, $: id => elements[id], galleryImages: ['one', 'two', 'three'],
  galleryMove: direction => { moves += direction; },
  closeGallery: () => open.delete('galleryModal'),
  closeProductDetail: () => { detailClosed += 1; open.delete('productDetailModal'); },
  hideCart: () => { otherClosed += 1; }, closePrivacy: () => { otherClosed += 1; }, closeCheckout: () => { otherClosed += 1; }
});
for (const name of ['handleGalleryKeydown', 'handleProductDetailKeydown']) {
  const start = source.indexOf(`function ${name}(`);
  const end = source.indexOf('\n}', start);
  assert.ok(start >= 0 && end > start, `Extract the real ${name}`);
  vm.runInContext(source.slice(start, end + 2), context);
  handlers.push(context[name]);
}
const legacy = source.match(/document\.addEventListener\('keydown',e=>\{[\s\S]*?\n\}\);/);
assert.ok(legacy, 'Keep the real remaining overlay keydown handler registered');
vm.runInContext(legacy[0], context);
function dispatch(key) {
  const event = { key, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
  handlers.forEach(handler => handler(event));
  return event;
}
assert.equal(dispatch('ArrowRight').defaultPrevented, true);
assert.equal(moves, 1, 'One ArrowRight advances exactly one photo across every handler');
dispatch('ArrowLeft');
assert.equal(moves, 0, 'One ArrowLeft moves back exactly one photo');
dispatch('Escape');
assert.equal(open.has('galleryModal'), false);
assert.equal(open.has('productDetailModal'), true, 'Escape closes zoom only, keeping the underlying product');
assert.equal(detailClosed, 0);
assert.equal(otherClosed, 0);
dispatch('Escape');
assert.equal(detailClosed, 1, 'A second distinct Escape can close product detail');
console.log('PASS: real Sandbox gallery/detail/global keydown handlers consume each key once and close only the top overlay.');
