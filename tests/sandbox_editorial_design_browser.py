#!/usr/bin/env python3
"""Focused visual acceptance on the isolated design route; no real writes or checkout."""
import argparse
import json
import re
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect


def verify(browser, base_url, width, height):
    origin = urlsplit(base_url)
    context = browser.new_context(viewport={"width": width, "height": height},
                                  is_mobile=width < 700, has_touch=width < 700,
                                  reduced_motion="reduce", service_workers="block")
    denied, errors = [], []

    def guard(route):
        request = route.request
        target = urlsplit(request.url)
        if target.scheme in ("data", "blob") or (target.netloc == origin.netloc and request.method in ("GET", "HEAD")):
            route.continue_()
        else:
            denied.append({"method": request.method, "url": request.url})
            route.abort()

    context.route("**/*", guard)
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(12000)
    page.goto(base_url.rstrip("/") + "/sandbox/diseno/", wait_until="networkidle")
    expect(page.locator(".preview-review-note")).to_contain_text("No es inventario real")
    expect(page.locator(".homepage-collections-title")).to_have_text("Nuestras Colecciones")
    expect(page.locator("[data-home-category]")).to_have_count(3)
    expect(page.locator("[data-home-section]")).to_have_count(3)
    expect(page.locator(".homepage-product-open")).to_have_count(6)
    expect(page.locator("#homepageEditorialSections .commercialOldPrice")).to_have_count(2)
    expect(page.locator("#homepageEditorialSections .commercialPromoPrice")).to_have_count(2)
    assert page.locator("[data-home-category]").evaluate_all("els => els.map(e => e.dataset.homeCategory)") == ["CORSETS", "LENCERÍA", "BODYS"]
    images = page.locator("#homepageSlider img,#homepageCategoryTiles img,#homepageEditorialSections img")
    for image in images.all():
        image.scroll_into_view_if_needed()
    page.wait_for_function("[...document.querySelectorAll('#homepageSlider img,#homepageCategoryTiles img,#homepageEditorialSections img')].every(i => i.complete && i.naturalWidth > 0)")
    metrics = page.evaluate("""() => {
      const box = el => { const r = el.getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height}; };
      return {viewport:innerWidth, overflow:document.documentElement.scrollWidth > innerWidth,
        hero:box(document.querySelector('#homepageSlider')),
        tiles:[...document.querySelectorAll('[data-home-category]')].map(box),
        grid:box(document.querySelector('#homepageCategoryTiles')),
        photos:[...document.querySelectorAll('#homepageCategoryTiles img')].map(i => i.currentSrc),
        heroPhoto:document.querySelector('#homepageSlider img').currentSrc,
        sections:[...document.querySelectorAll('[data-home-section]')].map(section => ({
          title:section.querySelector('h2').textContent,
          display:getComputedStyle(section.querySelector('.homepage-product-list')).display,
          cards:[...section.querySelectorAll('.homepage-product-card')].map(box),
          priceSize:parseFloat(getComputedStyle(section.querySelector('.homepage-product-price')).fontSize),
          imageHeight:section.querySelector('.homepage-product-media').getBoundingClientRect().height
        }))};
    }""")
    assert metrics["viewport"] == width and not metrics["overflow"], metrics
    assert len(set(metrics["photos"])) == 3 and metrics["heroPhoto"] not in metrics["photos"]
    lead, left, right = metrics["tiles"]
    assert abs(lead["width"] - metrics["grid"]["width"]) < 2, metrics
    assert lead["width"] > lead["height"] * 1.5, "The lead must be horizontal"
    assert left["y"] > lead["y"] + lead["height"] - 1
    assert abs(left["y"] - right["y"]) < 2 and right["x"] > left["x"] + left["width"]
    assert abs(left["width"] - right["width"]) < 2
    assert [row["title"] for row in metrics["sections"]] == ["Más vendidos", "Promociones", "Ofertas especiales"]
    if width < 700:
        assert metrics["hero"]["height"] >= 460, metrics["hero"]
        assert metrics["hero"]["x"] >= 10 and metrics["hero"]["x"] + metrics["hero"]["width"] <= width - 10, metrics["hero"]
        for section in metrics["sections"]:
            first, second = section["cards"]
            assert section["display"] == "grid", "Mobile rail must become a two-column grid"
            assert abs(first["y"] - second["y"]) < 2 and second["x"] > first["x"]
            assert first["width"] >= 140 and abs(first["width"] - second["width"]) < 2
            assert section["imageHeight"] >= 180 and section["priceSize"] >= 15
    else:
        # Desktop uses the contained editorial banner; mobile keeps the tall portrait hero above.
        assert 330 <= metrics["hero"]["height"] <= 450, metrics["hero"]
    for name in ["CORSETS", "LENCERÍA", "BODYS"]:
        page.locator(f'[data-home-category="{name}"]').click()
        expect(page.locator("#grid .card")).to_have_count(2)
        expect(page.locator("#storefrontHomepage")).to_be_hidden()
        page.locator(".brandWordmark").click()
        expect(page.locator("#storefrontHomepage")).to_be_visible()
    page.locator('.homepage-product-open[data-home-product-id="00000000-0000-4000-8000-000000000002"]').click()
    expect(page.locator("#productDetailModal")).to_have_class(re.compile(r"\bopen\b"))
    expect(page.locator("#detailName")).to_contain_text(re.compile("Conjunto rubí", re.I))
    page.wait_for_function("document.querySelector('#detailImage').complete && document.querySelector('#detailImage').naturalWidth > 0")
    page.locator("#productDetailModal .detailHeaderBrand").click()
    expect(page.locator("#storefrontHomepage")).to_be_visible()
    assert not page.evaluate("document.documentElement.scrollWidth > innerWidth")
    assert not [request for request in denied if request["method"] not in ("GET", "HEAD")], denied
    assert not errors, errors
    result = {"width": width, "height": height, "metrics": metrics, "category_navigation": "PASS", "product_details": "PASS", "page_errors": errors, "write_attempts": 0}
    context.close()
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", required=True)
    parser.add_argument("--output")
    parser.add_argument("--chromium")
    args = parser.parse_args()
    parts = urlsplit(args.base_url)
    if parts.scheme not in ("http", "https") or not parts.netloc or parts.path not in ("", "/") or parts.query or parts.fragment:
        parser.error("Provide only the origin of the isolated preview build")
    with sync_playwright() as playwright:
        options = {"headless": True, "args": ["--no-sandbox"]}
        if args.chromium:
            options["executable_path"] = args.chromium
        browser = playwright.chromium.launch(**options)
        try:
            results = [verify(browser, args.base_url, *viewport) for viewport in [(360, 800), (390, 844), (430, 932), (1440, 1000)]]
        finally:
            browser.close()
    payload = json.dumps({"suite": "sandbox_editorial_design_browser", "status": "PASS", "results": results}, ensure_ascii=False, indent=2)
    print(payload, flush=True)
    if args.output:
        Path(args.output).write_text(payload + "\n", encoding="utf8")


if __name__ == "__main__":
    main()
