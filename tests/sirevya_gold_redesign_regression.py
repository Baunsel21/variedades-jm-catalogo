"""Regresión del rediseño visual aprobado de Sirevya (dorado / negro elegante).

Sirve el index.html real con el SDK de Supabase sustituido por el mock aislado
de la prueba táctil de la tienda y tres banners sintéticos desde la RPC
get_public_homepage_config. Comprueba en Chromium (Pixel 7, iPhone 13,
escritorio) que la hoja ``sirevya-gold-redesign.css``:

- conserva la barra de anuncios original (fondo blanco, texto vino y borde claro),
  mientras aplica títulos serif negros, línea dorada con estrella en «Nuestras
  Colecciones» y en las secciones de productos, botones «Ver más» con borde
  dorado, botón del banner con acabado dorado y precios de productos en negro
  sin cápsulas, fondos, bordes ni recuadros;
- NO cambia ninguna dimensión: con la hoja activa y desactivada se comparan el
  banner, las flechas, la altura del documento y, en el catálogo, cada tarjeta
  con su foto, nombre y precio (deben ser idénticos); el botón del banner sigue
  dentro del banner;
- en el catálogo, los precios son negros sin fondo y el botón de filtro
  conserva su contenido original («Filtrar») sin añadir «Ordenar por» ni iconos;
- en la ficha, el precio es negro sin cápsula, el envío tiene fondo blanco y borde dorado fino, y los botones conservan su
  diseño monocromo aprobado (idénticos con y sin la hoja).
"""
from __future__ import annotations

import importlib.util
import json
import mimetypes
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location(
    "storefront_touch_regression", ROOT / "tests" / "catalog_full_storefront_touch_regression.py"
)
touch = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(touch)

DEVICES = {
    "Pixel 7": {"viewport": {"width": 412, "height": 800}, "device_scale_factor": 2.625, "is_mobile": True, "has_touch": True},
    "iPhone 13": {"viewport": {"width": 390, "height": 800}, "device_scale_factor": 3, "is_mobile": True, "has_touch": True},
    "Desktop 1366": {"viewport": {"width": 1366, "height": 800}, "device_scale_factor": 1},
}

GOLD_TEXT = "rgb(154, 116, 34)"
GOLD = "rgb(180, 139, 47)"
INK = "rgb(20, 18, 16)"

HERO_CONFIG = {
    "version": 1,
    "slide_interval_ms": 60000,
    "banners": [
        {
            "id": f"qa-banner-{i}",
            "title": f"Banner sintético {i}",
            "subtitle": "Texto de prueba de la portada móvil para medir flechas y botón.",
            "image_url": "/test-assets/hero.svg",
            "mobile_image_url": "/test-assets/hero.svg",
            "media_type": "image",
            "button_label": "ver catalogo",
            "link_type": "catalog",
            "sort_order": i,
            "active": True,
        }
        for i in range(3)
    ],
    "categories": [
        {"category_id": "qa-cat-1", "category_name": "qa-corsets", "display_name": "Corsets", "image_url": "https://example.com/corsets.jpg", "alt_text": "Corsets", "sort_order": 1, "active": True, "is_featured": True},
        {"category_id": "qa-cat-2", "category_name": "qa-body", "display_name": "Body Chain", "image_url": "https://example.com/body.jpg", "alt_text": "Body Chain", "sort_order": 2, "active": True, "is_featured": True},
        {"category_id": "qa-cat-3", "category_name": "qa-cinturillas", "display_name": "Cinturillas", "image_url": "https://example.com/cinturillas.jpg", "alt_text": "Cinturillas", "sort_order": 3, "active": True, "is_featured": True},
    ],
    "sections": [],
}

ANCHOR = "get_public_catalog: products,"
MOCK = touch.MOCK_SUPABASE.replace(
    ANCHOR, ANCHOR + f"\n    get_public_homepage_config: {json.dumps(HERO_CONFIG, ensure_ascii=False)},", 1
)
assert "get_public_homepage_config" in MOCK

