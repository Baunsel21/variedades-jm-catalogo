import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const source = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const gestureStart = source.indexOf('/* SIREVYA_CATALOG_CARD_GESTURES_START */');
const gestureEnd = source.indexOf('/* SIREVYA_CATALOG_CARD_GESTURES_END */', gestureStart);
assert.ok(gestureStart >= 0 && gestureEnd > gestureStart, 'El controlador real de gestos tiene marcadores de prueba.');
const gestureSource = source.slice(gestureStart, gestureEnd + '/* SIREVYA_CATALOG_CARD_GESTURES_END */'.length);

function extractFunction(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `missing function ${name}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  assert.fail(`unclosed function ${name}`);
}

const setPhotoImageSource = extractFunction('setPhotoImage');
assert.ok(setPhotoImageSource.includes('duration:720'), 'La transición sigue durando 720 ms.');
assert.ok(setPhotoImageSource.includes("easing:'cubic-bezier(.22,.61,.36,1)'"), 'Se conserva la curva histórica suave.');
assert.ok(setPhotoImageSource.includes("{filter:'blur(2px)',transform:'scale(1.025)'}"), 'Se conserva el keyframe inicial original.');
assert.ok(setPhotoImageSource.includes("{filter:'blur(0px)',transform:'scale(1)'}"), 'Se conserva el keyframe final original.');
assert.ok(/\.photoSwipe\{touch-action:pan-y(?:\s|;|})/.test(source), 'La tarjeta conserva scroll vertical nativo.');
assert.ok(gestureSource.includes("document.addEventListener('touchmove',onTouchMove,{capture:true,passive:true})"), 'El touchmove se procesa en captura y de forma pasiva.');
assert.ok(gestureSource.includes("window.addEventListener('scroll',onDocumentScroll,{passive:true})"), 'El hit-testing también sigue el desplazamiento de la página.');
assert.ok(gestureSource.includes('photoChangeConsumed'), 'Un contacto continuo consume como máximo un cambio de foto en cualquier tarjeta.');
assert.ok(gestureSource.includes('if(!gesture||gesture.photoChangeConsumed||activeGesture!==gesture'), 'Cruzar a otra tarjeta no dispara un segundo cambio dentro del mismo contacto.');

const renderStart = source.indexOf('return `<article class="card"', source.indexOf('function render(){'));
const renderEnd = source.indexOf('</article>`', renderStart);
assert.ok(renderStart >= 0 && renderEnd > renderStart, 'Se encontró el template real de la tarjeta de catálogo.');
const cardTemplate = source.slice(renderStart, renderEnd + '</article>`'.length);
assert.ok(cardTemplate.includes('data-index="0"'), 'Cada tarjeta nueva empieza en su primera foto.');
assert.doesNotMatch(cardTemplate, /\bon(?:pointerdown|pointermove|pointerup|pointercancel|touchstart|touchmove|touchend|touchcancel|click)=/i,
  'El markup no conserva handlers táctiles o de click duplicados por tarjeta.');
assert.ok(gestureSource.includes("document.addEventListener('pointercancel',onPointerCancel,{capture:true,passive:true})"), 'pointercancel finaliza el gesto de escritorio.');

const svgData = (color, label) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="${color}"/><text x="2" y="18" font-size="8" fill="white">${label}</text></svg>`)}`;
const fixtureProducts = [
  { id: 'A', photos: Array.from({ length: 10 }, (_, index) => svgData(`hsl(${index * 31},60%,45%)`, `A${index + 1}`)) },
  { id: 'B', photos: [svgData('#235', 'B1'), svgData('#357', 'B2'), svgData('#579', 'B3')] },
  { id: 'C', photos: [svgData('#462', 'C1'), svgData('#684', 'C2'), svgData('#8a6', 'C3')] },
];
const productById = Object.fromEntries(fixtureProducts.map(product => [product.id, product]));
const cards = fixtureProducts.map(product => `<article class="card" data-product-id="${product.id}" aria-disabled="false"><div class="photo photoSwipe" data-photo="photo_${product.id}" data-index="0"><img src="${product.photos[0]}" alt="Producto ${product.id}"></div><div class="body">Producto ${product.id}</div></article>`).join('');
const fixtureBootstrap = `
const productos = ${JSON.stringify(fixtureProducts)};
function productImages(product) { return product?.photos || []; }
function clearCardImageFallback(image) { if (image) image.hidden = false; }
function openProductDetail(id, event) { window.__opened.push(String(id)); window.__interactionEvents.push('open:'+String(id)); if (event) { event.preventDefault(); event.stopPropagation(); } }
window.__opened = [];
window.__previewCalls = [];
window.__interactionEvents = [];
${setPhotoImageSource}
${gestureSource}
const originalSetPhotoImage=setPhotoImage;
setPhotoImage=function(photo,url){
  const id=String(photo?.closest('.card')?.dataset.productId||'');
  window.__interactionEvents.push('photo:'+id+':'+String(photo?.dataset?.index||''));
  return originalSetPhotoImage(photo,url);
};
const originalAdvanceCardPhoto = advancePhotoFromElement;
advancePhotoFromElement = function(photo,direction) {
  window.__previewCalls.push(String(photo?.closest('.card')?.dataset.productId || ''));
  return originalAdvanceCardPhoto(photo,direction);
};
window.__testTouch = function(type, x, y, identifier) {
  const target = document.elementFromPoint(x, y) || document.body;
  const touch = new Touch({identifier, target, clientX:x, clientY:y, pageX:x+window.scrollX, pageY:y+window.scrollY, screenX:x, screenY:y, radiusX:1, radiusY:1, rotationAngle:0, force:1});
  const ending = type === 'touchend' || type === 'touchcancel';
  const active = ending ? [] : [touch];
  const event = new TouchEvent(type, {bubbles:true, cancelable:true, touches:active, targetTouches:active, changedTouches:[touch]});
  target.dispatchEvent(event);
};
window.__cardState = function() {
  return Array.from(document.querySelectorAll('#grid .card')).map(card => ({
    id:card.dataset.productId,
    index:card.querySelector('.photo').dataset.index,
    src:card.querySelector('img')?.getAttribute('src') || '',
  }));
};
`;
const fixtureHtml = `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
*{box-sizing:border-box}html,body{margin:0;padding:0}body{font:16px sans-serif;min-height:1200px;background:#fff}
#outside{height:60px;background:#eee}#grid{padding:20px 12px 80px}
.card{height:220px;margin:20px 0;background:#fff;overflow:hidden}
.photo{height:160px;width:100%;overflow:hidden;touch-action:pan-y;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
.photo img{display:block;width:100%;height:100%;object-fit:cover;-webkit-user-drag:none}
.body{height:60px;padding:10px}
</style></head><body><header id="outside">Área anterior al catálogo</header><main id="grid">${cards}</main><script>${fixtureBootstrap}</script></body></html>`;

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sirevya-card-gesture-cdp-'));
const fixturePath = path.join(tempDir, 'catalog.html');
fs.writeFileSync(fixturePath, fixtureHtml);

const playwrightBrowser = spawnSync('python', [
  '-c',
  'from playwright.sync_api import sync_playwright; p=sync_playwright().start(); print(p.chromium.executable_path); p.stop()',
], { encoding: 'utf8' });
const systemChromium = spawnSync('which', ['chromium'], { encoding: 'utf8' }).stdout || '';
const chromiumCandidates = [
  process.env.CHROMIUM_BIN,
  playwrightBrowser.status === 0 ? playwrightBrowser.stdout.trim() : '',
  systemChromium.trim(),
].filter(Boolean);
const chromium = chromiumCandidates.find(candidate => fs.existsSync(candidate));
assert.ok(chromium, 'Chromium es obligatorio para comprobar los eventos reales del navegador.');

function reservePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const port = await reservePort();
const browser = spawn(chromium, [
  '--headless=new', '--no-sandbox', '--disable-setuid-sandbox', '--no-zygote', '--disable-gpu', '--disable-dev-shm-usage',
  `--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1', '--remote-allow-origins=*',
  `--user-data-dir=${path.join(tempDir, 'profile')}`, 'about:blank',
], { stdio: 'ignore' });
let socket;

try {
  let version;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      version = await fetch(`http://127.0.0.1:${port}/json/version`).then(response => response.json());
      break;
    } catch { await sleep(100); }
  }
  assert.ok(version?.webSocketDebuggerUrl, 'Chromium DevTools endpoint starts.');
  const target = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' }).then(response => response.json());
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });

  let nextId = 0;
  let navigationSequence = 0;
  const pending = new Map();
  const eventWaiters = new Map();
  const browserErrors = [];
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.method === 'Runtime.exceptionThrown') browserErrors.push(message.params?.exceptionDetails?.text || 'Unhandled browser exception');
    if (message.method === 'Runtime.consoleAPICalled' && message.params?.type === 'error') browserErrors.push(message.params.args?.map(argument => argument.value || argument.description || '').join(' '));
    if (message.id && pending.has(message.id)) {
      const { resolve, reject, timer } = pending.get(message.id);
      clearTimeout(timer);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result || {});
      return;
    }
    if (message.method && eventWaiters.has(message.method)) {
      const waiters = eventWaiters.get(message.method);
      eventWaiters.delete(message.method);
      waiters.forEach(resolve => resolve(message.params || {}));
    }
  });
  const cdp = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 10000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const waitEvent = method => new Promise(resolve => {
    const waiters = eventWaiters.get(method) || [];
    waiters.push(resolve);
    eventWaiters.set(method, waiters);
  });
  const evaluate = async expression => {
    const response = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
    return response.result?.value;
  };
  const waitFor = async (expression, label, timeout = 2500) => {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      if (await evaluate(expression)) return;
      await sleep(25);
    }
    throw new Error(`Timed out waiting for ${label}: ${expression}`);
  };
  async function waitForStableScroll(expectedY = null, label = 'native scroll') {
    const expectedLiteral = expectedY === null ? 'null' : String(expectedY);
    await evaluate(`new Promise((resolve, reject) => {
      const expected = ${expectedLiteral};
      let last = window.scrollY;
      let stableFrames = 0;
      const started = performance.now();
      const sample = () => {
        const current = window.scrollY;
        if (current === last && (expected === null || current === expected)) stableFrames += 1;
        else stableFrames = 0;
        last = current;
        if (stableFrames >= 12) { resolve(current); return; }
        if (performance.now() - started > 4000) {
          reject(new Error('Timed out waiting for stable ${label}'));
          return;
        }
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    })`);
  }
  async function waitForPhotoTransition(productId, label = `${productId} running photo transition`) {
    await waitFor(`document.querySelector('#grid [data-product-id=${productId}] img').getAnimations().some(animation => animation.effect.getTiming().duration === 720 && animation.playState === 'running')`, label);
  }

  await cdp('Page.enable');
  await cdp('Runtime.enable');
  const fileUrl = pathToFileURL(fixturePath).href;
  async function openFixture({ width = 390, height = 600, mobile = true } = {}) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
    await cdp('Emulation.setTouchEmulationEnabled', mobile ? { enabled: true, maxTouchPoints: 1 } : { enabled: false });
    if (mobile) {
      await cdp('Emulation.setUserAgentOverride', {
        userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
        platform: 'Android',
        mobile: true,
      });
    } else {
      await cdp('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', platform: 'Linux x86_64', mobile: false });
    }
    const loaded = waitEvent('Page.loadEventFired');
    await cdp('Page.navigate', { url: `${fileUrl}?run=${++navigationSequence}` });
    await loaded;
    await waitFor('window.__sirevyaCatalogCardGesturesInstalled === true', 'gesture controller installation');
    await waitFor("document.querySelectorAll('#grid .card img').length === 3", 'all fixture cards');
    return evaluate('window.__cardState()');
  }
  async function touch(type, x, y, id = 1) {
    const isEnd = type === 'touchEnd' || type === 'touchCancel';
    await cdp('Input.dispatchTouchEvent', {
      type,
      // CDP validates TouchPoint.id against its small native ID range. This fixture
      // emulates one finger at a time, so use one valid physical ID; the caller's
      // large logical IDs still distinguish scenarios in the test harness.
      touchPoints: isEnd ? [] : [{ x, y, id: 1, radiusX: 1, radiusY: 1, force: 1 }],
    });
    await sleep(18);
  }
  async function tap(x = 100, y = 150, id = 1) {
    await touch('touchStart', x, y, id);
    await touch('touchMove', x + 1, y + 1, id);
    await sleep(55);
    await touch('touchEnd', x + 1, y + 1, id);
    await sleep(70);
  }
  async function tapWithMovement(x, y, id, { duration = 55, dx = 0, dy = 0 } = {}) {
    const movementX=dx||1;
    const movementY=dy||1;
    await touch('touchStart', x, y, id);
    await touch('touchMove', x + movementX, y + movementY, id);
    await sleep(duration);
    await touch('touchEnd', x + movementX, y + movementY, id);
    await sleep(70);
  }
  async function swipeToSecondary(productId, x, y, id, dx, dy) {
    await touch('touchStart', x, y, id);
    await touch('touchMove', x + dx, y + dy, id);
    await touch('touchEnd', x + dx, y + dy, id);
    await waitFor(`document.querySelector('#grid [data-product-id=${productId}] .photo').dataset.index === '1'`, `${productId} secondary photo`);
  }
  const state = () => evaluate('window.__cardState()');
  const opened = () => evaluate('window.__opened.slice()');
  const previewCalls = () => evaluate('window.__previewCalls.slice()');
  async function swipeToPrimary(productId, x, y, id, dx = 32, dy = 0) {
    await touch('touchStart', x, y, id);
    await touch('touchMove', x + dx, y + dy, id);
    await touch('touchEnd', x + dx, y + dy, id);
    await waitFor(`document.querySelector('#grid [data-product-id=${productId}] .photo').dataset.index === '0'`, `${productId} main photo`);
  }
  const card = async id => (await state()).find(item => item.id === id);
  async function startRestorationOfA(baseId) {
    await swipeToSecondary('A', 100, 150, baseId, -32, 0);
    const restoreId = baseId + 1;
    await touch('touchStart', 100, 400, restoreId);
    await touch('touchMove', 68, 400, restoreId);
    await waitForPhotoTransition('A', 'A restoring while B changes');
    await touch('touchEnd', 68, 400, restoreId);
  }

  // Android-style touch emulation: every product starts with its first photo.
  let initial = await openFixture();
  assert.ok(initial.every(item => item.index === '0'), 'Todas las tarjetas empiezan mostrando la primera foto.');
  const computedTouchAction = await evaluate("getComputedStyle(document.querySelector('.photoSwipe')).touchAction");
  assert.equal(computedTouchAction, 'pan-y', 'El navegador conserva el desplazamiento vertical nativo.');

  // A quick tap (natural drift below the 4-px brush threshold) opens the product without changing its image.
  await tapWithMovement(100, 150, 1, { dx: 2, dy: 2 });
  assert.deepEqual(await opened(), ['A'], 'Un toque rápido abre A una sola vez.');
  assert.equal((await card('A')).index, '0', 'El toque rápido no cambia la fotografía.');
  // A tap with 3 px of leftward drift is also a brush (threshold 3 px) AND still opens the product on the first tap.
  await openFixture();
  await touch('touchStart', 100, 150, 2);
  await touch('touchMove', 97, 150, 2);
  assert.equal((await card('A')).index, '1', 'Deriva de 3 px hacia la izquierda cambia a la segunda foto durante el contacto.');
  await touch('touchEnd', 97, 150, 2);
  assert.deepEqual(await opened(), ['A'], 'Deriva de 3 px: el producto abre al primer toque tras el roce.');
  assert.equal((await card('A')).index, '1', 'Igual que un toque normal, abrir A conserva la foto secundaria que rozó el dedo.');

  // Regresión 27-dic: un roce mínimo en cualquier dirección cambia la foto (antes exigía 18 px y eje horizontal).
  // 7 px es un roce corto (< 12 px): cambia la foto y levantar el dedo abre A (un solo abrir).
  for (const [label, dx, dy] of [['izquierda', -7, 0], ['arriba', 0, -7], ['abajo', 0, 7], ['diagonal', 5, 5], ['diagonal inversa', -5, 5]]) {
    await openFixture();
    await swipeToSecondary('A', 100, 150, 800, dx, dy);
    assert.deepEqual(await opened(), ['A'], `Roce corto ${label}: la foto cambia y el dedo levantado abre A una vez.`);
    await evaluate('window.__opened=[]');
    await tap(100, 150, 801);
    assert.deepEqual(await opened(), ['A'], `Roce ${label}: el toque siguiente abre A.`);
    assert.equal((await card('A')).index, '1', `Roce ${label}: el toque no cambia la foto.`);
  }
  // Un arrastre con recorrido (≥ 12 px) en cualquier dirección cambia la foto pero no abre.
  // (Sin desplazamiento de página en esta matriz: un arrastre vertical real desplaza la tienda.)
  for (const [label, dx, dy] of [['izquierda', -32, 0], ['abajo', 0, 32], ['diagonal', 24, 24], ['diagonal inversa', -24, 24]]) {
    await openFixture();
    await swipeToSecondary('A', 100, 150, 802, dx, dy);
    assert.deepEqual(await opened(), [], `Arrastre ${label} (≥12 px): no abre la ficha.`);
    await tap(100, 150, 803);
    assert.deepEqual(await opened(), ['A'], `Arrastre ${label}: el toque siguiente abre A.`);
  }
  // Un desliz claro a la derecha (≥12 px) desde la foto 2 vuelve a la principal sin abrir.
  await openFixture();
  await swipeToSecondary('A', 100, 150, 848, -32, 0);
  await evaluate('window.__opened=[]');
  await swipeToPrimary('A', 100, 150, 850, 32, 0);
  assert.deepEqual(await opened(), [], 'Desliz a la derecha (32 px): vuelve a la principal sin abrir.');
  await tap(100, 150, 851);
  assert.deepEqual(await opened(), ['A'], 'Desliz a la derecha: el toque siguiente abre A.');
  // Un roce corto a la derecha (7 px) también muestra la foto 2 y el dedo levantado abre A.
  await openFixture();
  await touch('touchStart', 100, 150, 852);
  await touch('touchMove', 107, 150, 852);
  await touch('touchEnd', 107, 150, 852);
  assert.equal((await card('A')).index, '1', 'Roce corto a la derecha (7 px): muestra la foto 2.');
  assert.deepEqual(await opened(), ['A'], 'Roce corto a la derecha: el dedo levantado abre A.');

  // Swipe izquierdo selecciona únicamente la segunda foto y suprime la apertura accidental.
  await openFixture();
  await touch('touchStart', 100, 150, 2);
  await touch('touchMove', 68, 150, 2);
  await touch('touchEnd', 68, 150, 2);
  await waitFor("document.querySelector('#grid [data-product-id=A] .photo').dataset.index === '1'", 'left swipe selects secondary photo');
  assert.equal((await card('A')).src, fixtureProducts[0].photos[1], 'El gesto selecciona solo la segunda foto.');
  assert.equal((await opened()).length, 0, 'El click sintético del arrastre no abre el producto.');
  for (const id of [3, 4, 5]) {
    await touch('touchStart', 100, 150, id);
    await touch('touchMove', 68, 150, id);
    await touch('touchEnd', 68, 150, id);
  }
  assert.equal((await card('A')).index, '1', 'Los gestos repetidos nunca avanzan a la tercera foto.');
  assert.equal((await card('A')).src, fixtureProducts[0].photos[1]);

  // A new, separate tap immediately after the swipe opens on its first click, even with A still on photo #2.
  await tap(100, 150, 6);
  const openedAfterSwipe = await opened();
  assert.deepEqual(openedAfterSwipe, ['A'], 'El primer toque posterior al swipe abre A.');
  assert.equal((await card('A')).index, '1', 'El toque de apertura no recorre la foto secundaria.');

  // Swipe derecho desde la segunda foto vuelve a la primera; el siguiente toque abre sin alterar esa foto.
  await evaluate('window.__opened=[]');
  await swipeToPrimary('A', 100, 150, 61, 32, 0);
  assert.equal((await card('A')).index, '0', 'El swipe derecho restaura la fotografía principal.');
  assert.equal((await opened()).length, 0, 'El swipe derecho no abre accidentalmente el producto.');
  await tap(100, 150, 62);
  assert.deepEqual(await opened(), ['A'], 'A abre al primer toque desde la foto principal restaurada.');

  // Repeated direct taps on B must open immediately while A's secondary photo is restoring.
  await evaluate('window.__opened=[]');
  await swipeToSecondary('A', 100, 150, 99, -32, 0);
  for (let repetition = 0; repetition < 12; repetition += 1) {
    const swipeId = 100 + repetition * 2;
    const tapId = swipeId + 1;
    await swipeToSecondary('A', 100, 150, swipeId, -32, 0);
    assert.equal((await card('A')).index, '1', `Repetición ${repetition + 1}: A queda en foto 2 antes del toque directo.`);
    assert.equal((await card('B')).index, '0', `Repetición ${repetition + 1}: B inicia en foto 1.`);
    await evaluate('window.__opened=[];window.__interactionEvents=[]');
    await touch('touchStart', 100, 400, tapId);
    assert.deepEqual(await evaluate('window.__interactionEvents.slice()'), [], `Repetición ${repetition + 1}: el pointer/touch down en B no restaura A antes del click.`);
    await sleep(55);
    await touch('touchEnd', 100, 400, tapId);
    assert.deepEqual(await opened(), ['B'], `Repetición ${repetition + 1}: B abre con un solo toque desde la foto 1.`);
    assert.equal((await card('A')).index, '0', `Repetición ${repetition + 1}: A vuelve a la foto 1 sin consumir la apertura de B.`);
    assert.deepEqual(await evaluate('window.__interactionEvents.slice()'), ['open:B', 'photo:A:0'], `Repetición ${repetition + 1}: se abre B antes de restaurar A.`);
    await evaluate('window.__opened=[]');
  }

  // A card already displaying photo #2 also opens on its first direct tap.
  await touch('touchStart', 100, 400, 3001);
  await touch('touchMove', 68, 400, 3001);
  await touch('touchEnd', 68, 400, 3001);
  assert.equal((await card('B')).index, '1', 'B muestra la segunda foto antes del toque directo.');
  await tap(100, 400, 3002);
  assert.deepEqual(await opened(), ['B'], 'B abre al primer toque mientras muestra su segunda foto.');
  assert.equal((await card('B')).index, '1', 'El toque de apertura no cambia la foto que se muestra.');

  // A tap on another card (C) is not consumed while the previous card restores.
  await openFixture();
  await touch('touchStart', 100, 150, 3003);
  await touch('touchMove', 68, 150, 3003);
  await touch('touchEnd', 68, 150, 3003);
  await evaluate('window.scrollTo(0,500)');
  await sleep(40);
  await tap(100, 150, 3004);
  assert.deepEqual(await opened(), ['C'], 'C abre con un solo toque después de restaurar A.');
  assert.equal((await card('A')).index, '0', 'La apertura de C deja A restaurada.');

  // A stationary hold no longer changes photos; releasing it is still a normal product-opening tap.
  await openFixture();
  await touch('touchStart', 100, 150, 7);
  await sleep(225);
  assert.equal((await card('A')).index, '0', 'Una presión estacionaria no cambia la foto.');
  await touch('touchMove', 101, 151, 7);
  await touch('touchEnd', 101, 151, 7);
  await sleep(60);
  assert.deepEqual(await opened(), ['A'], 'Una presión estacionaria abre el producto al soltar.');
  await evaluate('window.__opened=[]');
  await tap(100, 150, 8);
  assert.deepEqual(await opened(), ['A'], 'El toque independiente posterior también abre inmediatamente.');

  // Comportamiento histórico restaurado: un roce vertical o diagonal también cambia la foto.
  await openFixture();
  await touch('touchStart', 100, 150, 9);
  await touch('touchMove', 100, 178, 9);
  await touch('touchEnd', 100, 178, 9);
  assert.equal((await card('A')).index, '1', 'El roce vertical muestra la segunda foto.');
  assert.equal((await opened()).length, 0, 'El gesto vertical no dispara la apertura de producto.');
  await openFixture();
  await touch('touchStart', 100, 150, 91);
  await touch('touchMove', 124, 172, 91);
  await touch('touchEnd', 124, 172, 91);
  assert.equal((await card('A')).index, '1', 'El movimiento diagonal muestra la segunda foto.');
  assert.deepEqual(await opened(), [], 'El movimiento diagonal no abre accidentalmente el producto.');
  await tap(100, 150, 92);
  assert.deepEqual(await opened(), ['A'], 'Un toque nuevo después del gesto diagonal abre normalmente.');

  // Si la página se desplaza durante un roce horizontal, la foto seleccionada se conserva.
  await openFixture();
  await touch('touchStart', 100, 150, 93);
  await touch('touchMove', 68, 150, 93);
  assert.equal((await card('A')).index, '1', 'El swipe horizontal inicia la segunda foto.');
  await evaluate('window.scrollTo(0,120)');
  await sleep(40);
  await touch('touchEnd', 68, 150, 93);
  assert.equal((await card('A')).index, '1', 'El scroll durante el gesto conserva la segunda foto.');
  assert.deepEqual(await opened(), [], 'El scroll durante un swipe no abre la ficha.');

  // Native vertical page scrolling is still enabled and now also brushes the photos (comportamiento previo a #308).
  await openFixture();
  await touch('touchStart', 100, 250, 10);
  await touch('touchMove', 100, 170, 10);
  await touch('touchMove', 100, 85, 10);
  await touch('touchEnd', 100, 85, 10);
  const scrollState = await evaluate('({y:window.scrollY,index:document.querySelector("#grid [data-product-id=A] .photo").dataset.index})');
  assert.ok(scrollState.y > 0, `El gesto vertical permite scroll nativo (scrollY=${scrollState.y}).`);
  assert.equal(scrollState.index, '1', 'El roce vertical durante el scroll muestra la segunda foto.');
  assert.deepEqual(await opened(), [], 'El scroll vertical no abre accidentalmente la ficha.');

  // A touch that crosses horizontally over A -> B -> C remains owned by A.
  await openFixture({ width: 900, height: 600, mobile: true });
  await evaluate(`(() => {
    const grid=document.querySelector('#grid');grid.style.display='flex';grid.style.gap='0';
    for(const item of grid.querySelectorAll('.card')){item.style.width='220px';item.style.flex='0 0 220px';item.style.margin='0'}
  })()`);
  // Un contacto continuo A→B→C solo puede cambiar una tarjeta; levantar el dedo habilita el siguiente gesto.
  await touch('touchStart', 100, 150, 71);
  await touch('touchMove', 310, 150, 71);
  assert.equal((await card('A')).index, '0', 'Al pasar a B, A vuelve a su foto principal.');
  assert.equal((await card('B')).index, '1', 'B cambia cuando el mismo contacto lo roza.');
  await touch('touchMove', 550, 150, 71);
  await touch('touchEnd', 550, 150, 71);
  assert.equal((await card('B')).index, '1', 'B conserva el único cambio del contacto aunque el dedo continúe hacia C.');
  assert.equal((await card('C')).index, '0', 'C no cambia durante el mismo contacto continuo.');
  assert.equal((await state()).filter(item => item.index === '1').length, 1, 'El contacto A→B→C produce exactamente un cambio.');
  assert.deepEqual(await previewCalls(), ['A', 'B'], 'El intento sin cambio en A puede registrarse, pero solo B cambia realmente durante el contacto.');
  assert.deepEqual(await opened(), [], 'El roce horizontal no abre ninguna ficha.');

  // After release, a touch on B opens it on the first tap even if it already shows its second photo.
  await touch('touchStart', 310, 150, 72);
  await touch('touchMove', 278, 150, 72);
  await touch('touchEnd', 278, 150, 72);
  assert.equal((await card('B')).index, '1', 'Un contacto independiente en B muestra su segunda foto.');
  assert.equal((await card('C')).index, '0', 'C vuelve a la foto principal al seleccionar B.');
  assert.equal((await state()).filter(item => item.index === '1').length, 1, 'El cambio de propietario conserva una sola tarjeta secundaria.');
  await tap(310, 150, 73);
  assert.deepEqual(await opened(), ['B'], 'Un toque normal abre B al primer intento aunque ya muestre su segunda foto.');
  assert.equal((await card('B')).index, '1', 'El toque de apertura no cambia la foto secundaria.');

  // Al deslizar la página, el primer roce cambia una sola tarjeta; las demás no cambian hasta otro contacto.
  await openFixture();
  await evaluate("window.__testTouch('touchstart',100,150,74)");
  await evaluate("window.__testTouch('touchmove',100,152,74)");
  assert.equal((await card('A')).index, '0', 'Una deriva de 2 px no llega al umbral de roce.');
  await evaluate("window.__testTouch('touchmove',100,153,74)");
  assert.equal((await card('A')).index, '1', 'Un roce de 3 px ya muestra la segunda foto.');
  await evaluate('window.scrollTo(0,240)');
  await sleep(40);
  await evaluate("window.__testTouch('touchmove',100,153,74)");
  assert.equal((await card('A')).index, '1', 'A conserva el único cambio aunque B pase bajo el dedo.');
  assert.equal((await card('B')).index, '0', 'B no cambia durante el mismo contacto continuo.');
  await evaluate('window.scrollTo(0,480)');
  await sleep(40);
  await evaluate("window.__testTouch('touchmove',100,153,74)");
  assert.equal((await card('B')).index, '0', 'B sigue sin cambiar mientras el contacto continúa.');
  assert.equal((await card('C')).index, '0', 'C tampoco cambia dentro del mismo contacto.');
  assert.deepEqual(await previewCalls(), ['A'], 'El hit-testing registra un único cambio por contacto.');
  assert.equal((await state()).filter(item => item.index === '1').length, 1, 'El recorrido vertical deja una sola foto secundaria activa.');
  await evaluate("window.__testTouch('touchend',100,153,74)");
  await evaluate("document.elementFromPoint(100,153).dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,detail:1}))");
  assert.equal((await opened()).length, 0, 'El click sintético asociado al swipe no abre otro producto.');

  // Si el contacto empieza fuera del catálogo, solo la primera tarjeta que entra bajo el dedo se roza.
  await openFixture();
  await evaluate("window.__testTouch('touchstart',100,20,75)");
  await evaluate('window.scrollTo(0,100)');
  await sleep(40);
  assert.equal((await card('A')).index, '1', 'El scroll que entra al catálogo roza la foto de A.');
  await evaluate('window.scrollTo(0,340)');
  await sleep(40);
  assert.equal((await card('A')).index, '1', 'A conserva el único cambio del contacto.');
  assert.equal((await card('B')).index, '0', 'B no cambia durante el mismo contacto iniciado fuera del catálogo.');
  await evaluate("window.__testTouch('touchend',100,20,75)");
  assert.deepEqual(await opened(), [], 'El scroll iniciado fuera del catálogo no abre ninguna ficha.');

  // Keep repeated browser navigation bounded while retaining every independent regression scenario.
  const repeatedScenarioCount = 12;

  // Roce mínimo de 4 px en cinco direcciones, 12 repeticiones: cambia la foto; el primer toque abre.
  const minimalBrushDirections = [['izquierda', -3, 0], ['derecha', 3, 0], ['arriba', 0, -3], ['abajo', 0, 3], ['diagonal', 3, 3]];
  for (const [label, dx, dy] of minimalBrushDirections) {
    for (let repetition = 0; repetition < repeatedScenarioCount; repetition += 1) {
      await openFixture();
      const id = 9000 + repetition * 2 + minimalBrushDirections.findIndex(d => d[0] === label);
      await evaluate('window.__opened=[]');
      await touch('touchStart', 100, 150, id);
      await touch('touchMove', 100 + dx, 150 + dy, id);
      const duringIndex = (await card('A')).index;
      await touch('touchEnd', 100 + dx, 150 + dy, id);
      const expected = '1'; // toda dirección, también una deriva corta a la derecha, muestra la foto 2
      assert.equal(duringIndex, expected, `Roce mínimo ${label} de 3 px, repetición ${repetition + 1}: la foto cambia durante el contacto.`);
      assert.deepEqual(await opened(), ['A'], `Roce mínimo ${label}, repetición ${repetition + 1}: el primer toque tras el roce abre A.`);
    }
  }
  for (let repetition = 0; repetition < repeatedScenarioCount; repetition += 1) {
    await openFixture();
    await tapWithMovement(100, 150, 5000 + repetition);
    assert.deepEqual(await opened(), ['A'], `Foto 1, repetición ${repetition + 1}: A abre con un toque.`);
    assert.equal((await card('A')).index, '0', `Foto 1, repetición ${repetition + 1}: no cambia la imagen.`);
  }

  // Photo 2 tap tolerates 5 px of natural drift after a real left swipe.
  for (let repetition = 0; repetition < repeatedScenarioCount; repetition += 1) {
    await openFixture();
    const swipeId = 5100 + repetition * 2;
    await swipeToSecondary('B', 100, 400, swipeId, -32, 0);
    await evaluate('window.__opened=[]');
    await tapWithMovement(100, 400, swipeId + 1, { dx: 5 });
    assert.deepEqual(await opened(), ['B'], `Foto 2, repetición ${repetition + 1}: B abre al primer toque con leve deriva.`);
    assert.equal((await card('B')).index, '1', `Foto 2, repetición ${repetition + 1}: la imagen no cambia al abrir.`);
  }

  // A normal 225-ms contact on an already-secondary photo is not a photo-change hold and must still open once.
  for (let repetition = 0; repetition < repeatedScenarioCount; repetition += 1) {
    await openFixture();
    const swipeId = 5200 + repetition * 2;
    await swipeToSecondary('B', 100, 400, swipeId, -32, 0);
    await evaluate('window.__opened=[]');
    await tapWithMovement(100, 400, swipeId + 1, { duration: 225 });
    assert.deepEqual(await opened(), ['B'], `Foto 2 y contacto de 225 ms, repetición ${repetition + 1}: B abre una vez.`);
  }

  // Swipe A to photo 2, release, then open A with one touch in independent sessions.
  for (let repetition = 0; repetition < repeatedScenarioCount; repetition += 1) {
    await openFixture();
    const swipeId = 5300 + repetition * 2;
    await swipeToSecondary('A', 100, 150, swipeId, -32, 0);
    await evaluate('window.__opened=[]');
    await tap(100, 150, swipeId + 1);
    assert.deepEqual(await opened(), ['A'], `A→foto 2→A, repetición ${repetition + 1}: abre al primer toque.`);
  }

  // Swipe A to photo 2, release, then open B; restoration must not consume B's one click.
  for (let repetition = 0; repetition < repeatedScenarioCount; repetition += 1) {
    await openFixture();
    const swipeId = 5400 + repetition * 2;
    await swipeToSecondary('A', 100, 150, swipeId, -32, 0);
    await evaluate('window.__opened=[]');
    await tap(100, 400, swipeId + 1);
    assert.deepEqual(await opened(), ['B'], `A→foto 2→B, repetición ${repetition + 1}: B abre al primer toque.`);
    assert.equal((await card('A')).index, '0', `A→foto 2→B, repetición ${repetition + 1}: A se restaura.`);
  }

  // Vertical gestures and native scroll keep photo 1; a later independent tap opens normally.
  for (let repetition = 0; repetition < repeatedScenarioCount; repetition += 1) {
    await openFixture();
    const swipeId = 5500 + repetition * 2;
    await touch('touchStart', 100, 150, swipeId);
    await touch('touchMove', 100, 180, swipeId);
    await touch('touchEnd', 100, 180, swipeId);
    assert.equal((await card('A')).index, '1', `Roce vertical, repetición ${repetition + 1}: A muestra la foto 2.`);
    assert.deepEqual(await opened(), [], `Roce vertical, repetición ${repetition + 1}: no abre accidentalmente.`);
    await tap(100, 150, swipeId + 1);
    assert.deepEqual(await opened(), ['A'], `Roce vertical→toque nuevo, repetición ${repetition + 1}: abre al primer toque.`);
    assert.equal((await card('A')).index, '1', `Roce vertical→toque nuevo, repetición ${repetition + 1}: el toque no cambia la foto.`);
  }
  for (let repetition = 0; repetition < repeatedScenarioCount; repetition += 1) {
    await openFixture();
    const touchId = 5600 + repetition;
    await touch('touchStart', 100, 250, touchId);
    await touch('touchMove', 100, 170, touchId);
    await touch('touchMove', 100, 85, touchId);
    await touch('touchEnd', 100, 85, touchId);
    await evaluate('window.__opened=[]');
    // Primero deja terminar el desplazamiento inercial del gesto; no observes
    // scrollY=0 mientras el compositor todavía puede mover el documento.
    await waitForStableScroll(null, 'native inertial scroll');
    await evaluate("window.scrollTo({top:0,left:0,behavior:'instant'})");
    await waitForStableScroll(0, 'scroll restoration to the catalog top');
    assert.equal(await evaluate('window.scrollY'), 0, `Scroll nativo, repetición ${repetition + 1}: el viewport permanece al inicio antes del toque independiente.`);
    assert.deepEqual(await opened(), [], `Scroll nativo, repetición ${repetition + 1}: no abre la ficha.`);
    await tap(100, 150, touchId + 100);
    assert.deepEqual(await opened(), ['A'], `Scroll→toque nuevo, repetición ${repetition + 1}: abre al primer toque.`);
  }

  // Cubrir repetidamente las transiciones de ida y vuelta y los dos productos
  // involucrados: A→foto 2, A al restaurarse mientras B cambia, y B mientras
  // su propia imagen está revirtiéndose por la apertura de A.
  for (let repetition = 0; repetition < repeatedScenarioCount; repetition += 1) {
    await openFixture();
    const baseId = 5700 + repetition * 10;
    await swipeToSecondary('A', 100, 150, baseId, -32, 0);
    await waitForPhotoTransition('A', 'A transitioning from photo 1 to photo 2');
    await evaluate('window.__opened=[]');
    await tapWithMovement(100, 150, baseId + 1, { dx: 5 });
    assert.deepEqual(await opened(), ['A'], `A 1→2 y deriva pequeña, repetición ${repetition + 1}: abre A al primer toque.`);

    await evaluate('window.__opened=[]');
    const restoreId = baseId + 2;
    await touch('touchStart', 100, 400, restoreId);
    await touch('touchMove', 68, 400, restoreId);
    assert.equal((await card('A')).index, '0', `Repetición ${repetition + 1}: A inicia la restauración lógica.`);
    assert.equal((await card('B')).index, '1', `Repetición ${repetition + 1}: B inicia 1→2.`);
    await waitForPhotoTransition('A', 'A running restoration');
    await touch('touchEnd', 68, 400, restoreId);
    await evaluate('window.__opened=[]');
    await tapWithMovement(100, 150, baseId + 3, { dx: 5 });
    assert.deepEqual(await opened(), ['A'], `A 2→1 mientras B cambia, repetición ${repetition + 1}: no se pierde el primer toque.`);

    await evaluate('window.__opened=[]');
    await waitForPhotoTransition('B', 'B restoring while A opens');
    await tapWithMovement(100, 400, baseId + 4, { dx: 5 });
    assert.deepEqual(await opened(), ['B'], `B durante su restauración, repetición ${repetition + 1}: abre el producto correcto al primer toque.`);
    assert.equal((await state()).filter(item => item.index === '1').length <= 1, true, `Repetición ${repetition + 1}: no quedan varias fotos secundarias.`);
  }

  // Toque al inicio, a mitad y cerca del final de la restauración, siempre antes de 720 ms.
  for (const [label, delay] of [['inicio', 0], ['medio', 260], ['final', 480]]) {
    for (let repetition = 0; repetition < repeatedScenarioCount; repetition += 1) {
      await openFixture();
      await startRestorationOfA(6300 + repetition * 3);
      await sleep(delay);
      assert.equal(await evaluate("document.querySelector('#grid [data-product-id=A] img').getAnimations().some(animation => animation.effect.getTiming().duration === 720 && animation.playState === 'running')"), true, `${label}, repetición ${repetition + 1}: A sigue animándose al iniciar el toque.`);
      await evaluate('window.__opened=[]');
      await tapWithMovement(100, 150, 6302 + repetition * 3, { dx: 5 });
      assert.deepEqual(await opened(), ['A'], `${label}, repetición ${repetition + 1}: A abre durante la restauración.`);
    }
  }

  // El objeto puede seguir presente justo después de llegar a finished y antes
  // de que su callback lo limpie: ese borde también acepta deriva pequeña.
  for (let repetition = 0; repetition < repeatedScenarioCount; repetition += 1) {
    await openFixture();
    await evaluate("document.querySelector('#grid [data-product-id=A] img').__catalogPhotoTransition={playState:'finished'};window.__opened=[]");
    const id = 6450 + repetition;
    await touch('touchStart', 100, 150, id);
    await touch('touchMove', 105, 150, id);
    await touch('touchEnd', 105, 150, id);
    assert.deepEqual(await opened(), ['A'], `Transición finished pendiente de limpiar, repetición ${repetition + 1}: A abre con el primer toque.`);
  }

  // Secuencia rápida A→B→C con dos restauraciones solapadas.
  for (let repetition = 0; repetition < repeatedScenarioCount; repetition += 1) {
    await openFixture({ width: 900, height: 600, mobile: true });
    await evaluate(`(() => { const grid=document.querySelector('#grid');grid.style.display='flex';grid.style.gap='0';for(const item of grid.querySelectorAll('.card')){item.style.width='220px';item.style.flex='0 0 220px';item.style.margin='0'} })()`);
    const baseId = 6500 + repetition * 5;
    await swipeToSecondary('A', 100, 150, baseId, -32, 0);
    await swipeToSecondary('B', 310, 150, baseId + 1, -32, 0);
    await waitForPhotoTransition('A', 'A restoration during A→B→C');
    await swipeToSecondary('C', 550, 150, baseId + 2, -32, 0);
    await waitForPhotoTransition('A', 'A still restoring during A→B→C tap');
    await evaluate('window.__opened=[]');
    await tapWithMovement(100, 150, baseId + 3, { dx: 5 });
    assert.deepEqual(await opened(), ['A'], `A→B→C, repetición ${repetition + 1}: el primer toque abre A, no B ni C.`);
  }

  // Dos toques consecutivos en productos distintos no se consumen ni duplican.
  await openFixture();
  for (let repetition = 0; repetition < repeatedScenarioCount; repetition += 1) {
    await evaluate('window.__opened=[]');
    await tap(100, 150, 6800 + repetition * 2);
    await tap(100, 400, 6801 + repetition * 2);
    assert.deepEqual(await opened(), ['A', 'B'], `Toques consecutivos, repetición ${repetition + 1}: abre cada producto una sola vez.`);
  }

  // Los arrastres reales siguen sin abrir por accidente y no bloquean el toque siguiente.
  await openFixture();
  for (let repetition = 0; repetition < repeatedScenarioCount; repetition += 1) {
    const id = 7000 + repetition * 2;
    await evaluate('window.__opened=[]');
    await touch('touchStart', 100, 150, id);
    await touch('touchMove', 70, 150, id);
    await touch('touchEnd', 70, 150, id);
    assert.deepEqual(await opened(), [], `Arrastre real, repetición ${repetition + 1}: no abre el producto.`);
    await tap(100, 150, id + 1);
    assert.deepEqual(await opened(), ['A'], `Arrastre real, repetición ${repetition + 1}: el toque posterior no queda bloqueado.`);
  }

  // The desktop pointermove path uses the same fixed product owner.
  await openFixture({ width: 900, height: 600, mobile: false });
  await evaluate(`(() => {
    const grid=document.querySelector('#grid');grid.style.display='flex';grid.style.gap='0';
    for(const item of grid.querySelectorAll('.card')){item.style.width='220px';item.style.flex='0 0 220px';item.style.margin='0'}
  })()`);
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: 100, y: 150, button: 'left', buttons: 1, clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 310, y: 150, button: 'left', buttons: 1 });
  assert.equal((await card('A')).index, '0', 'Un swipe derecho con pointer no selecciona la segunda foto de A.');
  assert.equal((await card('B')).index, '0', 'pointermove no activa B dentro del gesto de A.');
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 550, y: 150, button: 'left', buttons: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 550, y: 150, button: 'left', buttons: 0, clickCount: 1 });
  assert.equal((await card('C')).index, '0', 'pointermove no activa C dentro del mismo gesto.');
  assert.deepEqual(await previewCalls(), ['A'], 'pointermove previsualiza una sola tarjeta durante el contacto.');
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: 310, y: 150, button: 'left', buttons: 1, clickCount: 1 });
  assert.equal((await card('A')).index, '0', 'El pointerdown en B no modifica A antes del movimiento.');
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 278, y: 150, button: 'left', buttons: 1 });
  assert.equal((await card('A')).index, '0', 'El swipe izquierdo iniciado en B no altera A.');
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 278, y: 150, button: 'left', buttons: 0, clickCount: 1 });
  assert.equal((await card('B')).index, '1', 'Un pointermove posterior al release puede activar B.');
  assert.equal((await state()).filter(item => item.index === '1').length, 1, 'El camino pointer también mantiene una sola tarjeta secundaria.');
  assert.deepEqual(await previewCalls(), ['A', 'B'], 'El pointer conserva A como propietario inicial y activa B solo en su gesto independiente.');
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: 310, y: 150, button: 'left', buttons: 1, clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 310, y: 150, button: 'left', buttons: 0, clickCount: 1 });
  assert.deepEqual(await opened(), ['B'], 'Un click independiente abre B en su segunda foto.');

  // Desktop pointer/click path: single-click opens; a drag previews; the click after a drag is suppressed once.
  await openFixture({ width: 1280, height: 900, mobile: false });
  for (let repetition = 0; repetition < repeatedScenarioCount; repetition += 1) {
    await evaluate('window.__opened=[]');
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: 100, y: 150, button: 'left', buttons: 1, clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 100, y: 150, button: 'left', buttons: 0, clickCount: 1 });
    assert.deepEqual(await opened(), ['A'], `Mouse, repetición ${repetition + 1}: un click abre A una sola vez.`);
  }
  await openFixture({ width: 1280, height: 900, mobile: false });
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: 100, y: 150, button: 'left', buttons: 1, clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 70, y: 150, button: 'left', buttons: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 70, y: 150, button: 'left', buttons: 0, clickCount: 1 });
  await waitFor("document.querySelector('#grid [data-product-id=A] .photo').dataset.index === '1'", 'desktop pointer preview');
  assert.equal((await opened()).length, 0, 'Un swipe de escritorio no abre por su click sintético.');
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: 100, y: 150, button: 'left', buttons: 1, clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 100, y: 150, button: 'left', buttons: 0, clickCount: 1 });
  assert.deepEqual(await opened(), ['A'], 'El click siguiente al swipe abre al primer intento.');

  // pointercancel clears only the current gesture and cannot poison the following click (50 trials).
  await openFixture({ width: 1280, height: 900, mobile: false });
  for (let repetition = 0; repetition < repeatedScenarioCount; repetition += 1) {
    await evaluate('window.__opened=[]');
    await evaluate(`(() => {
      const common={bubbles:true,pointerId:${77 + repetition},pointerType:'mouse',button:0,buttons:1,clientX:100,clientY:150};
      document.dispatchEvent(new PointerEvent('pointerdown',common));
      document.dispatchEvent(new PointerEvent('pointermove',{...common,clientX:107,clientY:155}));
      document.dispatchEvent(new PointerEvent('pointercancel',{...common,buttons:0}));
      document.elementFromPoint(100,150).dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,detail:1}));
    })()`);
    assert.deepEqual(await opened(), ['A'], `pointercancel, repetición ${repetition + 1}: no bloquea el siguiente click independiente.`);
  }

  // Arrastres de mouse mayores al umbral suprimen la apertura accidental y permiten el siguiente click.
  await openFixture({ width: 1280, height: 900, mobile: false });
  for (let repetition = 0; repetition < repeatedScenarioCount; repetition += 1) {
    await evaluate('window.__opened=[]');
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: 100, y: 150, button: 'left', buttons: 1, clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 70, y: 150, button: 'left', buttons: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 70, y: 150, button: 'left', buttons: 0, clickCount: 1 });
    assert.deepEqual(await opened(), [], `Arrastre de mouse, repetición ${repetition + 1}: no abre accidentalmente.`);
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: 100, y: 150, button: 'left', buttons: 1, clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 100, y: 150, button: 'left', buttons: 0, clickCount: 1 });
    assert.deepEqual(await opened(), ['A'], `Arrastre de mouse, repetición ${repetition + 1}: el click posterior se acepta.`);
  }

  // Exercise the production animation function in Chromium after a real image change.
  await openFixture({ width: 1280, height: 900, mobile: false });
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: 100, y: 150, button: 'left', buttons: 1, clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 70, y: 150, button: 'left', buttons: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 70, y: 150, button: 'left', buttons: 0, clickCount: 1 });
  await waitFor("document.querySelector('#grid [data-product-id=A] img').getAnimations().length > 0", 'real 720-ms photo animation');
  const animation = await evaluate(`(() => {
    const a=document.querySelector('#grid [data-product-id=A] img').getAnimations()[0];
    return {timing:a.effect.getTiming(),frames:a.effect.getKeyframes().map(({filter,transform})=>({filter,transform}))};
  })()`);
  assert.equal(animation.timing.duration, 720, 'El navegador ejecuta la transición histórica de 720 ms.');
  assert.equal(animation.timing.fill, 'none');
  assert.equal(animation.timing.easing.replaceAll(/\s/g,''), 'cubic-bezier(0.22,0.61,0.36,1)');
  assert.deepEqual(animation.frames, [
    { filter: 'blur(2px)', transform: 'scale(1.025)' },
    { filter: 'blur(0px)', transform: 'scale(1)' },
  ]);
  assert.deepEqual(browserErrors, [], `No aparecen errores nuevos en consola: ${browserErrors.join(' | ')}`);

  console.log(`PASS catalog_card_image_preview_regression: ${repeatedScenarioCount} repetitions per critical one-touch, photo-transition, restoration, A→B→C, timing, pointercancel, drag, scroll, and mouse scenario; 3-px minimal brush in five directions (photo change plus first-tap open), scroll brushing restored (pre-#308); 720-ms animation unchanged; zero console errors.`);
} finally {
  try { socket?.close(); } catch {}
  const exited = new Promise(resolve => browser.once('exit', resolve));
  browser.kill('SIGTERM');
  await Promise.race([exited, sleep(3000).then(() => browser.kill('SIGKILL'))]);
  await sleep(200);
  fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 50, retryDelay: 100 });
}
