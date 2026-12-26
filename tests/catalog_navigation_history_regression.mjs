import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html=fs.readFileSync(new URL('../sandbox/index.html',import.meta.url),'utf8');
function extract(start,end){const a=html.indexOf(start);assert.notEqual(a,-1,`missing ${start}`);const b=html.indexOf(end,a);assert.notEqual(b,-1,`missing ${end}`);return html.slice(a,b)}
const historyFunctions=extract('function productDetailUrl(productId)','function hasOwnActiveReservationForProduct');
const categoryFunctions=extract('function updateCategoryUrl(cat,{push=false}={})','function handleSearchInput()');
const selectCategory=extract('function selectCategory(cat){','function updateCategoryButtons()');
const popstate=extract("window.addEventListener('popstate',()=>{","\n\nfunction hasOwnActiveReservationForProduct");

let currentUrl=new URL('https://sirevya.test/?categoria=Vestidos');
const entries=[{url:currentUrl.href,state:null}],listeners={};let cursor=0;
const history={
 get state(){return entries[cursor].state},
 pushState(state,_title,url){entries.splice(cursor+1);currentUrl=new URL(url,currentUrl);entries.push({url:currentUrl.href,state});cursor++},
 replaceState(state,_title,url){currentUrl=new URL(url,currentUrl);entries[cursor]={url:currentUrl.href,state}},
 back(){if(cursor>0){cursor--;currentUrl=new URL(entries[cursor].url);listeners.popstate?.()}},
 forward(){if(cursor<entries.length-1){cursor++;currentUrl=new URL(entries[cursor].url);listeners.popstate?.()}},
};
let visibleProduct=null,modalOpen=false,selectedCategory='Vestidos',renderCount=0;
const modal={classList:{contains:name=>name==='open'&&modalOpen}};
const category={get value(){return selectedCategory},set value(value){selectedCategory=value}};
const context=vm.createContext({
 URL,URLSearchParams,history,
 window:{get location(){return currentUrl},addEventListener:(name,fn)=>{listeners[name]=fn},scrollTo(){}},
 document:{querySelectorAll:selector=>selector==='#category option'?[{value:'Vestidos'},{value:'Blusas'}]:[]},
 productos:[{id:'p1'},{id:'p2'},{id:'p3'}],detailProduct:null,
 productDetailHistoryActive:false,productDetailOpenedFromDirectLink:false,
 $:id=>id==='productDetailModal'?modal:id==='category'?category:null,
 updateCategoryButtons(){},render(){renderCount++},
 restoreCatalogPublicFiltersFromUrl(){selectedCategory=new URLSearchParams(currentUrl.search).get('categoria')||''},
 categoryFromUrl:cats=>{const wanted=new URLSearchParams(currentUrl.search).get('categoria');return cats.find(x=>x===wanted)||''},
 productIsBlockedForThisDevice:()=>false,
 closeProductDetail(_event,options={}){modalOpen=false;visibleProduct=null;context.detailProduct=null;if(options.fromPopState){context.productDetailHistoryActive=false;context.productDetailOpenedFromDirectLink=false}},
 openProductDetail(id,_event,options={}){visibleProduct=String(id);modalOpen=true;context.detailProduct={id:String(id)};if(options.fromPopState)context.productDetailHistoryActive=history.state?.sirevyaProductDetailOpen===true},
 closeGallery(){},closeMobileMenu(){},hideCart(){},
});
vm.runInContext(historyFunctions,context);
vm.runInContext(categoryFunctions,context);
vm.runInContext(selectCategory,context);
vm.runInContext(popstate,context);

// Category selections create navigable entries, but selecting the current category is a no-op.
context.selectCategory('Blusas');
assert.equal(entries.length,2);
assert.equal(new URL(currentUrl).searchParams.get('categoria'),'Blusas');
context.selectCategory('Blusas');
assert.equal(entries.length,2,'same category must not add duplicate history entry');

// Product entries preserve the category context and restore the exact product on back/forward.
context.pushProductDetailHistory('p1');
context.openProductDetail('p1',null,{fromPopState:true});
context.pushProductDetailHistory('p2');
context.openProductDetail('p2',null,{fromPopState:true});
assert.equal(new URL(currentUrl).searchParams.get('producto'),'p2');
history.back();
assert.equal(visibleProduct,'p1','Back from p2 restores p1, not a stale product');
history.back();
assert.equal(modalOpen,false,'Back from first product closes the detail');
assert.equal(selectedCategory,'Blusas','Back restores category state');
history.forward();
assert.equal(visibleProduct,'p1','Forward restores p1');
history.forward();
assert.equal(visibleProduct,'p2','Forward restores p2');
assert.equal(renderCount,2,'only category changes rerender the listing');