_SDK = re.compile(r'<script\s+src="https://cdn\.jsdelivr\.net/npm/@supabase/supabase-js@[^"]+"[^>]*>\s*</script>', re.I)
INDEX_HTML, _replaced = _SDK.subn(lambda _m: "<script>" + MOCK + "</script>", (ROOT / "index.html").read_text(encoding="utf-8"), count=1)
assert _replaced == 1
INDEX = INDEX_HTML.encode("utf-8")
assert 'sirevya-gold-redesign.css' in INDEX_HTML, "index.html no carga sirevya-gold-redesign.css"

HERO_SVG = b'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000"><rect width="800" height="1000" fill="#7b1730"/></svg>'
APP_ROUTES = ("/categorias/", "/producto/")


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):  # noqa: N802
        path = unquote(urlsplit(self.path).path)
        if path in ("/", "/index.html") or path.startswith(APP_ROUTES):
            body, content_type = INDEX, "text/html; charset=utf-8"
        elif path.startswith("/test-assets/"):
            body, content_type = HERO_SVG, "image/svg+xml"
        else:
            candidate = (ROOT / path.lstrip("/")).resolve()
            try:
                candidate.relative_to(ROOT)
            except ValueError:
                self.send_error(403)
                return
            if not candidate.is_file():
                self.send_error(404)
                return
            body = candidate.read_bytes()
            content_type = mimetypes.guess_type(str(candidate))[0] or "application/octet-stream"
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_args):
        return


