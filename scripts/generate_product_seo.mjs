import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SITE_ORIGIN = 'https://sirevya.com.co';
export const PRODUCT_PATH_PREFIX = '/productos/';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAGE_SIZE = 1000;
const MAX_ROWS = 100000;
const MAX_SITEMAP_URLS = 50000;
const IMAGE_WORKER_URL = 'https://sirevya-images.variedadesjm99.workers.dev';
// Never call get_public_catalog(): its deployed PL/pgSQL body runs cleanup_inventory_reservations().
export const PUBLIC_CATALOG_RPC = 'get_public_catalog_readonly';
const STATIC_FILES = [
  '404.html',
  'CNAME',
  'admin.html',
  'scripts/admin_catalog_backup_archive.mjs',
  'scripts/admin_catalog_backup_restore.mjs',
  'admin-homepage.html',
  'admin-dashboard-overview.css',
  'admin-dashboard-overview.js',
  'admin-sirevya-official-finish.css',
  'admin/_assets/_storefront-homepage-admin.css',
  'admin/_assets/_storefront-homepage-admin.js',
  'cambios-devoluciones.html',
  'hero-sirevya.webp',
  'index.html',
  'logo-sirevya-circular.webp',
  'logo-sirevya.webp',
  'manifest.webmanifest',
  'offline.html',
  'politica-privacidad.html',
  'preguntas-frecuentes.html',
  'robots.txt',
  'share-sirevya.png',
  'storefront-homepage.css',
  'storefront-homepage.js',
  'sitemap.xml',
  'sirevya-catalog-filter.css',
  'sirevya-category-view-router.js',
  'sirevya-official-finish.css',
  'sw.js',
];
const SANDBOX_STATIC_FILES = [
  'index.html',
  'cambios-devoluciones.html',
  'politica-privacidad.html',
  'preguntas-frecuentes.html',
  'logo-sirevya-circular.webp',
  'manifest.webmanifest',
];
const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

function decodeCommonEntities(value) {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, number) => {
      const codePoint = Number(number);
      return Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : ' ';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, number) => {
      const codePoint = Number.parseInt(number, 16);
      return Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : ' ';
    });
}