// Direct links preserve unrelated URL parameters and use a stable product id in the URL.
currentUrl=new URL('https://sirevya.test/?categoria=Blusas&producto=p3&campaign=x');
context.history.replaceState({sirevyaProductDetailOpen:true,sirevyaProductDetailId:'p3',sirevyaProductDetailDirectLink:true},'',currentUrl.href);
context.openProductDetail('p3',null,{fromPopState:true});
assert.equal(new URL(currentUrl).searchParams.get('producto'),'p3');
assert.equal(new URL(currentUrl).searchParams.get('campaign'),'x');

console.log('PASS catalog_navigation_history_regression: categoría y producto sincronizados con URL, back/forward entre varios productos, sin duplicar categoría, URL directa conserva parámetros.');

// Production detail history persists the exact category offset before adding a product entry.
const productionIndex = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
assert.match(productionIndex, /returnState\.sirevyaSavedScrollY=savedScrollY/,
  'Opening a product records the current category scroll position on the previous history entry.');
assert.match(productionIndex, /function handleProductDetailBack\(event\)[\s\S]*?closeProductDetail\(null\)/,
  'The product header back arrow closes through the product history-aware handler.');


// Official storefront category router: preserve route state through the legacy
// selector's replaceState(null), Back/Forward navigation and BFCache restores.
{
  const officialRouterSource = fs.readFileSync(new URL('../sirevya-category-view-router.js', import.meta.url), 'utf8');
  const officialUrl = new URL('https://sirevya.test/?categoria=Corset&campaign=instagram');
  const officialEntries = [{ url: officialUrl.href, state: { keepExistingHistoryState: true } }];
  let officialCursor = 0;
  const officialListeners = new Map();
  const officialActiveClasses = new Set();
  const officialCategory = { value: '' };
  const officialCatalogPanel = { hidden: true };
  const officialHistory = {
    get state() { return officialEntries[officialCursor].state; },
    get length() { return officialEntries.length; },
    pushState(state, _title, url) {
      const next = new URL(url, officialUrl);
      officialEntries.splice(officialCursor + 1);
      officialEntries.push({ url: next.href, state: JSON.parse(JSON.stringify(state)) });
      officialCursor += 1;
      officialUrl.href = next.href;
    },
    replaceState(state, _title, url) {
      const next = new URL(url, officialUrl);
      officialUrl.href = next.href;
      officialEntries[officialCursor] = { url: next.href, state };
    },
    back() {
      if (officialCursor <= 0) return;
      officialCursor -= 1;
      officialUrl.href = officialEntries[officialCursor].url;
      for (const listener of officialListeners.get('popstate') || []) listener({ type: 'popstate' });
    },
    forward() {
      if (officialCursor >= officialEntries.length - 1) return;
      officialCursor += 1;
      officialUrl.href = officialEntries[officialCursor].url;
      for (const listener of officialListeners.get('popstate') || []) listener({ type: 'popstate' });
    },
  };
  let officialScrollTop = 0;
  const officialWindow = {
    get location() { return officialUrl; },
    addEventListener(type, listener) {
      if (!officialListeners.has(type)) officialListeners.set(type, []);
      officialListeners.get(type).push(listener);
    },
    requestAnimationFrame(callback) { callback(); },
    scrollTo(value) {
      officialScrollTop = typeof value === 'number' ? value : Number(value?.top) || 0;
    },
    selectCategory(category) {
      officialCategory.value = category;
      const next = new URL(officialUrl.href);
      if (category) next.searchParams.set('categoria', category);
      else next.searchParams.delete('categoria');
      officialHistory.replaceState(null, '', next.pathname + next.search + next.hash);
    },
  };
  const officialDocument = {
    readyState: 'complete',
    body: { classList: { toggle(name, active) {
      if (active) officialActiveClasses.add(name);
      else officialActiveClasses.delete(name);
    } } },
    documentElement: { style: { scrollBehavior: '' } },
    getElementById(id) { return id === 'category' ? officialCategory : id === 'catalogo' ? officialCatalogPanel : null; },
    addEventListener() {},
  };
  vm.runInNewContext(officialRouterSource, {
    window: officialWindow,
    document: officialDocument,
    history: officialHistory,
    URL,
    URLSearchParams,
  });

  assert.equal(officialCategory.value, 'Corset', 'a direct category URL restores the selected category');
  assert.equal(officialCatalogPanel.hidden, true, 'a direct category URL keeps the obsolete category panel hidden');
  assert.equal(officialUrl.searchParams.get('campaign'), 'instagram', 'campaign parameters survive category routing');
  assert.equal(JSON.stringify(officialHistory.state), JSON.stringify({ keepExistingHistoryState: true }),
    'initial route synchronization keeps pre-existing history state');

  officialWindow.selectCategory('Cinturilla');
  assert.equal(officialHistory.length, 2, 'a category selection creates exactly one history entry');
  assert.equal(officialUrl.pathname, '/categorias/cinturilla/',
    'Storefront category clicks keep the canonical category path without reloading the document');
  assert.equal(officialUrl.searchParams.has('categoria'), false,
    'the category name is represented by its canonical path rather than a duplicate query parameter');
  assert.equal(officialUrl.searchParams.get('campaign'), 'instagram');
  assert.deepEqual(officialHistory.state, { sirevyaView: 'category', category: 'Cinturilla' },
    'the route state survives the legacy selector history.replaceState(null, ...)');

  officialHistory.back();
  assert.equal(officialUrl.pathname, '/');
  assert.equal(officialUrl.searchParams.get('categoria'), 'Corset');
  assert.equal(officialCategory.value, 'Corset', 'Back restores the prior selected category');
  officialHistory.forward();
  assert.equal(officialUrl.pathname, '/categorias/cinturilla/');
  assert.equal(officialCategory.value, 'Cinturilla', 'Forward restores the next selected category');

  // Opening a product must save the listing offset on the category entry.
  const categoryUrl = officialUrl.pathname + officialUrl.search;
  officialHistory.replaceState({ ...officialHistory.state, sirevyaSavedScrollY: 914 }, '', categoryUrl);
  const productUrl = new URL(officialUrl.href);
  productUrl.searchParams.set('producto', 'product-fixture-1');
  officialHistory.pushState({
    ...officialHistory.state,
    sirevyaProductDetailOpen: true,
    sirevyaProductDetailId: 'product-fixture-1'
  }, '', productUrl.pathname + productUrl.search);
  officialHistory.back();
  assert.equal(officialUrl.pathname, '/categorias/cinturilla/');
  assert.equal(officialUrl.searchParams.has('producto'), false);
  assert.equal(officialCategory.value, 'Cinturilla');
  assert.equal(officialScrollTop, 914,
    'Back from a product restores the exact category scroll position instead of jumping to the top');

  officialCategory.value = '';
  for (const listener of officialListeners.get('pageshow') || []) listener({ type: 'pageshow', persisted: true });
  assert.equal(officialCategory.value, 'Cinturilla', 'BFCache restoration reapplies the URL-backed category');
  assert.equal(officialScrollTop, 914, 'BFCache restoration keeps the saved category scroll position');

  // A product opened from a static SEO category landing is a direct link.
  // Its Back action must restore that exact category path, not leave the app
  // at /?categoria=... while the category grid remains visible.
  const directBodysuitUrl = new URL('/?producto=product-direct-2&categoria=Bodysuit&campaign=instagram', officialUrl.origin);
  officialHistory.replaceState({
    sirevyaProductDetailOpen: true,
    sirevyaProductDetailId: 'product-direct-2',
    sirevyaProductDetailDirectLink: true,
    sirevyaSavedScrollY: 520,
  }, '', directBodysuitUrl.pathname + directBodysuitUrl.search);
  assert.equal(officialWindow.getSirevyaCurrentCategory(), 'Bodysuit');
  assert.equal(officialWindow.returnSirevyaCategory('Bodysuit'), true,
    'Back from a direct product link restores the resolved category route');
  assert.equal(officialUrl.pathname, '/categorias/bodysuit/');
  assert.equal(officialUrl.searchParams.has('producto'), false);
  assert.equal(officialUrl.searchParams.has('categoria'), false);
  assert.equal(officialUrl.searchParams.get('campaign'), 'instagram');
  assert.equal(officialCategory.value, 'Bodysuit');
  assert.equal(officialHistory.state.sirevyaView, 'category');
  assert.equal(officialHistory.state.category, 'Bodysuit');

  officialWindow.returnSirevyaHome();
  assert.equal(officialUrl.pathname, '/', 'one home action returns from the category path to the storefront root');
  assert.equal(officialCatalogPanel.hidden, true, 'Home hides the category panel so it cannot flash beneath the editorial cover');
  assert.equal(officialUrl.searchParams.has('categoria'), false, 'Home removes only the category route parameter');
  assert.equal(officialUrl.searchParams.get('campaign'), 'instagram', 'Home preserves campaign attribution');
  assert.equal(officialCategory.value, '');
  assert.equal(officialActiveClasses.has('sirevya-category-view'), false);
}

