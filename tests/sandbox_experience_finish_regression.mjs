import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
const index=read('sandbox/index.html');
const historicalFinish=read('sandbox/storefront-experience-finish.css');
const official=read('sirevya-official-finish.css');
const experience=read('sandbox/storefront-experience.css');
const homepage=read('sandbox/storefront-homepage.css');
const activeCss=official+'\n'+experience+'\n'+homepage+'\n'+index;

// Retain the complete historical proposal in this branch, but do not load its
// superseded hero/category/card rules over the approved PR234 composition.
assert.ok(historicalFinish.includes('Sirevya experience finish layer'));
assert.equal((index.match(/storefront-experience-finish\.css/g)||[]).length,0,
  'historical layer must not override the approved PR234 design');
for(const name of ['sirevya-official-finish.css','sandbox/storefront-experience.css','sandbox/storefront-homepage.css']){
  assert.equal(index.split('href="/'+name).length-1,1,'active stylesheet loaded once: '+name);
}
assert.match(index,/sirevya-environment[^>]+content="sandbox"/);
for(const selector of ['\\.productDetailBox','#cartBar \\.cartPanel','#cartBar \\.cartItems',
  '\\.checkoutBox','\\.checkoutFieldError','\\.footerPolicyLinks','safe-area-inset-bottom',
  ':focus-visible','prefers-reduced-motion']) assert.match(activeCss,new RegExp(selector));

const cart=official.slice(official.indexOf('html body #cartBar .cartPanel {'));
assert.match(cart,/width:\s*100vw!important/,'full-width cart');
assert.match(cart,/height:\s*100dvh!important/,'full-height cart');
assert.match(cart,/flex-direction:\s*column!important/,'independent flex layout');
assert.match(cart,/overflow-y:\s*auto!important/,'independent cart scrolling');
assert.match(activeCss,/max-height:[^;}]*dvh/,'viewport-safe overlays');
assert.match(homepage,/grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/,'two product columns on mobile');
assert.match(homepage,/grid-column:\s*1\s*\/\s*-1/,'first collection uses full grid width');
assert.match(homepage,/object-fit:\s*cover/,'collection photos fill their tiles');
assert.ok(homepage.includes('--home-mobile-position'),'configurable mobile framing');
assert.ok(homepage.includes('.homepage-category-tile>span:not(.homepage-image-fallback)'),'integrated collection text');

console.log('PASS sandbox_experience_finish_regression: active PR234 styles preserve full-screen cart, internal scrolling, viewport-safe checkout, safe areas, accessibility and 1+2 collections. Historical finish CSS retained without obsolete hero/card overrides.');
