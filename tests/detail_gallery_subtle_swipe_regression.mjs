// Regresión del gesto de la galería de la ficha de producto (index.html y sandbox/index.html).
// Extrae el bloque real de manejadores pointerdown/up de la galería y lo ejecuta con eventos simulados:
//   - roce sutil (>= 3 px horizontal) cambia la foto y bloquea el clic de apertura;
//   - toque (< 3 px) no cambia la foto (el clic abre la galería);
//   - gesto diagonal o durante el desplazamiento vertical no cambia nada;
//   - el modal de zoom responde igual y el swipe circular vuelve a la foto principal.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const START = '/* Gestos de galería: swipe horizontal cambia la foto; swipe vertical queda para el scroll nativo. */';
const END = 'function openDetailGallery(event){';

function gestureSource(html, file) {
  const start = html.indexOf(START);
  const end = html.indexOf(END, start);
  assert.ok(start >= 0 && end > start, `${file}: bloque de gestos de galería no encontrado`);
  const block = html.slice(start, end);
  assert.doesNotMatch(block, /Math\.abs\(dx\)<\s*(?:[4-9]\d|\d{3,})\b/, `${file}: umbral de roce grueso reintroducido`);
  return block;
}

function harness(html, file) {
  const listeners = {};
  const detail = { name: 'Body', current: 'https://img.test/a.jpg' };
  const thumbs = ['https://img.test/a.jpg', 'https://img.test/b.jpg', 'https://img.test/c.jpg'].map((url) => ({ dataset: { detailImageUrl: url } }));
  const state = { selected: [], galleryMoves: [], now: 1000 };
  const elements = new Map([
    ['detailImage', { currentSrc: detail.current, src: detail.current }],
    ['productDetailModal', { classList: { contains: (c) => c === 'open' } }],
    ['galleryModal', { classList: { contains: (c) => c === 'open' } }]
  ]);
  const ctx = {
    Number, Math, Date, String, JSON,
    window: { scrollY: 0, pageYOffset: 0 },
    document: {
      addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
      querySelectorAll: (selector) => (selector === '#detailGalleryThumbs [data-detail-image-url]' ? thumbs : [])
    },
    $: (id) => elements.get(id),
    detailProduct: detail,
    galleryImages: ['https://img.test/a.jpg', 'https://img.test/b.jpg'],
    get galleryIndex() { return state.index || 0; },
    set galleryIndex(v) { state.index = v; },
    normalizeImageUrl: (u) => String(u || '').split('?')[0],
    selectDetailImage: (url, event) => { state.selected.push(url); ctx.$('detailImage').src = url; ctx.$('detailImage').currentSrc = url; if (event) event.preventDefault(); },
    galleryMove: (d) => { state.galleryMoves.push(d); },
    Date: class extends Date { static now() { return state.now; } }
  };
  vm.createContext(ctx);
  vm.runInContext(gestureSource(html, file), ctx);
  const fire = (type, props) => listeners[type].forEach((fn) => fn({ pointerType: 'touch', pointerId: 1, button: 0, cancelable: true, preventDefault() {}, stopPropagation() {}, ...props }));
  return {
    state,
    touch(target, dx, dy, { scrollDelta = 0 } = {}) {
      const el = target === 'detail' ? { closest: (s) => (s === '#detailImageWrap' ? {} : null) } : { closest: (s) => (s === '#galleryMain' ? {} : null) };
      fire('pointerdown', { target: el, clientX: 100, clientY: 100 });
      ctx.window.scrollY += scrollDelta; ctx.window.pageYOffset = ctx.window.scrollY;
      fire('pointerup', { clientX: 100 + dx, clientY: 100 + dy });
    }
  };
}

for (const file of ['index.html', 'sandbox/index.html']) {
  const html = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

  // 1) Roce sutil a la izquierda: siguiente foto y clic de apertura bloqueado.
  {
    const h = harness(html, file);
    h.touch('detail', -4, 0);
    assert.deepEqual(h.state.selected, ['https://img.test/b.jpg'], `${file}: 4 px a la izquierda cambian a la siguiente`);
  }
  // 2) Roce sutil a la derecha desde la segunda foto: vuelve a la principal (secuencia circular).
  {
    const h = harness(html, file);
    h.touch('detail', -3, 1);            // a -> b
    h.touch('detail', 5, -2);            // b -> a
    h.touch('detail', -3, 0);            // a -> b
    h.touch('detail', -3, 0);            // b -> c
    h.touch('detail', 3, 0);             // c -> b
    h.touch('detail', 4, 0);             // b -> a (vuelta a la principal)
    assert.deepEqual(h.state.selected, [
      'https://img.test/b.jpg', 'https://img.test/a.jpg', 'https://img.test/b.jpg', 'https://img.test/c.jpg', 'https://img.test/b.jpg', 'https://img.test/a.jpg'
    ], `${file}: secuencia circular y vuelta a la principal`);
  }
  // 3) Toque (< 3 px): no cambia la foto (el clic abre la galería).
  {
    const h = harness(html, file);
    h.touch('detail', 1, 2);
    h.touch('detail', -2, 0);
    assert.deepEqual(h.state.selected, [], `${file}: un toque no cambia la foto`);
  }
  // 4) Desplazamiento vertical (gesto diagonal o scroll real): no cambia la foto ni bloquea el scroll.
  {
    const h = harness(html, file);
    h.touch('detail', 4, -40);
    h.touch('detail', -4, 40, { scrollDelta: 12 });
    h.touch('detail', -5, 0, { scrollDelta: -3 });
    assert.deepEqual(h.state.selected, [], `${file}: el scroll vertical no cambia la foto`);
  }
  // 5) Modal de zoom: mismo roce sutil y misma tolerancia al scroll.
  {
    const h = harness(html, file);
    h.touch('zoom', -4, 0);
    h.touch('zoom', 6, 0);
    h.touch('zoom', -4, 50, { scrollDelta: 20 });
    h.touch('zoom', 0, 0);
    assert.deepEqual(h.state.galleryMoves, [1, -1], `${file}: zoom responde al roce sutil y no al scroll ni al toque`);
  }
}

// El bloqueo del clic tras un cambio por roce (openDetailGallery ignora el clic durante 300 ms).
for (const file of ['index.html', 'sandbox/index.html']) {
  const html = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const open = html.slice(html.indexOf(END), html.indexOf('function renderDetailVariants'));
  assert.match(open, /Date\.now\(\)<sirevyaBlockDetailImageClickUntil/, `${file}: el roce no debe abrir la galería completa`);
}

console.log('PASS detail gallery subtle swipe: 3 px cambian la foto en ambas direcciones, toque y scroll intactos, modal y secuencia circular');
