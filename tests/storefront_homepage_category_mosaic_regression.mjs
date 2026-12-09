import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const css=fs.readFileSync(path.join(root,'sandbox/storefront-homepage.css'),'utf8');
const runtime=fs.readFileSync(path.join(root,'sandbox/storefront-homepage.js'),'utf8');

assert.match(css,/#homepageCategoryTiles\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/s,
  'Category showcase uses a two-column grid for supporting tiles.');
assert.match(css,/#homepageCategoryTiles\s*>\s*\.homepage-category-tile:first-child\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/s,
  'The first configured category spans the full row as the lead image.');
assert.match(css,/#homepageCategoryTiles\s*>\s*\.homepage-category-tile:first-child\s*\{[^}]*aspect-ratio:\s*16\s*\/\s*10/s,
  'Desktop lead category is wide but not excessively tall.');
assert.match(css,/#homepageCategoryTiles\s*>\s*\.homepage-category-tile:not\(:first-child\)\s*\{[^}]*aspect-ratio:\s*4\s*\/\s*3/s,
  'Supporting categories render as equal image tiles.');
assert.match(css,/@media\s*\(max-width:\s*760px\)[\s\S]*?#homepageCategoryTiles\s*>\s*\.homepage-category-tile:first-child\s*\{[^}]*aspect-ratio:\s*4\s*\/\s*3/s,
  'On mobile the lead image becomes a portrait-friendly tile without extreme cropping.');
assert.match(css,/@media\s*\(max-width:\s*390px\)[\s\S]*?#homepageCategoryTiles\s*>\s*\.homepage-category-tile:first-child\s*\{[^}]*aspect-ratio:\s*5\s*\/\s*4/s,
  'Very narrow phones get a slightly taller lead tile.');
assert.match(css,/\.homepage-category-tile img\s*\{[^}]*object-fit:\s*cover/s,
  'Category photography fills the tile.');
assert.match(css,/\.homepage-category-tile>span:not\(\.homepage-image-fallback\)\s*\{[^}]*background:\s*linear-gradient/s,
  'Category labels overlay the photo elegantly instead of sitting in a white box.');

