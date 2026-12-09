import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sandboxHtml = readFileSync('sandbox/index.html', 'utf8');
const productionHtml = readFileSync('index.html', 'utf8');
const homepageJs = readFileSync('sandbox/storefront-homepage.js', 'utf8');
const homepageCss = readFileSync('sandbox/storefront-homepage.css', 'utf8');
const visualCss = readFileSync('sandbox/storefront-visual-polish.css', 'utf8');
const rubyCss = readFileSync('sandbox/storefront-ruby.css', 'utf8');
const manifest = JSON.parse(readFileSync('sandbox/manifest.webmanifest', 'utf8'));

// The editorial storefront is deliberately isolated to the explicitly marked Sandbox page.
assert.match(sandboxHtml, /<meta name="sirevya-environment" content="sandbox">/);
assert.match(sandboxHtml, /<meta name="robots" content="noindex,nofollow">/);
assert.doesNotMatch(productionHtml, /name="sirevya-environment" content="sandbox"/);
assert.doesNotMatch(productionHtml, /\/sandbox\/storefront-homepage\.(?:css|js)/);
assert.doesNotMatch(productionHtml, /xfrxvpzmderenmudegqt/);

// All homepage regions must exist before the catalog so the editorial content leads the storefront.
const homepageRoot = sandboxHtml.indexOf('id="storefrontHomepage"');
const bannerRegion = sandboxHtml.indexOf('id="homepageBannerRegion"');
const slider = sandboxHtml.indexOf('id="homepageSlider"');
const categoryRegion = sandboxHtml.indexOf('id="homepageFeaturedCategories"');
const editorialRegion = sandboxHtml.indexOf('id="homepageEditorialSections"');
const catalog = sandboxHtml.indexOf('id="catalogo"');
assert.ok(homepageRoot >= 0 && homepageRoot < bannerRegion);
assert.ok(bannerRegion < slider && slider < categoryRegion);
assert.ok(categoryRegion < editorialRegion && editorialRegion < catalog);
assert.match(sandboxHtml, /aria-label="Portada editorial"/);
assert.match(sandboxHtml, /aria-label="Promociones destacadas"/);
assert.match(sandboxHtml, /aria-label="Categorías destacadas"/);

// The main homepage CSS loads before the later polish and Ruby override layers.
const homepageCssLink = sandboxHtml.indexOf('/sandbox/storefront-homepage.css');
const visualCssLink = sandboxHtml.indexOf('/sandbox/storefront-visual-polish.css');
const rubyCssLink = sandboxHtml.indexOf('/sandbox/storefront-ruby.css');
assert.ok(homepageCssLink >= 0 && homepageCssLink < visualCssLink && visualCssLink < rubyCssLink);
const homepageScript = sandboxHtml.indexOf('<script src="/sandbox/storefront-homepage.js"></script>');
assert.ok(homepageScript > catalog, 'homepage behavior must load after its markup and catalog runtime');
assert.equal(sandboxHtml.split('/sandbox/storefront-homepage.js').length - 1, 1);
assert.equal(sandboxHtml.split('/sandbox/storefront-homepage.css').length - 1, 1);

// PWA browser chrome and manifest must use the same approved ruby brand color.
const themeColor = sandboxHtml.match(/<meta name="theme-color" content="([^"]+)">/)?.[1];
assert.ok(themeColor, 'Sandbox must define its browser theme color');
assert.equal(themeColor.toLowerCase(), String(manifest.theme_color || '').toLowerCase());
assert.equal(manifest.start_url, '/sandbox/');
assert.equal(manifest.scope, '/sandbox/');

// The dynamic module must stay fail-closed, render all configured editorial sections,
// use real catalog values, and never create a cart/purchase action inside editorial cards.
for (const key of ['best_sellers', 'promotions', 'favorites', 'special_offers']) {
  assert.ok(homepageJs.includes(`'${key}'`), `Missing editorial section key: ${key}`);
}
assert.match(homepageJs, /data-favorite-id|homepage-favorite-button|toggleCatalogFavorite/,
  'the Sandbox homepage renders an actionable personal-favorites control on product cards');
assert.doesNotMatch(productionHtml, /data-favorite-id|homepage-favorite-button|toggleCatalogFavorite|productFavoriteButton/,
  'Production stays independent from the Sandbox personal-favorites control');
assert.match(homepageJs, /get_public_homepage_config/);
assert.match(homepageJs, /isSandboxStorefrontPage/);
assert.match(homepageJs, /function safeHttpsUrl\(/);
assert.match(homepageJs, /function safeVideoUrl\(/);
assert.match(homepageJs, /function sectionCardMarkup\(/);
assert.match(homepageJs, /productPublicPriceMarkup/);
assert.doesNotMatch(homepageJs, /data-add-to-cart|data-buy-now|Agregar al carrito/i);
assert.match(homepageJs, /prefers-reduced-motion/);
assert.match(homepageJs, /data-slider-toggle/);
assert.match(homepageCss, /@media\s*\(max-width:\s*760px\)/);
assert.match(homepageCss, /prefers-reduced-motion:\s*reduce/);
assert.match(visualCss, /--sirevya-ruby:\s*#7b1730/i);
assert.match(rubyCss, /--sirevya-ruby:\s*#7b1730/i);

console.log('PASS storefront_homepage_runtime_integration_regression: Sandbox-only integration, complete homepage regions, CSS/JS load order, Ruby PWA branding, dynamic catalog cards and reduced-motion contract.');
