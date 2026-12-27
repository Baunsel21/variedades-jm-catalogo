'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const api=require('../admin-dashboard-overview.js');
const catalog=api.catalogSummary([
 {code:'A-01',image_url:'/a.webp',sale_price:50000,quantity:3},
 {code:'a-01',image_url:'',sale_price:50000,quantity:0},
 {code:'B-02',image_url:'/b.webp',sale_price:0,quantity:2},
 {code:'SBX-WOMPI-001',sale_price:0,quantity:0}
]);
assert.deepEqual(catalog,{total:3,noImage:1,invalidPrice:1,noStock:1,duplicateRefs:1});
const now=new Date(2026,11,9,12,0,0);
const series=api.salesSeries([
 {sale_date:'2026-12-03',quantity:2,sale_price:50000},
 {sale_date:'2026-12-05',quantity:1,sale_price:40000},
 {sale_date:'2026-12-09',quantity:3,sale_price:50000},
 {sale_date:'2026-12-01',quantity:100,sale_price:90000}
],now);
assert.equal(series.length,7);
assert.equal(series[0].total,100000);
assert.equal(series[6].total,150000);
assert.equal(series.reduce((n,d)=>n+d.total,0),290000);
assert.equal(api.statusOf({status:'Pagado'}).tone,'success');
assert.equal(api.statusOf({status:'Pendiente'}).tone,'warning');
assert.equal(api.statusOf({status:'Enviado'}).tone,'info');
assert.equal(api.statusOf({status:'Cancelado'}).tone,'danger');
assert.equal(api.orderId('98d0-45AB-1234'),'Pedido #98D045AB');
assert.match(api.money(50000),/50\.000/);
const source=fs.readFileSync(path.join(__dirname,'..','admin-dashboard-overview.js'),'utf8');
const css=fs.readFileSync(path.join(__dirname,'..','admin-dashboard-overview.css'),'utf8');
const admin=fs.readFileSync(path.join(__dirname,'..','admin.html'),'utf8');
assert.match(source,/\.from\('web_orders'\)\.select\('id,status,created_at,total'\)/);
assert.doesNotMatch(source,/customer_phone|customer_address|payment_method|service_role|WOMPI_PRIVATE_KEY/i);
assert.doesNotMatch(source,/\.insert\s*\(|\.update\s*\(|\.delete\s*\(/,'the dashboard module must remain read-only');
assert.match(css,/#7b1730/i);
assert.match(source, /stop-color': '#7b1730'/);
assert.doesNotMatch(source, /#a64f2b/i);
assert.match(css,/#fff1f4/i);
assert.doesNotMatch(css,/#a64f2b|#fff3eb|#ecd8cc|#71351f|#bd825d|#dcae96/i);
assert.match(css,/@media\(max-width:640px\)/);
assert.match(css,/prefers-reduced-motion/);
assert.match(admin,/admin-dashboard-overview\.css/);
assert.match(admin,/admin-dashboard-overview\.js/);
assert.match(admin,/admin-dashboard-overview\.js\?v=20261227-ruby-blush-admin1/);
assert.match(source,/querySelectorAll\('\[data-go\],\[data-go-group\]'\)/); 
for(const group of ['catalog','promotions','shipping','payments']){
  assert.match(source,new RegExp('data-go-group="'+group+'"'));
  assert.match(source,/data-settings-accordion=/);
}
console.log('PASS admin-dashboard-overview: seven-day POS chart, catalog health, privacy-safe recent orders, read-only access, mobile Ruby/Blush layout and admin integration.');