const productionBackHandler = productionIndex.match(/function handleProductDetailBack\(event\)\{[\s\S]*?\n\}/)?.[0] || '';
assert.ok(productionBackHandler, 'Production product back handler must exist.');
assert.match(productionBackHandler, /history\.back\(\)/,
  'The product header back arrow must let popstate restore the previous category route.');
assert.match(productionBackHandler, /sirevyaProductReturnUrl/,
  'Product back navigation must use the saved category/listing return entry.');
assert.match(productionIndex, /sirevyaProductDetailDirectLink:false/,
  'Product entries opened from a category must be distinguished from standalone direct links.');
assert.match(productionIndex, /restoreFromHistory/,
  'Reloading a product detail must restore its existing history entry instead of treating it as a new direct link.');
assert.match(productionIndex, /window\.returnSirevyaCategory\(category\)/,
  'A product opened from a standalone category link must return to that exact canonical category route.');
assert.match(productionIndex, /window\.getSirevyaCurrentCategory\?\.\(\)/,
  'Direct product Back resolves the active category from the live URL-backed route, not a hard-coded fallback.');
assert.match(productionIndex, /__sirevya_category_path/,
  'The public category handoff must preserve a canonical slug through the initial product open.');
assert.match(productionIndex, /document\.addEventListener\('touchstart',productDetailPullStart,\{passive:true,capture:true\}\)/,
  'Product detail pull-to-refresh must listen in capture phase so nested gallery controls cannot intermittently swallow it.');
