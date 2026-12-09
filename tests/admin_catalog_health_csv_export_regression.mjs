import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../admin/catalog-health-panel.js', import.meta.url), 'utf8');
const sandbox = { window: {}, Number, String, Map, Set, Object, Array, URL };
vm.runInNewContext(source, sandbox);
const api = sandbox.window.SirevyaCatalogHealth;
assert.equal(typeof api?.buildIssuesCsv, 'function', 'the read-only catalog audit exposes a CSV builder');

const report = api.analyze([
  {
    id: '1', name: ' =HYPERLINK("https://evil.example","Abrir")', code: '+CMD| /C calc',
    sale_price: 0, category: 'Corsets', image_url: '/media/one.webp', quantity: 1
  },
  {
    id: '2', name: 'Body "Noche"\nEdición', code: 'BODY-02',
    sale_price: 45000, category: 'Bodys', image_url: '/media/two.webp', quantity: 2
  }
]);
const allCsv = api.buildIssuesCsv(report);
assert.equal(allCsv.charCodeAt(0), 0xfeff, 'CSV begins with a UTF-8 BOM for spreadsheet compatibility');
assert.ok(allCsv.includes('\r\n'), 'CSV uses CRLF row separators');
assert.ok(allCsv.includes('"\'=HYPERLINK(""https://evil.example"",""Abrir"")"'),
  'formula-like product names are neutralized before spreadsheet import');
assert.ok(allCsv.includes('"\'+CMD| /C calc"'),
  'formula-like SKU values are neutralized before spreadsheet import');
const multilineCsv = api.buildIssuesCsv({
  issues: [{
    productName: 'Body "Noche"\nEdición',
    productCode: 'BODY-02',
    label: 'Detalle con salto',
    code: 'custom_issue',
    severity: 'warning'
  }]
});
assert.ok(multilineCsv.includes('"Body ""Noche""\nEdición"'),
  'raw multiline CSV values preserve newlines inside correctly quoted fields');
assert.ok(allCsv.includes('"Precio por revisar"'), 'the export includes the issue label');
const variantCsv = api.buildIssuesCsv({
  issues: [{
    productName: 'Corset con variantes',
    productCode: 'VAR-01',
    label: 'Color de variante con HEX inválido',
    detail: 'Azul petróleo / M · HEX: rgb(20,30,40)',
    code: 'invalid_variant_hex',
    severity: 'error'
  }]
});
assert.ok(variantCsv.includes('"Azul petróleo / M · HEX: rgb(20,30,40)"'),
  'CSV export includes the actionable variant color, size and invalid HEX detail');
const malformedVariantCsv = api.buildIssuesCsv({
  issues: [{
    productName: 'Producto con metadatos ilegibles',
    productCode: 'VAR-BAD-01',
    label: 'Metadatos de variante ilegibles',
    detail: 'Fila 2: no se pudieron leer color, talla o HEX.',
    code: 'malformed_variant_metadata',
    severity: 'error'
  }]
});
assert.ok(malformedVariantCsv.includes('"Fila 2: no se pudieron leer color, talla o HEX."'),
  'CSV export includes the reason and row for malformed variant metadata');
assert.ok(!allCsv.includes('"Producto sin nombre"'), 'valid names are not replaced in the export');

const filtered = api.buildIssuesCsv(report, 'invalid_price');
assert.ok(filtered.includes('"Precio por revisar"'), 'selected issue filter is respected');
assert.ok(!filtered.includes('"Body ""Noche""'), 'rows outside the selected filter are excluded');
const emptyCsv = api.buildIssuesCsv({ issues: [] });
assert.equal(emptyCsv.charCodeAt(0), 0xfeff, 'an empty report keeps the UTF-8 BOM');
assert.ok(emptyCsv.includes('"Producto","Referencia / SKU","Incidencia","Detalle","Código","Severidad"'),
  'an empty report still returns the CSV header');
assert.ok(emptyCsv.endsWith('\r\n'), 'an empty report still ends with a CSV row separator');

assert.match(source, /Exportar CSV/);
assert.match(source, /aria-label', 'Exportar las incidencias filtradas a un archivo CSV'/);
assert.match(source, /aria-live', 'polite'/, 'export feedback is announced to assistive technology');
assert.match(source, /CSV generado\. Revisa las descargas de tu navegador\./);
assert.match(source, /sirevya-auditoria-catalogo-/);
assert.match(source, /URL\.revokeObjectURL/);
assert.doesNotMatch(source, /\bfetch\s*\(|\.rpc\s*\(|localStorage|sessionStorage|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM/i,
  'CSV export remains local and read-only');
console.log('PASS admin_catalog_health_csv_export_regression: UTF-8 BOM, CRLF, quoting, formula injection guard, filter scope and read-only export.');
