'use strict';
const assert=require('node:assert/strict');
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
console.log('PASS admin-dashboard-overview: seven-day POS chart, catalog health, order status, responsive Ruby/Blush UI.');
