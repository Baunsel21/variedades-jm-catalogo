import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const index = read('../index.html');
const homepage = read('../storefront-homepage.js');
const admin = read('../admin.html');
const availabilitySql = read('../supabase/migrations/20261218103037_public_catalog_respect_admin_zero_stock.sql');

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `missing function ${name}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let i = open; i < source.length; i += 1) {
    const char = source[i];
    const next = source[i + 1];
    if (lineComment) { if (char === '\n') lineComment = false; continue; }
    if (blockComment) { if (char === '*' && next === '/') { blockComment = false; i += 1; } continue; }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (char === '\\') { escaped = true; continue; }
      if (char === quote) quote = '';
      continue;
    }
    if (char === '/' && next === '/') { lineComment = true; i += 1; continue; }
    if (char === '/' && next === '*') { blockComment = true; i += 1; continue; }
    if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  assert.fail(`unclosed function ${name}`);
}

const ownReservationIds = new Set(['own-reserved']);
const availability = vm.createContext({
  hasOwnActiveReservationForProduct: id => ownReservationIds.has(String(id)),
});
for (const name of ['normalizeVariants', 'variantList', 'productStockTotal', 'productHasPublicStock', 'productIsBlockedForThisDevice', 'productIsPubliclyPurchasable']) {
  vm.runInContext(extractFunction(index, name), availability);
}

const available = { id: 'available', code: 'SYN-1', name: 'Producto disponible', category: 'Camisones', sale_price: 60000, quantity: 2, variants: [{ color: 'Rojo', size: 'S', stock: 0 }, { color: 'Rojo', size: 'M', stock: 2 }] };
const exhausted = { id: 'exhausted', code: 'SYN-2', name: 'Producto agotado', category: 'Camisones', sale_price: 60000, quantity: 0, variants: [{ color: 'Azul', size: 'M', stock: 0 }] };
const reservedByAnotherShopper = { id: 'active-hold', code: 'SYN-3', name: 'Producto reservado', category: 'Camisones', sale_price: 60000, quantity: 0, variants: [{ color: 'Negro', size: 'M', stock: 0 }] };
const ownReserved = { ...reservedByAnotherShopper, id: 'own-reserved' };
const staleVariantJson = { id: 'stale-variant', name: 'JSON obsoleto', category: 'Camisones', sale_price: 60000, quantity: 0, variants: [{ color: 'Rojo', size: 'M', stock: 9 }] };
const allVariantRowsExhausted = { id: 'variants-exhausted', name: 'Variantes agotadas', category: 'Camisones', sale_price: 60000, quantity: 9, variants: [{ color: 'Rojo', size: 'M', stock: 0 }] };

assert.equal(availability.productIsPubliclyPurchasable(available), true, 'una variante disponible basta para mostrar el producto');
assert.equal(availability.productIsPubliclyPurchasable(exhausted), false, 'stock agregado cero oculta el producto');
assert.equal(availability.productIsPubliclyPurchasable(reservedByAnotherShopper), false, 'una reserva activa que deja disponibilidad cero bloquea la compra ajena');
assert.equal(availability.productIsPubliclyPurchasable(staleVariantJson), false, 'cantidad agregada cero vence JSON de variantes obsoleto');
assert.equal(availability.productIsPubliclyPurchasable(allVariantRowsExhausted), false, 'stock agregado positivo no basta si ninguna variante se puede comprar');
assert.equal(availability.productIsPubliclyPurchasable({ ...available, sale_price: 0 }), false, 'productos sin precio vendible permanecen fuera');
assert.equal(availability.productIsPubliclyPurchasable(ownReserved), true, 'el comprador puede continuar su reserva propia vigente');
ownReservationIds.delete('own-reserved');
assert.equal(availability.productIsPubliclyPurchasable(ownReserved), false, 'al vencer/liberarse esa reserva y no volver stock, se oculta');
assert.equal(availability.productIsPubliclyPurchasable({ ...available, id: 'released', quantity: 1, variants: [{ color: 'Rojo', size: 'M', stock: 1 }] }), true,
  'el producto vuelve a ser visible cuando la consulta pública informa disponibilidad tras vencer/liberar la reserva');

ownReservationIds.add('own-reserved');
const homepageContext = vm.createContext({
  NON_COMMERCIAL_PRODUCT_CODES: new Set(['SBX-WOMPI-001', 'SBX-WOMPI-002']),
  isSandboxStorefrontPage: () => false,
  isLocalHomepagePreview: () => false,
  productIsPubliclyPurchasable: availability.productIsPubliclyPurchasable,
  productStockTotal: product => availability.productStockTotal(product),
  homepageCatalogProducts: () => [available, exhausted, reservedByAnotherShopper, ownReserved],
  homepageConfig: { sections: [] },
});
for (const name of ['isCommercialHomepageProduct', 'isHomepageProductAvailableForPurchase', 'productById', 'sectionProductIds', 'bannerAction']) {
  vm.runInContext(extractFunction(homepage, name), homepageContext);
}
assert.equal(homepageContext.isHomepageProductAvailableForPurchase(exhausted), false, 'los módulos de portada usan la misma disponibilidad que el catálogo');
assert.equal(homepageContext.isHomepageProductAvailableForPurchase(available), true);
assert.deepEqual(Array.from(homepageContext.sectionProductIds({ key: 'promotions', product_ids: ['exhausted', 'available', 'active-hold', 'own-reserved'] })),
  ['available', 'own-reserved'], 'promociones/colecciones editoriales descartan agotados y mantienen una reserva propia continuable');
homepageContext.homepageConfig = { sections: [] };
assert.equal(homepageContext.bannerAction({ link_type: 'product', link_product_id: 'exhausted' }), null,
  'un banner no ofrece un acceso de compra directa a un producto agotado');
assert.deepEqual({ ...homepageContext.bannerAction({ link_type: 'product', link_product_id: 'available' }) }, { type: 'product', id: 'available' },
  'el banner de un producto comprable sigue funcionando');

const renderStart = index.indexOf('function render(){');
const renderEnd = index.indexOf('function catalogProductSortPrice', renderStart);
assert.ok(renderStart >= 0 && renderEnd > renderStart);
const render = index.slice(renderStart, renderEnd);
assert.match(render, /let arr=productos\.filter\(p=>\{/);
assert.match(render, /productIsPubliclyPurchasable\(p\)/, 'el filtro ocurre antes de tarjetas, conteo y resultados de búsqueda/categoría/colección');
assert.match(render, /\$\('count'\)\.textContent=arr\.length/, 'el contador solo cuenta productos comprables');
assert.match(render, /productos\.filter\(productIsPubliclyPurchasable\)\.map/, 'destacados de portada reciben solo productos comprables');
assert.match(render, /renderCart\(\)/, 'el catálogo sigue renderizando el carrito existente');
assert.doesNotMatch(render, /RESERVADO \/ AGOTADO|inventoryUnavailable/, 'no se emite una tarjeta ni etiqueta para el producto no comprable');
assert.doesNotMatch(render, /productos\s*=\s*productos\.filter/, 'filtrar tarjetas no elimina filas del arreglo usado por carrito, checkout y disponibilidad');

assert.match(homepage, /categoryDirectoryKey\(item\?\.category\) === key && isHomepageProductAvailableForPurchase\(item\)/,
  'la foto fallback de una colección no usa un producto agotado');
assert.match(extractFunction(homepage, 'sectionProductIds'), /isHomepageProductAvailableForPurchase\(product\)/,
  'combos editoriales, destacados y descuentos usan el gate de compra unificado');
assert.match(index, /const available=productos\.filter\(p=>productStockTotal\(p\)>0/,
  'combos concretos solo seleccionan productos con stock público disponible');
assert.match(index, /const related=categoryKey\?productos\.filter\(item=>[\s\S]*?productStockTotal\(item\)>0/,
  'relacionados solo ofrecen productos disponibles');

assert.match(availabilitySql, /expires_at > now\(\)/, 'la fuente de disponibilidad deja de restar reservas al vencer expires_at');
assert.match(availabilitySql, /lower\(COALESCE\(ir\.status, ''\)\) = 'active'/);
assert.match(availabilitySql, /'PENDING','WHATSAPP_RESERVED','WHATSAPP_CONFIRMED'/, 'se conservan los estados heredados que bloquean stock');
assert.match(index, /setInterval\(\(\)=>\{if\(document\.visibilityState==='visible'\)refreshInventoryStatus\(\)\},15000\)/,
  'la página vuelve a consultar disponibilidad publicada periódicamente');
assert.match(extractFunction(index, 'refreshInventoryStatus'), /fetchAllRpcRows\('get_public_catalog'\)/,
  'el refresco reutiliza la RPC existente sin restar reservas en frontend');
assert.match(extractFunction(index, 'refreshInventoryStatus'), /if\(visibleChanged\|\|catsChanged\)\{renderHeroProducts\(\);render\(\);\}/,
  'un cambio de inventario actualiza el listado para que el artículo reaparezca tras liberar stock');

assert.match(admin, /fetchAllTableRows\("products","created_at",false\)/, 'el administrador carga las filas de products sin filtrar disponibilidad pública');
assert.match(admin, /async function renderProductos\(\)/, 'el listado administrador sigue disponible');
assert.match(admin, /st==="out"&&stock<=0/, 'el administrador conserva su filtro de agotados');
assert.match(admin, /renderInventoryActionButtons\(p\)/, 'los productos agotados conservan las acciones de inventario');
assert.match(admin, /async function editarProducto\(id\)/, 'el editor de productos sigue disponible para cualquier fila del admin');
assert.doesNotMatch(admin, /productIsPubliclyPurchasable/, 'el gate del catálogo público no se incorpora al administrador');

console.log('PASS catalog_public_sellability_regression: fuente RPC reutilizada, reservas activas/vencidas, variantes, catálogo, búsqueda, categorías, promociones, banners, combos, relacionados, refresco automático, admin y carrito intactos.');
