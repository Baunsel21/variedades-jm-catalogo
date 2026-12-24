import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../index.html', import.meta.url), 'utf8');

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

assert.ok(!source.includes('onpointerenter="photoHover(event)"') &&
  !source.includes('onpointerleave="photoHoverLeave(event)"'),
  'Las tarjetas no deben cambiar la imagen al entrar el puntero.');
assert.ok(!source.includes('restoreSelectedCatalogCardImage();'),
  'El render del catálogo no debe reactivar una imagen alternativa por selección previa.');
assert.ok(source.includes('onpointerdown="photoTouchStart(event)" onpointermove="photoTouchMove(event)" onpointerup="photoTouchEnd(event)" onpointercancel="photoTouchEnd(event)"'),
  'Los gestos táctiles permanecen ligados a la tarjeta.');
assert.ok(source.includes("onclick=\"openProductDetail('${esc(p.id)}',event)\""),
  'El toque normal de una tarjeta debe abrir directamente su ficha.');

let catalogPhotos = [];
const context = {
  document: { querySelectorAll(selector) { assert.equal(selector, '#grid .photo[data-photo]'); return catalogPhotos; } },
  productos: [
    { id: 'A', image_paths: ['main-A.webp', 'second-A.webp', 'third-A.webp'] },
    { id: 'B', image_paths: ['main-B.webp', 'second-B.webp', 'third-B.webp'] },
  ],
  productImages(product) { return product.image_paths; },
  setPhotoImage(photo, src) { photo.querySelector('img').src = src; },
  clearTimeout() {},
  Date,
};
vm.runInNewContext([
  'let selectedCatalogCardImageProductId="";',
  extractFunction('findCatalogCardPhoto'),
  extractFunction('restoreCardMainPhoto'),
  extractFunction('resetActiveCatalogCardPhotoForCard'),
  extractFunction('selectCatalogCardAlternative'),
  extractFunction('advancePhotoFromElement'),
  extractFunction('clearPhotoTouchTimer'),
  extractFunction('photoTouchStart'),
  extractFunction('photoTouchMove'),
  extractFunction('photoTouchEnd'),
  extractFunction('photoClickGuard'),
].join('\n'), context);

function makeCard(id) {
  const card = { dataset: { productId: id }, closest(selector) { assert.equal(selector, '.card'); return this; } };
  const image = { src: `main-${id}.webp` };
  const photo = {
    dataset: { photo: `photo-${id}`, index: '0' },
    closest(selector) {
      assert.equal(selector, '.card');
      return card;
    },
    querySelector(selector) {
      assert.equal(selector, 'img');
      return image;
    },
  };
  return { card, photo, image };
}

function clickGuard(photo) {
  let prevented = 0;
  let stopped = 0;
  context.photoClickGuard({
    currentTarget: photo,
    preventDefault() { prevented += 1; },
    stopPropagation() { stopped += 1; },
  });
  return { prevented, stopped };
}

const cardA = makeCard('A');
const cardB = makeCard('B');
catalogPhotos = [cardA.photo, cardB.photo];

// Un toque normal en A abre la ficha; no cambia la foto.
context.photoTouchStart({ currentTarget: cardA.photo, pointerId: 11, clientX: 10, clientY: 12, pointerType: 'touch' });
context.photoTouchEnd({ currentTarget: cardA.photo, pointerId: 11, clientX: 10, clientY: 12, pointerType: 'touch' });
assert.equal(cardA.image.src, 'main-A.webp');
assert.deepEqual(clickGuard(cardA.photo), { prevented: 0, stopped: 0 },
  'Un toque normal permite que el click llegue inmediatamente a la tarjeta.');

// Un toque con un pequeño desplazamiento involuntario sigue siendo un toque.
context.photoTouchStart({ currentTarget: cardA.photo, pointerId: 15, clientX: 10, clientY: 12, pointerType: 'touch' });
context.photoTouchMove({ currentTarget: cardA.photo, pointerId: 15, clientX: 19, clientY: 13 });
context.photoTouchEnd({ currentTarget: cardA.photo, pointerId: 15, clientX: 19, clientY: 13, pointerType: 'touch' });
assert.equal(cardA.image.src, 'main-A.webp', 'Un movimiento leve durante el toque no cambia la foto.');
assert.deepEqual(clickGuard(cardA.photo), { prevented: 0, stopped: 0 },
  'Un toque con movimiento leve todavía debe abrir al primer intento.');

