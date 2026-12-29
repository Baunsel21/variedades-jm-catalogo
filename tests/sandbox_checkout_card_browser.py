#!/usr/bin/env python3
"""Focused checks against the isolated QA build only; no orders, payments or remote writes."""
import argparse
import json
import re
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect


def run(browser, base_url, width, height):
    origin = urlsplit(base_url)
    context = browser.new_context(viewport={"width": width, "height": height},
                                  is_mobile=width < 700, has_touch=width < 700,
                                  reduced_motion="reduce", service_workers="block")
    blocked, errors = [], []

    def guard(route):
        target = urlsplit(route.request.url)
        if target.scheme in ("data", "blob") or (target.netloc == origin.netloc and route.request.method in ("GET", "HEAD")):
            route.continue_()
        else:
            blocked.append({"method": route.request.method, "url": route.request.url})
            route.abort()

    context.route("**/*", guard)
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(base_url.rstrip("/") + "/sandbox/qa/", wait_until="networkidle")
    # Accept essential-only storage in QA so the consent notice does not cover checkout controls.
    cookie_choice = page.locator("#sirevyaCookieBanner [data-cookie-essential]")
    if cookie_choice.count():
        cookie_choice.click()
    assert page.evaluate("window.__SIREVYA_SYNTHETIC_QA === true")
    expect(page.locator("#grid .card")).to_have_count(6)
    for card in page.locator("#grid .card").all():
        assert card.locator(".commercialBadges,.productReference,.inventoryLock,.variantBox,.star,.favoriteButton,.addOrder").count() == 0
        assert card.locator(".body").evaluate("e => [...e.children].map(c=>c.className)") == ["catalogCardTitle", "price"]
    expect(page.locator(".homepage-product-open")).to_have_count(6)
    expect(page.locator(".homepage-product-open .commercialBadges,.homepage-product-open .productReference")).to_have_count(0)
    assert not page.evaluate("document.documentElement.scrollWidth > innerWidth")

    page.locator('.homepage-product-open[data-home-product-id="00000000-0000-4000-8000-000000000001"]').click()
    page.locator('.sizeOption[data-value="M"]').click()
    page.locator("#detailAdd").click()
    variant_photo = page.locator("#detailImage").get_attribute("src")
    assert page.evaluate("cart.length === 1 && cart[0].qty === 1 && cart[0].max === 1")
    result = page.evaluate("""() => {
      const before = JSON.stringify(cart);
      const messages = []; let saves = 0;
      const oldToast = showToast, oldSave = saveWompiCart;
      showToast = message => { messages.push(String(message)); oldToast(message); };
      saveWompiCart = () => { saves++; oldSave(); };
      let added;
      try {
        added = addToCart(detailProduct, {currentTarget: document.getElementById('detailAdd'), preventDefault(){}, stopPropagation(){}});
      } finally { showToast = oldToast; saveWompiCart = oldSave; }
      return {added, saves, messages, unchanged: before === JSON.stringify(cart)};
    }""")
    assert result["added"] is False and result["saves"] == 0 and result["unchanged"], result
    assert "No hay más unidades" in result["messages"][-1] and not any("Producto añadido" in m for m in result["messages"])
    page.locator(".detailHeaderCart").click()
    expect(page.locator("#cartItems .cartThumb")).to_have_attribute("src", variant_photo)
    rect = page.locator("#cartBar .cartPanel").bounding_box()
    assert abs(rect["width"] - width) <= 2 and abs(rect["height"] - height) <= 2, rect
    assert page.locator("#cartDrawerTotal").inner_text() == page.evaluate("money(calculateStorefrontComboPricing(cart).subtotal)")
    page.locator("#cartSend").click()
    expect(page.locator("#checkoutModal")).to_have_class(re.compile(r"\bopen\b"))
    expect(page.locator("#checkoutSummaryItems .checkoutSummaryThumb")).to_have_attribute("src", variant_photo)
    expect(page.locator("#checkoutModal .checkoutPrivacyNote")).to_have_count(0)
    expect(page.locator('.footerPolicyLinks button[onclick="openPrivacy(event)"]')).to_have_count(1)
    expect(page.locator('.footerPolicyLinks a[href*="cambios-devoluciones"]')).to_have_count(1)
    expect(page.locator('.footerPolicyLinks a[href*="preguntas-frecuentes"]')).to_have_count(1)
    rect = page.locator("#checkoutModal .checkoutBox").bounding_box()
    assert rect["x"] >= -1 and rect["x"] + rect["width"] <= width + 1, rect
    assert rect["height"] <= height + 1, rect
    required = page.evaluate("getCheckoutValidationErrors().map(x=>x.id)")
    assert {"customerName", "customerCedulaType", "customerCedula", "customerPhone", "customerEmail", "customerCity", "customerAddress", "customerNeighborhood"}.issubset(required)
    page.evaluate("displayCheckoutValidation(getCheckoutValidationErrors())")
    expect(page.locator("#customerCedula")).to_have_attribute("aria-invalid", "true")
    page.locator("#customerName").fill("CLIENTE DE PRUEBA SINTÉTICA")
    page.locator("#customerCedulaType").select_option("CC")
    page.locator("#customerCedula").fill("PRUEBA-NO-REAL")
    page.locator("#customerPhone").fill("3000000000")
    page.locator("#customerEmail").fill("test@example.invalid")
    page.locator("#customerAddress").fill("Dirección de prueba ficticia")
    page.locator("#customerNeighborhood").fill("Barrio de prueba ficticio")
    page.wait_for_function("storefrontShippingSettingsLoaded && !storefrontShippingSettingsLoadError && codPaymentSettingsLoaded")
    page.locator("#customerCity").select_option("Otra")
    assert "customerCityOther" in page.evaluate("getCheckoutValidationErrors().map(x=>x.id)")
    page.locator("#customerCityOther").fill("Ciudad de prueba ficticia")
    assert page.evaluate("getCheckoutValidationErrors().length") == 0
    assert page.evaluate("checkoutShipping") == 15000
    assert page.locator("#shippingValue").inner_text() == page.evaluate("money(15000)")
    page.locator("#customerCity").select_option("Cali")
    assert page.evaluate("getCheckoutValidationErrors().length") == 0
    assert page.evaluate("checkoutShipping") == 0
    assert "NaN" not in page.locator("#checkoutModal").inner_text()
    page.locator("#checkoutModal .checkoutClose").click()
    expect(page.locator("#checkoutModal")).not_to_have_class(re.compile(r"\bopen\b"))
    page.locator("#productDetailModal .detailHeaderBrand").click()
    page.get_by_role("button", name="Abrir menú", exact=True).click()
    page.locator('[data-mobile-category="PRUEBA VARIANTES"]').click()
    page.locator("#catalogFilterToggle").click()
    expect(page.locator("#filterPanel")).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.locator("#filterPanel")).to_be_hidden()
    expect(page.locator("#catalogFilterToggle")).to_be_focused()
    page.locator("#catalogFilterToggle").click()
    # The left drawer is modal: the catalog count sits underneath its backdrop.
    # Tap the uncovered right edge of the backdrop to exercise true outside-click dismissal.
    page.locator("#catalogFilterBackdrop").click(position={"x": width - 8, "y": height // 2})
    expect(page.locator("#filterPanel")).to_be_hidden()
    expect(page.locator("#catalogFilterToggle")).to_have_attribute("aria-expanded", "false")
    assert not errors, errors
    assert not [x for x in blocked if x["method"] not in ("GET", "HEAD")], blocked
    context.close()
    return {"viewport": [width, height], "result": "PASS", "card_body": "photo/name/price only", "stock_rejection": result,
            "full_screen_cart": True, "required_checkout_and_document": True, "city_selection": ["Otra", "Cali"],
            "footer_only_policies": True, "page_errors": errors, "write_attempts": 0, "external_reads_blocked": len(blocked)}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", required=True)
    parser.add_argument("--chromium")
    parser.add_argument("--output")
    args = parser.parse_args()
    parts = urlsplit(args.base_url)
    if parts.scheme not in ("http", "https") or not parts.netloc or parts.path not in ("", "/") or parts.query or parts.fragment:
        parser.error("Only the origin of the isolated Preview build is allowed")
    with sync_playwright() as p:
        options = {"headless": True, "args": ["--no-sandbox"]}
        if args.chromium:
            options["executable_path"] = args.chromium
        browser = p.chromium.launch(**options)
        try:
            results = [run(browser, args.base_url, *size) for size in [(360, 800), (390, 844), (430, 932), (1440, 1000)]]
        finally:
            browser.close()
    payload = json.dumps({"suite": "sandbox_checkout_card_browser", "results": results}, ensure_ascii=False, indent=2)
    print(payload, flush=True)
    if args.output:
        with open(args.output, "w", encoding="utf8") as target:
            target.write(payload + "\n")


if __name__ == "__main__":
    main()