assert.match(productionIndex, /function productDetailPullCanStart\(target,modal\)/,
  'Pull-to-refresh must respect the top of nested scroll containers.');

assert.match(productionIndex, /function clearUnavailableProductRoute\(productId\)/,
  'A sold-out product route must be removed without sending the customer to the home page.');
assert.match(productionIndex, /history\.replaceState\(targetState,'',targetUrl\)/,
  'Unavailable product navigation must restore the exact saved category/listing URL and history state.');
assert.doesNotMatch(productionIndex, /catalogProductPassesAvailability\(p,catalogAvailabilityFilter/,
  'The retired availability selector no longer gates sold-out products from the catalog.');
assert.match(productionIndex, /productIsPubliclyPurchasable\(p\)/,
  'Products that cannot currently be purchased are excluded from the public listing.');
assert.match(productionIndex, /function initStorefrontCookieConsent\(\)[\s\S]*?analytics:false,implicit:true/,
  'The storefront must not interrupt first entry with a cookie banner; optional analytics default to off.');
assert.doesNotMatch(productionIndex.match(/function initStorefrontCookieConsent\(\)[\s\S]*?\n\}\)\(\);/)?.[0] || '', /appendChild\(createStorefrontCookieBanner\(\)\)/,
  'The cookie preference dialog must never be opened automatically on page entry.');
assert.match(productionIndex, /function openCookieSettings\(\)[\s\S]*?settings\.hidden=false/,
  'Visitors can still open cookie preferences manually from the privacy policy.');
assert.match(productionIndex, /data-cookie-all>Aceptar<\/button>[\s\S]*?data-cookie-essential>Rechazar<\/button>[\s\S]*?data-cookie-config>Configurar<\/button>/,
  'Explicit cookie preference controls remain available when requested.');
assert.match(productionIndex, /function saveStorefrontCookieConsent\(\{analytics=false\}=\{\}\)/,
  'Cookie consent must be stored persistently with an explicit analytics choice.');
assert.match(productionIndex, /Max-Age=15552000; Path=\/; SameSite=Lax/,
  'The consent cookie must persist for six months with SameSite protection.');
assert.match(productionIndex, /Date\.now\(\)-savedAt<15552000\*1000/,
  'Stored consent must expire after the same six-month period even if localStorage survives longer.');
assert.match(productionIndex, /if\(!storefrontAnalyticsConsentGranted\(\)\)return;/,
  'Optional campaign analytics must not run before the customer grants consent.');
assert.match(productionIndex, /localStorage\.setItem\(WOMPI_CART_KEY,JSON\.stringify\(cart\)\)/,
  'The shopping cart remains persisted across visits using essential browser storage.');
