import assert from 'node:assert/strict';
import fs from 'node:fs';

const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../admin-sirevya-official-finish.css', import.meta.url), 'utf8');

function detailsBlock(id) {
  const start = admin.indexOf(`<details class="ordersFilterDisclosure" id="${id}"`);
  assert.ok(start >= 0, `missing collapsible panel ${id}`);
  const end = admin.indexOf('</details>', start);
  assert.ok(end > start, `unclosed collapsible panel ${id}`);
  const openingEnd = admin.indexOf('>', start);
  const opening = admin.slice(start, openingEnd + 1);
  assert.doesNotMatch(opening, /\\sopen(?:\\s|>)/, `${id} starts collapsed to save screen space`);
  return admin.slice(start, end + '</details>'.length);
}

const cod = detailsBlock('codOrdersFiltersDisclosure');
assert.match(cod, /Buscar y filtrar pedidos/);
assert.match(cod, /Contraentrega/);
assert.match(cod, /id="buscarPedido"/);
assert.match(cod, /oninput="cambiarFiltroPedidos\\(\\)"/);
for (const id of ['filtroPedidoEstado', 'ordersFromDate', 'ordersToDate', 'ordersCityFilter', 'ordersPaymentFilter']) {
  assert.ok(cod.includes(`id="${id}"`), `COD filter ${id} remains inside its collapsible panel`);
}
assert.match(cod, /onclick="limpiarFiltrosPedidos\\(\\)"/);
assert.ok(admin.indexOf('id="ordersLoadStatus"') > admin.indexOf('</details>', admin.indexOf('id="codOrdersFiltersDisclosure"')),
  'COD order statuses remain outside the collapsible search and filter panel');
assert.ok(admin.indexOf('id="listaPedidos"') > admin.indexOf('</details>', admin.indexOf('id="codOrdersFiltersDisclosure"')),
  'COD order list remains visible outside the collapsible search and filter panel');

const wompi = detailsBlock('wompiOrdersFiltersDisclosure');
assert.match(wompi, /Buscar y filtrar pedidos/);
assert.match(wompi, /Wompi/);
assert.match(wompi, /id="wompiOrdersSearch"/);
assert.match(wompi, /oninput="changeWompiOrdersFilter\\(\\)"/);
assert.match(wompi, /id="wompiOrdersStatusFilter"/);
assert.match(wompi, /onclick="clearWompiOrdersFilters\\(\\)"/);
assert.ok(admin.indexOf('id="wompiOrdersResultsSummary"') > admin.indexOf('</details>', admin.indexOf('id="wompiOrdersFiltersDisclosure"')),
  'Wompi results summary remains visible outside the collapsible panel');
assert.ok(admin.indexOf('id="wompiOrdersList"') > admin.indexOf('</details>', admin.indexOf('id="wompiOrdersFiltersDisclosure"')),
  'Wompi order list remains visible outside the collapsible panel');

assert.match(css, /\\.ordersFilterDisclosure\\s*\\{/);
assert.match(css, /\\.ordersFilterDisclosure\\[open\\]\\s*>\\s*summary/);
assert.match(css, /\\.ordersFilterDisclosure\\s*>\\s*summary:focus-visible/);
assert.match(admin, /admin-sirevya-official-finish\\.css\\?v=20261211-orders-filters-disclosure1/);

console.log('admin_order_filters_collapsible_regression: PASS (COD and Wompi search/filter controls collapse independently; order lists, summaries, and existing handlers remain intact).');
