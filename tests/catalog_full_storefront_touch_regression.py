#!/usr/bin/env python3
"""Chromium integration test against the real Sirevya index.html and storefront assets.

All Supabase calls are replaced with deterministic synthetic RPC responses.
No production endpoint, checkout, Wompi, Telegram, inventory mutation or customer
data is contacted by this test.
"""
from __future__ import annotations

import mimetypes
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
PRODUCT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
PRODUCT_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"

MOCK_SUPABASE = r"""
(function () {
  const products = [
    {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      code: "QA-GALLERY-A",
      name: "Producto de prueba galería A",
      category: "Corsets",
      sale_price: 50000,
      quantity: 8,
      image_url: "product-images/qa-a-main.svg",
      colors: ["Negro", "Blanco"],
      sizes: ["S", "M"],
      variants: [
        { color: "Negro", size: "S", stock: 4 },
        { color: "Blanco", size: "M", stock: 4 }
      ],
      is_active: true
    },
    {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      code: "QA-GALLERY-B",
      name: "Producto de prueba galería B",
      category: "Corsets",
      sale_price: 52000,
      quantity: 6,
      image_url: "product-images/qa-b-main.svg",
      colors: ["Negro"],
      sizes: ["M"],
      variants: [{ color: "Negro", size: "M", stock: 6 }],
      is_active: true
    }
  ];

  const rows = {
    get_public_catalog: products,
    get_public_catalog_multifotos: [
      { id: products[0].id, image_paths: ["product-images/qa-a-second.svg"] },
      { id: products[1].id, image_paths: ["product-images/qa-b-second.svg"] }
    ],
    get_public_category_order: [
      { category_name: "Corsets", sort_order: 1 },
      { category_name: "Bodys", sort_order: 2 }
    ],
    get_public_product_details: [],
    get_public_product_descriptions: [],
    get_public_storefront_product_combos_v2: [],
    get_public_storefront_product_combos: [],
    get_public_storefront_coupon_settings: [],
    get_public_storefront_promotion: [],
    get_public_storefront_floating_promotions: [],
    get_public_storefront_shipping_settings: [{
      success: true,
      national_shipping_cost: 15000,
      free_shipping_threshold: null,
      destination_rules: []
    }],
    get_online_payment_status: { enabled: false, success: true },
    get_cod_payment_settings: { enabled: true, allowed_cities: ["cali"], success: true }
  };

  function resultFor(name) {
    const data = Object.prototype.hasOwnProperty.call(rows, name) ? rows[name] : [];
    const result = {
      data,
      error: null,
      count: Array.isArray(data) ? data.length : 1,
      range() { return this; },
      then(resolve, reject) {
        return Promise.resolve({ data: this.data, error: this.error, count: this.count }).then(resolve, reject);
      }
    };
    return result;
  }

  function channel() {
    const value = {
      on() { return value; },
      subscribe(callback) {
        if (typeof callback === "function") callback("SUBSCRIBED");
        return value;
      },
      unsubscribe() { return Promise.resolve("ok"); }
    };
    return value;
  }

  window.__SIREVYA_MOCK_SUPABASE__ = true;
  window.__SIREVYA_RPC_CALLS = [];
  window.supabase = {
    createClient() {
      return {
        rpc(name) {
          window.__SIREVYA_RPC_CALLS.push(String(name));
          return resultFor(String(name));
        },
        channel,
        removeChannel() { return Promise.resolve("ok"); },
        auth: {
          getSession: async () => ({ data: { session: null }, error: null }),
          getUser: async () => ({ data: { user: null }, error: null }),
          onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; }
        },
        storage: {
          from() {
            return {
              getPublicUrl(path) { return { data: { publicUrl: String(path || "") } }; }
            };
          }
        },
        from() {
          const builder = {
            select() { return builder; },
            eq() { return builder; },
            order() { return builder; },
            limit() { return builder; },
            maybeSingle() { return Promise.resolve({ data: null, error: null }); },
            then(resolve, reject) { return Promise.resolve({ data: [], error: null }).then(resolve, reject); }
          };
          return builder;
        }
      };
    }
  };
})();
"""

