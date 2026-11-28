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