export function plainText(value) {
  return decodeCommonEntities(String(value ?? '').replace(/<[^>]*>/g, ' '))
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncate(value, maxLength) {
  const text = String(value ?? '').trim();
  const chars = Array.from(text);
  if (chars.length <= maxLength) return text;
  return `${chars.slice(0, Math.max(0, maxLength - 1)).join('').trimEnd()}…`;
}

function metaDescription(product) {
  const source = product.description || `Conoce ${product.name} en el catálogo de Sirevya.`;
  const enriched = /[.!?]$/.test(source)
    ? `${source} Consulta sus detalles en la tienda.`
    : `${source}. Consulta sus detalles en la tienda.`;
  return truncate(enriched, 160);
}

function safePublicImage(value) {
  let raw = String(value ?? '').trim();
  if (!raw || (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^https?:\/\//i.test(raw))) return null;
  try {
    if (/^https?:\/\//i.test(raw)) {
      const url = new URL(raw);
      if (!url.hostname || url.username || url.password) return null;
      if (url.hostname === new URL(IMAGE_WORKER_URL).hostname || /(^|\.)r2\.dev$/i.test(url.hostname)) {
        raw = url.pathname;
      } else if (url.pathname.includes('/product-images/')) {
        raw = url.pathname.slice(url.pathname.indexOf('/product-images/') + '/product-images/'.length);
      } else {
        if (url.protocol !== 'https:' || /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(url.hostname)) return null;
        return url.href;
      }
    } else {
      const marker = '/product-images/';
      if (raw.includes(marker)) raw = raw.slice(raw.indexOf(marker) + marker.length);
      else if (raw.startsWith('product-images/')) raw = raw.slice('product-images/'.length);
    }
    raw = raw.split(/[?#]/)[0].replace(/^\/+/, '');
    if (!raw) return null;
    let decoded;
    try {
      decoded = raw.split('/').map(part => decodeURIComponent(part)).join('/');
    } catch {
      decoded = raw;
    }
    const segments = decoded.split('/');
    if (segments.some(segment => segment === '.' || segment === '..' || /[\u0000-\u001f\u007f]/.test(segment))) return null;
    return `${IMAGE_WORKER_URL}/${segments.map(part => encodeURIComponent(part)).join('/')}`;
  } catch {
    return null;
  }
}

function publicAvailableStock(row) {
  const rawQuantity = row.quantity;
  if (rawQuantity === null || rawQuantity === undefined || rawQuantity === '') {
    throw new Error('El catálogo público no devolvió existencias agregadas verificables.');
  }
  const aggregate = Number(rawQuantity);
  if (!Number.isSafeInteger(aggregate) || aggregate < 0) {
    throw new Error('El catálogo público devolvió existencias agregadas inválidas.');
  }
  const variants = Array.isArray(row.variants) ? row.variants : [];
  if (!variants.length) return aggregate;
  const variantTotal = variants.reduce((total, variant) => {
    const stock = Number(variant?.stock);
    return total + (Number.isSafeInteger(stock) ? Math.max(0, stock) : 0);
  }, 0);
  return Math.min(aggregate, variantTotal);
}

export function readKnownExhaustedProductIds(indexHtml) {
  const source = String(indexHtml);
  const openingTag = '<script type="application/json" id="sirevya-public-catalog-stock-overrides">';
  const contentStart = source.indexOf(openingTag);
  if (contentStart < 0) throw new Error('Falta la lista segura de exclusión temporal de productos agotados.');
  const jsonStart = contentStart + openingTag.length;
  const closingTag = '</script>';
  const jsonEnd = source.indexOf(closingTag, jsonStart);
  if (jsonEnd < 0) throw new Error('La lista de exclusión temporal de productos agotados no se cerró correctamente.');
  let config;
  try {
    config = JSON.parse(source.slice(jsonStart, jsonEnd));
  } catch {
    throw new Error('La lista de exclusión temporal de productos agotados no es JSON válido.');
  }
  if (!Array.isArray(config?.knownExhaustedProductIds)) {
    throw new Error('La lista de exclusión temporal de productos agotados no es válida.');
  }
  const ids = config.knownExhaustedProductIds.map(value => String(value ?? '').trim().toLowerCase());
  if (ids.some(id => !UUID_PATTERN.test(id)) || new Set(ids).size !== ids.length) {
    throw new Error('La lista de exclusión temporal contiene IDs inválidos o duplicados.');
  }
  return new Set(ids);
}

function normalizeProduct(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) {
    throw new Error('El catálogo público contiene una fila inválida.');
  }
  const id = String(row.id ?? '').trim().toLowerCase();
  if (!UUID_PATTERN.test(id)) throw new Error('El catálogo público contiene un identificador de producto inválido.');
  const name = plainText(row.name);
  if (!name) throw new Error('El catálogo público contiene un producto sin nombre.');
  const rawPrice = row.sale_price;
  const parsedPrice = rawPrice == null || rawPrice === '' ? null : Number(rawPrice);
  const price = Number.isSafeInteger(parsedPrice) && parsedPrice >= 0 ? parsedPrice : null;
  return {
    id,
    name,
    description: plainText(row.description),
    category: plainText(row.category),
    code: plainText(row.code ?? row.sku),
    image: safePublicImage(row.image_url),
    price,
    availableStock: publicAvailableStock(row),
  };
}

export function productPath(product) {
  const id = String(product?.id ?? '').trim().toLowerCase();
  if (!UUID_PATTERN.test(id)) throw new Error('No se puede formar una ruta con un ID de producto inválido.');
  return `${PRODUCT_PATH_PREFIX}${id}/`;
}

export const CATEGORY_PATH_PREFIX = '/categorias/';

function categoryKey(value) {
  return plainText(value).normalize('NFKD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('es-CO').replace(/\s+/g, ' ').trim();
}

function safeCategoryPath(category) {
  try {
    return categoryPath(category);
  } catch {
    return null;
  }
}

export function categoryPath(category) {
  const name = plainText(category);
  if (!name) throw new Error('No se puede formar una ruta con una categoría vacía.');
  const slug = name.normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/&/g, ' y ')
    .toLocaleLowerCase('en')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72)
    .replace(/-+$/g, '');
  if (!slug) throw new Error('La categoría no produce un slug público válido.');
  return CATEGORY_PATH_PREFIX + slug + '/';
}

export function renderCategoryPage(rawCategory, rawProducts, excludedProductIds = []) {
  const category = plainText(rawCategory);
  if (!category) throw new Error('La página de categoría requiere un nombre válido.');
  if (!Array.isArray(rawProducts)) throw new Error('La página de categoría requiere un arreglo de productos.');
  const excludedIds = new Set((Array.isArray(excludedProductIds) ? excludedProductIds : []).map(value => String(value ?? '').trim().toLowerCase()));
  const wantedKey = categoryKey(category);
  const products = rawProducts.map(normalizeProduct).filter(product =>
    product.availableStock > 0 && !excludedIds.has(product.id) && categoryKey(product.category) === wantedKey
  );
  if (!products.length) throw new Error('No se puede generar una página de categoría sin productos públicos.');
  const canonical = new URL(categoryPath(category), SITE_ORIGIN).href;
  const categorySlugValue = categoryPath(category).split('/').filter(Boolean).at(-1);
  const title = truncate(category + ' | Moda femenina en Sirevya', 60);
  const description = truncate('Explora ' + products.length + ' productos de ' + category + ' en Sirevya. Consulta fotografías, detalles y precios vigentes en nuestra tienda.', 160);
  const firstImage = products.find(product => product.image)?.image || '';
  const itemList = products.slice(0, 60).map((product, index) => {
    const productUrl = new URL(productPath(product), SITE_ORIGIN).href;
    return {
      '@type': 'ListItem',
      position: index + 1,
      url: productUrl,
      item: {
        '@type': 'Product',
        name: product.name,
        url: productUrl,
        ...(product.image ? { image: product.image } : {}),
        ...(product.code ? { sku: product.code } : {}),
        ...(product.price == null ? {} : {
          offers: {
            '@type': 'Offer',
            url: productUrl,
            priceCurrency: 'COP',
            price: String(product.price),
            seller: { '@type': 'Organization', name: 'Sirevya' },
          },
        }),
      },
    };
  });
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: title,
    description,
    url: canonical,
    mainEntity: { '@type': 'ItemList', numberOfItems: itemList.length, itemListElement: itemList },
    breadcrumb: {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Inicio', item: SITE_ORIGIN + '/' },
        { '@type': 'ListItem', position: 2, name: category, item: canonical },
      ],
    },
  };
  const cards = products.slice(0, 60).map((product, index) => {
    const route = productPath(product);
    const purchaseUrl = '/?producto=' + encodeURIComponent(product.id) + '&__sirevya_category_path=' + encodeURIComponent(categorySlugValue);
    const image = product.image
      ? '<img src="' + escapeHtml(product.image) + '" alt="' + escapeHtml(product.name) + '" width="640" height="800" loading="' + (index < 4 ? 'eager' : 'lazy') + '" decoding="async">'
      : '<span class="placeholder" aria-hidden="true">Sirevya</span>';
    const price = product.price == null
      ? '<span class="price-note">Consulta el precio en la tienda</span>'
      : '<span class="price">' + escapeHtml(new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(product.price)) + '</span>';
    return '<li class="card"><a href="' + escapeHtml(purchaseUrl) + '"><span class="visual">' + image + '</span><span class="card-body"><strong>' + escapeHtml(product.name) + '</strong>' + price + '</span></a></li>';
  }).join('\n');
  const moreMarkup = products.length > 60
    ? '<p class="more">Mostrando 60 de ' + products.length + ' productos. <a href="/?__sirevya_category_path=' + encodeURIComponent(categorySlugValue) + '">Ver todos en la tienda</a></p>'
    : '';
  // Static GitHub Pages category URLs hand off to the real storefront route.
  // The root shell immediately restores the canonical path before its router runs.
  const categoryViewUrl = '/?__sirevya_category_path=' + encodeURIComponent(categorySlugValue);
  const categoryActionUrl = action => categoryViewUrl + '&' + action + '=1';

  const html = [
    '<!doctype html><html lang="es"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<script id="sirevya-category-route-handoff">(function(){try{const current=new URL(window.location.href);const target=new URL("/",current.origin);current.searchParams.forEach((value,key)=>target.searchParams.append(key,value));target.searchParams.delete("categoria");target.searchParams.delete("catalogo");target.searchParams.delete("coleccion");target.searchParams.set("__sirevya_category_path",' + JSON.stringify(categorySlugValue) + ');target.hash=current.hash;if(current.pathname!==target.pathname){window.location.replace(target.pathname+target.search+target.hash)}}catch(error){console.warn("No se pudo abrir la vista viva de la categoría.",error)}})();</script>',
    '<link rel="prefetch" href="/">',
    '<meta name="robots" content="index,follow,max-image-preview:large">',
    '<title>' + escapeHtml(title) + '</title>',
    '<meta name="description" content="' + escapeHtml(description) + '">',
    '<link rel="canonical" href="' + escapeHtml(canonical) + '">',
    '<meta property="og:type" content="website"><meta property="og:site_name" content="Sirevya">',
    '<meta property="og:title" content="' + escapeHtml(title) + '">',
    '<meta property="og:description" content="' + escapeHtml(description) + '">',
    '<meta property="og:url" content="' + escapeHtml(canonical) + '"><meta property="og:locale" content="es_CO">',
    firstImage ? '<meta property="og:image" content="' + escapeHtml(firstImage) + '">' : '',
    '<meta name="twitter:card" content="' + (firstImage ? 'summary_large_image' : 'summary') + '">',
    '<meta name="twitter:title" content="' + escapeHtml(title) + '">',
    '<meta name="twitter:description" content="' + escapeHtml(description) + '">',
    '<script type="application/ld+json">' + jsonForScript(schema) + '</script>',
    '<style>',
    ':root{color-scheme:light;--ink:#2b2830;--muted:#756a70;--ruby:#7b1730;--paper:#fff;--line:#eee3e7}',
    '*{box-sizing:border-box}body{margin:0;background:#fff;color:var(--ink);font:16px/1.55 Inter,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}',
    '.shell{max-width:1240px;margin:0 auto;padding:0 22px 24px}',
    '.site-header{position:sticky;top:0;z-index:120;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;height:72px;margin:0 -22px;padding:0 clamp(16px,3vw,28px);border-bottom:1px solid var(--line);background:rgba(255,255,255,.97);backdrop-filter:blur(14px);--sirevya-category-header-hidden:0px;transform:translate3d(0,calc(-1 * var(--sirevya-category-header-hidden,0px)),0);will-change:transform}',
    '.header-left{display:flex;align-items:center;gap:16px;justify-self:start}.header-icon{position:relative;display:grid;place-items:center;width:32px;height:38px;border:0;border-radius:8px;background:transparent;color:var(--ink);text-decoration:none;-webkit-tap-highlight-color:transparent}.header-icon svg{display:block;width:25px;height:25px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}',
    '.site-brand{display:grid;justify-items:center;gap:2px;color:var(--ink);text-decoration:none;line-height:1}.site-brand strong{font:500 30px/1 Georgia,"Times New Roman",serif;letter-spacing:-.04em}.site-brand small{color:#756a70;font:500 8px/1.3 Inter,system-ui,sans-serif;letter-spacing:.19em;text-transform:uppercase}',
    '.header-cart{justify-self:end}.site-toolbar{display:flex;align-items:center;justify-content:flex-end;gap:18px;min-height:54px;margin:0 0 8px;padding:7px 0 4px}.count{margin:0;color:#8c8589;font-size:12px}.filter-link{display:inline-flex;align-items:center;justify-content:center;min-width:82px;height:34px;padding:0 16px;border:1px solid #ead8de;border-radius:999px;background:#fff;color:#66565d;font-size:12px;font-weight:650;line-height:1;text-decoration:none;white-space:nowrap}.filter-link:hover,.filter-link:focus-visible{border-color:#d6aeba;background:#fff6f8;color:var(--ruby)}.filter-link:focus-visible,.header-icon:focus-visible,.site-brand:focus-visible{outline:3px solid rgba(123,23,48,.15);outline-offset:3px}',
    '.sr-only{position:absolute!important;width:1px!important;height:1px!important;padding:0!important;margin:-1px!important;overflow:hidden!important;clip:rect(0,0,0,0)!important;white-space:nowrap!important;border:0!important}',
    '.grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:17px;list-style:none;padding:0;margin:0}',
    '.card{overflow:hidden;border:1px solid var(--line);border-radius:15px;background:#fff;box-shadow:0 7px 20px rgba(52,24,35,.05);transition:opacity 1.45s cubic-bezier(.22,.61,.36,1),transform 1.45s cubic-bezier(.22,.61,.36,1)}.card a{display:block;height:100%;color:inherit;text-decoration:none}',
    '.card.is-pending{opacity:.975;transform:translateY(2px) scale(1)}.card.is-visible{opacity:1;transform:translateY(0) scale(1);transition-delay:var(--card-reveal-delay,0ms)}',
    '.visual{display:grid;aspect-ratio:4/5;place-items:center;overflow:hidden;background:#f4e9ed}.visual img{display:block;width:100%;height:100%;object-fit:cover;object-position:50% 28%;transition:none}',
    '.card.is-visible .visual img{animation:none!important;transform:none!important}',
    '.card a:hover img{transform:scale(1.012)}.placeholder{color:var(--ruby);font:italic 23px Georgia,serif}.card-body{display:grid;gap:7px;padding:12px}',
    '.card-body strong{font-size:14px;line-height:1.35}.price{color:var(--ruby);font-size:16px;font-weight:850}.price-note{color:var(--muted);font-size:12px}',
    '.more{margin:25px 0;text-align:center;color:var(--muted)}.more a{color:var(--ruby);font-weight:800}',
    'footer{margin-top:42px;padding:19px 0;border-top:1px solid var(--line);color:var(--muted);font-size:13px}',
    '@media(max-width:850px){.grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}}',
    '@media(max-width:600px){.shell{padding:0 12px 20px}.site-header{height:72px;margin:0 -12px;padding:0 17px}.header-left{gap:10px}.header-icon{width:30px}.header-icon svg{width:24px;height:24px}.site-brand strong{font-size:29px}.site-brand small{font-size:7px;letter-spacing:.17em}.site-toolbar{min-height:48px;margin-bottom:7px;padding:5px 0 4px;gap:14px}.count{font-size:12px}.filter-link{min-width:82px;height:34px;padding:0 15px;font-size:12px}.grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}.card{border-radius:12px}.card-body{padding:9px}.card-body strong{font-size:12px}.price{font-size:14px}.visual{aspect-ratio:4/5}}',
    '.site-header a:focus-visible,.card a:focus-visible,.more a:focus-visible{outline:3px solid #b85b78;outline-offset:4px;border-radius:5px}',
    '@media(prefers-reduced-motion:reduce){.visual img{transition:none;animation:none}.card{transition:none}}',
    '</style></head><body><div class="shell">',
    '<header class="site-header" aria-label="Navegación principal">',
    '<div class="header-left"><a class="header-icon" href="' + escapeHtml(categoryActionUrl('abrirMenu')) + '" aria-label="Abrir menú"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18"></path></svg></a><a class="header-icon" href="' + escapeHtml(categoryActionUrl('abrirBusqueda')) + '" aria-label="Buscar productos"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"></circle><path d="m16 16 5 5"></path></svg></a></div>',
    '<a class="site-brand" href="/" aria-label="Sirevya, volver al inicio"><strong>Sirevya</strong><small>Tu estilo, nuestra pasión</small></a>',
    '<a class="header-icon header-cart" href="' + escapeHtml(categoryActionUrl('abrirCarrito')) + '" aria-label="Abrir carrito"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14l1 13H4L5 8Z"></path><path d="M8 8V6a4 4 0 0 1 8 0v2"></path></svg></a>',
    '</header>',
    '<main aria-label="Productos de la categoría"><h1 class="sr-only">' + escapeHtml(category) + '</h1>',
    '<div class="site-toolbar"><span class="count">' + products.length + ' productos</span><a class="filter-link" href="' + escapeHtml(categoryActionUrl('abrirFiltro')) + '" aria-label="Abrir filtros del catálogo">Filtrar</a></div>',
    '<ul class="grid">' + cards + '</ul>' + moreMarkup,
    '<script>(()=>{const header=document.querySelector(".site-header");if(!header)return;let height=0,hidden=0,lastY=Math.max(0,window.scrollY||window.pageYOffset||0),frame=0;function apply(){hidden=Math.max(0,Math.min(height,hidden));header.style.setProperty("--sirevya-category-header-hidden",hidden+"px")}function measure(){const next=header.offsetHeight||header.getBoundingClientRect().height||0;if(next>0)height=next;apply()}function update(){const y=Math.max(0,window.scrollY||window.pageYOffset||0),delta=y-lastY;if(y<=0)hidden=0;else hidden+=delta;lastY=y;apply()}window.addEventListener("scroll",()=>{if(frame)return;frame=requestAnimationFrame(()=>{frame=0;update()})},{passive:true});window.addEventListener("pageshow",()=>{lastY=Math.max(0,window.scrollY||window.pageYOffset||0);measure();hidden=Math.min(height,lastY);apply()});window.addEventListener("resize",measure,{passive:true});if(typeof ResizeObserver==="function"){const observer=new ResizeObserver(measure);observer.observe(header)}measure();hidden=Math.min(height,lastY);apply()})();</script>',
    '<script>(()=>{const cards=[...document.querySelectorAll(".grid .card")];const reduced=window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches===true;if(reduced||!cards.length)return;cards.forEach((card,index)=>{card.style.setProperty("--card-reveal-delay",Math.min((index%2)*24+Math.floor((index%6)/2)*10,58)+"ms");card.classList.add("is-pending")});if(typeof IntersectionObserver!=="function"){cards.forEach(card=>{card.classList.remove("is-pending");card.classList.add("is-visible")});return}const observer=new IntersectionObserver(entries=>{entries.forEach(entry=>{if(!entry.isIntersecting)return;entry.target.classList.remove("is-pending");entry.target.classList.add("is-visible");observer.unobserve(entry.target)})},{threshold:.12,rootMargin:"0px 0px -36px 0px"});cards.forEach(card=>observer.observe(card))})();</script>',
    '</main>',
    '</div></body></html>',
  ];
  return html.join('\n');
}

function jsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function renderProductPage(rawProduct) {
  const product = normalizeProduct(rawProduct);
  const canonical = new URL(productPath(product), SITE_ORIGIN).href;
  const title = truncate(`${product.name} | Sirevya`, 60);
  const description = metaDescription(product);
  const detailUrl = `/?producto=${encodeURIComponent(product.id)}${product.category ? `&categoria=${encodeURIComponent(product.category)}` : ''}`;
  const formattedPrice = product.price == null
    ? ''
    : new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(product.price);
  const imageMarkup = product.image
    ? `<img class="product-image" src="${escapeHtml(product.image)}" alt="${escapeHtml(product.name)}" width="900" height="900" loading="eager" fetchpriority="high" decoding="async">`
    : '<div class="image-placeholder" aria-hidden="true">Sirevya</div>';
  const imageMeta = product.image
    ? `<meta property="og:image" content="${escapeHtml(product.image)}">\n<meta name="twitter:image" content="${escapeHtml(product.image)}">`
    : '';
  const priceMeta = product.price == null
    ? ''
    : `<meta property="product:price:amount" content="${product.price}">\n<meta property="product:price:currency" content="COP">`;
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    description,
    ...(product.image ? { image: [product.image] } : {}),
    ...(product.code ? { sku: product.code } : {}),
    ...(product.category ? { category: product.category } : {}),
    ...(product.price == null ? {} : {
      offers: {
        '@type': 'Offer',
        url: canonical,
        priceCurrency: 'COP',
        price: String(product.price),
        seller: { '@type': 'Organization', name: 'Sirevya' },
      },
    }),
  };
  const categoryRoute = product.category ? safeCategoryPath(product.category) : null;
  const categoryMarkup = product.category
    ? (categoryRoute
      ? `<p class="category"><a href="${escapeHtml(categoryRoute)}">${escapeHtml(product.category)}</a></p>`
      : `<p class="category">${escapeHtml(product.category)}</p>`)
    : '';
  const codeMarkup = product.code
    ? `<p class="code">Referencia: ${escapeHtml(product.code)}</p>`
    : '';
  const priceMarkup = formattedPrice
    ? `<p class="price">${escapeHtml(formattedPrice)}</p>`
    : '<p class="price-note">Consulta el precio vigente en la tienda.</p>';
  const descriptionMarkup = product.description
    ? `<p class="description">${escapeHtml(product.description)}</p>`
    : '<p class="description">Consulta los detalles y opciones de este producto en la tienda Sirevya.</p>';

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="index,follow,max-image-preview:large">
<meta http-equiv="refresh" content="0;url=${escapeHtml(detailUrl)}">
<script>window.location.replace(${jsonForScript(detailUrl)});</script>
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
<link rel="canonical" href="${escapeHtml(canonical)}">
<meta property="og:type" content="product">
<meta property="og:site_name" content="Sirevya">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:url" content="${escapeHtml(canonical)}">
<meta property="og:locale" content="es_CO">
${imageMeta}
${priceMeta}
<meta name="twitter:card" content="${product.image ? 'summary_large_image' : 'summary'}">
<meta name="twitter:title" content="${escapeHtml(title)}">
<meta name="twitter:description" content="${escapeHtml(description)}">
<script type="application/ld+json">${jsonForScript(schema)}</script>
<style>
:root{color-scheme:light;--ink:#2b2830;--muted:#756a70;--wine:#7b1730;--blush:#f8eef1;--paper:#fffafb;--line:#eee3e7}*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.6 Inter,system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif}.shell{max-width:1080px;margin:0 auto;padding:22px}.top{display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--line);padding:8px 0 18px}.brand{font-family:Georgia,serif;font-size:27px;font-style:italic;font-weight:700;color:var(--wine);text-decoration:none}.top a:last-child{color:var(--wine);font-weight:700;text-decoration:none}.product{display:grid;grid-template-columns:minmax(0,1fr) minmax(280px,.85fr);gap:clamp(24px,5vw,64px);align-items:center;padding:clamp(24px,6vw,70px) 0}.visual{min-height:320px;border-radius:22px;background:var(--blush);display:grid;place-items:center;overflow:hidden}.product-image{display:block;width:100%;height:auto;max-height:680px;object-fit:contain}.image-placeholder{padding:50px 20px;color:var(--wine);font:italic 32px Georgia,serif}.category{color:var(--wine);font-size:13px;font-weight:800;letter-spacing:.08em;text-transform:uppercase}.category a{color:inherit;text-decoration:underline;text-decoration-color:#d9b4bf;text-underline-offset:4px}.category a:hover{text-decoration-color:var(--wine)}.title{margin:8px 0 14px;font:700 clamp(32px,5vw,52px)/1.1 Georgia,serif}.description{color:#413b38;white-space:pre-line}.code{color:var(--muted);font-size:13px}.price{margin:20px 0;color:var(--wine);font-size:25px;font-weight:800}.price-note{margin:20px 0;color:var(--muted)}.actions{display:flex;gap:12px;flex-wrap:wrap;margin-top:26px}.button{display:inline-flex;justify-content:center;align-items:center;min-height:48px;padding:12px 20px;border:1px solid var(--wine);border-radius:12px;background:var(--wine);color:#fff;text-decoration:none;font-weight:800}.button.secondary{background:transparent;color:var(--wine)}.note{color:var(--muted);font-size:13px;margin-top:18px}.foot{border-top:1px solid var(--line);padding:18px 0 8px;color:var(--muted);font-size:13px}.foot a{color:var(--wine)}.top a:focus-visible,.category a:focus-visible,.button:focus-visible,.foot a:focus-visible{outline:3px solid #b85b78;outline-offset:4px;border-radius:5px}@media(max-width:700px){.shell{padding:14px}.product{grid-template-columns:1fr;gap:20px;padding:24px 0}.visual{min-height:240px}.title{font-size:34px}.actions{display:grid}.button{width:100%}}
</style>
</head>
<body>
<div class="shell">
<header class="top"><a class="brand" href="/" aria-label="Sirevya, volver al inicio">Sirevya</a><a href="/">Volver a la tienda</a></header>
<main class="product">
<div class="visual">${imageMarkup}</div>
<article>
${categoryMarkup}
<h1 class="title">${escapeHtml(product.name)}</h1>
${descriptionMarkup}
${codeMarkup}
${priceMarkup}
<p class="note">Abriendo el producto para seleccionar color y talla y continuar con la compra…</p>
<noscript><p><a href="${escapeHtml(detailUrl)}">Continuar a la compra del producto</a></p></noscript>
</article>
</main>
<footer class="foot"><a href="/preguntas-frecuentes.html">Preguntas frecuentes</a> · <a href="/cambios-devoluciones.html">Cambios y devoluciones</a> · <a href="/politica-privacidad.html">Privacidad</a></footer>
</div>
</body>
</html>
`;
}

function decodeXml(value) {
  return String(value).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
}

function escapeXml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

export function mergeSitemap(staticSitemap, productUrls, categoryUrls = []) {
  const staticUrls = [];
  for (const match of String(staticSitemap).matchAll(/<loc>\s*([^<]+)\s*<\/loc>/gi)) {
    let url;
    try {
      url = new URL(decodeXml(match[1].trim()));
    } catch {
      throw new Error('El sitemap base contiene una URL inválida.');
    }
    if (url.origin !== SITE_ORIGIN || url.search || url.hash) {
      throw new Error('El sitemap base contiene una URL fuera del dominio canónico.');
    }
    staticUrls.push(url.href);
  }
  if (!staticUrls.length) throw new Error('El sitemap base no contiene páginas públicas.');
  const urls = [...new Set(staticUrls)];
  for (const productUrl of [...productUrls].sort()) {
    const parsed = new URL(productUrl);
    if (parsed.origin !== SITE_ORIGIN || !parsed.pathname.startsWith(PRODUCT_PATH_PREFIX) || parsed.search || parsed.hash) {
      throw new Error('Se rechazó una ruta de producto fuera del formato canónico.');
    }
    if (!urls.includes(parsed.href)) urls.push(parsed.href);
  }
  for (const categoryUrl of [...categoryUrls].sort()) {
    const parsed = new URL(categoryUrl);
    if (parsed.origin !== SITE_ORIGIN || !/^\/categorias\/[a-z0-9]+(?:-[a-z0-9]+)*\/$/.test(parsed.pathname) || parsed.search || parsed.hash) {
      throw new Error('Se rechazó una ruta de categoría fuera del formato canónico.');
    }
    if (!urls.includes(parsed.href)) urls.push(parsed.href);
  }
  if (urls.length > MAX_SITEMAP_URLS) throw new Error('El sitemap supera el límite de 50.000 URLs.');
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + urls.map(url => '  <url><loc>' + escapeXml(url) + '</loc></url>').join('\n')
    + '\n</urlset>\n';
}

export function readPublicSupabaseConfig(indexHtml) {
  const matchConstant = name => {
    const match = String(indexHtml).match(new RegExp(`\\bconst\\s+${name}\\s*=\\s*(['\"])(.*?)\\1\\s*;`));
    return match?.[2] ?? '';
  };
  const rawUrl = matchConstant('SUPABASE_URL').trim();
  const anonKey = matchConstant('SUPABASE_KEY').trim();
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('No se pudo leer la configuración pública de Supabase desde index.html.');
  }
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.supabase.co') || url.username || url.password || !anonKey) {
    throw new Error('La configuración pública de Supabase no cumple el formato HTTPS esperado.');
  }
  return { url: url.origin, anonKey };
}