SVG = b"""<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360" viewBox="0 0 480 360">
<rect width="480" height="360" fill="#7b1730"/><circle cx="240" cy="155" r="110" fill="#f3d7c8"/>
<text x="240" y="310" fill="white" font-size="28" text-anchor="middle">SIREVYA QA</text></svg>"""


def make_index() -> bytes:
    source = (ROOT / "index.html").read_text(encoding="utf-8")
    pattern = re.compile(
        r'<script\s+src="https://cdn\.jsdelivr\.net/npm/@supabase/supabase-js@[^"]+"[^>]*>\s*</script>',
        re.I,
    )
    replaced, count = pattern.subn("<script>" + MOCK_SUPABASE + "</script>", source, count=1)
    if count != 1:
        raise AssertionError("No se pudo sustituir el SDK remoto de Supabase por el mock aislado.")
    return replaced.encode("utf-8")


INDEX = make_index()


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        path = unquote(urlsplit(self.path).path)
        if path in ("/", "/index.html") or re.fullmatch(r"/categorias/[a-z0-9-]+/?", path):
            # Serve the real index.html through the same canonical category URL
            # the storefront router uses; the root homepage intentionally hides
            # the catalog grid because it renders the editorial landing view.
            body = INDEX
            content_type = "text/html; charset=utf-8"
            status = 200
        elif path.startswith("/test-assets/"):
            body = SVG
            content_type = "image/svg+xml"
            status = 200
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
            status = 200
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_args):
        return


def wait_stable_scroll(page, expected=None, timeout_ms=5000):
    page.wait_for_function(
        """({expected, frames}) => {
          const state = window.__qaScrollState || (window.__qaScrollState = {last: window.scrollY, stable: 0});
          const current = window.scrollY;
          if (current === state.last && (expected === null || current === expected)) state.stable += 1;
          else state.stable = 0;
          state.last = current;
          return state.stable >= frames;
        }""",
        arg={"expected": expected, "frames": 12},
        timeout=timeout_ms,
    )
    page.evaluate("window.__qaScrollState = null")


def touch(cdp, event_type, x, y):
    points = [] if event_type == "touchEnd" else [
        {"x": float(x), "y": float(y), "id": 1, "radiusX": 1, "radiusY": 1, "force": 1}
    ]
    cdp.send("Input.dispatchTouchEvent", {"type": event_type, "touchPoints": points})


def tap(cdp, x, y):
    touch(cdp, "touchStart", x, y)
    time.sleep(0.06)
    touch(cdp, "touchEnd", x, y)
    time.sleep(0.15)


def swipe(cdp, x, y, dx, dy=0):
    touch(cdp, "touchStart", x, y)
    time.sleep(0.03)
    touch(cdp, "touchMove", x + dx, y + dy)
    time.sleep(0.04)
    touch(cdp, "touchEnd", x + dx, y + dy)
    time.sleep(0.18)


