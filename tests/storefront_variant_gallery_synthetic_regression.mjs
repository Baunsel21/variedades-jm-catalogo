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
  detailProduct: null,
  toastMessages: [],
  saveCalls: 0,
  renderCalls: 0,
  showToast: message => cartRuntime.toastMessages.push(String(message)),
  hasOwnActiveReservationForProduct: () => false,
  getPendingWompiReference: () => '',
  saveWompiCart: () => { cartRuntime.saveCalls += 1; },
  renderCart: () => { cartRuntime.renderCalls += 1; },
};
vm.runInNewContext("function normalizeText(v){\n return String(v||'').normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').trim().toLowerCase();\n}\n\nfunction parseVariantList(value){\n  if(Array.isArray(value)) return value.map(x=>String(x??'').trim()).filter(Boolean);\n  if(value==null || value==='') return [];\n  if(typeof value==='string'){\n    const t=value.trim();\n    if(!t) return [];\n    try{\n      const parsed=JSON.parse(t);\n      if(Array.isArray(parsed)) return parsed.map(x=>String(x??'').trim()).filter(Boolean);\n    }catch(e){}\n    return t.split(',').map(x=>x.trim()).filter(Boolean);\n  }\n  return [];\n}\n\nfunction normalizeVariants(value){\n  if(Array.isArray(value)){\n\t\treturn value.map(v=>{\n\t\t\tif(!v || typeof v!=='object') return null;\n\t\t\tconst item={\n\t\t\t\tcolor:String(v.color??'').trim(),\n\t\t\t\tsize:String(v.size??'').trim(),\n\t\t\t\tstock:Math.max(0,Number(v.stock)||0),\n\t\t\t\timage_path:String(v.image_path??'').trim()\n\t\t\t};\n\t\t\tconst colorHex=String(v.color_hex??'').trim();if(/^#[0-9a-fA-F]{6}$/.test(colorHex))item.color_hex=colorHex.toLowerCase();\n\t\t\treturn item;\n\t\t}).filter(v=>v && (v.color || v.size));\n  }\n  if(typeof value==='string'){\n    try{return normalizeVariants(JSON.parse(value));}catch(e){return []}\n  }\n  return [];\n}\n\nfunction variantList(p){\n  return normalizeVariants(p?.variants);\n}\n\nfunction normalizeVariantKeyText(value){return normalizeText(value).trim().replace(/\\s+/g,' ')}\n\nfunction productStockTotal(p){\n if(p?.stock_metadata_available===true)return p.stock_reliable===true&&Number.isSafeInteger(p.available_stock)&&p.available_stock>=0?p.available_stock:0;\n const variants=variantList(p);\n return variants.length?variants.reduce((sum,v)=>sum+Math.max(0,Number(v.stock)||0),0):Math.max(0,Number(p?.quantity)||0);\n}\n\nfunction catalogPublicStockTotal(p){\n if(p?.stock_metadata_available===true)return p.stock_reliable===true&&Number.isSafeInteger(p.available_stock)&&p.available_stock>=0?p.available_stock:null;\n return productStockTotal(p);\n}\n\nfunction variantStock(p,color,size){\n\t\t const vs=p?.stock_metadata_available===true?(p.stock_reliable===true?catalogAvailabilityVariants(p):[]):variantList(p); if(!vs.length)return p?.stock_metadata_available===true?(p.stock_reliable===true&&!variantList(p).length?Math.max(0,Number(p.available_stock)||0):0):Number(p.quantity)||0;\n\t\t const hasDeclaredColors=parseVariantList(p?.colors).length>0;\n\t\t const targetColor=normalizeVariantKeyText(color),targetSize=normalizeVariantKeyText(size);\n // Older administrator builds stored the placeholder \"Sin color\" as a real\n // variant color. For products without configured colors, treat it like empty.\n const sizeMatches=(rawSize)=>{\n\t   const currentSize=normalizeVariantKeyText(rawSize);\n   if(currentSize===targetSize)return true;\n   // En productos que solo tienen color, el administrador puede guardar\n   // la variante como \"Única\" aunque el catálogo no muestre selector de talla.\n\t   if(!targetSize && (currentSize==='unica'||currentSize==='unico'))return true;\n\t   return false;\n\t };\n\t\t const matches=vs.filter(x=>{\n\t\t   let currentColor=normalizeVariantKeyText(x.color);\n\t   if(!hasDeclaredColors && currentColor==='sin color')currentColor='';\n\t   return currentColor===targetColor && sizeMatches(x.size);\n\t });\n\t // Nunca inferimos stock de una sola fila cuando varias variantes alias comparten\n\t // la misma clave normalizada: inventario ambiguo queda temporalmente no vendible.\n\t if(matches.length>1)return 0;\n\t return matches.length===1?Number(matches[0].stock)||0:0;\n}\n\nfunction getCardVariants(event){\n const detail=event?.currentTarget?.closest?.('#productDetailModal');\n if(detail && detailProduct){\n   const box=detail.querySelector('.detailCard');\n   return {color:box?.querySelector('.colorDot.active')?.dataset.value||'',size:box?.querySelector('.sizeOption.active')?.dataset.value||''};\n }\n const root=event?.currentTarget?.closest('.detailCard, .card')||event?.target?.closest?.('.detailCard, .card');\n return {color:root?.querySelector('.colorDot.active')?.dataset.value||'',size:root?.querySelector('.sizeOption.active')?.dataset.value||''};\n}\n\nfunction validateVariants(p,event){\n const v=getCardVariants(event),colors=parseVariantList(p.colors),sizes=parseVariantList(p.sizes);\n if(colors.length&&!v.color){showToast('Selecciona un color.');return null}\n if(sizes.length&&!v.size){showToast('Selecciona una talla.');return null}\n if(variantList(p).length && variantStock(p,v.color||'',v.size||'')<1){showToast('Esa combinación está agotada.');return null}\n return v;\n}\n\nfunction productHasPublicStock(p){\n\t return !!p&&catalogPublicStockTotal(p)>0;\n}\n\nfunction productIsBlockedForThisDevice(p){\n return !!p && !productHasPublicStock(p) && !hasOwnActiveReservationForProduct(p.id);\n}\n\nfunction addToCart(p,event){\n if(event){event.preventDefault();event.stopPropagation()}\n if(productIsBlockedForThisDevice(p)){showInventoryBlockedMessage();return;}\n const variants=validateVariants(p,event);if(!variants)return;\n const found=cart.find(x=>String(x.id)===String(p.id)&&x.color===variants.color&&x.size===variants.size);\n const pending=!!getPendingWompiReference();\n const variantMax=variantList(p).length?variantStock(p,variants.color||'',variants.size||''):productStockTotal(p);\n const max=found ? found.max : variantMax;\n if(max<1 && !(pending && found))return;\n if(found){\n   if(found.qty<found.max)found.qty++;\n   else showToast('No hay más unidades disponibles.');\n }else{\n   cart.push({id:p.id,name:p.name,code:p.code,price:Number(p.sale_price)||0,qty:1,max:max,color:variants.color,size:variants.size});\n }\n saveWompiCart();\n renderCart();\n showToast('✅ Producto añadido al carrito.');\n}", cartRuntime, { timeout: 1000 });
function variantClick(color,size) {
  const card = {
    querySelector(selector) {
      if (selector === '.colorDot.active') return color ? { dataset: { value: color } } : null;
      if (selector === '.sizeOption.active') return size ? { dataset: { value: size } } : null;
      return null;
    }
  };
  return {
    currentTarget: { closest() { return card; } },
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
