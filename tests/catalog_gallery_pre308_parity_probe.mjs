// Comparación empírica (Chromium + eventos táctiles CDP reales) entre el controlador
// actual de tarjetas y la lógica previa al commit 54f4d358 (#308, 23-dic-2026).
// No forma parte del CI: necesita el historial de git (`54f4d358^:index.html`).
// Uso: node tests/catalog_gallery_pre308_parity_probe.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const current = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const legacyHtml = spawnSync('git', ['show', '54f4d358^:index.html'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
assert.equal(legacyHtml.status, 0, 'Se requiere el historial de git con el commit 54f4d358.');
const legacy = legacyHtml.stdout;


function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `missing function ${name}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') { depth -= 1; if (depth === 0) return source.slice(start, index + 1); }
  }
  assert.fail(`unclosed function ${name}`);
}
function sliceBetween(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `missing ${startMarker}`);
  const end = source.indexOf(endMarker, start);
  assert.ok(end > start, `missing ${endMarker}`);
  return source.slice(start, end + endMarker.length);
}
const gestureStart = current.indexOf('/* SIREVYA_CATALOG_CARD_GESTURES_START */');
const gestureEnd = current.indexOf('/* SIREVYA_CATALOG_CARD_GESTURES_END */', gestureStart);
const currentGesture = current.slice(gestureStart, gestureEnd + '/* SIREVYA_CATALOG_CARD_GESTURES_END */'.length);
const setPhotoImage = extractFunction(current, 'setPhotoImage');
const legacyPhoto = extractFunction(legacy, 'setPhotoImage');
const legacyHelpers = legacy.slice(legacy.indexOf("let selectedCatalogCardImageProductId='';"), legacy.indexOf('function advancePhotoFromElement(el){'));
const legacyGesture = sliceBetween(legacy, 'function advancePhotoFromElement(el){', "document.addEventListener('pointercancel',clearCatalogPageScrollPreview,{passive:true,capture:true});\n}");

const svg = (color, label) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="${color}"/><text x="2" y="18" font-size="8" fill="white">${label}</text></svg>`)}`;
const products = [
  { id: 'A', photos: [svg('#c24', 'A1'), svg('#2a4', 'A2'), svg('#a42', 'A3')] },
  { id: 'B', photos: [svg('#235', 'B1'), svg('#357', 'B2')] },
  { id: 'C', photos: [svg('#462', 'C1'), svg('#684', 'C2')] },
];
const shared = `
const productos = ${JSON.stringify(products)};
function productImages(product) { return product?.photos || []; }
function clearCardImageFallback(image) { if (image) image.hidden = false; }
function openProductDetail(id, event) { window.__opened.push(String(id)); if (event) { event.preventDefault(); event.stopPropagation(); } }
window.__opened = [];
window.__photoEvents = [];
function wrapPhoto(fn){ return function(photo,url){ window.__photoEvents.push(String(photo?.closest('.card')?.dataset.productId)+':'+String(photo?.dataset?.index)); return fn(photo,url); }; }
`;
const legacyCards = products.map(p => `<article class="card" data-product-id="${p.id}" onpointerdown="resetActiveCatalogCardPhotoForCard(event)" onclick="openProductDetail('${p.id}',event)"><div class="photo photoSwipe" data-photo="photo_${p.id}" data-index="0" onpointerdown="photoTouchStart(event)" onpointermove="photoTouchMove(event)" onpointerup="photoTouchEnd(event)" onpointercancel="photoTouchEnd(event)" ontouchstart="photoTouchStart(event)" ontouchmove="photoTouchMove(event)" ontouchend="photoTouchEnd(event)" ontouchcancel="photoTouchEnd(event)" onclick="photoClickGuard(event)"><img src="${p.photos[0]}" alt="${p.id}"></div><div class="body">${p.id}</div></article>`).join('');
const currentCards = products.map(p => `<article class="card" data-product-id="${p.id}"><div class="photo photoSwipe" data-photo="photo_${p.id}" data-index="0"><img src="${p.photos[0]}" alt="${p.id}"></div><div class="body">${p.id}</div></article>`).join('');
const page = cards => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}html,body{margin:0}body{font:16px sans-serif;min-height:1200px}#outside{height:60px;background:#eee}#grid{padding:20px 12px 80px}.card{height:220px;margin:20px 0}.photo{height:160px;width:100%;overflow:hidden;touch-action:pan-y}.photo img{display:block;width:100%;height:100%;object-fit:cover}</style></head><body><header id="outside">x</header><main id="grid">${cards}</main><script>${shared}${legacyPhoto}
setPhotoImage=wrapPhoto(setPhotoImage);window.__photoEvents.length=0;</script><script>${legacyHelpers}${legacyGesture}</script></body></html>`;
const pageCurrent = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}html,body{margin:0}body{font:16px sans-serif;min-height:1200px}#outside{height:60px;background:#eee}#grid{padding:20px 12px 80px}.card{height:220px;margin:20px 0}.photo{height:160px;width:100%;overflow:hidden;touch-action:pan-y}.photo img{display:block;width:100%;height:100%;object-fit:cover}</style></head><body><header id="outside">x</header><main id="grid">${currentCards}</main><script>${shared}${setPhotoImage}
setPhotoImage=wrapPhoto(setPhotoImage);window.__photoEvents.length=0;${currentGesture}</script></body></html>`;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sirevya-pre308-parity-'));
const legacyPath = path.join(tmp, 'legacy.html');
const currentPath = path.join(tmp, 'current.html');
fs.writeFileSync(legacyPath, page(legacyCards));
if (process.env.PARITY_DEBUG_DIR) fs.writeFileSync(path.join(process.env.PARITY_DEBUG_DIR, 'legacy.html'), page(legacyCards));
fs.writeFileSync(currentPath, pageCurrent);
const chromium = process.env.CHROMIUM_BIN || spawnSync('which', ['chromium'], { encoding: 'utf8' }).stdout.trim();
assert.ok(chromium, 'Chromium es obligatorio.');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const port = await new Promise((resolve, reject) => { const s = net.createServer(); s.once('error', reject); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const browser = spawn(chromium, ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', `--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1', `--user-data-dir=${path.join(tmp, 'profile')}`, 'about:blank'], { stdio: 'ignore' });
let socket;
try {
  let version;
  for (let i = 0; i < 60; i += 1) { try { version = await fetch(`http://127.0.0.1:${port}/json/version`).then(r => r.json()); break; } catch { await sleep(100); } }
  const target = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' }).then(r => r.json());
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { socket.addEventListener('open', res, { once: true }); socket.addEventListener('error', rej); });
  let id = 0; const pending = new Map(); const waiters = new Map();
  socket.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const { resolve, reject, t } = pending.get(m.id); clearTimeout(t); pending.delete(m.id); m.error ? reject(new Error(m.error.message)) : resolve(m.result || {}); return; }
    if (m.method === 'Runtime.exceptionThrown') console.error('PAGE ERROR', m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
    if (m.method && waiters.has(m.method)) { const w = waiters.get(m.method); waiters.delete(m.method); w.forEach(r => r()); }
  });
  const cdp = (method, params = {}) => new Promise((resolve, reject) => { const i = ++id; const t = setTimeout(() => { pending.delete(i); reject(new Error('timeout ' + method)); }, 10000); pending.set(i, { resolve, reject, t }); socket.send(JSON.stringify({ id: i, method, params })); });
  const waitEvent = method => new Promise(res => { const w = waiters.get(method) || []; w.push(res); waiters.set(method, w); });
  const evaluate = async expression => { const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result?.value; };
  await cdp('Page.enable'); await cdp('Runtime.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 600, deviceScaleFactor: 2, mobile: true });
  await cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  let run = 0;
  const open = async file => { const loaded = waitEvent('Page.loadEventFired'); await cdp('Page.navigate', { url: `${pathToFileURL(file).href}?r=${++run}` }); await loaded; await sleep(120); };
  const touch = async (type, x, y) => { const end = type === 'touchEnd'; await cdp('Input.dispatchTouchEvent', { type, touchPoints: end ? [] : [{ x, y, id: 1, radiusX: 1, radiusY: 1, force: 1 }] }); await sleep(20); };
  const idx = () => evaluate("document.querySelector('#grid [data-product-id=A] .photo').dataset.index");
  const opened = () => evaluate('window.__opened.slice()');

  const results = [];
  for (const [label, file] of [['pre-#308', legacyPath], ['rama #356', currentPath]]) {
    const minBrush = {};
    for (const [dir, dx, dy] of [['izquierda', -1, 0], ['derecha', 1, 0], ['arriba', 0, -1], ['abajo', 0, 1], ['diagonal', 1, 1]]) {
      let found = null;
      for (let d = 1; d <= 20 && found === null; d += 1) {
        await open(file);
        await touch('touchStart', 100, 150);
        await touch('touchMove', 100 + dx * d, 150 + dy * d);
        const changed = (await idx()) === '1';
        await touch('touchEnd', 100 + dx * d, 150 + dy * d);
        if (changed) found = d;
      }
      minBrush[dir] = found;
    }
    const tapOpens = {};
    for (const drift of [0, 1, 2, 3, 4, 6, 10]) {
      await open(file);
      await touch('touchStart', 100, 150);
      await touch('touchMove', 100 - drift, 150);
      await sleep(50);
      const duringIdx = await idx();
      await touch('touchEnd', 100 - drift, 150);
      await sleep(90);
      tapOpens[`${drift}px`] = { photo: duringIdx, opens: (await opened()).includes('A') };
    }
    await open(file);
    await touch('touchStart', 100, 150);
    await touch('touchMove', 100, 300);
    await sleep(40);
    const scrollBrush = { idx: (await idx()), scrollY: await evaluate('scrollY') };
    await touch('touchEnd', 100, 300);
    results.push({ variant: label, minBrushPx: minBrush, tapWithDrift: tapOpens, scrollBrush });
  }
  console.log(JSON.stringify(results, null, 2));
} finally {
  try { socket?.close(); } catch {}
  browser.kill('SIGKILL');
  await sleep(200);
  fs.rmSync(tmp, { recursive: true, force: true });
}