def main():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    origin = f"http://127.0.0.1:{server.server_address[1]}"
    errors = []
    network_failures = []
    http_errors = []
    served_images = []

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage"])
            context = browser.new_context(
                viewport={"width": 390, "height": 844},
                device_scale_factor=2,
                is_mobile=True,
                has_touch=True,
                service_workers="block",
            )
            page = context.new_page()
            page.on("pageerror", lambda error: errors.append(f"pageerror: {error}"))
            page.on(
                "console",
                lambda message: errors.append(f"console.error: {message.text}")
                if message.type == "error" and message.location.get("url", "").startswith(origin)
                else None,
            )

            def image_route(route):
                served_images.append(route.request.url)
                route.fulfill(status=200, content_type="image/svg+xml", body=SVG)

            page.on(
                "requestfailed",
                lambda request: network_failures.append({
                    "url": request.url,
                    "failure": request.failure,
                }),
            )
            page.on(
                "response",
                lambda response: http_errors.append({
                    "url": response.url,
                    "status": response.status,
                }) if response.status >= 400 else None,
            )
            page.route("https://**/*", lambda route: route.abort())
            page.route("https://sirevya-images.variedadesjm99.workers.dev/**", image_route)

            page.goto(origin + "/categorias/corsets/", wait_until="domcontentloaded", timeout=30000)
            page.wait_for_function("window.__SIREVYA_MOCK_SUPABASE__ === true", timeout=10000)
            page.wait_for_function(
                "() => document.body.classList.contains('sirevya-category-view')",
                timeout=15000,
            )
            try:
                page.wait_for_function(
                    """() => {
                      const grid = document.getElementById('grid');
                      const rect = grid?.getBoundingClientRect();
                      return document.querySelectorAll('#grid .card[data-product-id]').length >= 2
                        && !!rect && rect.width > 0 && rect.height > 0;
                    }""",
                    timeout=20000,
                )
            except Exception:
                diagnostic = page.evaluate("""() => ({
                  mock: window.__SIREVYA_MOCK_SUPABASE__ === true,
                  products: Array.isArray(productos) ? productos.map(p => ({
                    id: p.id, sale_price: p.sale_price, quantity: p.quantity,
                    variants: p.variants, stock_total: typeof productStockTotal === 'function' ? productStockTotal(p) : null,
                    publicly_purchasable: typeof productIsPubliclyPurchasable === 'function' ? productIsPubliclyPurchasable(p) : null
                  })) : null,
                  grid: document.getElementById('grid')?.innerHTML?.slice(0,1500) || '',
                  count: document.getElementById('count')?.textContent || ''
                })""")
                raise AssertionError(f"No se renderizaron las tarjetas sintéticas; diagnóstico={diagnostic!r}")
            page.wait_for_function(
                """() => {
                  const a = document.querySelector('#grid .card[data-product-id="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"] .photo');
                  const b = document.querySelector('#grid .card[data-product-id="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"] .photo');
                  return a && b && a.querySelector('img') && b.querySelector('img');
                }""",
                timeout=15000,
            )
            # load() renders the base catalog first and enriches multifotos asynchronously.
            try:
                page.wait_for_function(
                    """() => Array.isArray(productos)
                      && productos.length >= 2
                      && productos.every(product => Array.isArray(product.image_paths)
                        && product.image_paths.length >= 1)""",
                    timeout=15000,
                )
            except Exception:
                diagnostic = page.evaluate("""() => ({
                  initialLoading: typeof publicProductDetailsInitialLoading === 'boolean' ? publicProductDetailsInitialLoading : null,
                  catalogInitialLoadComplete: typeof catalogInitialLoadComplete === 'boolean' ? catalogInitialLoadComplete : null,
                  products: Array.isArray(productos) ? productos.map(product => ({
                    id: product.id, image_url: product.image_url, image_paths: product.image_paths,
                    photos: typeof productImages === 'function' ? productImages(product) : null
                  })) : null,
                  rpcCalls: window.__SIREVYA_RPC_CALLS || []
                })""")
                raise AssertionError(f"La RPC sintética de multifotos no enriqueció ambos productos; diagnóstico={diagnostic!r}")
            card_selector = f'#grid .card[data-product-id="{PRODUCT_A}"]'
            photo = page.locator(card_selector + " .photo")
            # Activa el lazy loading de cada tarjeta al llevarla al viewport por separado.
            # No se exige que la tarjeta B cargue mientras permanece fuera de pantalla.
            for product_id in (PRODUCT_A, PRODUCT_B):
                card_photo = page.locator(f'#grid .card[data-product-id="{product_id}"] .photo')
                card_photo.evaluate(
                    "(element) => element.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'})"
                )
                wait_stable_scroll(page)
                try:
                    page.wait_for_function(
                        """(id) => {
                          const card = [...document.querySelectorAll('#grid .card[data-product-id]')]
                            .find(element => element.dataset.productId === id);
                          const image = card?.querySelector('.photo img');
                          return Boolean(image && image.complete && image.naturalWidth > 0);
                        }""",
                        arg=product_id,
                        timeout=15000,
                    )
                except Exception as error:
                    diagnostic = page.evaluate(
                        """(id) => {
                          const card = [...document.querySelectorAll('#grid .card[data-product-id]')]
                            .find(element => element.dataset.productId === id);
                          const photo = card?.querySelector('.photo');
                          const image = photo?.querySelector('img');
                          const grid = document.getElementById('grid');
                          const rect = element => {
                            if (!element) return null;
                            const r = element.getBoundingClientRect();
                            const style = getComputedStyle(element);
                            return {
                              tag: element.tagName, id: element.id || '',
                              className: typeof element.className === 'string' ? element.className : '',
                              top: r.top, bottom: r.bottom, left: r.left, right: r.right,
                              width: r.width, height: r.height,
                              intersectsViewport: r.bottom > 0 && r.top < innerHeight
                                && r.right > 0 && r.left < innerWidth,
                              display: style.display, visibility: style.visibility,
                              contentVisibility: style.contentVisibility, opacity: style.opacity,
                              position: style.position, overflow: style.overflow, transform: style.transform
                            };
                          };
                          const ancestors = [];
                          for (let element = card, depth = 0; element && depth < 8; element = element.parentElement, depth++) {
                            ancestors.push(rect(element));
                          }
                          const allCards = [...document.querySelectorAll('#grid .card[data-product-id]')].map(element => ({
                            id: element.dataset.productId || '', rect: rect(element)
                          }));
                          return {
                            id, scrollY: window.scrollY,
                            scrollState: {
                              documentHeight: document.documentElement.scrollHeight,
                              bodyHeight: document.body.scrollHeight,
                              bodyOverflow: getComputedStyle(document.body).overflow,
                              htmlOverflow: getComputedStyle(document.documentElement).overflow
                            },
                            viewport: {width: innerWidth, height: innerHeight},
                            grid: rect(grid), card: rect(card), photo: rect(photo), image: rect(image),
                            ancestors, allCards,
                            imageState: image ? {
                              loading: image.loading, complete: image.complete,
                              naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight,
                              srcAttribute: image.getAttribute('src') || '',
                              currentSrc: image.currentSrc || '',
                              dataSrc: image.dataset?.src || ''
                            } : null
                          };
                        }""",
                        arg=product_id,
                    )
                    raise AssertionError(
                        f"Lazy image failed for {product_id}; diagnostic={diagnostic!r}; "
                        f"served_images={served_images!r}; request_failures={network_failures!r}; "
                        f"http_errors={http_errors!r}; browser_errors={errors!r}"
                    ) from error

            # Deja la tarjeta A en pantalla para probar sus gestos reales.
            photo.evaluate(
                "(element) => element.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'})"
            )
            wait_stable_scroll(page)

            route_state = page.evaluate("""() => ({
              pathname: location.pathname,
              categoryView: document.body.classList.contains('sirevya-category-view'),
              selectedCategory: document.getElementById('category')?.value || '',
              grid: (() => {
                const rect = document.getElementById('grid')?.getBoundingClientRect();
                return rect ? {width: rect.width, height: rect.height} : null;
              })()
            })""")
            if route_state["pathname"] != "/categorias/corsets/" or route_state["categoryView"] is not True:
                raise AssertionError(f"El storefront no activó la ruta canónica de categoría: {route_state!r}")
            if route_state["grid"] is None or route_state["grid"]["width"] <= 0 or route_state["grid"]["height"] <= 0:
                raise AssertionError(f"El catálogo está oculto en la ruta de categoría: {route_state!r}")

            print("[storefront] canonical category route activated; real catalog grid and synthetic products are visible", flush=True)
            box = photo.bounding_box()
            if not box:
                raise AssertionError("La tarjeta real del catálogo no tiene una caja visible.")
            x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
            cdp = context.new_cdp_session(page)

            touch_action = page.locator(card_selector + " .photo").evaluate("(el) => getComputedStyle(el).touchAction")
            touch_action_tokens = set(touch_action.split())
            if "pan-y" not in touch_action_tokens or touch_action_tokens.intersection({"pan-x", "auto", "manipulation"}):
                raise AssertionError(
                    f"El storefront debe conservar pan-y sin habilitar pan-x/auto/manipulation: {touch_action!r}"
                )

            # El primer toque sobre la foto principal abre directamente el modal real.
            tap(cdp, x, y)
            page.wait_for_function(
                "() => document.getElementById('productDetailModal')?.classList.contains('open')",
                timeout=5000,
            )
            if not page.locator("#productDetailModal .detailName").inner_text().strip():
                raise AssertionError("El primer toque abrió el modal, pero no mostró información de producto.")
            if page.locator("#galleryModal").evaluate("(el) => el.classList.contains('open')"):
                raise AssertionError("El click de compatibilidad del primer toque abrió también el visor de galería.")
            print("[storefront] first tap on primary image opened the real product detail", flush=True)
            page.evaluate("closeProductDetail(null)")
            page.wait_for_function("() => !document.getElementById('productDetailModal')?.classList.contains('open')")

            # Una tarjeta también debe poder abrirse con teclado en pantallas de escritorio.
            card = page.locator(card_selector)
            card.focus()
            page.keyboard.press("Enter")
            page.wait_for_function("() => document.getElementById('productDetailModal')?.classList.contains('open')")
            if page.locator("#galleryModal").evaluate("(el) => el.classList.contains('open')"):
                raise AssertionError("La activación por teclado abrió el visor de galería en lugar de solo la ficha.")
            page.evaluate("closeProductDetail(null)")
            page.wait_for_function("() => !document.getElementById('productDetailModal')?.classList.contains('open')")

            # Un swipe horizontal izquierdo cambia a la segunda foto y no abre el producto.
            swipe(cdp, x, y, -42)
            page.wait_for_function(
                f'() => document.querySelector(\'{card_selector} .photo\')?.dataset.index === "1"',
                timeout=5000,
            )
            page.wait_for_function(
                f'() => {{ const image = document.querySelector(\'{card_selector} .photo img\'); return image && image.complete && image.naturalWidth > 0 && (image.currentSrc || image.src).includes("qa-a-second.svg"); }}',
                timeout=10000,
            )
            if page.locator("#productDetailModal").evaluate("(el) => el.classList.contains('open')"):
                raise AssertionError("El swipe abrió el modal en lugar de cambiar la foto.")
            print("[storefront] horizontal swipe changed to secondary image without opening the modal", flush=True)

            # El primer toque sobre la segunda foto también abre la ficha sin necesitar otro toque.
            box = photo.bounding_box()
            x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
            tap(cdp, x, y)
            page.wait_for_function(
                "() => document.getElementById('productDetailModal')?.classList.contains('open')",
                timeout=5000,
            )
            photo_index = photo.get_attribute("data-index")
            if photo_index != "1":
                raise AssertionError(f"Al abrir la segunda foto, la tarjeta cambió a índice {photo_index!r}.")
            displayed_source = page.locator(card_selector + " .photo img").evaluate("(image) => image.currentSrc || image.src")
            if "qa-a-second.svg" not in displayed_source:
                raise AssertionError(f"La ficha se abrió, pero la tarjeta no conservó la segunda fotografía: {displayed_source!r}")
            print("[storefront] first tap on secondary image opened detail without changing its photo", flush=True)
            page.evaluate("closeProductDetail(null)")
            page.wait_for_function("() => !document.getElementById('productDetailModal')?.classList.contains('open')")

            # Swipe derecho restaura la primera foto, sin abrir accidentalmente.
            swipe(cdp, x, y, 42)
            page.wait_for_function(
                f'() => document.querySelector(\'{card_selector} .photo\')?.dataset.index === "0"',
                timeout=5000,
            )
            page.wait_for_function(
                f'() => {{ const image = document.querySelector(\'{card_selector} .photo img\'); return image && image.complete && image.naturalWidth > 0 && (image.currentSrc || image.src).includes("qa-a-main.svg"); }}',
                timeout=10000,
            )
            if page.locator("#productDetailModal").evaluate("(el) => el.classList.contains('open')"):
                raise AssertionError("El swipe de regreso abrió el producto accidentalmente.")
            print("[storefront] reverse swipe restored the primary image without opening detail", flush=True)

            # Scroll vertical nativo: la página se desplaza y el roce muestra la segunda foto (comportamiento previo a #308).
            box = photo.bounding_box()
            x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
            before_scroll = page.evaluate("window.scrollY")
            # Finger moves up, so the native page scroll advances down the document.
            swipe(cdp, x, y, 0, -75)
            page.wait_for_function("(before) => window.scrollY > before", arg=before_scroll, timeout=5000)
            after_scroll = page.evaluate("window.scrollY")
            if after_scroll <= before_scroll:
                raise AssertionError("El gesto vertical sobre la foto no produjo scroll nativo.")
            if page.locator(card_selector + " .photo").get_attribute("data-index") != "1":
                raise AssertionError("El roce vertical durante el scroll no mostró la segunda fotografía.")
            if page.locator("#productDetailModal").evaluate("(el) => el.classList.contains('open')"):
                raise AssertionError("El scroll vertical abrió el producto.")
            print("[storefront] native vertical scroll brushed the photo to the secondary image without opening detail", flush=True)

            # Deja terminar la inercia, vuelve arriba y comprueba la apertura al primer toque.
            page.wait_for_function(
                """() => {
                  const s = window.__qaScrollState || (window.__qaScrollState = {last: window.scrollY, stable: 0});
                  const y = window.scrollY;
                  if (y === s.last) s.stable += 1; else s.stable = 0;
                  s.last = y;
                  return s.stable >= 12;
                }""",
                timeout=5000,
            )
            page.evaluate("(y) => { window.__qaScrollState = null; window.scrollTo({top:y,left:0,behavior:'instant'}); }", before_scroll)
            wait_stable_scroll(page, expected=before_scroll)
            box = photo.bounding_box()
            x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
            tap(cdp, x, y)
            page.wait_for_function(
                "() => document.getElementById('productDetailModal')?.classList.contains('open')",
                timeout=5000,
            )
            print("[storefront] first tap after stable scroll restoration opened detail", flush=True)

            # Activación por teclado: la tarjeta es focusable y Enter/Espacio abren la ficha real.
            card = page.locator('#grid .card[data-product-id]').first
            if card.get_attribute("role") != "button" or card.get_attribute("tabindex") != "0":
                raise AssertionError("La tarjeta del catálogo no es focusable (role=button, tabindex=0).")
            for key in ("Enter", " "):
                if page.evaluate("() => document.getElementById('productDetailModal')?.classList.contains('open')"):
                    page.evaluate("() => document.getElementById('productDetailModal')?.classList.remove('open')")
                card.focus()
                page.keyboard.press(key)
                page.wait_for_function(
                    "() => document.getElementById('productDetailModal')?.classList.contains('open')",
                    timeout=5000,
                )
                print(f"[storefront] keyboard {key!r} on focused card opened detail", flush=True)

            # Ficha de producto (galería de detalle): miniatura selecciona con un toque, roce sutil
            # (>= 3 px) cambia la foto en ambas direcciones sin abrir la galería completa, toque abre,
            # y el scroll vertical con leve componente horizontal no cambia la foto.
            page.wait_for_function(
                "() => document.querySelectorAll('#detailGalleryThumbs [data-detail-image-url]').length >= 2",
                timeout=5000,
            )
            page.evaluate("""() => {
              window.__detailKey = () => {
                const img = document.getElementById('detailImage');
                return typeof normalizeImageUrl === 'function'
                  ? normalizeImageUrl(String(img?.currentSrc || img?.src || ''))
                  : String(img?.src || '');
              };
              window.__thumbUrl = (i) => String(document.querySelectorAll('#detailGalleryThumbs [data-detail-image-url]')[i]?.dataset.detailImageUrl || '');
              window.__thumbKey = (i) => typeof normalizeImageUrl === 'function'
                ? normalizeImageUrl(window.__thumbUrl(i)) : window.__thumbUrl(i);
            }""")
            key = lambda: page.evaluate("() => window.__detailKey()")
            thumb_key = lambda i: page.evaluate(f"() => window.__thumbKey({i})")
            def center(selector, index=0):
                locator = page.locator(selector).nth(index)
                locator.scroll_into_view_if_needed()
                page.wait_for_timeout(80)
                return locator.bounding_box()
            def image_point():
                image = center('#detailImage')
                return image["x"] + image["width"] / 2, image["y"] + image["height"] / 2
            def assert_detail(expected, message):
                if key() != expected:
                    raise AssertionError(f"{message}: esperado {expected!r}, actual {key()!r}")
            primary = key()
            if primary == thumb_key(1):
                raise AssertionError("La ficha abrió directamente en la segunda foto.")
            second = center('#detailGalleryThumbs [data-detail-image-url]', 1)
            tap(cdp, second["x"] + second["width"] / 2, second["y"] + second["height"] / 2)
            page.wait_for_timeout(250)
            assert_detail(thumb_key(1), "Un toque en la miniatura secundaria no la seleccionó")
            first_thumb = center('#detailGalleryThumbs [data-detail-image-url]', 0)
            tap(cdp, first_thumb["x"] + first_thumb["width"] / 2, first_thumb["y"] + first_thumb["height"] / 2)
            page.wait_for_timeout(250)
            assert_detail(primary, "Un toque en la miniatura principal no volvió a la foto principal")
            page.wait_for_timeout(350)
            x, y = image_point()
            swipe(cdp, x, y, -6, 0)
            page.wait_for_timeout(250)
            assert_detail(thumb_key(1), "Un roce sutil a la izquierda no cambió a la segunda foto")
            if page.evaluate("() => document.getElementById('galleryModal')?.classList.contains('open')"):
                raise AssertionError("El roce sutil abrió la galería completa en lugar de solo cambiar la foto.")
            page.wait_for_timeout(350)
            x, y = image_point()
            swipe(cdp, x, y, 6, 0)
            page.wait_for_timeout(250)
            assert_detail(primary, "Un roce sutil a la derecha no restauró la foto principal")
            x, y = image_point()
            swipe(cdp, x, y, 4, -60)
            page.wait_for_timeout(250)
            assert_detail(primary, "Un gesto vertical con leve componente horizontal cambió la foto")
            page.wait_for_timeout(350)
            x, y = image_point()
            tap(cdp, x, y)
            page.wait_for_function(
                "() => document.getElementById('galleryModal')?.classList.contains('open')",
                timeout=3000,
            )
            page.evaluate("() => { const m = document.getElementById('galleryModal'); m.classList.remove('open'); m.setAttribute('aria-hidden', 'true'); }")
            print("[storefront] detail gallery: thumbnail tap selects, 6 px swipe both ways, tap opens, vertical untouched", flush=True)

            # Verifica que se utilizaron las tarjetas, modal, CSS y listeners reales del index.html.
            if not page.locator("#grid .card[data-product-id]").count() >= 2:
                raise AssertionError("El catálogo real no produjo tarjetas.")
            if page.locator("#productDetailModal .detailName").inner_text().strip() == "":
                raise AssertionError("La ficha real quedó sin nombre de producto.")
            if errors:
                raise AssertionError("Errores de navegador durante la integración: " + " | ".join(errors[:10]))

            print("PASS catalog_full_storefront_touch_regression: real index.html, real render/cards/CSS/modal, primary and secondary first-tap, horizontal swipe both ways, native vertical scroll brushing, stable scroll restoration, detail gallery thumbnail tap and 6 px swipe, mocked Supabase only.")
            context.close()
            browser.close()
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()
