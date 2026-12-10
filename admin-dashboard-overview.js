(function installSirevyaDashboardOverview(global) {
  'use strict';
  const ROOT = 'sirevyaDashboardOverview';
  const TEST_CODES = new Set(['SBX-WOMPI-001', 'SBX-WOMPI-002']);
  const orderCache = { key: '', rows: [], loadedAt: 0, promise: null, promiseKey: '' };
  const $ = (selector, root) => (root || document).querySelector(selector);

  function codeKey(value) {
    return String(value == null ? '' : value).trim().normalize('NFKC').toLocaleLowerCase('es-CO');
  }
  function stockOf(product) {
    try { return typeof saleAvailableQuantity === 'function' ? Number(saleAvailableQuantity(product)) : Number(product.availableQuantity != null ? product.availableQuantity : product.quantity); }
    catch (_) { return 0; }
  }
  function catalogSummary(rows) {
    const products = (Array.isArray(rows) ? rows : []).filter(p => !TEST_CODES.has(String(p && p.code || '').trim().toUpperCase()));
    const refs = new Set();
    const duplicateRefs = new Set();
    let noImage = 0, invalidPrice = 0, noStock = 0;
    products.forEach(p => {
      if (!String(p && p.image_url || '').trim()) noImage++;
      const price = Number(p && p.sale_price);
      if (!Number.isFinite(price) || price <= 0) invalidPrice++;
      const ref = codeKey(p && p.code);
      if (ref) { if (refs.has(ref)) duplicateRefs.add(ref); else refs.add(ref); }
      const quantity = stockOf(p);
      if (!Number.isFinite(quantity) || quantity <= 0) noStock++;
    });
    return { total: products.length, noImage, invalidPrice, noStock, duplicateRefs: duplicateRefs.size };
  }
  function dateKey(date) {
    return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
  }
  function salesSeries(rows, now) {
    const today = now instanceof Date ? now : new Date();
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(today); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - i);
      days.push({ key: dateKey(d), label: new Intl.DateTimeFormat('es-CO', { weekday: 'short' }).format(d).replace(/\.$/, ''), total: 0 });
    }
    const totals = new Map(days.map(d => [d.key, 0]));
    (Array.isArray(rows) ? rows : []).forEach(sale => {
      const key = String(sale && sale.sale_date || '').slice(0, 10);
      if (!totals.has(key)) return;
      const q = Number(sale.quantity), price = Number(sale.sale_price);
      if (Number.isFinite(q) && Number.isFinite(price) && q > 0 && price >= 0) totals.set(key, totals.get(key) + q * price);
    });
    return days.map(d => ({ ...d, total: totals.get(d.key) || 0 }));
  }
  function money(value) {
    const n = Number(value);
    return Number.isFinite(n) ? new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(n) : '—';
  }
  function statusOf(order) {
    const label = String(order && order.status || 'Sin estado').trim() || 'Sin estado';
    const s = label.toLocaleLowerCase('es-CO');
    const tone = /pagad|approved|aprobado|entregad|completad/.test(s) ? 'success'
      : /pendient|hold|proces/.test(s) ? 'warning'
      : /enviado|despach/.test(s) ? 'info'
      : /cancel|rechaz|fallid|error/.test(s) ? 'danger' : 'neutral';
    return { label, tone };
  }
  function orderId(value) {
    const id = String(value || '').replace(/[^a-z0-9]/gi, '').slice(0, 8).toUpperCase();
    return id ? 'Pedido #' + id : 'Pedido reciente';
  }
  function orderDate(value) {
    const d = new Date(value);
    return Number.isFinite(d.getTime()) ? new Intl.DateTimeFormat('es-CO', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d) : 'Fecha no disponible';
  }
  function node(name, cls, text) {
    const el = document.createElement(name);
    if (cls) el.className = cls;
    if (text != null) el.textContent = String(text);
    return el;
  }
  function markup() {
    return '<section class="sirevya-dashboard-overview" id="' + ROOT + '" aria-label="Resumen de la tienda">' +
      '<div class="sirevya-dashboard-grid">' +
      '<article class="sirevya-dashboard-panel"><div class="sirevya-dashboard-panel-head"><div><p class="sirevya-dashboard-eyebrow">RENDIMIENTO</p><h3>Ventas recientes</h3><p class="sirevya-dashboard-caption">Ventas POS · últimos 7 días. Los pedidos web se muestran por separado.</p></div><span class="sirevya-dashboard-period">7 días</span></div><div class="sirevya-sales-chart" data-sales-chart></div><div class="sirevya-dashboard-chart-foot"><span>Ingresos POS del periodo</span><strong data-sales-total>—</strong></div></article>' +
      '<article class="sirevya-dashboard-panel"><div class="sirevya-dashboard-panel-head"><div><p class="sirevya-dashboard-eyebrow">ACTIVIDAD DE LA TIENDA</p><h3>Pedidos recientes</h3><p class="sirevya-dashboard-caption">Últimos pedidos web registrados.</p></div><button class="sirevya-dashboard-text-action" type="button" data-go="pedidos">Ver todos</button></div><div class="sirevya-recent-orders" data-recent-orders aria-live="polite"><p class="sirevya-dashboard-loading">Los pedidos aparecen al validar la sesión.</p></div><div class="sirevya-dashboard-panel-foot"><span data-order-note>Los pedidos web no se mezclan con POS.</span><button type="button" class="sirevya-dashboard-refresh" data-refresh-orders>Actualizar</button></div></article>' +
      '</div><article class="sirevya-dashboard-panel"><div class="sirevya-dashboard-panel-head"><div><p class="sirevya-dashboard-eyebrow">CONTROL DE CALIDAD</p><h3>Salud del catálogo</h3><p class="sirevya-dashboard-caption" data-health-note>Revisión de productos comerciales cargados en el administrador.</p></div><span class="sirevya-health-state" data-health-state>Calculando</span></div><div class="sirevya-health-metrics" data-health-metrics></div></article>' +
      '<article class="sirevya-dashboard-panel"><div class="sirevya-dashboard-panel-head"><div><p class="sirevya-dashboard-eyebrow">ATAJOS</p><h3>Accesos rápidos</h3><p class="sirevya-dashboard-caption">Accede a las herramientas disponibles en el administrador.</p></div></div><div class="sirevya-quick-access-grid">' +
      '<button type="button" class="sirevya-quick-action" data-go="producto"><span class="sirevya-quick-icon">＋</span><span><strong>Agregar producto</strong><small>Crear una referencia</small></span></button>' +
      '<button type="button" class="sirevya-quick-action" data-go="inventario"><span class="sirevya-quick-icon">▦</span><span><strong>Inventario</strong><small>Consultar existencias</small></span></button>' +
      '<button type="button" class="sirevya-quick-action" data-go="pedidos"><span class="sirevya-quick-icon">▤</span><span><strong>Pedidos</strong><small>Gestionar pedidos web</small></span></button>' +
      '<button type="button" class="sirevya-quick-action" data-go="config"><span class="sirevya-quick-icon">⚙</span><span><strong>Configuración</strong><small>Envíos, pagos y tienda</small></span></button>' +
      '<button type="button" class="sirevya-quick-action" data-go="reportes"><span class="sirevya-quick-icon">▥</span><span><strong>Reportes</strong><small>Revisar resultados</small></span></button><button type="button" class="sirevya-quick-action" data-go-group="catalog"><span class="sirevya-quick-icon">▤</span><span><strong>Categorías</strong><small>Ordenar y administrar</small></span></button><button type="button" class="sirevya-quick-action" data-go-group="promotions"><span class="sirevya-quick-icon">◇</span><span><strong>Promociones y cupones</strong><small>Campañas y descuentos</small></span></button><button type="button" class="sirevya-quick-action" data-go-group="shipping"><span class="sirevya-quick-icon">⌁</span><span><strong>Envíos</strong><small>Tarifas por ciudad</small></span></button><button type="button" class="sirevya-quick-action" data-go-group="payments"><span class="sirevya-quick-icon">₱</span><span><strong>Pagos</strong><small>Wompi y contraentrega</small></span></button>' +
      '</div></article></section>';
  }
  function authorizedContext() {
    try {
      const user = String(adminSessionUserId || '').trim(), epoch = Number(adminAuthEpoch);
      if (!user || !Number.isSafeInteger(epoch) || adminSessionAuthorized !== true
          || typeof adminAuthOperationStillCurrent !== 'function' || !adminAuthOperationStillCurrent(user, epoch)) return null;
      return { user, epoch, key: user + ':' + epoch };
    } catch (_) { return null; }
  }
  function isCurrent(ctx) {
    try { return !!ctx && adminSessionAuthorized === true && String(adminSessionUserId || '') === ctx.user
      && Number(adminAuthEpoch) === ctx.epoch && typeof adminAuthOperationStillCurrent === 'function'
      && adminAuthOperationStillCurrent(ctx.user, ctx.epoch); } catch (_) { return false; }
  }
  function renderChart(root) {
    const target = $('[data-sales-chart]', root), totalNode = $('[data-sales-total]', root);
    if (!target || !totalNode) return;
    const rows = salesSeries(typeof ventas !== 'undefined' ? ventas : [], new Date());
    const sum = rows.reduce((n, d) => n + d.total, 0), max = Math.max(1, ...rows.map(d => d.total));
    const w = 560, h = 190, l = 18, r = 18, t = 16, b = 34, pw = w-l-r, ph = h-t-b;
    const points = rows.map((d, i) => ({ x: l + pw * i / 6, y: t + ph - d.total / max * ph, row: d }));
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h); svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Ventas POS en los últimos siete días: ' + money(sum));
    const make = (tag, attrs) => { const el = document.createElementNS('http://www.w3.org/2000/svg', tag); Object.keys(attrs).forEach(k => el.setAttribute(k, attrs[k])); return el; };
    const defs = make('defs', {}), grad = make('linearGradient', { id: 'sirevyaSalesFill', x1: '0', y1: '0', x2: '0', y2: '1' });
    grad.append(make('stop', { offset: '0%', 'stop-color': '#a64f2b', 'stop-opacity': '.2' }), make('stop', { offset: '100%', 'stop-color': '#a64f2b', 'stop-opacity': '0' }));
    defs.append(grad); svg.append(defs);
    for (let i=0;i<3;i++) { const y=t+ph*i/2; svg.append(make('line',{x1:l,y1:y,x2:w-r,y2:y,class:'sirevya-chart-gridline'})); }
    const line = points.map((p,i)=>(i?'L':'M')+' '+p.x.toFixed(1)+' '+p.y.toFixed(1)).join(' ');
    svg.append(make('path',{d:line+' L '+points[6].x+' '+(t+ph)+' L '+points[0].x+' '+(t+ph)+' Z',class:'sirevya-chart-area'}));
    svg.append(make('path',{d:line,class:'sirevya-chart-line'}));
    points.forEach(p => {
      const dot=make('circle',{cx:p.x,cy:p.y,r:4.5,class:'sirevya-chart-point'});
      const title=make('title',{}); title.textContent=p.row.key+': '+money(p.row.total); dot.append(title); svg.append(dot);
      const label=make('text',{x:p.x,y:h-8,class:'sirevya-chart-label','text-anchor':'middle'}); label.textContent=p.row.label; svg.append(label);
    });
    target.replaceChildren(svg); totalNode.textContent=money(sum);
  }
  function renderHealth(root) {
    const summary = catalogSummary(typeof productos !== 'undefined' ? productos : []);
    const metrics = $('[data-health-metrics]', root), state = $('[data-health-state]', root), note = $('[data-health-note]', root);
    if (!metrics || !state) return;
    const rows = [
      ['Productos', summary.total, 'neutral'],
      ['Sin imagen principal', summary.noImage, summary.noImage ? 'warning' : 'success'],
      ['Precios inválidos', summary.invalidPrice, summary.invalidPrice ? 'danger' : 'success'],
      ['Sin stock disponible', summary.noStock, summary.noStock ? 'warning' : 'success'],
      ['Referencias duplicadas', summary.duplicateRefs, summary.duplicateRefs ? 'danger' : 'success']
    ];
    metrics.replaceChildren();
    rows.forEach(row => { const card=node('div','sirevya-health-metric is-'+row[2]); card.append(node('strong','',row[1]),node('span','',row[0])); metrics.append(card); });
    const issues = summary.noImage + summary.invalidPrice + summary.noStock + summary.duplicateRefs;
    state.className = 'sirevya-health-state ' + (summary.invalidPrice + summary.duplicateRefs ? 'is-critical' : issues ? 'is-review' : 'is-good');
    state.textContent = summary.invalidPrice + summary.duplicateRefs ? 'Revisión prioritaria' : issues ? 'Hay detalles por revisar' : 'Sin hallazgos';
    if (note) note.textContent = summary.total + ' productos comerciales revisados en memoria; sin consultas extra ni cambios de datos.';
  }
  function renderOrders(root, rows, note) {
    const list = $('[data-recent-orders]', root), noteNode = $('[data-order-note]', root);
    if (!list) return;
    list.replaceChildren();
    if (!Array.isArray(rows) || !rows.length) { list.append(node('p','sirevya-dashboard-empty',note || 'Todavía no hay pedidos web para mostrar.')); if (noteNode) noteNode.textContent=note || 'Los pedidos web se muestran por separado.'; return; }
    rows.slice(0,4).forEach(order => {
      const row=node('div','sirevya-order-row'), main=node('div','sirevya-order-main'), side=node('div','sirevya-order-side');
      main.append(node('strong','',orderId(order.id)),node('small','',orderDate(order.created_at)));
      const st=statusOf(order); side.append(node('strong','',money(order.total)),node('span','sirevya-order-status is-'+st.tone,st.label));
      row.append(main,side); list.append(row);
    });
    if (noteNode) noteNode.textContent=note || 'Datos resumidos de web_orders; sin datos personales.';
  }
  async function loadOrders(root, force) {
    const ctx=authorizedContext();
    if (!ctx) { renderOrders(root,[],'Inicia sesión con una cuenta administradora para consultar pedidos.'); return false; }
    if (orderCache.key!==ctx.key) { orderCache.key=ctx.key; orderCache.rows=[]; orderCache.loadedAt=0; orderCache.promise=null; orderCache.promiseKey=''; }
    if (!force && orderCache.loadedAt && Date.now()-orderCache.loadedAt<45000) { renderOrders(root,orderCache.rows); return true; }
    if (orderCache.promise && orderCache.promiseKey===ctx.key) return orderCache.promise;
    const request=(async()=>{
      try {
        let rows=null;
        if (typeof adminDeferredModuleLoaded!=='undefined' && adminDeferredModuleLoaded.orders
            && typeof pedidos!=='undefined' && Array.isArray(pedidos)) rows=pedidos;
        if (!rows) {
          if (typeof sb==='undefined' || !sb || typeof sb.from!=='function') throw new Error('ADMIN_DB_UNAVAILABLE');
          if (typeof assertCurrentAdminAuthorization==='function') await assertCurrentAdminAuthorization(ctx.user,ctx.epoch);
          if (!isCurrent(ctx)) return false;
          const result=await sb.from('web_orders').select('id,status,created_at,total').order('created_at',{ascending:false}).limit(4);
          if (!isCurrent(ctx)) return false;
          if (result && result.error) throw result.error;
          rows=Array.isArray(result.data)?result.data:[];
        }
        const sorted=[...rows].sort((a,b)=>(Date.parse(String(b.created_at||''))||0)-(Date.parse(String(a.created_at||''))||0)).slice(0,4);
        if (!isCurrent(ctx)) return false;
        orderCache.rows=sorted; orderCache.loadedAt=Date.now(); renderOrders(root,sorted); return true;
      } catch (_) {
        if (isCurrent(ctx)) renderOrders(root,[],'No se pudieron consultar los pedidos. Abre Pedidos para reintentar.');
        return false;
      } finally {
        if (orderCache.promise===request) { orderCache.promise=null; orderCache.promiseKey=''; }
      }
    })();
    orderCache.promise=request; orderCache.promiseKey=ctx.key; return request;
  }
  function bind(root) {
    root.querySelectorAll('[data-go],[data-go-group]').forEach(button => {
      if (button.dataset.bound==='true') return;
      button.dataset.bound='true';
      button.addEventListener('click',()=>{
        const group=button.dataset.goGroup;
        if(group){
          if(typeof show==='function')show('config',document.querySelector('[data-view="config"]'));
          const target=document.querySelector('#config details[data-settings-accordion="'+group+'"]');
          if(target){
            target.open=true;
            const reduced=typeof global.matchMedia==='function'&&global.matchMedia('(prefers-reduced-motion: reduce)').matches;
            target.scrollIntoView({behavior:reduced?'auto':'smooth',block:'start'});
          }
          return;
        }
        const view=button.dataset.go;
        if(typeof show==='function')show(view,document.querySelector('[data-view="'+view+'"]'));
      });
    });
    const refresh=$('[data-refresh-orders]',root);
    if (refresh && refresh.dataset.bound!=='true') { refresh.dataset.bound='true'; refresh.addEventListener('click',()=>{void loadOrders(root,true);}); }
  }
  function ensureRoot() {
    const home=document.getElementById('inicio'); if (!home) return null;
    let root=document.getElementById(ROOT);
    if (!root) {
      const template=document.createElement('template'); template.innerHTML=markup(); root=template.content.firstElementChild;
      const anchor=home.querySelector('.sectionGrid'); if (anchor) anchor.insertAdjacentElement('afterend',root); else home.append(root);
    }
    bind(root); return root;
  }
  function render() { const root=ensureRoot(); if (!root) return; renderChart(root); renderHealth(root); void loadOrders(root,false); }
  function install() {
    const doc=global.document; if (!doc || doc.documentElement.dataset.sirevyaDashboardOverview==='true') return;
    doc.documentElement.dataset.sirevyaDashboardOverview='true';
    const original=global.renderInicio;
    if (typeof original==='function') global.renderInicio=function(){ const result=original.apply(this,arguments); try { render(); } catch(e) { console.warn('No se pudo actualizar el resumen visual del administrador.'); } return result; };
    const root=ensureRoot();
    if (root) { renderChart(root); renderHealth(root); renderOrders(root,[],'Los pedidos recientes aparecen al validar la sesión administradora.'); }
    doc.addEventListener('visibilitychange',()=>{ if (!doc.hidden) { const current=ensureRoot(); if (current) void loadOrders(current,false); } });
  }
  const api={ catalogSummary, salesSeries, statusOf, orderId, money };
  if (typeof module!=='undefined' && module.exports) module.exports=api;
  if (global && global.document) install();
})(typeof window!=='undefined' ? window : globalThis);