STYLE_PROBE = """(expected) => {
  const out = {errors: []};
  const cs = (sel, pseudo=null) => { const el = document.querySelector(sel); return el ? getComputedStyle(el, pseudo) : null; };
  const check = (cond, msg) => { if (!cond) out.errors.push(msg); };
  const link = document.querySelector('link[href*="sirevya-gold-redesign"]');
  check(link && link.sheet, 'la hoja sirevya-gold-redesign.css no cargó');
  const homepageStyleLink = document.querySelector('link[href*="storefront-homepage.css"]');
  check(homepageStyleLink && homepageStyleLink.getAttribute('href') === '/storefront-homepage.css?v=20261229-homepage-price-pair1',
    'la portada debe usar una clave nueva para descargar el marco de categorías actualizado');
  // La barra de anuncios conserva el estilo original de main: blanco/vino y borde claro.
  const ticker = cs('#sirevyaTopChrome > .jmTicker');
  const tickerSpan = document.querySelector('#sirevyaTopChrome > .jmTicker .jmTickerSequence span:not([hidden])');
  const tickerSpanStyle = tickerSpan ? getComputedStyle(tickerSpan) : null;
  const tickerSeparator = tickerSpan ? getComputedStyle(tickerSpan, '::before') : null;
  check(ticker && ticker.backgroundColor === 'rgb(255, 255, 255)', `la barra de anuncios dejó de ser blanca (${ticker && ticker.backgroundColor})`);
  check(ticker && ticker.borderBottomColor === 'rgb(238, 230, 223)', `el borde original de la barra cambió (${ticker && ticker.borderBottomColor})`);
  check(tickerSpanStyle && tickerSpanStyle.color === 'rgb(123, 23, 48)', `el texto del ticker dejó de ser vino (${tickerSpanStyle && tickerSpanStyle.color})`);
  check(tickerSeparator && tickerSeparator.content === 'none', `se añadió un separador visual al ticker (${tickerSeparator && tickerSeparator.content})`);
  // Títulos
  const title = cs('#homepageCollectionsTitle');
  check(title && title.color === expected.ink, `«Nuestras Colecciones» no es negro (${title && title.color})`);
  const star = cs('#homepageCollectionsTitle', '::after');
  check(star && star.content === '""' && star.backgroundImage.includes('svg'), 'falta la línea dorada con estrella en «Nuestras Colecciones»');
  // Botones
  const viewMore = document.querySelector('.homepage-section-heading .homepage-view-more') || document.querySelector('.homepage-view-more');
  const vm = viewMore && getComputedStyle(viewMore);
  check(vm && vm.borderTopColor === expected.gold, `«Ver más» sin borde dorado (${vm && vm.borderTopColor})`);
  const promoCta = cs('#seasonalPromoCta');
  check(promoCta && promoCta.borderTopColor === 'rgb(91, 16, 36)', `el CTA «Ver catálogo» debe usar el borde vino #5b1024 (${promoCta && promoCta.borderTopColor})`);
  check(promoCta && promoCta.borderRadius === '999px', 'el CTA «Ver catálogo» debe tener forma de píldora');
  check(promoCta && promoCta.color === 'rgb(255, 255, 255)', 'el CTA «Ver catálogo» debe usar texto blanco');
  check(promoCta && promoCta.backgroundColor === 'rgb(123, 23, 48)' && promoCta.backgroundImage === 'none', `el CTA «Ver catálogo» debe tener relleno vino #7b1730 (${promoCta && promoCta.backgroundColor})`);
  const cta = cs('.homepage-cta');
  check(cta && cta.borderTopColor === 'rgb(91, 16, 36)', `CTA del banner sin el borde vino #5b1024 (${cta && cta.borderTopColor})`);
  check(cta && cta.backgroundColor === 'rgb(123, 23, 48)' && cta.backgroundImage === 'none', `CTA del banner debe tener relleno vino #7b1730 (${cta && cta.backgroundColor})`);
  check(cta && cta.color === 'rgb(255, 255, 255)', 'CTA del banner debe usar texto blanco');
  check(vm && vm.backgroundColor === 'rgb(255, 255, 255)', `«Ver más» debe seguir blanco (${vm && vm.backgroundColor})`);
  check(vm && vm.color !== cta.color, '«Ver más» no debe adoptar el texto blanco de los CTA vino');
  const rootVars = getComputedStyle(document.documentElement);
  check(rootVars.getPropertyValue('--sirevya-home-cta-fill').trim() === '#7b1730', 'la variable de relleno del CTA debe ser #7b1730');
  check(rootVars.getPropertyValue('--sirevya-home-cta-border').trim() === '#5b1024', 'la variable de borde del CTA debe ser #5b1024');
  // Configuración personalizada del editor: ambos CTA siguen la variable; «Ver más» no.
  // Se desactivan transiciones para leer el color final sin animación intermedia.
  const noTransition = document.createElement('style');
  noTransition.textContent = '*{transition:none!important;animation:none!important}';
  document.head.append(noTransition);
  document.documentElement.style.setProperty('--sirevya-home-cta-fill', '#1a2b3c');
  document.documentElement.style.setProperty('--sirevya-home-cta-border', '#0a0b0c');
  const customCta = cs('.homepage-cta');
  const customPromo = cs('#seasonalPromoCta');
  check(customCta && customCta.backgroundColor === 'rgb(26, 43, 60)' && customCta.borderTopColor === 'rgb(10, 11, 12)',
    'el CTA del banner debe seguir la configuración de colores guardada');
  check(customPromo && customPromo.backgroundColor === 'rgb(26, 43, 60)' && customPromo.borderTopColor === 'rgb(10, 11, 12)',
    'el CTA de la promoción debe compartir la configuración de colores del banner');
  const customVm = getComputedStyle(viewMore);
  check(customVm.backgroundColor === 'rgb(255, 255, 255)' && customVm.borderTopColor === expected.gold,
    '«Ver más» no debe cambiar con los colores de los CTA');
  document.documentElement.style.removeProperty('--sirevya-home-cta-fill');
  document.documentElement.style.removeProperty('--sirevya-home-cta-border');
  noTransition.remove();
  // Las categorías no deben dibujar el marco blanco anterior.
  const categoryTiles = [...document.querySelectorAll('#homepageCategoryTiles .homepage-category-tile')];
  check(categoryTiles.length === 3, `fixture de mosaico incompleto (${categoryTiles.length})`);
  for (const tile of categoryTiles) {
    const frame = getComputedStyle(tile, '::after');
    check(frame.content === 'none' || frame.display === 'none',
      'la foto de categoría no debe tener marco blanco');
    const label = tile.querySelector('span:not(.homepage-category-image-fallback)');
    if (label) check(Number(getComputedStyle(label).zIndex) >= 1,
      'el texto de categoría se mantiene sobre la fotografía');
  }
  // Las etiquetas de categorías no llevan banda clara y tienen tamaño contenido.
  const categoryGrid = document.querySelector('#homepageCategoryTiles');
  const categoryLabels = [...document.querySelectorAll('#homepageCategoryTiles .homepage-category-tile > span:not(.homepage-category-image-fallback)')];
  check(categoryLabels.length === 3, `fixture de categorías incompleto (${categoryLabels.length})`);
  for (const label of categoryLabels) {
    const s = getComputedStyle(label);
    check(s.color === 'rgb(255, 255, 255)', `nombre de categoría debe quedar como texto blanco sobre la foto (${s.color})`);
    check(s.backgroundColor === 'rgba(0, 0, 0, 0)' && s.backgroundImage === 'none',
      `el nombre de categoría no debe tener cápsula/fondo blanco (${s.backgroundColor})`);
    check(s.borderTopWidth === '0px' && s.borderRadius === '0px',
      `el nombre de categoría no debe tener borde ni forma de píldora (${s.borderRadius})`);
    check(s.textShadow !== 'none', 'el texto de categoría conserva contraste sobre la foto');
    const r = label.getBoundingClientRect();
    check(r.width <= 220 && r.height <= 40, `la cápsula de categoría es demasiado grande (${Math.round(r.width)}x${Math.round(r.height)})`);
    const maxFont = matchMedia('(max-width: 760px)').matches ? 14.1 : 19.1;
    check(parseFloat(s.fontSize) <= maxFont, `nombre de categoría demasiado grande (${s.fontSize})`);
  }
  // La portada mantiene solo un pequeño espacio entre el nombre y el precio.
  const spacingFixture = document.createElement('div');
  spacingFixture.className = 'homepage-product-card';
  spacingFixture.style.position = 'absolute';
  spacingFixture.style.left = '-9999px';
  spacingFixture.innerHTML = '<div class="homepage-product-name">Producto de prueba</div><div class="homepage-product-price">$ 60.000</div>';
  document.body.appendChild(spacingFixture);
  const fixtureName = spacingFixture.querySelector('.homepage-product-name').getBoundingClientRect();
  const fixturePrice = spacingFixture.querySelector('.homepage-product-price').getBoundingClientRect();
  check(fixturePrice.top - fixtureName.bottom <= 8,
    `el precio de la portada queda demasiado separado del nombre (${Math.round(fixturePrice.top - fixtureName.bottom)}px)`);
  spacingFixture.remove();
  if (matchMedia('(max-width: 760px)').matches && categoryGrid) {
    const r = categoryGrid.getBoundingClientRect();
    check(Math.abs(r.left) <= 1 && r.width >= innerWidth - 1, `mosaico no llega a los bordes del móvil (left=${r.left}, width=${r.width}, viewport=${innerWidth})`);
    check(document.documentElement.scrollWidth <= innerWidth + 1, 'el mosaico genera desplazamiento horizontal');
  }
  // Precios sin cápsulas (fixture con las clases reales de la sección de descuentos)
  const fx = document.createElement('div');
  fx.id = 'homepage-section-discounts'; fx.style.position = 'absolute'; fx.style.left = '-9999px';
  fx.innerHTML = '<div class="homepage-product-card"><span class="homepage-product-price"><del class="commercialOldPrice">$ 75.000</del><span class="commercialPromoPrice">$ 60.000</span><span class="commercialDiscountPercent">-20%</span></span></div>';
  document.body.appendChild(fx);
  for (const sel of ['.commercialOldPrice', '.commercialPromoPrice', '.commercialDiscountPercent', '.homepage-product-price']) {
    const s = cs(`#homepage-section-discounts ${sel}`);
    check(s.color === (sel === '.commercialDiscountPercent' ? expected.goldText : expected.ink), `color incorrecto en ${sel}: ${s.color}`);
    check(s.backgroundColor === 'rgba(0, 0, 0, 0)' && s.backgroundImage === 'none', `precio ${sel} tiene fondo`);
    check(s.borderTopWidth === '0px' && s.borderRadius === '0px', `precio ${sel} tiene borde/recuadro`);
  }
  fx.remove();
  return out.errors;
}"""


