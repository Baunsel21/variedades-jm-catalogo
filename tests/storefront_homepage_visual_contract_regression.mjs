import assert from 'node:assert/strict';
import fs from 'node:fs';

const homepageCss = fs.readFileSync('sandbox/storefront-homepage.css', 'utf8');
const visualCss = fs.readFileSync('sandbox/storefront-visual-polish.css', 'utf8');

// The homepage itself must use the approved Ruby/white/charcoal palette, not legacy brown surfaces.
assert.match(homepageCss, /--home-ink:\s*#2b2830/);
assert.match(homepageCss, /--home-muted:\s*#756a70/);
assert.match(homepageCss, /--home-rose:\s*#7b1730/);
assert.match(homepageCss, /--home-blush:\s*#fbf5f6/);
assert.match(homepageCss, /--home-cream:\s*#ffffff/);
for (const legacyBrown of ['#302720', '#786e67', '#8d2947', '#342c27', '#752943', '#eee6e0']) {
  assert.equal(homepageCss.toLowerCase().includes(legacyBrown), false,
    `homepage CSS must not reintroduce legacy brown palette value ${legacyBrown}`);
}

// Product grids must progressively adapt for desktop, tablet and mobile.
assert.match(homepageCss, /grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)/,
  'desktop product grid must retain four equal columns');
assert.match(homepageCss, /@media\s*\(max-width:\s*900px\)[\s\S]*?grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/,
  'tablet product grid must reduce to three columns');
assert.match(homepageCss, /@media\s*\(max-width:\s*760px\)[\s\S]*?grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/,
  'mobile product grid must reduce to two columns');
assert.match(homepageCss, /prefers-reduced-motion:\s*reduce/,
  'homepage interactions must respect reduced-motion preferences');

// The approved top-level category controls must remain white, with a ruby underline for the active item.
const categoryBlockStart = visualCss.indexOf('/* Top-level category controls stay white;');
assert.notEqual(categoryBlockStart, -1, 'approved category override must remain documented');
const categoryBlock = visualCss.slice(categoryBlockStart);
assert.match(categoryBlock, /background:\s*#fff\s*!important/,
  'top-level category controls must have a white background');
assert.match(categoryBlock, /color:\s*#7b1730\s*!important/,
  'top-level category labels must use the ruby color');
assert.match(categoryBlock, /\.categoryBtn\.active::after[\s\S]*?height:\s*2px\s*!important/,
  'the active category must use the approved two-pixel underline');

// WhatsApp label and glyph must stay inside the viewport in both desktop and mobile layouts.
const whatsappBlockStart = visualCss.indexOf('/* WhatsApp: fit the label and glyph');
const whatsappBlockEnd = visualCss.indexOf('/* Top-level category controls stay white;', whatsappBlockStart);
assert.notEqual(whatsappBlockStart, -1, 'WhatsApp layout override must remain documented');
assert.notEqual(whatsappBlockEnd, -1, 'WhatsApp override must remain bounded before category styles');
const whatsappBlock = visualCss.slice(whatsappBlockStart, whatsappBlockEnd);
assert.match(whatsappBlock, /max-width:\s*calc\(100vw\s*-\s*24px\)/,
  'WhatsApp control maximum width must account for viewport margins');
assert.match(whatsappBlock, /overflow:\s*visible\s*!important/,
  'WhatsApp icon SVG must not be clipped');
assert.match(whatsappBlock, /\.waHelpIcon\s*>\s*\.waHelpSvg[\s\S]*?width:\s*28px/,
  'desktop WhatsApp SVG must have a bounded visible size');
assert.match(whatsappBlock, /@media\s*\(max-width:\s*760px\)[\s\S]*?\.waHelpIcon\s*>\s*\.waHelpSvg\s*\{\s*width:\s*24px/,
  'mobile WhatsApp SVG must use the compact mobile size');
assert.match(visualCss, /\.waHelpFloat:focus-visible/,
  'WhatsApp help control must keep a visible keyboard focus indicator');

// Failed or missing remote photos should degrade into branded, accessible placeholders.
assert.match(homepageCss, /\.homepage-image-fallback\s*\{[\s\S]*?display:\s*grid/);
assert.match(homepageCss, /\.homepage-slide-image-fallback\s*\{[\s\S]*?position:\s*absolute[\s\S]*?inset:\s*0/);
assert.match(homepageCss, /\.homepage-category-image-fallback\s*\{[\s\S]*?height:\s*136px/);
assert.match(homepageCss, /\.homepage-product-no-image\s*\{[\s\S]*?place-items:\s*center/);
assert.match(homepageCss, /@media\s*\(max-width:\s*760px\)[\s\S]*?\.homepage-category-image-fallback\s*\{\s*height:\s*105px/);
assert.match(homepageCss, /@media\s*\(max-width:\s*390px\)[\s\S]*?\.homepage-category-image-fallback\s*\{\s*height:\s*90px/);

console.log('PASS: Sirevya homepage visual contracts protect ruby categories, responsive product cards, reduced motion and unclipped WhatsApp.');
