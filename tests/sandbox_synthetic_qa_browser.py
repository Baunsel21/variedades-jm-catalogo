#!/usr/bin/env python3
"""Exercise only the isolated synthetic QA build. Never submits orders or payments.

Usage: python3 tests/sandbox_synthetic_qa_browser.py --base-url https://preview-origin
Requires Python Playwright and Chromium. --screenshot-dir optionally saves QA-only screenshots.
"""
import argparse
import json
import os
import re
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect


def run_viewport(browser, base_url, width, height, screenshot_dir=None):
    origin = urlsplit(base_url)
    context = browser.new_context(viewport={"width": width, "height": height},
                                  is_mobile=width < 700, has_touch=width < 700,
                                  reduced_motion="reduce", service_workers="block")
    blocked = []
    errors = []

    def guard(route):
        request = route.request
        target = urlsplit(request.url)
        if target.scheme in ("data", "blob"):
            route.continue_()
        elif target.netloc == origin.netloc and request.method in ("GET", "HEAD"):
            route.continue_()
        else:
            blocked.append({"method": request.method, "url": request.url})
            route.abort()

    context.route("**/*", guard)
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    baseline_cart_key = "sirevya:wompi:sandbox:v2:cart"
    baseline_cart = json.dumps([{"id": "00000000-0000-4000-8000-000000000001", "name": "UNRELATED_SANDBOX_CART_SENTINEL", "qty": 9}])
    baseline_cod_key = "jm_cod_order_draft_v1"
    baseline_cod = json.dumps({"keep": "UNRELATED_COD_DRAFT_SENTINEL"})
    context.add_init_script("""(() => {
      if (localStorage.getItem('__sirevya_qa_storage_seeded') === '1') return;
      localStorage.setItem('__sirevya_qa_storage_seeded', '1');
      localStorage.setItem(%s, %s);
      localStorage.setItem(%s, %s);
    })();""" % tuple(json.dumps(value) for value in [baseline_cart_key, baseline_cart, baseline_cod_key, baseline_cod]))
    page.set_default_timeout(12000)
    page.goto(base_url.rstrip("/") + "/sandbox/qa/", wait_until="networkidle")
    # The storefront now asks for cookie consent before optional campaign analytics.
    # Synthetic QA uses essential storage only so the consent banner does not cover shopping controls.
    cookie_choice = page.locator("#sirevyaCookieBanner [data-cookie-essential]")
    if cookie_choice.count():
        cookie_choice.click()
    assert page.evaluate("window.__SIREVYA_SYNTHETIC_QA === true")
    assert page.evaluate("cart.length") == 0, "QA loaded the real Sandbox local cart"
    expect(page.locator("[data-home-section]")).to_have_count(3)
    expect(page.locator(".homepage-product-open")).to_have_count(6)
    expect(page.locator("#mobileMenu #filterPanel")).to_have_count(0)
    expect(page.locator("#catalogFilterToggle")).to_have_count(1)
    assert not page.evaluate("document.documentElement.scrollWidth > innerWidth"), "Homepage overflows"
    if origin.scheme == "https":
        for image in page.locator("#homepageSlider img,#homepageFeaturedCategories img,#homepageEditorialSections img").all():
            image.scroll_into_view_if_needed()
            expect(image).to_have_js_property("complete", True)
        page.wait_for_function("[...document.querySelectorAll('#homepageSlider img,#homepageFeaturedCategories img,#homepageEditorialSections img')].every(i => i.complete && i.naturalWidth > 0)")
    if screenshot_dir:
        os.makedirs(screenshot_dir, exist_ok=True)
        page.evaluate("document.querySelectorAll('#grid img[data-src]').forEach(i => { i.src = i.dataset.src; i.removeAttribute('data-src'); })")
        if origin.scheme == "https":
            page.wait_for_function("[...document.querySelectorAll('#grid img')].every(i => i.complete && i.naturalWidth > 0)")
        page.evaluate("window.scrollTo({top: 0, behavior: 'instant'})")
        page.screenshot(path=os.path.join(screenshot_dir, f"synthetic-qa-{width}x{height}.png"), full_page=True, animations="disabled")

    page.locator('.homepage-product-open[data-home-product-id="00000000-0000-4000-8000-000000000001"]').click()
    expect(page.locator("#productDetailModal")).to_have_class(re.compile(r"\bopen\b"))
    expect(page.locator("#detailGalleryThumbs .detailThumb")).to_have_count(3)
    expect(page.locator("#detailStockNotice")).to_contain_text("2")
    expect(page.locator('.sizeOption[data-value="L"]')).to_be_disabled()
    first_image = page.locator("#detailImage").get_attribute("src")
    page.locator('.sizeOption[data-value="M"]').click()
    expect(page.locator("#detailStockNotice")).to_contain_text("1")
    expect(page.locator("#detailImage")).to_have_attribute("src", re.compile(r"/logo-sirevya\.webp$"))
    page.locator("#detailAdd").click()
    page.locator("#detailAdd").click()
    assert page.evaluate("cart.map(x=>({color:x.color,size:x.size,qty:x.qty,max:x.max}))") == [
        {"color": "Rojo", "size": "M", "qty": 1, "max": 1}]

    page.locator('.colorDot[data-value="Negro"]').click()
    expect(page.locator('.sizeOption[data-value="S"]')).to_be_disabled()
    expect(page.locator('.sizeOption[data-value="L"]')).to_be_disabled()
    expect(page.locator('.sizeOption[data-value="M"]')).to_be_enabled()
    expect(page.locator("#detailStockNotice")).to_contain_text("3")
    expect(page.locator("#detailImage")).to_have_attribute("src", __import__('re').compile(r"/logo-sirevya-circular\.webp$"))
    if screenshot_dir:
        page.screenshot(path=os.path.join(screenshot_dir, f"synthetic-detail-{width}x{height}.png"), animations="disabled")
    page.locator("#detailAdd").click()
    assert page.evaluate("cart.map(x=>({color:x.color,size:x.size,qty:x.qty,max:x.max}))") == [
        {"color": "Rojo", "size": "M", "qty": 1, "max": 1},
        {"color": "Negro", "size": "M", "qty": 1, "max": 3}]

    first_image = page.locator("#detailGalleryThumbs .detailThumb").first.get_attribute("data-detail-image-url")
    page.locator("#detailGalleryThumbs .detailThumb").first.click()
    expect(page.locator("#detailImage")).to_have_attribute("src", first_image)
    page.locator("#detailImage").click()
    expect(page.locator("#galleryInfo")).to_have_text("1 / 3")
    page.locator("#galleryNext").click()
    expect(page.locator("#galleryInfo")).to_have_text("2 / 3")
    page.keyboard.press("ArrowRight")
    expect(page.locator("#galleryInfo")).to_have_text("3 / 3")
    page.locator("#galleryPrev").click()
    expect(page.locator("#galleryInfo")).to_have_text("2 / 3")
    page.keyboard.press("ArrowLeft")
    expect(page.locator("#galleryInfo")).to_have_text("1 / 3")
    if screenshot_dir:
        page.screenshot(path=os.path.join(screenshot_dir, f"synthetic-gallery-{width}x{height}.png"), animations="disabled")
    page.keyboard.press("Escape")
    expect(page.locator("#galleryModal")).not_to_have_class(__import__('re').compile(r"\bopen\b"))
    expect(page.locator("#productDetailModal")).to_have_class(re.compile(r"\bopen\b"))
    if width < 700:
        page.locator("#detailImageWrap").dispatch_event("pointerdown", {"pointerType": "touch", "pointerId": 1, "clientX": 260, "clientY": 200, "button": 0})
        page.locator("#detailImageWrap").dispatch_event("pointerup", {"pointerType": "touch", "pointerId": 1, "clientX": 80, "clientY": 205, "button": 0})
        assert page.locator("#detailImage").get_attribute("src") != first_image, "Horizontal touch gesture did not move detail gallery"

    page.locator(".detailHeaderCart").click()
    expect(page.locator("#cartBar")).to_have_class(__import__('re').compile(r"\bcartOpen\b"))
    for _ in range(4):
        page.locator('[aria-label="Aumentar cantidad"]').nth(1).click()
    assert page.evaluate("cart.map(x=>x.qty)") == [1, 3]
    page.locator('[aria-label="Disminuir cantidad"]').nth(1).click()
    assert page.evaluate("cart.map(x=>x.qty)") == [1, 2]
    if screenshot_dir:
        page.screenshot(path=os.path.join(screenshot_dir, f"synthetic-cart-{width}x{height}.png"), animations="disabled")
    page.reload(wait_until="networkidle")
    assert page.evaluate("cart.map(x=>x.qty)") == [1, 2], "Local QA cart did not survive reload"
    page.locator(".detailHeaderCart").click()
    page.locator('[aria-label="Eliminar producto"]').first.click()
    assert page.evaluate("cart.map(x=>({color:x.color,size:x.size,qty:x.qty}))") == [
        {"color": "Negro", "size": "M", "qty": 2}]
    page.locator(".cartClose").click()
    expect(page.locator("#cartBar")).not_to_have_class(re.compile(r"\bcartOpen\b"))
    page.locator(".detailHeaderCart").click()
    page.locator('[aria-label="Eliminar producto"]').first.click()
    assert page.evaluate("cart.length") == 0
    expect(page.locator("#cartBar")).not_to_have_class(re.compile(r"\bcartOpen\b"))
    page.locator("#productDetailModal .detailHeaderBrand").click()
    expect(page.locator("#productDetailModal")).not_to_have_class(re.compile(r"\bopen\b"))
    expect(page.locator("#storefrontHomepage")).to_be_visible()
    page.get_by_role("button", name="Abrir menú", exact=True).click()
    expect(page.locator("#mobileMenu")).to_have_class(__import__('re').compile(r"\bopen\b"))
    expect(page.locator("#mobileMenuCategories button")).to_have_count(3)
    assert "★" not in page.locator("#mobileMenuCategories").inner_text()
    page.locator('[data-mobile-category="PRUEBA VARIANTES"]').click()
    expect(page.locator("#mobileMenu")).not_to_have_class(__import__('re').compile(r"\bopen\b"))
    expect(page.locator("#grid .card")).to_have_count(2)
    page.locator("#catalogFilterToggle").click()
    expect(page.locator("#catalogFilterToggle")).to_have_attribute("aria-expanded", "true")
    expect(page.locator("#filterPanel")).to_be_visible()
    page.locator("#filterColorToggle").click()
    page.locator("#filterColorOptions label").filter(has=page.locator('input[value="Negro"]')).click()
    page.locator("#filterSizeToggle").click()
    page.locator("#filterSizeOptions label").filter(has=page.locator('input[value="S"]')).click()
    expect(page.locator("#grid .card")).to_have_count(0)
    page.locator("#filterSizeOptions label").filter(has=page.locator('input[value="S"]')).click()
    page.locator("#filterSizeOptions label").filter(has=page.locator('input[value="M"]')).click()
    expect(page.locator("#grid .card")).to_have_count(1)
    page.locator("#sort").select_option("price_desc")
    expect(page.locator("#catalogActiveFilters")).to_contain_text("Precio mayor")
    page.locator(".filterClear").click()
    expect(page.locator("#filterPanel")).to_be_hidden()
    expect(page.locator("#catalogFilterToggle")).to_have_attribute("aria-expanded", "false")
    assert page.evaluate("selectedCatalogColors.size === 0 && selectedCatalogSizes.size === 0")
    page.locator(".brandWordmark").click()
    expect(page.locator("#storefrontHomepage")).to_be_visible()
    assert page.evaluate("new URL(location.href).searchParams.has('catalogo') === false")
    assert not page.evaluate("document.documentElement.scrollWidth > innerWidth"), "Final homepage overflows"
    preserved_storage = page.evaluate("""values =>
      localStorage.getItem(values.cartKey) === values.cart &&
      localStorage.getItem(values.codKey) === values.cod &&
      localStorage.getItem(values.qaCartKey) === '[]'""", {
        "cartKey": baseline_cart_key, "cart": baseline_cart,
        "codKey": baseline_cod_key, "cod": baseline_cod,
        "qaCartKey": "sirevya:synthetic-qa:v1:wompi:cart"})
    assert preserved_storage, "Synthetic QA changed shared Sandbox/Production storage or missed its own namespace"
    assert not errors, errors
    assert not [r for r in blocked if r["method"] not in ("GET", "HEAD")], "A mutating request was attempted"
    result = {"viewport": [width, height], "result": "PASS", "page_errors": errors,
              "external_requests_blocked": len(blocked), "remote_writes": 0,
              "coverage": ["three_homepage_sections", "color_size_stock", "size_specific_image", "gallery_thumbs_arrows_keyboard", "touch_event" if width < 700 else "desktop", "cart_variant_limits_reload_remove", "clean_menu", "same_variant_filters", "sort_clear_home", "isolated_storage_preserved_shared_sentinels"]}
    context.close()
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", required=True)
    parser.add_argument("--chromium", default=os.environ.get("CHROMIUM_PATH"))
    parser.add_argument("--screenshot-dir")
    parser.add_argument("--output")
    args = parser.parse_args()
    parts = urlsplit(args.base_url)
    if parts.scheme not in ("http", "https") or not parts.netloc or parts.path not in ("", "/") or parts.query or parts.fragment:
        parser.error("Provide only the origin of the isolated preview build")
    with sync_playwright() as p:
        launch_options = {"headless": True, "args": ["--no-sandbox"]}
        if args.chromium:
            launch_options["executable_path"] = args.chromium
        browser = p.chromium.launch(**launch_options)
        try:
            results = [run_viewport(browser, args.base_url, *viewport, args.screenshot_dir) for viewport in [(1440, 1000), (390, 844)]]
        finally:
            browser.close()
    payload = json.dumps({"suite": "sandbox_synthetic_qa_browser", "results": results}, ensure_ascii=False, indent=2)
    print(payload, flush=True)
    if args.output:
        with open(args.output, "w", encoding="utf8") as target:
            target.write(payload + "\n")


if __name__ == "__main__":
    main()
