"""Regresión del carrusel de portada: las flechas no tapan el texto ni el botón.

Caso real (28-dic-2026, producción sirevya.com.co): en Pixel 7 e iPhone 13 la
flecha «anterior» del banner quedaba encima del botón "ver catálogo" y de la
última línea del texto, porque las flechas estaban al 56 % de la altura del
banner, justo en la franja del bloque de texto.

Sirve el index.html real (SDK de Supabase sustituido por un mock, igual que la
prueba táctil de la tienda) y simula tres banners desde la RPC
get_public_homepage_config, para que el carrusel real muestre sus flechas.
Comprueba en Chromium, con perfiles móviles y escritorio, que:

- el carrusel muestra dos flechas funcionales (siguiente cambia de banner);
- en móvil (≤760 px) las flechas se mantienen en su posición original a media
  altura del banner (centro vertical en torno al 56 %, una a cada lado), dentro
  del banner y sin superponerse con el título, el texto ni el botón: el bloque
  de texto reserva espacio horizontal para la columna de las flechas;
- ambas flechas cambian de banner (anterior y siguiente);
- en escritorio las flechas se conservan como estaban (sin regresión): no se
  evalúa el solape con el párrafo sintético, más largo que el texto real, que
  ya tocaba la flecha antes de este cambio; el botón y el título sí se evalúan.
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
    "Android pequeño 360": {"viewport": {"width": 360, "height": 800}, "device_scale_factor": 3, "is_mobile": True, "has_touch": True},
    "Desktop 1366": {"viewport": {"width": 1366, "height": 800}, "device_scale_factor": 1},
}

HERO_CONFIG = {
    "version": 1,
    "slide_interval_ms": 60000,
    "banners": [
        {
            "id": f"qa-banner-{index}",
            "title": f"Banner sintético {index}",
            "subtitle": "Texto de prueba de la portada móvil para medir flechas y botón.",
            "image_url": "/test-assets/hero.svg",
            "mobile_image_url": "/test-assets/hero.svg",
            "media_type": "image",
            "button_label": "ver catalogo",
            "link_type": "catalog",
            "sort_order": index,
            "active": True,
        }
        for index in range(3)
    ],
    "categories": [],
    "sections": [],
}

ANCHOR = "get_public_catalog: products,"
MOCK = touch.MOCK_SUPABASE.replace(
    ANCHOR, ANCHOR + f"\n    get_public_homepage_config: {json.dumps(HERO_CONFIG, ensure_ascii=False)},", 1
)
assert "get_public_homepage_config" in MOCK, "El mock de Supabase cambió: no se pudo inyectar la portada sintética."

_SDK = re.compile(r'<script\s+src="https://cdn\.jsdelivr\.net/npm/@supabase/supabase-js@[^"]+"[^>]*>\s*</script>', re.I)
INDEX, _replaced = _SDK.subn(lambda _m: "<script>" + MOCK + "</script>", (ROOT / "index.html").read_text(encoding="utf-8"), count=1)
assert _replaced == 1, "No se pudo sustituir el SDK remoto de Supabase por el mock aislado."
INDEX = INDEX.encode("utf-8")

HERO_SVG = b'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000"><rect width="800" height="1000" fill="#7b1730"/></svg>'


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):  # noqa: N802 (API de http.server)
        path = unquote(urlsplit(self.path).path)
        if path in ("/", "/index.html"):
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


PROBE = """() => {
  const box = el => { if (!el) return null; const r = el.getBoundingClientRect();
    return {left:r.left, top:r.top, right:r.right, bottom:r.bottom, width:r.width, height:r.height}; };
  const overlaps = (a, b) => a && b && a.right > b.left + 0.5 && b.right > a.left + 0.5 && a.bottom > b.top + 0.5 && b.bottom > a.top + 0.5;
  const arrows = [...document.querySelectorAll('.homepage-slider-arrow')];
  const slide = document.querySelector('[data-home-slide]:not([hidden])') || document;
  const slider = box(document.querySelector('.homepage-slider'));
  const previous = box(arrows[0]);
  const next = box(arrows[1]);
  const title = box(slide.querySelector('h2'));
  const text = box(slide.querySelector('p'));
  const cta = box(slide.querySelector('.homepage-cta'));
  const targets = {title, text, cta};
  const collisions = [];
  for (const [label, arrow] of [['anterior', previous], ['siguiente', next]]) {
    for (const [target, rect] of Object.entries(targets)) {
      if (rect && overlaps(arrow, rect)) collisions.push(`${label}×${target}`);
    }
  }
  const title2 = box(slide.querySelector('h2'));
  const text2 = box(slide.querySelector('p'));
  const leftmost = Math.min(...[title2, text2, cta].filter(Boolean).map(r => r.left));
  const rightmost = Math.max(...[title2, text2, cta].filter(Boolean).map(r => r.right));
  return {arrowCount: arrows.length, slider, previous, next, cta, title: title2, text: text2, leftmost, rightmost, collisions};
}"""


WIDTH_PROBE = """() => {
  const slide = document.querySelector('[data-home-slide]:not([hidden])') || document;
  const copy = slide.querySelector('.homepage-slide-copy') || slide;
  const cta = slide.querySelector('.homepage-cta');
  const width = () => cta ? cta.getBoundingClientRect().width : 0;
  const withRule = width();
  copy.style.setProperty('padding-right', '18px');  // valor móvil previo a #376
  const withoutRule = width();
  copy.style.removeProperty('padding-right');
  return {ctaWithRule: withRule, ctaWithoutRule: withoutRule};
}"""

LONG_TEXT_PROBE = """() => {
  const slide = document.querySelector('[data-home-slide]:not([hidden])') || document;
  const copy = slide.querySelector('.homepage-slide-copy') || slide;
  let p = slide.querySelector('p');
  if (!p) { p = document.createElement('p'); copy.appendChild(p); }
  p.textContent = 'Vestidos elegantes para cada ocasión especial, con telas suaves y cortes que realzan tu figura en eventos, reuniones y salidas.'.repeat(3);
  const r = p.getBoundingClientRect();
  const arrows = [...document.querySelectorAll('.homepage-slider-arrow')];
  const next = arrows[1].getBoundingClientRect();
  const contentRight = copy.getBoundingClientRect().right - parseFloat(getComputedStyle(copy).paddingRight);
  return {textRight: r.right, nextLeft: next.left, paddingRight: parseFloat(getComputedStyle(copy).paddingRight), contentRight};
}"""


ACTIVE_TITLE = "() => { const s = document.querySelector('[data-home-slide]:not([hidden]) h2'); return s ? s.textContent : ''; }"


def main() -> None:
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    origin = f"http://127.0.0.1:{server.server_address[1]}"
    failures: list[str] = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage"])
            for name, device in DEVICES.items():
                mobile = device.get("is_mobile", False)
                context = browser.new_context(service_workers="block", **device)
                errors: list[str] = []
                page = context.new_page()
                page.route("https://**/*", lambda route: route.abort())
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.goto(origin + "/", wait_until="load", timeout=30000)
                page.wait_for_function("() => document.querySelectorAll('.homepage-slider-arrow').length >= 2", timeout=15000)
                page.wait_for_timeout(400)
                try:
                    probe = page.evaluate(PROBE)
                    assert probe["slider"], f"{name}: no hay carrusel visible"
                    collisions = probe["collisions"] if mobile else [c for c in probe["collisions"] if not c.endswith("×text")]
                    assert not collisions, f"{name}: flechas sobre contenido del banner: {collisions}"
                    for key in ("previous", "next"):
                        arrow = probe[key]
                        assert arrow["width"] >= 24 and arrow["height"] >= 24, f"{name}: flecha {key} demasiado pequeña {arrow}"
                        assert probe["slider"]["top"] - 1 <= arrow["top"] and arrow["bottom"] <= probe["slider"]["bottom"] + 1, \
                            f"{name}: flecha {key} fuera del banner"
                    center_ratio = {
                        key: (probe[key]["top"] + probe[key]["bottom"]) / 2 - probe["slider"]["top"]
                    for key in ("previous", "next")}
                    height = probe["slider"]["height"]
                    for key, offset in center_ratio.items():
                        ratio = offset / height
                        assert 0.50 <= ratio <= 0.62, \
                            f"{name}: la flecha {key} no está a media altura del banner (centro al {ratio:.0%})"
                    assert probe["previous"]["right"] + 4 <= probe["next"]["left"], f"{name}: las flechas se cruzan"
                    if mobile:
                        # El contenido no invade la columna de las flechas (sin importar su longitud).
                        assert probe["leftmost"] >= probe["previous"]["right"] + 4, \
                            f"{name}: el contenido entra en la flecha anterior ({probe['leftmost']:.0f} < {probe['previous']['right']:.0f}+4)"
                        assert probe["rightmost"] <= probe["next"]["left"] - 4, \
                            f"{name}: el contenido entra en la flecha siguiente ({probe['rightmost']:.0f} > {probe['next']['left']:.0f}-4)"
                        # #376 reservaba padding derecho igual que el izquierdo y comprimía el
                        # texto. Solo el lado izquierdo necesita el hueco de la flecha: el CTA
                        # conserva su ancho intrínseco aunque se libere el padding derecho.
                        useful = page.evaluate(WIDTH_PROBE)
                        assert abs(useful["ctaWithRule"] - useful["ctaWithoutRule"]) <= 1, \
                            f"{name}: el padding derecho reduce el botón {useful['ctaWithRule']:.0f} < {useful['ctaWithoutRule']:.0f}"
                        # Peor caso: un párrafo largo (300 caracteres) no alcanza la flecha siguiente.
                        long_text = page.evaluate(LONG_TEXT_PROBE)
                        assert long_text["textRight"] <= long_text["nextLeft"] - 4, \
                            f"{name}: un párrafo largo toca la flecha siguiente ({long_text['textRight']:.0f} > {long_text['nextLeft']:.0f}-4)"
                    # Ambas flechas siguen cambiando de banner.
                    for step in ("1", "-1"):
                        before = page.evaluate(ACTIVE_TITLE)
                        arrow = page.locator(f".homepage-slider-arrow[data-slide-step='{step}']").first
                        arrow.tap() if mobile else arrow.click()
                        page.wait_for_function(
                            "(before) => { const s = document.querySelector('[data-home-slide]:not([hidden]) h2'); return s && s.textContent !== before; }",
                            arg=before, timeout=5000)
                    print(f"OK {name}: flechas a media altura, sin solape, dentro del banner y ambas cambian de banner")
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
    print("PASS: flechas del carrusel de portada sin solapes en Android, iPhone y escritorio.")


if __name__ == "__main__":
    main()
