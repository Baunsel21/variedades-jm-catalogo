import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const block = source.match(/<style id="sirevya-clean-two-column-catalog-cards">([\s\S]*?)<\/style>/)?.[1];
assert.ok(block, 'Debe existir el bloque final de tarjetas limpias del catálogo.');

const narrowRule = block.match(/@media\s*\(max-width:\s*390px\)\s*\{([\s\S]*?)\n\}/)?.[1] || '';
assert.match(narrowRule, /#grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)\s*!important/s,
  'En móviles estrechos el catálogo debe mantener dos productos por fila.');

const previousOneColumn = source.lastIndexOf('#grid { grid-template-columns:1fr!important; }');
const finalOverride = source.indexOf('id="sirevya-clean-two-column-catalog-cards"');
assert.ok(previousOneColumn >= 0 && finalOverride > previousOneColumn,
  'La regla final debe corregir el antiguo override de una columna.');

assert.match(block, /#grid \.card \.buyRow[\s\S]*?#grid \.card \.cardColorsOnly[\s\S]*?display:\s*none\s*!important/s,
  'Las tarjetas del catálogo no deben mostrar botones de compra rápida ni muestras de color.');
assert.match(source, /#productDetailModal \.detailPurchaseActions[\s\S]{0,500}\.detailAdd/,
  'La ficha de producto conserva sus acciones de compra.');
assert.match(source, /#productDetailModal \.detailPurchaseActions[\s\S]{0,700}\.detailBuyNow/,
  'La ficha de producto conserva la opción de compra inmediata.');

console.log('PASS: narrow mobile catalog stays two-column, cards show only image/name/price, product detail purchase actions remain available.');
