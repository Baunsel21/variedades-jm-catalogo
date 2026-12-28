"""Regresión real del ticker de la portada.

Sirve el index.html real (con Supabase mockeado, igual que la prueba táctil de la tienda)
y comprueba en Chromium, con perfiles móviles y escritorio, que la franja de beneficios:

- es visible y legible (texto con contraste suficiente frente al fondo);
- se desplaza de forma continua con tiempos reales de requestAnimationFrame;
- el diagnóstico ?verificarTicker=1 informa PASS y no aparece en la navegación normal;
- con movimiento reducido el texto sigue visible y el diagnóstico lo indica;
- las rutas de categoría la siguen ocultando.
"""
from __future__ import annotations

import importlib.util
import re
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

DEVICES = {
    "Pixel 7": {"viewport": {"width": 412, "height": 839}, "device_scale_factor": 2.625,
                "is_mobile": True, "has_touch": True, "user_agent": "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36"},
    "iPhone 13": {"viewport": {"width": 390, "height": 664}, "device_scale_factor": 3,
                  "is_mobile": True, "has_touch": True, "user_agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"},
    "Desktop 1366": {"viewport": {"width": 1366, "height": 800}, "device_scale_factor": 1},
}

PROBE = """() => {
  const ticker = document.querySelector('.jmTicker');
  if (!ticker) return {missing: true};
  const track = ticker.querySelector('.jmTickerTrack');
  const span = track && (track.querySelector('.jmTickerSequence span:not([hidden])') || track.querySelector('span'));
  const tickerStyle = getComputedStyle(ticker);
  const rect = ticker.getBoundingClientRect();
  return {
    display: tickerStyle.display,
    visibility: tickerStyle.visibility,
    height: rect.height,
    background: tickerStyle.backgroundColor,
    color: span ? getComputedStyle(span).color : null,
    text: span ? span.textContent.trim() : ''
  };
}"""

MOTION = """() => new Promise(resolve => {
  const track = document.querySelector('.jmTickerTrack');
  const samples = [];
  let last = -Infinity;
  const step = now => {
    if (now - last >= 250) { last = now; samples.push([now, track.getBoundingClientRect().left]); }
    if (samples.length >= 8) {
      const span = samples[samples.length - 1][0] - samples[0][0];
      const lefts = samples.map(s => s[1]);
      resolve({elapsed: span, excursion: Math.max(...lefts) - Math.min(...lefts)});
      return;
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
})"""


def parse_rgb(value: str) -> tuple[float, float, float, float]:
    match = re.match(r"rgba?\(([^)]+)\)", value or "")
    assert match, f"color CSS no reconocida: {value!r}"
    parts = [float(p) for p in re.split(r"[\s,/]+", match.group(1).strip()) if p]
    return (parts[0], parts[1], parts[2], parts[3] if len(parts) > 3 else 1.0)


def luminance(rgb: tuple[float, float, float]) -> float:
    def channel(c: float) -> float:
        c /= 255
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
    return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2])


def contrast(fg: str, bg: str) -> float:
    f, b = parse_rgb(fg), parse_rgb(bg)
    base = tuple(round(c * b[3] + 255 * (1 - b[3])) for c in b[:3])
    fa = f[3]
    fore = tuple(round(c * fa + base[i] * (1 - fa)) for i, c in enumerate(f[:3]))
    l1, l2 = sorted((luminance(base), luminance(fore)), reverse=True)
    return (l1 + 0.05) / (l2 + 0.05)


def open_page(context, origin: str, path: str, reduced: bool = False):
    page = context.new_page()
    page.route("https://**/*", lambda route: route.abort())
    page.emulate_media(reduced_motion="reduce" if reduced else "no-preference")
    page.goto(origin + path, wait_until="load", timeout=30000)
    return page


