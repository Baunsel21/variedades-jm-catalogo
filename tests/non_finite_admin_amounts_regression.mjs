import assert from 'node:assert/strict';
import fs from 'node:fs';

const cost = fs.readFileSync('supabase/migrations/20261116010000_financial_costs_supplier_links.sql','utf8');
const combo = fs.readFileSync('supabase/migrations/20261108090000_storefront_combo_calendar_priority.sql','utf8');
const flow = fs.readFileSync('supabase/migrations/20261212010000_storefront_combo_flow_steps.sql','utf8');
const patch = fs.readFileSync('supabase/migrations/20261224130000_reject_non_finite_admin_amounts.sql','utf8');

assert.match(patch,/p_purchase_cost::text IN \\('NaN','Infinity','-Infinity'\\)/);
assert.match(patch,/p_import_cost::text IN \\('NaN','Infinity','-Infinity'\\)/);
assert.match(patch,/p_other_cost::text IN \\('NaN','Infinity','-Infinity'\\)/);
assert.match(patch,/p_discount_value::text IN \\('NaN','Infinity','-Infinity'\\)/);
assert.match(patch,/p_combo_price::text IN \\('NaN','Infinity','-Infinity'\\)/);
assert.match(patch,/COST_MUST_BE_FINITE/);
assert.match(patch,/Los importes del combo deben ser números finitos/);
assert.match(patch,/Los importes de la promoción deben ser números finitos/);
assert.match(cost,/IF p_purchase_cost < 0 OR p_import_cost < 0 OR p_other_cost < 0/);
assert.match(combo,/admin_save_storefront_product_combo_v2/);
assert.match(flow,/admin_save_storefront_combo_flow_v1/);
console.log('PASS non-finite administrative amount guards');
