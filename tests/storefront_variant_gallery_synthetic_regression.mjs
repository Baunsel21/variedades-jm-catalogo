import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname=path.dirname(fileURLToPath(import.meta.url));
const root=path.join(__dirname,'..');
const html=fs.readFileSync(path.join(root,'sandbox/index.html'),'utf8');
const fixture=JSON.parse(fs.readFileSync(path.join(root,'tests/fixtures/sandbox_variant_gallery_synthetic.json'),'utf8'));

function exactFunction(name,nextMarker){
  const start=html.indexOf('function '+name+'(');
  assert.ok(start>=0,'missing runtime function: '+name);
  const end=html.indexOf(nextMarker,start);
  assert.ok(end>start,'missing function boundary after '+name);
  return html.slice(start,end).trim();
}
function runtimeSlice(name,next){
  return exactFunction(name,next);
}
const runtime=[
  runtimeSlice('normalizeText','function elegantProductTitle'),
  runtimeSlice('parseVariantList','function normalizeVariants'),
  runtimeSlice('normalizeVariants','function variantList'),
  runtimeSlice('variantList','// BEGIN COMMERCIAL ATTRIBUTE HELPERS'),
  runtimeSlice('normalizeVariantKeyText','function colorToCss'),
  runtimeSlice('catalogAvailabilityVariants','function availableColorsForProduct'),
  runtimeSlice('catalogSizeFilterKey','function availableCatalogSizesForProduct'),
  runtimeSlice('variantStock','function colorStock'),
  runtimeSlice('variantImageUrl','function setCardVariantPhoto'),
  runtimeSlice('publicImage','function productImages'),
  runtimeSlice('productImages','function showImageFallback'),
  runtimeSlice('detailGalleryImages','function normalizeImageUrl'),
  runtimeSlice('normalizeImageUrl','function renderDetailGallery'),
  runtimeSlice('galleryMove','function galleryFocusables')
].join('\n\n');

const context={
  IMAGE_WORKER_URL:'https://images.synthetic.invalid',
  URL,
  document:{baseURI:'https://store.synthetic.invalid/'},
  galleryImages:['one.webp','two.webp','three.webp'],
  galleryIndex:0,
  renderedIndex:null,
  renderGallery:null
};
context.renderGallery=()=>{context.renderedIndex=context.galleryIndex};
vm.runInNewContext(runtime,context,{timeout:1000});

const product=fixture.product;
assert.equal(context.variantStock(product,'Negro','S'),2,'black S stock is independent');
assert.equal(context.variantStock(product,'Negro','M'),0,'black M is sold out');
assert.equal(context.variantStock(product,'Negro','L'),1,'black L retains its own stock');
assert.equal(context.variantStock(product,'Rubí','S'),3,'ruby S stock is independent');
assert.equal(context.variantStock(product,'Rubí','M'),4,'ruby M stock is independent');
assert.equal(context.variantStock(product,'Rubí','L'),0,'ruby L is sold out');
assert.equal(context.variantStock(product,'Rubí','XL'),0,'unknown size is never inferred as available');

const variantPhoto=context.variantImageUrl(product,'Negro','L');
assert.equal(variantPhoto,'https://images.synthetic.invalid/products/synthetic-variant-gallery-001/negro-l.webp',
  'the selected color and size must use its own variant photo');
const colorFallback=context.variantImageUrl(product,'Rubí','XL');
assert.equal(colorFallback,'https://images.synthetic.invalid/products/synthetic-variant-gallery-001/rubi-s.webp',
  'when a size photo is absent, the selected color may use its first available photo');

const images=context.productImages(product);
assert.equal(images.length,3,'gallery contains main plus two unique additional images');
assert.deepEqual(Array.from(images),[
  'https://images.synthetic.invalid/products/synthetic-variant-gallery-001/main.webp',
  'https://images.synthetic.invalid/products/synthetic-variant-gallery-001/detail.webp',
  'https://images.synthetic.invalid/products/synthetic-variant-gallery-001/back.webp'
],'gallery keeps the main image first and removes duplicate paths');

