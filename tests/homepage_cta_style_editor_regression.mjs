// Regresión del PR #411: «Estilo de botones de portada».
// Verifica el contrato JS del editor de portada (Producción y Sandbox) y del
// storefront para `cta_style` {fill, border} en formato HEX #RRGGBB:
// - configuraciones antiguas (sin cta_style) usan el rojo vino predeterminado;
// - un HEX inválido nunca se guarda ni se aplica;
// - los dos CTA comparten la configuración; «Ver más» no se ve afectado.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

function sliceFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `No se encontró ${name}`);
  // Salta los parámetros (pueden contener valores por defecto con llaves).
  let paren = 0;
  let cursor = source.indexOf('(', start);
  for (; cursor < source.length; cursor += 1) {
    if (source[cursor] === '(') paren += 1;
    else if (source[cursor] === ')') { paren -= 1; if (paren === 0) break; }
  }
  const open = source.indexOf('{', cursor);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`${name} sin cierre`);
}

function sliceConst(source, name) {
  const start = source.indexOf(`const ${name}`);
  assert.ok(start >= 0, `No se encontró const ${name}`);
  const end = source.indexOf(';\n', start);
  return source.slice(start, end + 1);
}

function loadAdminContract(source) {
  const code = [
    sliceConst(source, 'CTA_STYLE_DEFAULTS'),
    sliceConst(source, 'CTA_STYLE_FIELDS'),
    sliceConst(source, 'HEX_COLOR_RE'),
    sliceFunction(source, 'normalizeCtaStyle')
  ].join('\n');
  return new Function(`${code}\nreturn { CTA_STYLE_DEFAULTS, normalizeCtaStyle };`)();
}

function loadStorefrontNormalizer(source) {
  const code = [
    'const LINK_TYPES = new Set(["none","catalog","product","category","section","url"]);',
    'const SECTION_KEYS = new Set(["best_sellers","promotions","discounts","special_offers"]);',
    'const sortRows = rows => rows.slice().sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0));',
    sliceFunction(source, 'normalizeConfig')
  ].join('\n');
  const localDefaults = source.match(/const ctaDefaults = Object\.freeze\(\{ fill: '(#[0-9a-f]{6})', border: '(#[0-9a-f]{6})' \}\);/g) || [];
  return { normalizeConfig: new Function(`${code}\nreturn normalizeConfig;`)(), localDefaults };
}

const legacyValue = () => ({ version: 1, slide_interval_ms: 7000, banners: [], categories: [], sections: [] });