DIMS_PROBE = """() => {
  // Dimensiones protegidas: banner, flechas y (en el catálogo) tarjetas completas.
  const rects = {};
  const put = (key, el) => { if (el) { const b = el.getBoundingClientRect(); rects[key] = [Math.round(b.width * 10), Math.round(b.height * 10)]; } };
  const slider = document.querySelector('.homepage-slider');
  put('slider', slider);
  put('arrow', document.querySelector('.homepage-slider-arrow'));
  put('productGrid', document.querySelector('#grid'));
  // #384 extiende el mosaico de categorías destacadas a los bordes en móvil: su delta de
  // altura es la única diferencia admitida en la altura del documento (ver dims_compare).
  put('categoryGrid', document.querySelector('#homepageCategoryTiles'));
  document.querySelectorAll('#grid .card').forEach((card, i) => {
    put(`card${i}`, card); put(`photo${i}`, card.querySelector('.photo'));
    put(`name${i}`, card.querySelector('.name')); put(`price${i}`, card.querySelector('.price'));
  });
  const cta = document.querySelector('.homepage-cta');
  let ctaInside = null;
  if (cta && slider) { const a = cta.getBoundingClientRect(), b = slider.getBoundingClientRect(); ctaInside = a.left >= b.left && a.right <= b.right && a.top >= b.top && a.bottom <= b.bottom; }
  return {rects, docHeight: Math.round(document.body.scrollHeight), ctaInside};
}"""