const selectedVariantImage=context.variantImageUrl(product,'Negro','L');
const detailImages=context.detailGalleryImages(product,selectedVariantImage);
assert.equal(detailImages[0],selectedVariantImage,'the selected variant photo appears first in the detail gallery');
assert.equal(detailImages.length,4,'detail gallery includes the selected variant photo plus the main and extra photos');
assert.equal(new Set(Array.from(detailImages)).size,detailImages.length,'detail gallery removes duplicate image URLs');

assert.equal(context.variantStock(fixture.noNamedColorProduct,'',''),5,
  'legacy Sin color + Única maps to a no-color product selection');
assert.equal(context.variantStock(fixture.ambiguousDuplicateProduct,'Negro','S'),0,
  'ambiguous duplicate normalized variants are not sellable');

const publicProduct={
  ...product,
  stock_metadata_available:true,
  stock_reliable:true,
  available_variants:[
    {color:'Negro',size:'S',available_stock:1},
    {color:'Negro',size:'M',available_stock:0},
    {color:'Rubí',size:'S',available_stock:2}
  ]
};
assert.equal(context.variantStock(publicProduct,'Negro','S'),1,
  'verified public stock overrides cached/admin stock');
assert.equal(context.variantStock({...publicProduct,stock_reliable:false},'Negro','S'),0,
  'unreliable public stock fails closed');

let prevented=0,stopped=0;
context.galleryMove(-1,{preventDefault(){prevented++},stopPropagation(){stopped++}});
assert.equal(context.galleryIndex,2,'gallery previous wraps to the final image');
assert.equal(context.renderedIndex,2,'gallery re-renders after navigation');
context.galleryMove(1);
assert.equal(context.galleryIndex,0,'gallery next wraps back to the first image');
assert.equal(context.renderedIndex,0);
assert.equal(prevented,1);
assert.equal(stopped,1);
context.galleryImages=['only.webp'];
context.galleryMove(1);
assert.equal(context.galleryIndex,0,'single-image gallery does not move');


const cartRuntime = {
  cart: [],
  detailProduct: fixture.product,
  toastMessages: [],
  saveCalls: 0,
  renderCalls: 0,
  showToast: message => cartRuntime.toastMessages.push(String(message)),
  hasOwnActiveReservationForProduct: () => false,
  getPendingWompiReference: () => '',
  saveWompiCart: () => { cartRuntime.saveCalls += 1; },
  renderCart: () => { cartRuntime.renderCalls += 1; },
};
const cartRuntimeSource = [
  exactFunction('normalizeText','function elegantProductTitle'),
  exactFunction('parseVariantList','function normalizeVariants'),
  exactFunction('normalizeVariants','function variantList'),
  exactFunction('variantList','// BEGIN COMMERCIAL ATTRIBUTE HELPERS'),
  exactFunction('normalizeVariantKeyText','function colorToCss'),
  exactFunction('productStockTotal','function catalogPublicStockTotal'),
  exactFunction('catalogPublicStockTotal','function catalogVariantsForAvailability'),
  exactFunction('variantStock','function colorStock'),
  exactFunction('getCardVariants','function validateVariants'),
  exactFunction('validateVariants','function updateVariantAvailability'),
  exactFunction('productHasPublicStock','function productIsBlockedForThisDevice'),
  exactFunction('productIsBlockedForThisDevice','function showInventoryBlockedMessage'),
  exactFunction('showInventoryBlockedMessage','function resetProductDetailScroll'),
  exactFunction('addToCart','function changeCart')
].join('\n\n');
vm.runInNewContext(cartRuntimeSource, cartRuntime, { timeout: 1000 });
function variantClick(color,size) {
  const card = {
    querySelector(selector) {
      if (selector === '.colorDot.active') return color ? { dataset: { value: color } } : null;
      if (selector === '.sizeOption.active') return size ? { dataset: { value: size } } : null;
      return null;
    }
  };
  const detailModal = { querySelector(selector) { return selector === '.detailCard' ? card : null; } };
  return {
    currentTarget: { closest(selector) { return selector === '#productDetailModal' ? detailModal : card; } },
    preventDefault() {},
    stopPropagation() {},
  };
}
const sellable = fixture.product;
assert.equal(cartRuntime.addToCart(sellable, variantClick('Rubí','M')), true,
  'a valid in-stock variant is added');
