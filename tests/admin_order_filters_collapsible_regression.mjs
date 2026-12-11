import assert from "node:assert/strict";
import fs from "node:fs";

const admin = fs.readFileSync(new URL("../admin.html", import.meta.url), "utf8");
const css = fs.readFileSync(new URL("../admin-sirevya-official-finish.css", import.meta.url), "utf8");

function detailsBlock(id) {
  const start = admin.indexOf('<details class="ordersFilterDisclosure" id="' + id + '"');
  assert.ok(start >= 0, "missing collapsible panel " + id);
  const end = admin.indexOf("</details>", start);
  assert.ok(end > start, "unclosed collapsible panel " + id);
  const openingEnd = admin.indexOf(">", start);
  const opening = admin.slice(start, openingEnd + 1);
  assert.equal(opening.includes(" open"), false, id + " starts collapsed");
  return admin.slice(start, end + "</details>".length);
}

const cod = detailsBlock("codOrdersFiltersDisclosure");
assert.ok(cod.includes("Buscar y filtrar pedidos"));
assert.ok(cod.includes("Contraentrega"));
assert.ok(cod.includes('id="buscarPedido"'));
assert.ok(cod.includes('oninput="cambiarFiltroPedidos()"'));
for (const id of ["filtroPedidoEstado", "ordersFromDate", "ordersToDate", "ordersCityFilter", "ordersPaymentFilter"]) {
  assert.ok(cod.includes('id="' + id + '"'), "COD filter remains inside panel: " + id);
}
assert.ok(cod.includes('onclick="limpiarFiltrosPedidos()"'));
const codPanelEnd = admin.indexOf("</details>", admin.indexOf('id="codOrdersFiltersDisclosure"'));
assert.ok(admin.indexOf('id="ordersLoadStatus"') > codPanelEnd, "COD status remains outside collapsible filters");
assert.ok(admin.indexOf('id="listaPedidos"') > codPanelEnd, "COD order list remains outside collapsible filters");

const wompi = detailsBlock("wompiOrdersFiltersDisclosure");
assert.ok(wompi.includes("Buscar y filtrar pedidos"));
assert.ok(wompi.includes("Wompi"));
assert.ok(wompi.includes('id="wompiOrdersSearch"'));
assert.ok(wompi.includes('oninput="changeWompiOrdersFilter()"'));
assert.ok(wompi.includes('id="wompiOrdersStatusFilter"'));
assert.ok(wompi.includes('onclick="clearWompiOrdersFilters()"'));
const wompiPanelEnd = admin.indexOf("</details>", admin.indexOf('id="wompiOrdersFiltersDisclosure"'));
assert.ok(admin.indexOf('id="wompiOrdersResultsSummary"') > wompiPanelEnd, "Wompi summary remains outside collapsible filters");
assert.ok(admin.indexOf('id="wompiOrdersList"') > wompiPanelEnd, "Wompi order list remains outside collapsible filters");

assert.ok(css.includes(".ordersFilterDisclosure {"));
assert.ok(css.includes(".ordersFilterDisclosure[open] > summary"));
assert.ok(css.includes(".ordersFilterDisclosure > summary:focus-visible"));
assert.ok(admin.includes("admin-sirevya-official-finish.css?v=20261211-orders-filters-disclosure1"));

console.log("admin_order_filters_collapsible_regression: PASS (COD and Wompi filters collapse independently; order lists and existing handlers remain intact).");