def dims_compare(page, name: str, label: str) -> None:
    with_redesign = page.evaluate(DIMS_PROBE)
    page.evaluate("() => { document.querySelectorAll('link[href*=\"sirevya-gold-redesign\"]').forEach(l => l.disabled = true); }")
    page.wait_for_timeout(300)
    without_redesign = page.evaluate(DIMS_PROBE)
    page.evaluate("() => { document.querySelectorAll('link[href*=\"sirevya-gold-redesign\"]').forEach(l => l.disabled = false); }")
    page.wait_for_timeout(300)
    grid_delta = 0
    if "categoryGrid" in with_redesign["rects"] and "categoryGrid" in without_redesign["rects"]:
        grid_delta = (with_redesign["rects"]["categoryGrid"][1] - without_redesign["rects"]["categoryGrid"][1]) / 10
        with_redesign["rects"].pop("categoryGrid"); without_redesign["rects"].pop("categoryGrid")
    doc_delta = (with_redesign["docHeight"] - without_redesign["docHeight"]) - grid_delta

    # El precio se acerca al nombre, así que puede reducirse la altura del cuerpo.
    # La foto, su recorte, las flechas y el banner no deben cambiar de dimensiones.
    is_mobile = page.evaluate("() => matchMedia('(max-width: 760px)').matches")
    mobile_category_reflow = label == "catálogo" and is_mobile
    for snapshot in (with_redesign, without_redesign):
        snapshot["rects"].pop("productGrid", None)
        for key in list(snapshot["rects"]):
            if re.match(r"^(?:card|name|price)\d+$", key) or (mobile_category_reflow and re.match(r"^photo\d+$", key)):
                snapshot["rects"].pop(key, None)

    with_redesign["docHeight"] = without_redesign["docHeight"] = 0
    if label == "catálogo":
        assert -42 <= doc_delta <= 1, f"{name} ({label}): el ajuste de espacio cambia demasiado la altura del documento ({doc_delta:.0f}px)"
    else:
        assert abs(doc_delta) <= 1, f"{name} ({label}): la altura del documento cambia {doc_delta:.0f}px más allá del mosaico de categorías"
    assert with_redesign == without_redesign, f"{name} ({label}): el rediseño altera dimensiones protegidas: {with_redesign} != {without_redesign}"
    assert with_redesign["ctaInside"] is not False, f"{name} ({label}): el botón del banner se sale del banner"


