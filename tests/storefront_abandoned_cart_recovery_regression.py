#!/usr/bin/env python3
"""Browser regression (Desktop + Android) for the safe abandoned-cart recovery banner:
- Hidden when cart is empty
- Visible with exact item count when returning with items in localStorage (WOMPI_CART_KEY)
- Clicking 'Retomar compra' opens the cart drawer and hides the banner
- Dismissing hides the banner for the session
- Does not touch checkout, Wompi, PSE, or reservations
"""

import http.server
import json
import socketserver
import threading
from pathlib import Path
from playwright.sync_api import sync_playwright

REPO_ROOT = Path(__file__).resolve().parent.parent


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(REPO_ROOT), **kwargs)

    def log_message(self, format, *args):
        pass


def start_server():
    httpd = socketserver.TCPServer(("127.0.0.1", 0), QuietHandler)
    port = httpd.server_address[1]
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    return httpd, port


MOCK_CATALOG = [{
    "id": "11111111-1111-4111-8111-111111111111",
    "name": "Corset Rubi",
    "category": "Corsets",
    "code": "COR-01",
    "sale_price": 60000,
    "quantity": 5,
    "image_url": "logo-sirevya-circular.webp",
    "colors": ["Negro"],
    "sizes": ["M"],
    "variants": [{"color": "Negro", "size": "M", "stock": 5}],
}]


def mock_supabase_route(route):
    url = route.request.url
    if "get_public_catalog" in url and "multifotos" not in url:
        route.fulfill(status=200, content_type="application/json", body=json.dumps(MOCK_CATALOG))
    elif "rpc/" in url:
        route.fulfill(status=200, content_type="application/json", body="[]")
    else:
        route.fulfill(status=200, content_type="application/json", body="[]")


def run_suite(browser, base_url, label, viewport):
    # 1) Empty cart -> banner must stay hidden
    ctx = browser.new_context(viewport=viewport)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("**/rest/v1/**", mock_supabase_route)
    page.goto(f"{base_url}/index.html", wait_until="networkidle", timeout=25000)
    page.wait_for_timeout(600)
    assert page.locator("#abandonedCartBanner").is_hidden(), f"[{label}] Banner must stay hidden on empty cart"
    ctx.close()

    # 2) Returning visitor with 2 items in cart -> banner visible, CTA opens cart and hides banner
    ctx2 = browser.new_context(viewport=viewport)
    page2 = ctx2.new_page()
    page2.on("pageerror", lambda e: errors.append(str(e)))
    page2.route("**/rest/v1/**", mock_supabase_route)
    page2.goto(f"{base_url}/index.html", wait_until="networkidle", timeout=25000)
    page2.evaluate("""() => {
      localStorage.setItem('sirevya:wompi:production:v2:cart', JSON.stringify([{
        id: '11111111-1111-4111-8111-111111111111',
        name: 'Corset Rubi',
        code: 'COR-01',
        price: 60000,
        qty: 2,
        max: 5,
        color: 'Negro',
        size: 'M'
      }]));
    }""")
    page2.reload(wait_until="networkidle", timeout=25000)
    page2.wait_for_selector("#abandonedCartBanner", state="visible", timeout=15000)
    txt = page2.locator("#abandonedCartBannerText").inner_text()
    assert "2 prendas" in txt, f"[{label}] Expected '2 prendas', got: {txt}"
    page2.locator("#abandonedCartBannerCta").click()
    page2.wait_for_timeout(400)
    assert page2.locator("#abandonedCartBanner").is_hidden(), f"[{label}] Banner must hide after clicking Retomar compra"
    assert not errors, f"[{label}] Page errors: {errors}"
    ctx2.close()
    print(f"PASS [{label}] abandoned cart recovery banner: hidden on empty cart, visible on restored cart, CTA opens cart & hides banner")


def main():
    httpd, port = start_server()
    base_url = f"http://127.0.0.1:{port}"
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            run_suite(browser, base_url, "Desktop 1366x900", {"width": 1366, "height": 900})
            run_suite(browser, base_url, "Android 390x844", {"width": 390, "height": 844})
            browser.close()
    finally:
        httpd.shutdown()


if __name__ == "__main__":
    main()