assert.equal(cartRuntime.cart.length, 1);
assert.equal(cartRuntime.cart[0].color, 'Rubí');
assert.equal(cartRuntime.cart[0].size, 'M');
assert.equal(cartRuntime.cart[0].max, 4);
assert.equal(cartRuntime.cart[0].qty, 1);
assert.equal(cartRuntime.addToCart(sellable, variantClick('Rubí','M')), true);
assert.equal(cartRuntime.addToCart(sellable, variantClick('Rubí','M')), true);
assert.equal(cartRuntime.addToCart(sellable, variantClick('Rubí','M')), true);
assert.equal(cartRuntime.cart[0].qty, 4, 'repeated adds stop at the selected variant stock');
const beforeFull = { saves: cartRuntime.saveCalls, renders: cartRuntime.renderCalls, qty: cartRuntime.cart[0].qty };
assert.equal(cartRuntime.addToCart(sellable, variantClick('Rubí','M')), false,
  'attempting to exceed stock returns false');
assert.equal(cartRuntime.cart[0].qty, beforeFull.qty, 'a full variant is never increased beyond stock');
assert.equal(cartRuntime.saveCalls, beforeFull.saves, 'a rejected add does not persist the cart');
assert.equal(cartRuntime.renderCalls, beforeFull.renders, 'a rejected add does not render as a successful change');
assert.match(cartRuntime.toastMessages.at(-1), /No hay más unidades disponibles/);
assert.doesNotMatch(cartRuntime.toastMessages.at(-1), /Producto añadido/);

const beforeMissingSelection = cartRuntime.cart.length;
assert.equal(cartRuntime.addToCart(sellable, variantClick('', 'M')), false,
  'a product with declared colors cannot be added without selecting one');
assert.equal(cartRuntime.cart.length, beforeMissingSelection);

assert.equal(cartRuntime.addToCart(sellable, variantClick('Negro','M')), false,
  'a sold-out color/size combination cannot be added');
assert.equal(cartRuntime.cart.length, beforeMissingSelection);

const blackSmall = cartRuntime.addToCart(sellable, variantClick('Negro','S'));
assert.equal(blackSmall, true, 'a separate in-stock combination remains independently sellable');
assert.equal(cartRuntime.cart.length, 2);
assert.equal(cartRuntime.cart[1].color, 'Negro');
assert.equal(cartRuntime.cart[1].size, 'S');
assert.equal(cartRuntime.cart[1].max, 2);

const unreliable = { ...sellable, stock_metadata_available:true, stock_reliable:false, available_stock:null, available_variants:null };
const beforeBlocked = { items: cartRuntime.cart.length, saves: cartRuntime.saveCalls };
assert.equal(cartRuntime.addToCart(unreliable, variantClick('Rubí','M')), false,
  'unreliable public inventory fails closed before adding to cart');
assert.equal(cartRuntime.cart.length, beforeBlocked.items);
assert.equal(cartRuntime.saveCalls, beforeBlocked.saves);

console.log('PASS sandbox_variant_gallery_synthetic: exact Sandbox runtime helpers handle per-color/size stock, out-of-stock variants, legacy aliases, ambiguous duplicates, variant photos, ordered multi-image gallery, and wraparound gallery navigation. Fixture is synthetic only; no remote data or stock was changed.');
