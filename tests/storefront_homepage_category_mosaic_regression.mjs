import assert from 'node:assert/strict';
import fs from 'node:fs';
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

console.log('PASS storefront_homepage_category_mosaic_regression: configurable category order drives one full-width lead tile and two supporting image tiles; images cover the tile, labels overlay without white boxes, and mobile ratios adapt.');
