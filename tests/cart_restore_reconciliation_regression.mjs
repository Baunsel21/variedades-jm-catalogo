import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const sandboxHtml = readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');
const extract = name => {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return html.match(new RegExp(`function ${escaped}\\(\\)[\\s\\S]*?\\n\\}`))?.[0] ?? '';
};
const reconcile = extract('reconcileRestoredCartWithCatalog');
const renderNotice = extract('renderCartRestoreNotice');
const renderCart = extract('renderCart');
const addToCartSource = sandboxHtml.match(/^function addToCart\(p,event\)\{[\s\S]*?^\}/m)?.[0] ?? '';
const changeCartSource = sandboxHtml.match(/^function changeCart\(i,d\)\{[\s\S]*?^\}/m)?.[0] ?? '';
const sandboxRenderCart = sandboxHtml.match(/^function renderCart\(\)\{[\s\S]*?^\}/m)?.[0] ?? '';
assert.ok(reconcile, 'La rutina de reconciliación local está declarada.');
assert.ok(renderNotice, 'El aviso accesible del carrito restaurado está declarado.');
assert.ok(addToCartSource, 'El manejador Añadir al carrito Sandbox está declarado.');
assert.ok(changeCartSource, 'El manejador de cantidades del carrito Sandbox está declarado.');
assert.ok(sandboxRenderCart, 'El renderer del carrito Sandbox está declarado.');
assert.ok(renderCart.includes('renderCartRestoreNotice()'), 'El aviso se actualiza al renderizar el carrito.');
assert.doesNotMatch(reconcile, /\bsb\.rpc|\bfetch\s*\(|reserve_order_inventory|attach_inventory_reservation|release_inventory_reservation/, 'La reconciliación no llama backend ni muta reservas.');

function runScenario({ cart, products, activeReference = '' }) {
  const context = {
    __cart: structuredClone(cart),
    __products: structuredClone(products),
    writes: 0,
    getActiveReservationReference: () => activeReference,
    variantList: product => Array.isArray(product?.variants) ? product.variants : [],
    variantStock: (product, color, size) => {
      const variant = (product?.variants || []).find(row => row.color === color && row.size === size);
      return Number(variant?.stock) || 0;
    },
    saveWompiCart: () => { context.writes++; },
    $: () => null,
  };
  const result = vm.runInNewContext(`
    let cart=__cart;
    let productos=__products;
    let cartRecoveryNoticeMessage='';
    ${reconcile}
    const result=reconcileRestoredCartWithCatalog();
    JSON.stringify({result,cart,message:cartRecoveryNoticeMessage,writes});
  `, context);
  return JSON.parse(result);
}

function runCartChange(cart, index, delta) {
  const context = {
    __cart: structuredClone(cart), __index: index, __delta: delta,
    writes: 0, renders: 0, clearedReferences: 0, invalidatedQuotes: 0, toasts: [],
    clearPendingWompiReference() { context.clearedReferences += 1; },
    invalidateCheckoutCouponQuote() { context.invalidatedQuotes += 1; },
    saveWompiCart() { context.writes += 1; },
    renderCart() { context.renders += 1; },
    updateShipping() {},
    showToast(message) { context.toasts.push(String(message)); },
    $: () => null,
  };
  const result = vm.runInNewContext(`
    let cart=__cart;
    ${changeCartSource}
    changeCart(__index,__delta);
    JSON.stringify({cart,writes,renders,clearedReferences,invalidatedQuotes,toasts});
  `, context);
  return JSON.parse(result);
}

function runAddToCart(cart, product) {
  const context = {
    __cart: structuredClone(cart), __product: structuredClone(product),
    writes: 0, renders: 0, toasts: [],
    productIsBlockedForThisDevice: () => false,
    showInventoryBlockedMessage() {},
    validateVariants: () => ({ color: '', size: '' }),
    getPendingWompiReference: () => null,
    variantList: p => Array.isArray(p?.variants) ? p.variants : [],
    variantStock: (p, color, size) => {
      const variant = (p?.variants || []).find(row => row.color === color && row.size === size);
      return Number(variant?.stock) || 0;
    },
    productStockTotal: p => Math.max(0, Number(p?.quantity) || 0),
    saveWompiCart() { context.writes += 1; },
    renderCart() { context.renders += 1; },
    showToast(message) { context.toasts.push(String(message)); },
  };
  const result = vm.runInNewContext(`
    let cart=__cart;
    ${addToCartSource}
    addToCart(__product);
    JSON.stringify({cart,writes,renders,toasts});
  `, context);
  return JSON.parse(result);
}

function renderCartItem(cartItem) {
  const elements = {
    cartBar: { classList: { add() {}, remove() {} }, setAttribute() {} },
    cartItems: { innerHTML: '' }, cartSummary: { textContent: '' },
    cartDrawerTotal: { textContent: '' }, cartDiscountLine: { hidden: false, innerHTML: '' },
  };
  const context = {
    __cart: [structuredClone(cartItem)], elements,
    updateCartBadge() {}, renderCartRestoreNotice() {}, updateCartShippingProgress() {},
    calculateStorefrontComboPricing(items) {
      const item = items[0], price = Number(item.price) || 0;
      return {
        lines: [{ item, index: 0, product: null, lineDiscount: 0, unitPrice: price, promoUnitPrice: price, promotionActive: false }],
        subtotal: price, originalSubtotal: price, discountTotal: 0, applied: [],
      };
    },
    money: value => String(value), esc: value => String(value ?? ''),
    document: { body: { style: { overflow: '' } } },
    $: id => elements[id] ?? null,
  };
  return vm.runInNewContext(`
    let cart=__cart,cartOpen=false;
    ${sandboxRenderCart}
    renderCart();
    elements.cartItems.innerHTML;
  `, context);
}

const unavailableIncrease = runCartChange([{ id: 'gone-test', qty: 1, max: 0 }], 0, 1);
assert.equal(unavailableIncrease.cart[0].qty, 1,
  'an unavailable restored item must not be clamped to zero by its increase button');
assert.equal(unavailableIncrease.cart.length, 1, 'the unavailable item remains visible for removal');
assert.equal(unavailableIncrease.writes, 0, 'a blocked quantity increase must not rewrite the cart');
assert.equal(unavailableIncrease.clearedReferences, 0, 'a blocked increase must preserve the pending Wompi reference');
assert.equal(unavailableIncrease.invalidatedQuotes, 0, 'a blocked increase must preserve the current coupon quote');
assert.match(unavailableIncrease.toasts[0], /no está disponible/i);

const unavailableRemoval = runCartChange([{ id: 'gone-test', qty: 1, max: 0 }], 0, -1);
assert.deepEqual(unavailableRemoval.cart, [], 'the unavailable cart line can still be removed with its decrease control');
assert.equal(unavailableRemoval.writes, 1);
assert.equal(unavailableRemoval.clearedReferences, 1);

const cappedIncrease = runCartChange([{ id: 'stock-test', qty: 2, max: 2 }], 0, 1);
assert.equal(cappedIncrease.cart[0].qty, 2, 'available stock remains the upper quantity bound');
assert.equal(cappedIncrease.writes, 0, 'an increase at the stock limit must not rewrite an unchanged cart');
assert.equal(cappedIncrease.clearedReferences, 0, 'a no-op at the stock limit must preserve a pending payment reference');
assert.equal(cappedIncrease.invalidatedQuotes, 0, 'a no-op at the stock limit must preserve a coupon quote');
assert.match(cappedIncrease.toasts[0], /No hay más unidades/);

const increaseToLimit = runCartChange([{ id: 'stock-test', qty: 1, max: 2 }], 0, 1);
assert.equal(increaseToLimit.cart[0].qty, 2, 'an increase below the stock limit is applied');
assert.equal(increaseToLimit.writes, 1);

const restoredOverStock = runCartChange([{ id: 'restored-test', qty: 3, max: 2 }], 0, 1);
assert.equal(restoredOverStock.cart[0].qty, 3, 'an increase does not silently discard an over-stock restored quantity');
assert.equal(restoredOverStock.writes, 0);

const addAtLimit = runAddToCart([{ id: 'stock-test', qty: 2, max: 2, color: '', size: '' }],
  { id: 'stock-test', quantity: 2, variants: [] });
assert.equal(addAtLimit.cart[0].qty, 2, 'the primary add button does not exceed available stock');
assert.equal(addAtLimit.writes, 0, 'a capped add does not persist an unchanged cart');
assert.equal(addAtLimit.renders, 0, 'a capped add does not render an unchanged cart');
assert.deepEqual(addAtLimit.toasts, ['No hay más unidades disponibles.'],
  'a capped add does not also claim that the product was added');

const addBelowLimit = runAddToCart([{ id: 'stock-test', qty: 1, max: 2, color: '', size: '' }],
  { id: 'stock-test', quantity: 2, variants: [] });
assert.equal(addBelowLimit.cart[0].qty, 2);
assert.equal(addBelowLimit.writes, 1);
assert.equal(addBelowLimit.renders, 1);
assert.match(addBelowLimit.toasts[0], /Producto añadido al carrito/);

const outOfStockMarkup = renderCartItem({ id: 'gone-test', name: 'Agotado', price: 9000, qty: 1, max: 0 });
const outOfStockPlus = outOfStockMarkup.match(/<button type="button" aria-label="Aumentar cantidad"[^>]*>/)?.[0] ?? '';
const outOfStockMinus = outOfStockMarkup.match(/<button type="button" aria-label="Disminuir cantidad"[^>]*>/)?.[0] ?? '';
assert.match(outOfStockPlus, /\bdisabled\b/, 'the + control is disabled for a restored item with max=0');
assert.match(outOfStockPlus, /aria-disabled="true"/);
assert.doesNotMatch(outOfStockMinus, /\bdisabled\b/, 'the − control remains available to remove the unavailable item');

const availableMarkup = renderCartItem({ id: 'stock-test', name: 'Disponible', price: 9000, qty: 1, max: 2 });
const availablePlus = availableMarkup.match(/<button type="button" aria-label="Aumentar cantidad"[^>]*>/)?.[0] ?? '';
assert.doesNotMatch(availablePlus, /\bdisabled\b/, 'the + control remains enabled below the stock limit');

const cappedMarkup = renderCartItem({ id: 'stock-test', name: 'Límite', price: 9000, qty: 2, max: 2 });
const cappedPlus = cappedMarkup.match(/<button type="button" aria-label="Aumentar cantidad"[^>]*>/)?.[0] ?? '';
assert.match(cappedPlus, /\bdisabled\b/, 'the + control is disabled when quantity reaches max');

const changed = runScenario({
  cart: [{ id: 'sku-test', name: 'Nombre anterior', code: 'SKU-TEST', price: 10000, qty: 3, max: 5, color: 'Azul', size: 'M' }],
  products: [{ id: 'sku-test', name: 'Nombre vigente', code: 'SKU-TEST', sale_price: 12000, quantity: 40, variants: [{ color: 'Azul', size: 'M', stock: 2 }] }],
});
assert.equal(changed.result.priceChanges, 1);
assert.equal(changed.result.stockChanges, 1);
assert.equal(changed.cart[0].price, 12000);
assert.equal(changed.cart[0].max, 2);
assert.equal(changed.cart[0].qty, 3, 'No se descarta en silencio la cantidad que eligió el comprador.');
assert.equal(changed.cart[0].name, 'Nombre vigente');
assert.equal(changed.writes, 1, 'La instantánea local se actualiza una vez.');
assert.match(changed.message, /cambió de precio/);
assert.match(changed.message, /cambió de disponibilidad/);
assert.match(changed.message, /No se creó ni renovó ninguna reserva/);

const missing = runScenario({
  cart: [{ id: 'gone-test', name: 'Producto anterior', code: 'GONE', price: 8000, qty: 1, max: 2 }],
  products: [],
});
assert.equal(missing.result.missingProducts, 1);
assert.equal(missing.cart[0].max, 0);
assert.equal(missing.cart[0].qty, 1, 'El artículo ausente queda visible para que el comprador pueda quitarlo.');
assert.match(missing.message, /ya no aparece en el catálogo/);

const unchanged = runScenario({
  cart: [{ id: 'stable-test', name: 'Producto', code: 'STABLE', price: 9000, qty: 1, max: 4 }],
  products: [{ id: 'stable-test', name: 'Producto', code: 'STABLE', sale_price: 9000, quantity: 4, variants: [] }],
});
assert.equal(unchanged.result.priceChanges, 0);
assert.equal(unchanged.result.stockChanges, 0);
assert.equal(unchanged.message, '');
assert.equal(unchanged.writes, 0);

const reserved = runScenario({
  cart: [{ id: 'reserved-test', name: 'Precio reservado', code: 'RES', price: 10000, qty: 1, max: 4 }],
  products: [{ id: 'reserved-test', name: 'Precio nuevo', code: 'RES', sale_price: 20000, quantity: 0, variants: [] }],
  activeReference: 'REF-TEST-ACTIVA',
});
assert.equal(reserved.result.skipped, true);
assert.equal(reserved.cart[0].price, 10000);
assert.equal(reserved.cart[0].max, 4);
assert.equal(reserved.writes, 0, 'No se cambia el carrito asociado a una reserva activa.');

let node;
const elements = {
  cartRestoreNotice: null,
  cartItems: { parentNode: { insertBefore(value) { node = value; elements.cartRestoreNotice = value; } } },
};
const domContext = {
  __message: 'Recuperamos tu carrito. El precio actual cambió.',
  elements,
  document: {
    createElement(tag) {
      assert.equal(tag, 'div');
      return { style: {}, attributes: {}, setAttribute(key, value) { this.attributes[key] = value; } };
    },
  },
  $: id => elements[id] ?? null,
};
vm.runInNewContext(`
  let cartRecoveryNoticeMessage=__message;
  ${renderNotice}
  renderCartRestoreNotice();
`, domContext);
assert.equal(node.attributes.role, 'status');
assert.equal(node.attributes['aria-live'], 'polite');
assert.equal(node.hidden, false);
assert.match(node.textContent, /precio actual cambió/);

const loadStart = html.indexOf('async function load(){');
const loadEnd = html.indexOf('\n}', loadStart);
const loadSource = html.slice(loadStart, loadEnd);
const catalogMapIndex = loadSource.indexOf('productos=(base.data||[]).map');
const reconcileIndex = loadSource.indexOf('reconcileRestoredCartWithCatalog();');
const renderIndex = loadSource.indexOf('render();');
const recoveryRouteIndex = loadSource.indexOf('if(wompiReturnRecordHint&&hasWompiRecoveryRecord()&&latestRecoverableWompiRequest())');
const reservationRestoreIndex = loadSource.indexOf('restoreCheckoutFromReservation();');
assert.ok(loadStart >= 0 && loadEnd > loadStart && catalogMapIndex >= 0 && catalogMapIndex < reconcileIndex &&
  reconcileIndex < renderIndex && renderIndex < recoveryRouteIndex && recoveryRouteIndex < reservationRestoreIndex,
  'La reconciliación sucede tras mapear el catálogo y antes del render inicial y la ruta condicional de restauración, dentro de load().');

console.log('cart_restore_reconciliation_regression: PASS (restored missing items, max=0 increase blocked, removal available, pending payment reference preserved, stock cap retained).');