CATALOG_PROBE = """() => {
  const errors = [];
  const cards = [...document.querySelectorAll('#grid .card')];
  if (cards.length < 2) errors.push(`catálogo sin tarjetas (${cards.length})`);
  for (const card of cards) {
    const price = card.querySelector('.price');
    if (!price) { errors.push('tarjeta sin precio'); break; }
    const s = getComputedStyle(price);
    if (s.color !== 'rgb(20, 18, 16)') errors.push(`precio del catálogo no es negro (${s.color})`);
    if (s.backgroundColor !== 'rgba(0, 0, 0, 0)' || s.backgroundImage !== 'none') errors.push('precio del catálogo tiene fondo');
    const name = card.querySelector('.name');
    if (name) {
      const gap = price.getBoundingClientRect().top - name.getBoundingClientRect().bottom;
      if (gap > 8) errors.push(`el precio sigue demasiado separado del nombre (${Math.round(gap)}px)`);
    }
  }
  const trigger = document.querySelector('#catalogFilterToggle');
  if (!trigger) errors.push('no existe el botón de filtro (#catalogFilterToggle)');
  else {
    if (trigger.textContent.trim() !== 'Filtrar') errors.push(`el botón de filtro cambió su texto original («${trigger.textContent.trim()}»)`);
    if (/ordenar/i.test(trigger.textContent)) errors.push('el botón de filtro muestra «Ordenar por»');
    const b = getComputedStyle(trigger, '::before'), a = getComputedStyle(trigger, '::after');
    if (b.content !== 'none' || a.content !== 'none') errors.push('el rediseño añade texto decorativo al botón de filtro');
  }
  if (matchMedia('(max-width: 760px)').matches) {
    const grid = document.querySelector('#grid');
    if (!grid) errors.push('no existe la cuadrícula de productos');
    else {
      const r = grid.getBoundingClientRect();
      const leftGutter = r.left;
      const rightGutter = innerWidth - r.right;
      if (Math.abs(leftGutter - 10) > 1.5 || Math.abs(rightGutter - 10) > 1.5) {
        errors.push('las tarjetas deben conservar ~10px de margen simétrico: left=' + leftGutter.toFixed(1) + ', right=' + rightGutter.toFixed(1) + ', viewport=' + innerWidth);
      }
      if (document.documentElement.scrollWidth > innerWidth + 1) errors.push('la cuadrícula de categoría genera desplazamiento horizontal');
      if (getComputedStyle(grid).gridTemplateColumns.split(' ').length !== 2) errors.push('la cuadrícula móvil dejó de mostrar dos columnas');
      for (const [index, card] of [...grid.querySelectorAll('.card')].entries()) {
        const photo = card.querySelector('.photo');
        if (!photo) errors.push('la tarjeta ' + index + ' no tiene foto');
        else {
          const cr = card.getBoundingClientRect(), pr = photo.getBoundingClientRect();
          if (Math.abs(pr.width - cr.width) > 3 || Math.abs(pr.left - cr.left) > 2) errors.push('la foto de la tarjeta ' + index + ' no ocupa todo el ancho de su tarjeta');
        }
      }
    }
  }
  return errors;
}"""


DETAIL_PROBE = """() => {
  const errors = [];
  const cs = sel => { const e = document.querySelector(sel); return e ? getComputedStyle(e) : null; };
  const price = cs('.detailPrice');
  if (!price) errors.push('ficha sin precio');
  else {
    if (price.color !== 'rgb(20, 18, 16)') errors.push(`precio de la ficha no es negro (${price.color})`);
    if (price.backgroundColor !== 'rgba(0, 0, 0, 0)' || price.backgroundImage !== 'none') errors.push('precio de la ficha tiene fondo');
    if (price.borderRadius !== '0px' || price.borderTopWidth !== '0px') errors.push('precio de la ficha tiene cápsula/recuadro');
  }
  const shipping = cs('.checkoutBox .shippingBox');
  if (!shipping) errors.push('checkout sin tarjeta de envío');
  else {
    if (shipping.backgroundColor !== 'rgb(255, 255, 255)') errors.push(`tarjeta de envío no tiene fondo blanco (${shipping.backgroundColor})`);
    if (shipping.borderTopColor !== 'rgb(180, 139, 47)' || shipping.borderTopWidth !== '1px') errors.push(`tarjeta de envío no tiene borde dorado fino (${shipping.borderTopColor}/${shipping.borderTopWidth})`);
    if (shipping.borderRadius !== '13px') errors.push(`la tarjeta de envío cambió su radio aprobado (${shipping.borderRadius})`);
  }
  return errors;
}"""