export async function fetchPublicCatalog({ url, anonKey, fetchImpl = fetch, pageSize = PAGE_SIZE, maxRows = MAX_ROWS }) {
  const endpoint = `${String(url).replace(/\/+$/, '')}/rest/v1/rpc/${PUBLIC_CATALOG_RPC}`;
  const rows = [];
  let offset = 0;
  while (offset < maxRows) {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: {
        apikey: anonKey,
        authorization: `Bearer ${anonKey}`,
        'content-type': 'application/json',
        'range-unit': 'items',
        range: `${offset}-${offset + pageSize - 1}`,
        prefer: 'count=exact',
      },
      body: '{}',
      ...(typeof AbortSignal?.timeout === 'function' ? { signal: AbortSignal.timeout(20000) } : {}),
    });
    if (!response.ok) throw new Error(`No se pudo leer el catálogo público (HTTP ${response.status}).`);
    const batch = await response.json();
    if (!Array.isArray(batch) || batch.length > pageSize) throw new Error('La RPC pública devolvió una respuesta no paginada válida.');
    const range = response.headers.get('content-range');
    if (range === '*/0' && offset === 0 && batch.length === 0) return rows;
    const rangeMatch = range?.match(/^(\d+)-(\d+|\*)\/(\d+|\*)$/);
    if (!rangeMatch || rangeMatch[3] === '*') throw new Error('La RPC pública no confirmó el conteo exacto del catálogo; no se genera un sitemap posiblemente incompleto.');
    if (Number(rangeMatch[1]) !== offset) {
      throw new Error('La paginación del catálogo público devolvió un rango inesperado.');
    }
    const total = Number(rangeMatch[3]);
    if (!Number.isSafeInteger(total) || total < 0 || total > maxRows) throw new Error('El conteo del catálogo público es inválido o supera el límite de seguridad.');
    if (total === 0 && batch.length === 0 && offset === 0) return rows;
    if (!batch.length || (rangeMatch[2] !== '*' && Number(rangeMatch[2]) - offset + 1 !== batch.length)) {
      throw new Error('La paginación del catálogo público no coincide con el rango confirmado.');
    }
    rows.push(...batch);
    if (rows.length > maxRows) throw new Error('El catálogo público supera el límite de seguridad de 100.000 filas.');
    if (rows.length >= total) {
      if (rows.length !== total) throw new Error('La paginación no coincide con el conteo total anunciado.');
      return rows;
    }
    offset += batch.length;
  }
  throw new Error('El catálogo público supera el límite de seguridad de 100.000 filas.');
}