// La única acción que cambia la foto es deslizar horizontalmente.
context.photoTouchStart({ currentTarget: cardA.photo, pointerId: 12, clientX: 30, clientY: 12, pointerType: 'touch' });
context.photoTouchMove({ currentTarget: cardA.photo, pointerId: 12, clientX: 12, clientY: 12 });
context.photoTouchEnd({ currentTarget: cardA.photo, pointerId: 12, clientX: 12, clientY: 12, pointerType: 'touch' });
assert.equal(cardA.image.src, 'second-A.webp', 'El swipe horizontal cambia a la segunda imagen.');
assert.deepEqual(clickGuard(cardA.photo), { prevented: 1, stopped: 1 },
  'El swipe no debe abrir accidentalmente el producto.');

// Los siguientes deslizamientos no recorren la tercera, cuarta ni más fotos.
context.photoTouchStart({ currentTarget: cardA.photo, pointerId: 21, clientX: 30, clientY: 12, pointerType: 'touch' });
context.photoTouchMove({ currentTarget: cardA.photo, pointerId: 21, clientX: 12, clientY: 12 });
context.photoTouchEnd({ currentTarget: cardA.photo, pointerId: 21, clientX: 12, clientY: 12, pointerType: 'touch' });
assert.equal(cardA.image.src, 'second-A.webp', 'Los swipes repetidos conservan siempre la segunda foto.');
assert.equal(cardA.photo.dataset.index, '1', 'La tarjeta nunca avanza a la tercera foto.');

// Al tocar otra publicación, la anterior vuelve a su primera foto antes de abrir la nueva.
context.resetActiveCatalogCardPhotoForCard({ currentTarget: cardB.card });
assert.equal(cardA.image.src, 'main-A.webp', 'Al tocar B, A vuelve inmediatamente a la primera foto.');
assert.equal(cardA.photo.dataset.index, '0');
assert.equal(cardB.image.src, 'main-B.webp', 'B permanece en su primera foto.');
context.photoTouchStart({ currentTarget: cardB.photo, pointerId: 13, clientX: 10, clientY: 12, pointerType: 'touch' });
context.photoTouchEnd({ currentTarget: cardB.photo, pointerId: 13, clientX: 10, clientY: 12, pointerType: 'touch' });
assert.deepEqual(clickGuard(cardB.photo), { prevented: 0, stopped: 0 },
  'B abre de inmediato al primer toque.');

// Solo puede existir una tarjeta en segunda foto: deslizar B devuelve A a primera.
context.photoTouchStart({ currentTarget: cardB.photo, pointerId: 16, clientX: 30, clientY: 12, pointerType: 'touch' });
context.photoTouchMove({ currentTarget: cardB.photo, pointerId: 16, clientX: 12, clientY: 12 });
context.photoTouchEnd({ currentTarget: cardB.photo, pointerId: 16, clientX: 12, clientY: 12, pointerType: 'touch' });
assert.equal(cardB.image.src, 'second-B.webp', 'El swipe de B muestra su segunda foto.');
assert.equal(cardA.image.src, 'main-A.webp', 'A permanece en primera foto; nunca quedan dos segundas fotos.');

// Tocar de nuevo A resetea B y permite abrir A directamente.
context.resetActiveCatalogCardPhotoForCard({ currentTarget: cardA.card });
assert.equal(cardB.image.src, 'main-B.webp', 'Al tocar A, B vuelve a primera foto.');
context.photoTouchStart({ currentTarget: cardA.photo, pointerId: 14, clientX: 10, clientY: 12, pointerType: 'touch' });
context.photoTouchEnd({ currentTarget: cardA.photo, pointerId: 14, clientX: 10, clientY: 12, pointerType: 'touch' });
assert.deepEqual(clickGuard(cardA.photo), { prevented: 0, stopped: 0 },
  'A abre con un solo toque aunque antes estuviera en segunda foto.');
// También debe abrirse A de inmediato mientras A está en su segunda imagen.
context.photoTouchStart({ currentTarget: cardA.photo, pointerId: 17, clientX: 30, clientY: 12, pointerType: 'touch' });
context.photoTouchMove({ currentTarget: cardA.photo, pointerId: 17, clientX: 12, clientY: 12 });
context.photoTouchEnd({ currentTarget: cardA.photo, pointerId: 17, clientX: 12, clientY: 12, pointerType: 'touch' });
assert.equal(cardA.image.src, 'second-A.webp', 'A está en segunda foto antes del toque.');
context.photoTouchStart({ currentTarget: cardA.photo, pointerId: 18, clientX: 10, clientY: 12, pointerType: 'touch' });
context.photoTouchEnd({ currentTarget: cardA.photo, pointerId: 18, clientX: 10, clientY: 12, pointerType: 'touch' });
assert.equal(cardA.image.src, 'second-A.webp', 'Un toque sobre la segunda foto no la modifica.');
assert.deepEqual(clickGuard(cardA.photo), { prevented: 0, stopped: 0 },
  'La ficha abre al primer toque incluso cuando la tarjeta muestra su segunda imagen.');