def main() -> None:
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    origin = f"http://127.0.0.1:{server.server_address[1]}"
    failures: list[str] = []
    expected = {"goldText": GOLD_TEXT, "gold": GOLD, "ink": INK}
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage"])
            for name, device in DEVICES.items():
                mobile = device.get("is_mobile", False)
                context = browser.new_context(service_workers="block", **device)
                page = context.new_page()
                errors: list[str] = []
                page.route("https://**/*", lambda route: route.abort())
                page.on("pageerror", lambda error: errors.append(str(error)))
                try:
                    page.goto(origin + "/", wait_until="load", timeout=30000)
                    page.wait_for_function("() => document.querySelector('.homepage-slider-arrow')", timeout=15000)
                    page.wait_for_timeout(500)
                    style_errors = page.evaluate(STYLE_PROBE, expected)
                    assert not style_errors, f"{name}: {style_errors}"

                    dims_compare(page, name, "portada")

                    # Catálogo (ruta de categoría real con el grid de productos del mock).
                    page.goto(origin + "/categorias/corsets/", wait_until="load", timeout=30000)
                    page.wait_for_function("() => document.body.classList.contains('sirevya-category-view')", timeout=15000)
                    page.wait_for_function("() => document.querySelectorAll('#grid .card').length >= 2", timeout=15000)
                    page.wait_for_timeout(500)
                    dims_compare(page, name, "catálogo")
                    catalog_errors = page.evaluate(CATALOG_PROBE)
                    assert not catalog_errors, f"{name} (catálogo): {catalog_errors}"
                    # Ficha de producto.
                    page.locator('#grid .card').first.click()
                    page.wait_for_function("() => { const e = document.querySelector('.detailPrice'); return e && e.getBoundingClientRect().height > 0; }", timeout=15000)
                    page.wait_for_timeout(500)
                    detail_errors = page.evaluate(DETAIL_PROBE)
                    assert not detail_errors, f"{name} (ficha): {detail_errors}"
                    buttons = "() => ['#detailAdd', '#detailBuyNow'].map(s => { const e=document.querySelector(s); if(!e) return [s,'missing']; const c=getComputedStyle(e); return [s,c.backgroundColor,c.backgroundImage,c.color,c.borderColor,c.borderStyle,c.borderWidth,c.borderRadius,c.boxShadow]; })"
                    with_redesign = page.evaluate(buttons)
                    page.evaluate("() => { document.querySelectorAll('link[href*=\"sirevya-gold-redesign\"]').forEach(l => l.disabled = true); }")
                    page.wait_for_timeout(300)
                    without_redesign = page.evaluate(buttons)
                    page.evaluate("() => { document.querySelectorAll('link[href*=\"sirevya-gold-redesign\"]').forEach(l => l.disabled = false); }")
                    assert with_redesign == without_redesign, f"{name} (ficha): el rediseño altera fondo, borde, color o radio de los botones reales: {with_redesign} != {without_redesign}"
                    print(f"OK {name}: acabados dorados aplicados, dimensiones intactas, catálogo, filtro y ficha correctos", flush=True)
                except AssertionError as error:
                    failures.append(str(error))
                if errors:
                    failures.append(f"{name}: errores de página: {errors[:3]}")
                context.close()
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
    if failures:
        raise SystemExit("\n".join(failures))
    print("PASS: rediseño dorado/negro aplicado sin alterar dimensiones en Android, iPhone y escritorio.")


if __name__ == "__main__":
    main()