def main() -> None:
    server = ThreadingHTTPServer(("127.0.0.1", 0), touch.Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    origin = f"http://127.0.0.1:{server.server_address[1]}"
    failures: list[str] = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage"])
            for name, device in DEVICES.items():
                context = browser.new_context(service_workers="block", **device)
                errors: list[str] = []
                page = open_page(context, origin, "/?home=1")
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.wait_for_timeout(600)
                probe = page.evaluate(PROBE)
                assert not probe.get("missing"), f"{name}: falta la franja .jmTicker"
                assert probe["display"] not in ("none",), f"{name}: franja oculta (display={probe['display']})"
                assert probe["visibility"] == "visible", f"{name}: franja no visible"
                assert probe["height"] >= 20, f"{name}: franja sin altura real ({probe['height']}px)"
                assert probe["text"], f"{name}: franja sin mensajes"
                ratio = contrast(probe["color"], probe["background"])
                assert ratio >= 3, f"{name}: texto ilegible (contraste {ratio:.2f}:1, {probe['color']} sobre {probe['background']})"
                motion = page.evaluate(MOTION)
                assert motion["elapsed"] >= 1600, f"{name}: muestreo demasiado corto ({motion['elapsed']} ms)"
                assert motion["excursion"] > 2, f"{name}: la franja no se desplaza ({motion['excursion']:.1f}px)"
                assert not page.evaluate("() => [...document.querySelectorAll('[role=status]')].some(e => e.textContent.includes('Prueba del ticker'))"), \
                    f"{name}: el diagnóstico aparece en la navegación normal"
                print(f"OK {name}: visible {probe['height']:.0f}px, contraste {ratio:.2f}:1, desplazamiento {motion['excursion']:.1f}px en {motion['elapsed']/1000:.1f}s")
                page.close()

                verify = open_page(context, origin, "/?verificarTicker=1")
                verify.wait_for_function(
                    "() => [...document.querySelectorAll('[role=status]')].some(e => /PASS|REVISAR/.test(e.textContent))",
                    timeout=15000,
                )
                status = verify.evaluate("() => [...document.querySelectorAll('[role=status]')].map(e => e.textContent).find(t => t.includes('Prueba del ticker'))")
                assert status and "PASS — Movimiento continuo detectado" in status, f"{name}: diagnóstico no confirmó movimiento: {status!r}"
                print(f"OK {name}: diagnóstico {status.split('Cerrar')[0].replace('Prueba del ticker', '').strip()}")
                verify.close()

                reduced = open_page(context, origin, "/?verificarTicker=1", reduced=True)
                reduced.wait_for_function(
                    "() => [...document.querySelectorAll('[role=status]')].some(e => /REDUCIDO|REVISAR/.test(e.textContent))",
                    timeout=15000,
                )
                reduced_status = reduced.evaluate("() => [...document.querySelectorAll('[role=status]')].map(e => e.textContent).find(t => t.includes('Prueba del ticker'))")
                reduced_probe = reduced.evaluate(PROBE)
                assert "MOVIMIENTO REDUCIDO ACTIVO" in reduced_status, f"{name}: movimiento reducido inesperado: {reduced_status!r}"
                assert reduced_probe["height"] >= 20 and contrast(reduced_probe["color"], reduced_probe["background"]) >= 3, \
                    f"{name}: con movimiento reducido la franja no se lee"
                reduced.close()

                category = open_page(context, origin, "/categorias/corsets/")
                category.wait_for_timeout(800)
                category_probe = category.evaluate(PROBE)
                assert category_probe.get("missing") or category_probe["display"] == "none", \
                    f"{name}: la franja no se oculta en categorías ({category_probe})"
                print(f"OK {name}: oculta en categoría")
                category.close()

                if errors:
                    failures.append(f"{name}: errores de página: {errors[:3]}")
                context.close()
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
    if failures:
        raise SystemExit("\n".join(failures))
    print("PASS: ticker visible, legible y en movimiento en Android, iPhone y escritorio; diagnóstico solo bajo ?verificarTicker=1.")


if __name__ == "__main__":
    main()