assert.deepEqual(context.productImages(context.productos[0]), ['main-A.webp', 'second-A.webp', 'third-A.webp'],
  'La interacción no guarda ni reordena las imágenes.');

async function exerciseSetPhotoImage(reducedMotion) {
  const animations = [];
  let cancelledAnimations = 0;
  let clearedFallbacks = 0;
  const image = {
    src: 'main-A.webp', isConnected: true,
    get currentSrc() { return this.src; },
    getAttribute(name) { assert.equal(name, 'src'); return this.src; },
    removeAttribute(name) { assert.equal(name, 'data-src'); },
    animate(frames, options) {
      const animation = { frames, options, onfinish: null, cancel() { cancelledAnimations += 1; } };
      animations.push(animation);
      return animation;
    },
  };
  class FakeImage {
    constructor() { this.complete = true; this.naturalWidth = 100; this.decoding = ''; }
    set src(value) { this._src = value; }
    get src() { return this._src; }
    decode() { return Promise.resolve(); }
  }
  const photo = { querySelector(selector) { assert.equal(selector, 'img'); return image; } };
  const imageContext = vm.createContext({
    window: { matchMedia(query) { assert.equal(query, '(prefers-reduced-motion: reduce)'); return { matches: reducedMotion }; } },
    Image: FakeImage,
    clearCardImageFallback(node) { assert.equal(node, image); clearedFallbacks += 1; },
  });
  vm.runInContext(extractFunction('setPhotoImage'), imageContext);
  imageContext.setPhotoImage(photo, 'second-A.webp');
  await Promise.resolve();
  imageContext.setPhotoImage(photo, 'main-A.webp');
  await Promise.resolve();
  return { image, animations, cancelledAnimations, clearedFallbacks };
}

const animatedImage = await exerciseSetPhotoImage(false);
assert.equal(animatedImage.image.src, 'main-A.webp');
assert.equal(animatedImage.animations.length, 2);
assert.equal(animatedImage.cancelledAnimations, 1, 'Cambios consecutivos cancelan la animación anterior.');
assert.equal(animatedImage.animations[1].options.duration, 720, 'La entrada es breve, suave y elegante.');
assert.equal(animatedImage.animations[1].options.easing, 'cubic-bezier(.22,.61,.36,1)');
assert.equal(animatedImage.animations[1].options.fill, 'none');
assert.deepEqual(JSON.parse(JSON.stringify(animatedImage.animations[1].frames)), [
  { filter: 'blur(2px)', transform: 'scale(1.025)' },
  { filter: 'blur(0px)', transform: 'scale(1)' },
], 'La nueva imagen gana nitidez y se asienta con un zoom mínimo, sin fundido entre fotografías.');

const reducedMotionImage = await exerciseSetPhotoImage(true);
assert.equal(reducedMotionImage.animations.length, 0, 'La preferencia de movimiento reducido omite la animación.');
assert.equal(reducedMotionImage.image.src, 'main-A.webp', 'Movimiento reducido no impide el cambio de foto.');

let resolveColdImage;
let coldImageApplied = false;
const coldCardImage = {
  src: 'main-cold.webp', isConnected: true,
  currentSrc: 'main-cold.webp',
  getAttribute() { return 'main-cold.webp'; },
  removeAttribute() {},
  animate() { coldImageApplied = true; return { cancel() {}, onfinish: null }; },
};
class ColdImage {
  constructor() { this.complete = false; this.naturalWidth = 0; }
  set src(value) { this._src = value; }
  decode() { return new Promise(resolve => { resolveColdImage = () => { this.complete = true; this.naturalWidth = 100; resolve(); }; }); }
}
const coldContext = vm.createContext({
  window: { matchMedia() { return { matches: false }; } },
  Image: ColdImage,
  clearCardImageFallback() {},
});
vm.runInContext(extractFunction('setPhotoImage'), coldContext);
coldContext.setPhotoImage({ querySelector() { return coldCardImage; } }, 'secondary-cold.webp');
await Promise.resolve();
assert.equal(coldCardImage.src, 'main-cold.webp', 'La foto anterior permanece mientras la secundaria se descarga.');
assert.equal(coldImageApplied, false, 'La animación no debe consumirse antes de cargar la foto secundaria.');
resolveColdImage();
await Promise.resolve();
await Promise.resolve();
assert.equal(coldCardImage.src, 'secondary-cold.webp');
assert.equal(coldImageApplied, true, 'La transición inicia solo después de decodificar la nueva imagen.');
console.log('catalog_card_image_preview_regression: PASS');