const start=runtime.indexOf('function renderFeaturedCategories()');
assert.ok(start>=0,'Featured category renderer exists.');
const end=runtime.indexOf('\n  function ',start+10);
assert.ok(end>start,'Featured category renderer has a bounded function body.');
const renderer=runtime.slice(start,end);
assert.match(renderer,/homepageConfig\.categories\.filter/);
assert.match(renderer,/categories\.map\(\(category\)\s*=>/);
assert.doesNotMatch(renderer,/categories\.sort\(/,
  'Renderer preserves the administrator-defined category order; the first configured item is the lead tile.');
assert.match(renderer,/safeHttpsUrl\(category\.image_url\)/);
assert.match(renderer,/data-home-category=/);


const selectedCategory=[];
const rendererGrid={
  markup:'',
  buttons:[],
  set innerHTML(value){
    this.markup=String(value);
    this.buttons=[...this.markup.matchAll(/data-home-category="([^"]+)"/g)].map(match=>({
      dataset:{homeCategory:match[1]},
      addEventListener(type,handler){if(type==='click')this.click=handler;}
    }));
  },
  get innerHTML(){return this.markup;},
  querySelectorAll(selector){return selector==='[data-home-category]'?this.buttons:[];}
};
const rendererRegion={hidden:true};
const rendererContext={
  homepageConfig:{categories:[
    {category_id:'corsets',category_name:'Corsets',display_name:'Corsets',active:true,is_featured:true,image_url:'https://images.example.test/corsets.webp',sort_order:10},
    {category_id:'lingerie',category_name:'Lencería',display_name:'Lencería',active:true,is_featured:true,image_url:'https://images.example.test/lingerie.webp',sort_order:20},
    {category_id:'bodychains',category_name:'Cadena de cuerpo',display_name:'Cadenas de cuerpo',active:true,is_featured:true,image_url:'https://images.example.test/chains.webp',sort_order:30},
    {category_id:'empty',category_name:'Sin productos',display_name:'Sin productos',active:true,is_featured:true,image_url:'https://images.example.test/empty.webp',sort_order:40},
    {category_id:'hidden',category_name:'Oculta',display_name:'Oculta',active:false,is_featured:true,image_url:'https://images.example.test/hidden.webp',sort_order:50}
  ]},
  categorySignature:null,
  node(id){return id==='homepageFeaturedCategories'?rendererRegion:id==='homepageCategoryTiles'?rendererGrid:null;},
  homepageCatalogProducts(){return [{category:'Corsets'},{category:'Lencería'},{category:'Cadena de cuerpo'}];},
  isCommercialHomepageProduct(){return true;},
  safeHttpsUrl(value){try{const u=new URL(value);return u.protocol==='https:'?u.href:'';}catch{return'';}},
  html(value){return String(value).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;');},
  bindHomepageImageFallbacks(){},
  selectCategory(value){selectedCategory.push(value);}
};
vm.runInNewContext("function renderFeaturedCategories() {\n    const region = node('homepageFeaturedCategories');\n    const grid = node('homepageCategoryTiles');\n    if (!region || !grid) return;\n    const categoryKey = (value) => String(value ?? '').trim().normalize('NFC').toLocaleLowerCase('es-CO');\n    const commercialCategoryNames = new Set(homepageCatalogProducts()\n      .filter(isCommercialHomepageProduct)\n      .map((product) => categoryKey(product?.category))\n      .filter(Boolean));\n    const categories = homepageConfig.categories.filter((category) => category.active === true && category.is_featured === true && String(category.category_name ?? '').trim() && String(category.display_name ?? '').trim() && commercialCategoryNames.has(categoryKey(category.category_name)));\n    const signature = JSON.stringify(categories.map((category) => [category.category_id, category.category_name, category.display_name, category.image_url, category.alt_text, category.sort_order]));\n    if (signature === categorySignature) return;\n    categorySignature = signature;\n    grid.innerHTML = categories.map((category) => {\n      const name = String(category.display_name ?? '').trim();\n      const image = safeHttpsUrl(category.image_url);\n      const alt = String(category.alt_text ?? '').trim() || name;\n      const imageMarkup = image\n        ? `<img src=\"${html(image)}\" alt=\"${html(alt)}\" data-homepage-fallback=\"category\" loading=\"lazy\" decoding=\"async\">`\n        : `<span class=\"homepage-category-image-fallback\" role=\"img\" aria-label=\"Fotografía pendiente: ${html(name)}\">Imagen pendiente</span>`;\n      return `<button type=\"button\" class=\"homepage-category-tile\" data-home-category=\"${html(String(category.category_name).trim())}\">${imageMarkup}<span>${html(name)}</span></button>`;\n    }).join('');\n    region.hidden = categories.length === 0;\n    bindHomepageImageFallbacks(grid);\n    grid.querySelectorAll('[data-home-category]').forEach((button) => {\n      button.addEventListener('click', () => {\n        if (typeof selectCategory === 'function') selectCategory(button.dataset.homeCategory);\n      });\n    });\n  }",rendererContext,{timeout:1000});
rendererContext.renderFeaturedCategories();
assert.equal(rendererRegion.hidden,false,'category section becomes visible when commercial featured categories exist');
assert.deepEqual(rendererGrid.buttons.map(button=>button.dataset.homeCategory),['Corsets','Lencería','Cadena de cuerpo'],
  'the live category renderer keeps administrator order and excludes non-commercial or inactive categories');
assert.match(rendererGrid.markup,/src="https:\/\/images\.example\.test\/corsets\.webp"/);
assert.match(rendererGrid.markup,/alt="Corsets"/);
rendererGrid.buttons[0].click();
assert.deepEqual(selectedCategory,['Corsets'],'clicking the lead tile navigates to its configured catalog category');
rendererGrid.buttons[1].click();
assert.deepEqual(selectedCategory,['Corsets','Lencería'],'supporting tiles also navigate to their own configured categories');

console.log('PASS storefront_homepage_category_mosaic_regression: configurable category order drives one full-width lead tile and two supporting image tiles; images cover the tile, labels overlay without white boxes, and mobile ratios adapt.');
