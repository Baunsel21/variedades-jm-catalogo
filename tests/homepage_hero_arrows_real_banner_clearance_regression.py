"""Regresión real del banner de portada: las flechas no tocan título, texto ni botón.

Caso real (28-dic-2026, portada local con el CSS de la rama #384): en escritorio
(1366 y 1024 px) la caja de la flecha «anterior» se metía 4 px en el título del
banner («‹pasión»), porque el contenedor de flechas dejaba 22 px de margen
lateral y el bloque de texto empieza a 58 px. En producción el mismo solape
existe en main (217421d9).

A diferencia de ``homepage_hero_arrows_mobile_overlap_regression.py`` (que usa
banners sintéticos), esta prueba sirve el index.html real con el mock de
Supabase de la prueba táctil y los dos banners activos de Producción leídos de
``store_settings.homepage_config`` (28-dic-2026): «Tu estilo nuestra pasión»
con «ver catalogo» y «Corsets para cada estilo.» con «Ver corsets» (títulos y
botones reales; solo la imagen se sustituye por un SVG de prueba). Recorre
todas las diapositivas y exige, en móvil y escritorio, que
ninguna flecha se superponga con el h2, el párrafo ni el botón del banner
activo y que exista al menos 4 px de separación.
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

REAL_BANNERS = {
    "version": 1,
    "slide_interval_ms": 60000,
    "banners": [
        {"id": "b7d2c1a4-6e8f-4a10-9c33-202612101600", "title": "Tu estilo nuestra pasión", "subtitle": "",
         "image_url": "/test-assets/hero.svg", "mobile_image_url": "/test-assets/hero.svg", "media_type": "image",
         "button_label": "ver catalogo", "link_type": "catalog", "sort_order": 1, "active": True},
        {"id": "d3b1c2a4-6e8f-4a10-9c33-202612101800", "title": "Corsets para cada estilo.", "subtitle": "",
         "image_url": "/test-assets/hero.svg", "mobile_image_url": "/test-assets/hero.svg", "media_type": "image",
         "button_label": "Ver corsets", "link_type": "catalog", "sort_order": 2, "active": True},
    ],
    "categories": [],
    "sections": [],
}
_ANCHOR = "get_public_catalog: products,"
_MOCK = touch.MOCK_SUPABASE.replace(
    _ANCHOR, _ANCHOR + f"\n    get_public_homepage_config: {json.dumps(REAL_BANNERS, ensure_ascii=False)},", 1
)
assert "get_public_homepage_config" in _MOCK, "El mock de Supabase cambió: no se pudo inyectar la portada real."

_SDK = re.compile(r'<script\s+src="https://cdn\.jsdelivr\.net/npm/@supabase/supabase-js@[^"]+"[^>]*>\s*</script>', re.I)
INDEX, _replaced = _SDK.subn(lambda _m: "<script>" + _MOCK + "</script>", (ROOT / "index.html").read_text(encoding="utf-8"), count=1)
assert _replaced == 1, "No se pudo sustituir el SDK remoto de Supabase por el mock aislado."
INDEX = INDEX.encode("utf-8")
HERO_SVG = b'<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="1600" height="900" fill="#b98a8a"/></svg>'

DEVICES = {
    "Android 360": {"viewport": {"width": 360, "height": 800}, "device_scale_factor": 3, "is_mobile": True, "has_touch": True},
    "iPhone 13": {"viewport": {"width": 390, "height": 844}, "device_scale_factor": 3, "is_mobile": True, "has_touch": True},
    "Escritorio 1024": {"viewport": {"width": 1024, "height": 768}},
    "Escritorio 1366": {"viewport": {"width": 1366, "height": 900}},
}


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
    return {left:r.left, top:r.top, right:r.right, bottom:r.bottom}; };
  const overlaps = (a, b) => a && b && a.right > b.left + 0.5 && b.right > a.left + 0.5 && a.bottom > b.top + 0.5 && b.bottom > a.top + 0.5;
  const slides = [...document.querySelectorAll('[data-home-slide]')];
  const slide = document.querySelector('.homepage-slide.is-active') || slides.find(s => s.getAttribute('aria-hidden') !== 'true') || document;
  const arrows = [...document.querySelectorAll('.homepage-slider-arrow')].map(box);
  const title = box(slide.querySelector('h2'));
  const text = box(slide.querySelector('p'));
  const cta = box(slide.querySelector('.homepage-cta'));
  const collisions = [];
  for (const [i, arrow] of arrows.entries()) {
    for (const [name, rect] of Object.entries({title, text, cta})) {
      if (overlaps(arrow, rect)) collisions.push(`${i === 0 ? 'anterior' : 'siguiente'}×${name}`);
    }
  }
  const gapLeft = title ? title.left - arrows[0].right : null;
  const gapRight = arrows[1] && cta ? arrows[1].left - Math.max(title ? title.right : 0, cta.right) : null;
  return {slideCount: slides.length, title: slide.querySelector('h2') ? slide.querySelector('h2').textContent : null,
          arrows, collisions, gapLeft, gapRight, arrowCount: arrows.length};
}"""

ACTIVE_TITLE = "() => { const s = document.querySelector('.homepage-slide.is-active h2'); return s ? s.textContent : ''; }"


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
                try:
                    page.goto(origin + "/", wait_until="load", timeout=30000)
                    page.wait_for_function("() => document.querySelectorAll('.homepage-slider-arrow').length >= 2", timeout=15000)
                    page.wait_for_timeout(600)
                    first = page.evaluate(PROBE)
                    assert first["arrowCount"] >= 2, f"{name}: faltan flechas en el banner real"
                    assert first["title"], f"{name}: el banner real no muestra título"
                    seen = []
                    for _ in range(max(first["slideCount"], 1)):
                        probe = page.evaluate(PROBE)
                        seen.append(probe["title"])
                        assert not probe["collisions"], f"{name} («{probe['title']}»): flechas sobre el banner: {probe['collisions']}"
                        if probe["gapLeft"] is not None:
                            assert probe["gapLeft"] >= 4, f"{name} («{probe['title']}»): flecha anterior a {probe['gapLeft']:.0f}px del título"
                        before = page.evaluate(ACTIVE_TITLE)
                        arrow = page.locator(".homepage-slider-arrow[data-slide-step='1']").first
                        arrow.tap() if mobile else arrow.click()
                        page.wait_for_function(
                            "(b) => { const s = document.querySelector('.homepage-slide.is-active h2'); return s && s.textContent !== b; }",
                            arg=before, timeout=5000)
                        page.wait_for_timeout(900)
                    print(f"OK {name}: {len(seen)} diapositivas reales sin solape de flechas: {seen}", flush=True)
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
    print("PASS: flechas del banner real separadas de título, texto y botón en móvil y escritorio.")


if __name__ == "__main__":
    main()
