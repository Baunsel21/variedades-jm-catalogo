"""Regresión real: la lupa de la portada abre un buscador usable.

En la portada editorial el catálogo y su fila de búsqueda están ocultos por diseño.
Tocar la lupa debe llevar a la vista de catálogo, mostrar la fila de búsqueda con el
campo enfocado y filtrar productos al escribir. Igual en categoría: abre/cierra sin
navegar. Usa el index.html real con Supabase mockeado.
"""
from __future__ import annotations

import importlib.util
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location(
    "storefront_touch_regression", ROOT / "tests" / "catalog_full_storefront_touch_regression.py"
)
touch = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(touch)


def check(page, name: str) -> None:
    state = page.evaluate("""() => {
      const row = document.getElementById('catalogSearchRow');
      const input = document.getElementById('search');
      const btn = document.getElementById('headerSearchBtn');
      const r = row.getBoundingClientRect();
      return {
        height: r.height,
        top: r.top,
        open: row.classList.contains('mobileSearchOpen'),
        focused: document.activeElement === input,
        expanded: btn.getAttribute('aria-expanded'),
        categoryView: document.body.classList.contains('sirevya-category-view'),
        count: (document.getElementById('count') || {}).textContent || ''
      };
    }""")
    assert state["open"] and state["height"] >= 30, f"{name}: la fila de búsqueda sigue oculta ({state})"
    assert state["top"] >= 0 and state["top"] < 900, f"{name}: la fila de búsqueda queda fuera de la pantalla ({state})"
    assert state["focused"], f"{name}: el campo de búsqueda no recibe el foco ({state})"
    assert state["expanded"] == "true", f"{name}: aria-expanded no se actualiza ({state})"
    print(f"OK {name}: fila visible ({state['height']:.0f}px), campo enfocado, vista catálogo={state['categoryView']}")


def main() -> None:
    server = ThreadingHTTPServer(("127.0.0.1", 0), touch.Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    origin = f"http://127.0.0.1:{server.server_address[1]}"
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage"])
            for name, opts in {
                "Pixel 7": {"viewport": {"width": 412, "height": 839}, "is_mobile": True, "has_touch": True, "device_scale_factor": 2},
                "iPhone 13": {"viewport": {"width": 390, "height": 664}, "is_mobile": True, "has_touch": True, "device_scale_factor": 2},
                "Desktop 1366": {"viewport": {"width": 1366, "height": 800}},
            }.items():
                context = browser.new_context(service_workers="block", **opts)
                page = context.new_page()
                errors: list[str] = []
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.route("https://**/*", lambda route: route.abort())
                page.goto(origin + "/?home=1", wait_until="load", timeout=30000)
                page.wait_for_timeout(900)
                assert not page.evaluate("() => document.body.classList.contains('sirevya-category-view')"), f"{name}: la portada arranca en vista de catálogo"
                if opts.get("has_touch"):
                    page.tap("#headerSearchBtn")
                else:
                    page.click("#headerSearchBtn")
                page.wait_for_timeout(700)
                check(page, name)
                page.fill("#search", "galería")
                page.wait_for_timeout(500)
                count = page.evaluate("() => document.getElementById('count').textContent")
                assert "2" in count, f"{name}: la búsqueda no muestra los 2 productos de prueba ({count!r})"
                page.fill("#search", "producto inexistente qa")
                page.wait_for_timeout(500)
                count = page.evaluate("() => document.getElementById('count').textContent")
                assert "0" in count, f"{name}: la búsqueda sin resultados no informa 0 ({count!r})"
                print(f"OK {name}: búsqueda filtra 2 y 0 resultados")
                if opts.get("has_touch"):
                    page.tap("#headerSearchBtn")
                else:
                    page.click("#headerSearchBtn")
                page.wait_for_timeout(400)
                closed = page.evaluate("() => !document.getElementById('catalogSearchRow').classList.contains('mobileSearchOpen')")
                assert closed, f"{name}: la lupa no vuelve a cerrar el buscador en la vista de catálogo"
                print(f"OK {name}: segundo toque cierra el buscador")
                assert not errors, f"{name}: errores de página: {errors[:3]}"
                context.close()
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
    print("PASS: la lupa de la portada abre un buscador visible, enfocado y funcional en Android, iPhone y escritorio.")


if __name__ == "__main__":
    main()
