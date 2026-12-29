import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

assert.match(source, /id="filterMinPrice"[^>]*type="number"/, 'El filtro permite definir precio mínimo en COP.');
assert.match(source, /id="filterMaxPrice"[^>]*type="number"/, 'El filtro permite definir precio máximo en COP.');
assert.match(source, /function updateCatalogPriceFilter\(\)/, 'El rango valida y aplica sus límites.');
assert.match(source, /catalogPriceMin!==null&&\(price===null\|\|price<catalogPriceMin\)/);
assert.match(source, /catalogPriceMax!==null&&\(price===null\|\|price>catalogPriceMax\)/);
assert.match(source, /if\(!productIsPubliclyPurchasable\(p\)\)return false/, 'Los agotados continúan excluidos antes de aplicar los filtros.');
assert.match(source, /function clearCatalogFilters\(\)/, 'La acción de limpiar filtros se conserva.');
assert.match(source, /catalogPriceMin=null;catalogPriceMax=null/, 'Limpiar restablece el rango de precio.');
assert.match(source, /function restoreCatalogPublicFiltersFromUrl\(\)/);
assert.match(source, /function syncCatalogPublicFilterUrlState\(\)/);
assert.match(source, /url\.searchParams\.delete\('min_price'\);url\.searchParams\.delete\('max_price'\)/,
  'Los enlaces antiguos dejan de aplicar rangos heredados.');
assert.doesNotMatch(source, /searchParams\.(?:get|set)\('(min_price|max_price)'/,
  'El rango local no crea parámetros públicos heredados.');
for (const forbidden of ['favoritesOnlyToggle','favoritesFilterButton','productFavoriteButton','toggleCatalogFavorite','toggleFavoriteFilter','SIREVYA_CATALOG_FAVORITES_KEY','sirevya_catalog_favorites_v1']) {
  assert.equal(source.includes(forbidden), false, `Los favoritos siguen retirados: ${forbidden}.`);
}
assert.doesNotMatch(source, /[♥♡]/, 'No se reintroducen corazones en las tarjetas.');
assert.doesNotMatch(source, /id="detailShare"|function shareProduct\(/, 'No se reintroduce compartir producto.');
assert.match(source, /function catalogProductSortPrice\(product\)/, 'El orden por precio sigue usando el precio de catálogo.');
assert.match(source, /else if\(sort==='price_asc'\)/);
assert.match(source, /else if\(sort==='price_desc'\)/);

console.log('catalog_price_filter_regression: PASS (rango min/max COP; agotados excluidos; filtros de variante, orden y limpieza conservados)');