async function copySandboxStaticFiles(root, outDir) {
  const sourceDir = path.join(root, 'sandbox');
  const targetDir = path.join(outDir, 'sandbox');
  await fs.mkdir(targetDir, { recursive: true });
  for (const filename of SANDBOX_STATIC_FILES) {
    try {
      await fs.copyFile(path.join(sourceDir, filename), path.join(targetDir, filename));
    } catch (error) {
      if (error?.code === 'ENOENT') throw new Error(`Falta el archivo estático Sandbox requerido: ${filename}.`);
      throw error;
    }
  }
}

async function copyStaticFiles(root, outDir) {
  for (const filename of STATIC_FILES) {
    const source = path.join(root, filename);
    try {
      const target = path.join(outDir, filename);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.copyFile(source, target);
    } catch (error) {
      if (error?.code === 'ENOENT') throw new Error(`Falta el archivo estático requerido: ${filename}.`);
      throw error;
    }
  }
  await fs.cp(path.join(root, 'assets'), path.join(outDir, 'assets'), { recursive: true, errorOnExist: true });
  await copySandboxStaticFiles(root, outDir);
  await fs.writeFile(path.join(outDir, '.nojekyll'), '', 'utf8');
}

export async function buildSite({ root = REPO_ROOT, outDir, products }) {
  if (!outDir) throw new Error('Indica un directorio de salida vacío.');
  const resolvedRoot = path.resolve(root);
  const resolvedOut = path.resolve(outDir);
  if (resolvedOut === resolvedRoot || resolvedRoot.startsWith(resolvedOut + path.sep)) {
    throw new Error('El directorio de salida no puede ser la raíz del repositorio ni contenerla.');
  }
  await fs.mkdir(resolvedOut, { recursive: true });
  if ((await fs.readdir(resolvedOut)).length) throw new Error('El directorio de salida debe estar vacío; no se sobrescriben archivos existentes.');
  if (!Array.isArray(products)) throw new Error('Se requiere el arreglo del catálogo público.');
  if (products.length > MAX_SITEMAP_URLS - 10) throw new Error('El catálogo supera el límite de páginas de sitemap admitido.');

  const allNormalized = products.map(normalizeProduct);
  const ids = new Set();
  for (const product of allNormalized) {
    if (ids.has(product.id)) throw new Error('El catálogo público contiene IDs duplicados.');
    ids.add(product.id);
  }
  const indexHtml = await fs.readFile(path.join(resolvedRoot, 'index.html'), 'utf8');
  const knownExhaustedProductIds = readKnownExhaustedProductIds(indexHtml);
  const publicProducts = products.filter((row, index) =>
    allNormalized[index].availableStock > 0 && !knownExhaustedProductIds.has(allNormalized[index].id)
  );
  const normalized = allNormalized.filter(product =>
    product.availableStock > 0 && !knownExhaustedProductIds.has(product.id)
  );

  await copyStaticFiles(resolvedRoot, resolvedOut);
  const urls = [];
  for (let index = 0; index < normalized.length; index += 1) {
    const product = normalized[index];
    const route = productPath(product);
    const pagePath = path.join(resolvedOut, route.slice(1), 'index.html');
    await fs.mkdir(path.dirname(pagePath), { recursive: true });
    await fs.writeFile(pagePath, renderProductPage(publicProducts[index]), 'utf8');
    urls.push(new URL(route, SITE_ORIGIN).href);
  }

  const categoryGroups = new Map();
  for (const product of publicProducts) {
    const normalizedProduct = normalizeProduct(product);
    if (!normalizedProduct.category) continue;
    const key = categoryKey(normalizedProduct.category);
    if (!categoryGroups.has(key)) categoryGroups.set(key, { name: normalizedProduct.category, products: [] });
    categoryGroups.get(key).products.push(product);
  }

  const categorySlugs = new Map();
  const categoryUrls = [];
  let skippedCategoryCount = 0;
  for (const group of categoryGroups.values()) {
    const route = safeCategoryPath(group.name);
    if (!route) {
      skippedCategoryCount += 1;
      continue;
    }
    const key = categoryKey(group.name);
    const priorKey = categorySlugs.get(route);
    if (priorKey && priorKey !== key) {
      throw new Error('Dos categorías públicas producen la misma ruta canónica: ' + group.name + '.');
    }
    categorySlugs.set(route, key);
    const pagePath = path.join(resolvedOut, route.slice(1), 'index.html');
    await fs.mkdir(path.dirname(pagePath), { recursive: true });
    await fs.writeFile(pagePath, renderCategoryPage(group.name, group.products, knownExhaustedProductIds), 'utf8');
    categoryUrls.push(new URL(route, SITE_ORIGIN).href);
  }

  const originalSitemap = await fs.readFile(path.join(resolvedRoot, 'sitemap.xml'), 'utf8');
  const sitemap = mergeSitemap(originalSitemap, urls, categoryUrls);
  await fs.writeFile(path.join(resolvedOut, 'sitemap.xml'), sitemap, 'utf8');
  return {
    productCount: normalized.length,
    excludedOutOfStockCount: products.length - normalized.length,
    categoryCount: categoryUrls.length,
    skippedCategoryCount,
    sitemapUrlCount: [...sitemap.matchAll(/<loc>/g)].length,
    outDir: resolvedOut,
  };
}
function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--out-dir') options.outDir = argv[++index];
    else if (arg === '--fixture') options.fixture = argv[++index];
    else throw new Error(`Argumento no reconocido: ${arg}`);
  }
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!options.outDir) throw new Error('Uso: node scripts/generate_product_seo.mjs --out-dir <directorio> [--fixture <json>]');
  let products;
  if (options.fixture) {
    const fixturePath = path.resolve(REPO_ROOT, options.fixture);
    products = JSON.parse(await fs.readFile(fixturePath, 'utf8'));
  } else {
    const indexHtml = await fs.readFile(path.join(REPO_ROOT, 'index.html'), 'utf8');
    const config = readPublicSupabaseConfig(indexHtml);
    products = await fetchPublicCatalog(config);
  }
  const outDir = path.resolve(REPO_ROOT, options.outDir);
  const result = await buildSite({ root: REPO_ROOT, outDir, products });
  console.log(`Generadas ${result.productCount} páginas públicas de producto; ${result.excludedOutOfStockCount} agotados omitidos; sitemap con ${result.sitemapUrlCount} URLs.`);
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : 'Falló la generación del sitio SEO.');
    process.exitCode = 1;
  });
}
