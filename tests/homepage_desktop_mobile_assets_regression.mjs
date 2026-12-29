import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (name) => fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const homepage = read('storefront-homepage.js');
const homepageCss = read('storefront-homepage.css');
const admin = read('admin/_assets/_storefront-homepage-admin.js');
const adminCss = read('admin/_assets/_storefront-homepage-admin.css');
const adminPage = read('admin-homepage.html');
const sandboxAdmin = read('sandbox/_assets/_storefront-homepage-admin.js');
const sandboxAdminCss = read('sandbox/_assets/_storefront-homepage-admin.css');
const sandboxAdminPage = read('sandbox/_admin.html');
const index = read('index.html');

const bannerStart = homepage.indexOf('function bannerMarkup(banner, index, count) {');
const bannerEnd = homepage.indexOf('\n  function applyBannerPresentation()', bannerStart);
assert.ok(bannerStart >= 0 && bannerEnd > bannerStart, 'El render de banners debe existir.');
const bannerSource = homepage.slice(bannerStart, bannerEnd);
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]));
const bannerContext = vm.createContext({
  homepageConfig: { banners: [{ id: 'banner-1' }] },
  window: { matchMedia: () => ({ matches: false }) },
  URL,
  safeHttpsUrl: (value) => /^https:\/\//.test(String(value || '')) ? String(value) : '',
  safeVideoUrl: () => '',
  html: escapeHtml,
  bannerCopyMarkup: () => '',
});
vm.runInContext(`${bannerSource}
globalThis.rendered = bannerMarkup({
  id: 'banner-1',
  image_url: 'https://images.example.com/desktop.webp',
  mobile_image_url: 'https://images.example.com/mobile.webp',
  media_type: 'image',
  title: 'Portada'
}, 0, 1);`, bannerContext);
assert.match(bannerContext.rendered, /<img[^>]+src="https:\/\/images\.example\.com\/desktop\.webp"/,
  'La fuente base del banner debe ser la foto elegida para computador.');
assert.match(bannerContext.rendered, /<source media="\(max-width: 760px\)" srcset="https:\/\/images\.example\.com\/mobile\.webp">/,
  'En celular debe seleccionarse la foto independiente configurada para móvil.');

const adminBannerStart = admin.indexOf('function bannerCard(row, index, total) {');
const adminBannerEnd = admin.indexOf('\n  function categoryCard(', adminBannerStart);
assert.ok(adminBannerStart >= 0 && adminBannerEnd > adminBannerStart);
const adminBanner = admin.slice(adminBannerStart, adminBannerEnd);
assert.match(adminBanner, /Imagen para computador \(HTTPS\)/);
assert.match(adminBanner, /Imagen para celular \(opcional\)/);
assert.match(adminBanner, /field: 'image_url'/);
assert.match(adminBanner, /field: 'mobile_image_url'/);
assert.match(adminBanner, /Subir WebP para computador/);
assert.match(adminBanner, /Subir WebP para celular/);
assert.match(adminBanner, /Vista previa · computador/);
assert.match(adminBanner, /Vista previa · celular/);
assert.match(adminBanner, /Si la dejas vacía, se reutiliza la imagen para computador/);
assert.match(adminCss, /\.image-preview-device/);
assert.match(adminPage, /_storefront-homepage-admin\.js\?v=20261229-category-toggle-switch1/);
assert.match(adminPage, /_storefront-homepage-admin\.css\?v=20261229-category-toggle-switch1/);

const sandboxBannerStart = sandboxAdmin.indexOf('function bannerCard(row, index, total) {');
const sandboxBannerEnd = sandboxAdmin.indexOf('\n  function categoryCard(', sandboxBannerStart);
assert.ok(sandboxBannerStart >= 0 && sandboxBannerEnd > sandboxBannerStart);
const sandboxBanner = sandboxAdmin.slice(sandboxBannerStart, sandboxBannerEnd);
assert.match(sandboxBanner, /Imagen para computador \(HTTPS\)/);
assert.match(sandboxBanner, /Imagen para celular \(opcional\)/);
assert.match(sandboxBanner, /Subir WebP para computador/);
assert.match(sandboxBanner, /Subir WebP para celular/);
assert.match(sandboxBanner, /Vista previa · computador/);
assert.match(sandboxBanner, /Vista previa · celular/);
assert.match(sandboxAdminCss, /\.image-preview-device/);
assert.match(sandboxAdminPage, /_storefront-homepage-admin\.js\?v=20261229-category-toggle-switch1/);
assert.match(sandboxAdminPage, /_storefront-homepage-admin\.css\?v=20261229-category-toggle-switch1/);

assert.match(homepageCss, /@media\s*\(min-width:\s*761px\)[\s\S]*#storefrontHomepage \.homepage-slider[\s\S]*max-height:\s*clamp\(320px,\s*31vw,\s*440px\)/,
  'El hero se compacta solo en escritorio.');
const compactBlock = homepageCss.slice(homepageCss.lastIndexOf('/* Compact desktop hero only.'));
assert.match(compactBlock, /@media \(min-width: 761px\)/);
assert.doesNotMatch(compactBlock, /@media \(max-width:/,
  'La regla final de compactación no redefine las dimensiones móviles.');
assert.match(index, /storefront-homepage\.css\?v=20261229-desktop-hero-compact1/);

console.log('homepage_desktop_mobile_assets_regression: PASS (separate selected images, editor preview/upload per device, desktop-only compact hero, mobile rules unchanged)');
