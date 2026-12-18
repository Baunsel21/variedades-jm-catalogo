import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const root=path.resolve(import.meta.dirname,'..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');
const admin=read('admin.html');
const catalog=read('index.html');
const flowMigration=read('supabase/migrations/20261212010000_storefront_combo_flow_steps.sql');
const backupMigration=read('supabase/migrations/20261212011000_catalog_backup_combo_flows.sql');
const sandboxMigration=read('supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261212023630_storefront_combo_flow_steps_sandbox.sql');
const sandboxLimitMigration=read('supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261212024858_sandbox_combo_flow_step_limit_50.sql');
const sandboxBackup=read('supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261212023913_sandbox_backup_combo_flows.sql');
const comboAclMigration=read('supabase/migrations/20261213064500_revoke_anon_combo_admin_list_access.sql');
const sandboxComboAclMigration=read('supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261213064500_revoke_anon_combo_admin_list_access.sql');

const temp=fs.mkdtempSync(path.join(os.tmpdir(),'sirevya-flow-'));
try{
 for(const [name,html] of [['admin',admin],['catalog',catalog]]){
  let index=0;
  for(const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)){
   if(/application\/(?:ld\+)?json/i.test(match[1])){JSON.parse(match[2]);continue;}
   const file=path.join(temp, name+'-'+index+++'.js');
   fs.writeFileSync(file,match[2]);
   const result=spawnSync(process.execPath,['--check',file],{encoding:'utf8'});
   assert.equal(result.status,0,name+' JavaScript syntax: '+result.stderr);
  }
 }

 assert.match(admin,/option value="flow_steps"/i);
 assert.match(admin,/id="storefrontComboFlowStepList"/);
 assert.match(admin,/function addStorefrontComboFlowStep/);
 assert.match(admin,/function collectStorefrontComboFlowSteps/);
 assert.match(admin,/function moveStorefrontComboFlowStep/);
 assert.match(admin,/admin_save_storefront_combo_flow_v1/);
 assert.match(admin,/flowSteps\.length<2\|\|flowSteps\.length>50/);
 assert.match(admin,/sb\.rpc\('admin_save_storefront_product_combo_v2'/,
  'Los combos de parejas siguen guardándose por el RPC legado v2.');
 assert.match(admin,/function editStorefrontCombo[\s\S]*?renderStorefrontComboFlowSteps\(row\.steps\|\|\[\]\)/);

 assert.match(catalog,/function storefrontComboFlowPreview/);
 assert.match(catalog,/function updateStorefrontComboFlowCatalogChoice/);
 assert.match(catalog,/function addSelectedStorefrontFlowComboToCart/);
 assert.match(catalog,/data-combo-flow-choice/);
 assert.match(catalog,/data-combo-open-flow-selected/);
 assert.match(catalog,/stock<inCart\+needed/);
 assert.match(catalog,/productNeedsComboOptions/);
 assert.match(catalog,/storefrontComboFlowPreview\(combo,items\)/);
 assert.match(catalog,/rule_type\|\|'product_pair'\)==='flow_steps'/);

 const previewSource=catalog.match(/function storefrontComboFlowPreview\(combo,items\)\{[\s\S]*?\n\}/)?.[0];
 assert.ok(previewSource,'Vista previa de precio para pasos configurables');
 const ctx=vm.createContext({money:value=>'$'+String(Math.round(Number(value)||0))});
 const preview=vm.runInContext('('+previewSource+')',ctx);
 const steps=[
  {selection_type:'category',category:'Corset',is_gift:false},
  {selection_type:'product',product_id:'gift',is_gift:true},
  {selection_type:'category',category:'Bodyshaper',is_gift:false}
 ];
 const items=[{sale_price:10000},{sale_price:2000},{sale_price:5000}];
 const percent=preview({steps,discount_type:'percent',discount_value:10},items);
 assert.deepEqual(JSON.parse(JSON.stringify(percent)),{original:17000,discount:3500,gifts:2000,total:13500});
 const fixed=preview({steps,discount_type:'fixed_amount',discount_value:5000},items);
 assert.deepEqual(JSON.parse(JSON.stringify(fixed)),{original:17000,discount:7000,gifts:2000,total:10000});
 const comboPrice=preview({steps,discount_type:'combo_price',combo_price:12000},items);
 assert.deepEqual(JSON.parse(JSON.stringify(comboPrice)),{original:17000,discount:5000,gifts:2000,total:12000});
 const giftOnly=preview({steps,discount_type:'none'},items);
 assert.deepEqual(JSON.parse(JSON.stringify(giftOnly)),{original:17000,discount:2000,gifts:2000,total:15000});
 const noGift=preview({steps:steps.map(step=>({...step,is_gift:false})),discount_type:'none'},items);
 assert.deepEqual(JSON.parse(JSON.stringify(noGift)),{original:17000,discount:0,gifts:0,total:17000});

 const localPricingSource=catalog.match(/function calculateStorefrontComboPricing\(items\)\{[\s\S]*?\n\}/)?.[0];
 assert.ok(localPricingSource,'El resumen del carrito calcula precios de combos configurables.');
 const products=[
  {id:'a',category:'Corset',sale_price:10000},
  {id:'gift',category:'Accesorios',sale_price:2000},
  {id:'c',category:'Bodyshaper',sale_price:5000}
 ];
 const localCtx=vm.createContext({
  productos:products,
  storefrontProductCombos:[
   {id:'flow',rule_type:'flow_steps',steps,discount_type:'percent',discount_value:10,priority:1000,title:'Arma tu combo'},
   {id:'legacy',rule_type:'product_pair',product_a_id:'a',product_b_id:'gift',discount_type:'fixed_amount',discount_value:500,priority:0,title:'Combo anterior'}
  ],
  comboPriceForItem:item=>Number(products.find(product=>String(product.id)===String(item?.id))?.sale_price)||0,
  comboCategoryMatches:(product,category)=>String(product?.category||'')===String(category||'')
 });
 const calculate=vm.runInContext('('+localPricingSource+')',localCtx);
 const completeCart=calculate([{id:'a',qty:1},{id:'gift',qty:1},{id:'c',qty:1}]);
 assert.equal(completeCart.discountTotal,3500,'El resumen del carrito incluye el regalo y el porcentaje de Arma tu combo.');
 assert.equal(completeCart.subtotal,13500);
 assert.equal(completeCart.applied.length,1,'Las mismas unidades no reciben el combo de pareja además del combo flexible.');
 assert.equal(completeCart.applied[0].rule_type,'flow_steps');
 assert.deepEqual(completeCart.lines.map(line=>line.lineDiscount),[1000,2000,500]);
 const incompleteCart=calculate([{id:'a',qty:1},{id:'gift',qty:1}]);
 assert.equal(incompleteCart.applied.length,1,'Un combo flexible incompleto deja disponibles los combos anteriores.');
 assert.equal(incompleteCart.applied[0].id,'legacy');
 assert.equal(incompleteCart.discountTotal,500);

 assert.match(flowMigration,/rule_type='flow_steps'[\s\S]*?jsonb_array_length\(steps\) BETWEEN 2 AND 50/);
 assert.match(flowMigration,/CREATE OR REPLACE FUNCTION public\.apply_storefront_combo_flow_v1/);
 assert.match(flowMigration,/step\.value->>'selection_type'='product'/);
 assert.match(flowMigration,/step\.value->>'selection_type'='category'/);
 assert.match(flowMigration,/coalesce\(\(v_step->>'is_gift'\)::boolean,false\)/);
 assert.match(flowMigration,/auth\.uid\(\) IS DISTINCT FROM v_admin/);
 assert.match(flowMigration,/public\.apply_storefront_combo_flow_v1\(/);
 assert.match(flowMigration,/rule_type='flow_steps' AND EXISTS/);
 assert.match(flowMigration,/c\.title::text,c\.message::text,c\.button_label::text/);
 assert.match(flowMigration,/GRANT EXECUTE ON FUNCTION public\.get_public_storefront_product_combos_v2\(\) TO anon/);
 assert.match(comboAclMigration,/REVOKE ALL ON FUNCTION public\.admin_list_storefront_product_combos_v2\(\) FROM PUBLIC, anon/);
 assert.match(comboAclMigration,/GRANT EXECUTE ON FUNCTION public\.admin_list_storefront_product_combos_v2\(\) TO authenticated, service_role/);
 assert.match(sandboxComboAclMigration,/REVOKE ALL ON FUNCTION public\.admin_list_storefront_product_combos_v2\(\) FROM PUBLIC, anon/);
 assert.match(sandboxComboAclMigration,/GRANT EXECUTE ON FUNCTION public\.admin_list_storefront_product_combos_v2\(\) TO authenticated, service_role/);

 assert.match(backupMigration,/coalesce\(c\.steps,'\[\]'::jsonb\)/);
 assert.match(backupMigration,/step\.value->>'selection_type'='product'/);
 assert.match(backupMigration,/time_zone text,steps jsonb/);
 assert.match(backupMigration,/DELETE FROM public\.storefront_product_combos WHERE rule_type='flow_steps'/);
 assert.match(backupMigration,/admin_catalog_clear_v2/);

 assert.match(sandboxMigration,/SIREVYA_PRODUCT_PROMOTION_PRICING/,
  'Sandbox conserva el cálculo de ofertas individuales.');
 assert.match(sandboxMigration,/public\._get_storefront_cart_quote_impl_sandbox_20261203/);
 assert.match(sandboxBackup,/time_zone text,steps jsonb/);
 assert.match(sandboxBackup,/step\.value->>'selection_type'='product'/);

 console.log('PASS: Arma tu combo: sintaxis, editor, selección en tienda, stock, regalos, descuentos y respaldo/restauración.');
}finally{
 fs.rmSync(temp,{recursive:true,force:true});
}