for (const [label, file] of [['production', '../admin/_assets/_storefront-homepage-admin.js'], ['sandbox', '../sandbox/_assets/_storefront-homepage-admin.js']]) {
  const editor = read(file);
  const { CTA_STYLE_DEFAULTS, normalizeCtaStyle } = loadAdminContract(editor);
  assert.deepEqual({ ...CTA_STYLE_DEFAULTS }, { fill: '#7b1730', border: '#5b1024' }, `${label}: valores vino predeterminados`);

  // Configuraciones antiguas → predeterminados.
  assert.deepEqual(normalizeCtaStyle(undefined), { fill: '#7b1730', border: '#5b1024' }, `${label}: sin cta_style usa el vino`);
  assert.deepEqual(normalizeCtaStyle(null), { fill: '#7b1730', border: '#5b1024' }, `${label}: null usa el vino`);
  assert.deepEqual(normalizeCtaStyle({ fill: '#1A2B3C' }), { fill: '#1a2b3c', border: '#5b1024' }, `${label}: HEX en mayúsculas se normaliza y falta border → predeterminado`);
  assert.deepEqual(normalizeCtaStyle({ fill: '#12345', border: '#0A0B0C' }), { fill: '#7b1730', border: '#0a0b0c' }, `${label}: HEX inválido en lectura no bloquea el editor`);
  assert.deepEqual(normalizeCtaStyle({ fill: '#1a2b3c', border: '#0a0b0c' }, { strict: true }), { fill: '#1a2b3c', border: '#0a0b0c' }, `${label}: valores válidos en modo estricto`);

  // Modo estricto (guardado): rechaza cualquier HEX inválido o forma desconocida.
  for (const bad of [
    { fill: '#12345', border: '#5b1024' },
    { fill: 'red', border: '#5b1024' },
    { fill: '#7b1730 ', border: '#5b1024' },
    { fill: '#7b1730;', border: '#5b1024' },
    { fill: '#7b1730', border: 12 },
    { fill: '#7b1730', border: null },
    { fill: '#7b1730' },
    { fill: '#7b1730', border: '#5b1024', glow: '#ffffff' },
    []
  ]) {
    assert.throws(() => normalizeCtaStyle(bad, { strict: true }), /HEX #RRGGBB|fill y border/, `${label}: ${JSON.stringify(bad)} debe rechazarse al guardar`);
  }
  assert.throws(() => normalizeCtaStyle('#7b1730', { strict: true }), /fill y border/, `${label}: string raíz rechazado`);

  // Contrato del editor.
  assert.match(editor, /,'cta_style'\]\.includes\(key\)/, `${label}: allowlist raíz admite cta_style`);
  assert.match(editor, /const ctaStyle = normalizeCtaStyle\(raw\.cta_style, \{ strict: true \}\);[\s\S]*cta_style: ctaStyle/, `${label}: lectura remota valida cta_style`);
  assert.match(editor, /cta_style: normalizeCtaStyle\(state\.data\.cta_style, \{ strict: true \}\)/, `${label}: el guardado envía cta_style validado`);
  assert.match(editor, /cta_style: \{ \.\.\.CTA_STYLE_DEFAULTS \}/, `${label}: borrador local con vino predeterminado`);
  assert.match(editor, /clone\.cta_style = normalizeCtaStyle\(clone\.cta_style\);/, `${label}: borrador local antiguo se completa`);
  assert.match(editor, /create\('h2', '', 'Estilo de botones de portada'\)/, `${label}: sección identificable`);
  assert.match(editor, /create\(input'?\)|create\('input'\)/, `${label}: usa create`);
  assert.match(editor, /color\.type = 'color';/, `${label}: selector visual de color`);
  assert.match(editor, /hex\.dataset\.collection = 'cta_style';/, `${label}: campo HEX sincronizado por collection`);
  assert.match(editor, /hex\.dataset\.field = key;/, `${label}: campo HEX sincronizado por clave`);
  assert.match(editor, /ctaStylePreviewNode\('hero', 'Ver colección'\), ctaStylePreviewNode\('promo', 'Ver promoción'\)/, `${label}: vista previa de los dos botones`);
  assert.match(editor, /hexInput\.setAttribute\('aria-invalid', 'true'\);/, `${label}: HEX inválido marcado y no aplicado`);
  assert.match(editor, /addEventListener\('input', event => \{\n\s*const colorInput = event\.target\.closest\('input\[type="color"\]\[data-cta-style-color\]'\)/, `${label}: vista previa inmediata con el selector`);
  assert.match(editor, /collection === 'cta_style'/, `${label}: manejador de cambios del HEX`);
  if (label === 'production') assert.doesNotMatch(editor, /editorContent\.addEventListener\('input'/, 'el texto no redibuja la portada por pulsación');
  assert.match(editor, /Ver más» de las colecciones no cambia/, `${label}: explica que «Ver más» no cambia`);
}

// El editor debe reflejar el estado real: ambas migraciones ya están aplicadas.
// No debe seguir mostrando mensajes que indiquen que requieren autorización o están pendientes.
const productionEditor = read('../admin/_assets/_storefront-homepage-admin.js');
assert.match(productionEditor, /Modo conectado: los cambios se guardan en Supabase Producción al pulsar Guardar Producción/,
  'Producción identifica el guardado conectado y la verificación posterior');
assert.match(productionEditor, /La configuración de colores está instalada en Producción/,
  'Los errores de contrato ya no presentan la migración como pendiente');
assert.doesNotMatch(productionEditor, /Requiere autorización para guardarse en Supabase|20261229043000_homepage_cta_style\.sql|aún no está autorizada/i,
  'Producción no muestra avisos de migración pendiente');
assert.match(productionEditor, /const ctaPendingMigration = \/STOREFRONT_HOMEPAGE_\(CONFIG_INVALID_ROOT\|CTA_STYLE_\\w\+_INVALID\)\/i/,
  'Se conserva la detección de errores de contrato/validación CTA');

const sandboxEditor = read('../sandbox/_assets/_storefront-homepage-admin.js');
assert.match(sandboxEditor, /Modo conectado: los cambios se guardan en Supabase Sandbox al pulsar Guardar Sandbox/,
  'Sandbox identifica el guardado conectado y la verificación posterior');
assert.doesNotMatch(sandboxEditor, /20261229050000_sandbox_homepage_cta_style\.sql|aún no está aplicada/i,
  'Sandbox no muestra avisos de migración pendiente');
for (const [label, editor] of [['production', productionEditor], ['sandbox', sandboxEditor]]) {
  assert.match(editor, /function handleCtaColorInput\(colorInput\) \{[\s\S]*?if \(current\[field\] !== nextValue\) \{[\s\S]*?markDirty\(\);/,
    `${label}: el selector de color nativo marca el borrador como modificado`);
}

for (const [label, file] of [['production', '../storefront-homepage.js'], ['sandbox', '../sandbox/storefront-homepage.js']]) {
  const renderer = read(file);
  const { normalizeConfig, localDefaults } = loadStorefrontNormalizer(renderer);
  assert.equal(localDefaults.length, 2, `${label}: storefront con vino predeterminado en normalizeConfig y applyHomepageCtaStyle`);
  for (const line of localDefaults) assert.ok(line.includes("fill: '#7b1730', border: '#5b1024'"), `${label}: predeterminado vino #7b1730/#5b1024`);
  const legacy = normalizeConfig(legacyValue());
  assert.deepEqual(legacy.cta_style, { fill: '#7b1730', border: '#5b1024' }, `${label}: configuración antigua sin cta_style`);
  const custom = normalizeConfig({ ...legacyValue(), cta_style: { fill: '#1A2B3C', border: '#0A0B0C' } });
  assert.deepEqual(custom.cta_style, { fill: '#1a2b3c', border: '#0a0b0c' }, `${label}: colores válidos normalizados a minúsculas`);
  const partial = normalizeConfig({ ...legacyValue(), cta_style: { fill: 'javascript:alert(1)', border: '#5B1024' } });
  assert.deepEqual(partial.cta_style, { fill: '#7b1730', border: '#5b1024' }, `${label}: valores inválidos en base de datos se sustituyen por el vino`);
  assert.match(renderer, /function applyHomepageCtaStyle\(\) \{[\s\S]*setProperty\('--sirevya-home-cta-fill', hex\(style\.fill, ctaDefaults\.fill\)\)[\s\S]*setProperty\('--sirevya-home-cta-border', hex\(style\.border, ctaDefaults\.border\)\)/,
    `${label}: aplica las variables CSS de los CTA`);
  assert.match(renderer, /function renderHomepage\(\) \{\n\s*if \(!homepageConfig\) return hideHomepage\(\);\n\s*applyHomepageCtaStyle\(\);/, `${label}: se aplica en cada render`);
}

const css = read('../sirevya-gold-redesign.css');
assert.match(css, /--sirevya-home-cta-fill: #7b1730;/, 'CSS predeterminado vino');
assert.match(css, /--sirevya-home-cta-border: #5b1024;/, 'CSS predeterminado borde');
assert.match(css, /#seasonalPromoCta\.sirevyaPromoCta \{\n\s*border: 1px solid var\(--sirevya-home-cta-border, #5b1024\)/, 'El CTA de la promoción comparte la configuración');
const index = read('../index.html');
assert.match(index, /sirevya-gold-redesign\.css\?v=20261229-black-product-prices-gold-shipping1/, 'cache bust del CSS actualizado');

console.log('homepage_cta_style_editor_regression: PASS (cta_style compatible con configs antiguas, validación HEX, editor Producción/Sandbox, storefront)');
