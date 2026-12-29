#!/usr/bin/env python3
"""Browser regression (Desktop + Android) for the Sandbox homepage editor:
- Loads real Sandbox 3-section config (without legacy favorites row) cleanly
- Enables Save button on real edits (banner, mobile image, category, section order, visibility)
- Same-user TOKEN_REFRESHED during in-flight save does NOT silently abort save
- Saves 4-section contract (favorites inactive, sort_order 99) and persists across page reload
- Stale save response does NOT overwrite newer concurrent edits (keeps dirty=true)
- RPC error shows clear error message and preserves draft + dirty state
- preview=local saves and recovers localStorage draft across reload
"""

import http.server
import json
import os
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


MOCK_SUPABASE_JS = r"""
(() => {
  const INITIAL_3_SECTION_CONFIG = {
    version: 1,
    slide_interval_ms: 7000,
    banners: [{
      id: "11111111-1111-4111-8111-111111111111",
      title: "Portada inicial Sandbox",
      subtitle: "Subtitulo original",
      image_url: "https://xfrxvpzmderenmudegqt.supabase.co/storage/v1/object/public/sirevya-sandbox-admin/homepage/hero-desktop.webp",
      mobile_image_url: "https://xfrxvpzmderenmudegqt.supabase.co/storage/v1/object/public/sirevya-sandbox-admin/homepage/hero-mobile.webp",
      alt_text: "Hero inicial",
      button_label: "Ver catalogo",
      link_type: "catalog",
      link_product_id: null,
      link_category_id: null,
      link_section_key: null,
      external_url: "",
      sort_order: 0,
      active: true
    }],
    categories: [{
      category_id: "10",
      display_name: "Corsets",
      image_url: "https://xfrxvpzmderenmudegqt.supabase.co/storage/v1/object/public/sirevya-sandbox-admin/homepage/cat-10.webp",
      alt_text: "Corsets",
      is_featured: true,
      sort_order: 0,
      active: true
    }],
    sections: [
      {
        key: "best_sellers",
        title: "Seleccion del catalogo",
        active: true,
        layout: "rail",
        sort_order: 0,
        product_ids: ["6bd4bdc0-3b5b-4d3a-99b0-9d4392b226c1"],
        product_limit: 6,
        show_view_more: true
      },
      {
        key: "promotions",
        title: "Promociones",
        active: false,
        layout: "rail",
        sort_order: 1,
        product_ids: [],
        product_limit: 6,
        show_view_more: false
      },
      {
        key: "special_offers",
        title: "Ofertas especiales",
        active: false,
        layout: "rail",
        sort_order: 2,
        product_ids: [],
        product_limit: 6,
        show_view_more: false
      }
    ],
    presentation: {
      "11111111-1111-4111-8111-111111111111": {
        desktop: { aspect_ratio: "wide", object_fit: "cover", object_position: "50% 50%" },
        mobile: { aspect_ratio: "portrait", object_fit: "cover", object_position: "50% 50%" }
      }
    }
  };

  const STORE_KEY = "__sirevya_mock_sandbox_db_v1";
  function readDb() {
    const raw = window.sessionStorage.getItem(STORE_KEY);
    return raw ? JSON.parse(raw) : JSON.parse(JSON.stringify(INITIAL_3_SECTION_CONFIG));
  }
  function writeDb(cfg) {
    window.sessionStorage.setItem(STORE_KEY, JSON.stringify(cfg));
  }
  if (!window.sessionStorage.getItem(STORE_KEY)) writeDb(INITIAL_3_SECTION_CONFIG);

  const authListeners = [];
  const fakeSession = {
    access_token: "token-v1",
    user: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", email: "admin-sandbox@sirevya.test" }
  };

  window.__mockControls = {
    saveMode: "ok", // "ok" | "token_refresh" | "stale_edit" | "error"
    saveCalls: 0,
    lastSavedPayload: null,
    triggerTokenRefresh() {
      const refreshed = { ...fakeSession, access_token: "token-v2-" + Date.now() };
      for (const cb of authListeners) cb("TOKEN_REFRESHED", refreshed);
    }
  };

  window.supabase = {
    createClient(url) {
      return {
        supabaseUrl: url,
        auth: {
          onAuthStateChange(cb) {
            authListeners.push(cb);
            return { data: { subscription: { unsubscribe() {} } } };
          },
          async getSession() {
            return { data: { session: fakeSession }, error: null };
          },
          async signInWithPassword() {
            return { data: { session: fakeSession }, error: null };
          },
          async signOut() {
            for (const cb of authListeners) cb("SIGNED_OUT", null);
            return { error: null };
          }
        },
        async rpc(name, params) {
          if (name === "admin_get_homepage_config") {
            return { data: readDb(), error: null };
          }
          if (name === "admin_get_homepage_category_options") {
            return { data: [{ category_id: "10", name: "Corsets", sort_order: 0 }], error: null };
          }
          if (name === "admin_save_homepage_config") {
            window.__mockControls.saveCalls += 1;
            const cfg = JSON.parse(JSON.stringify(params.p_config));
            if (window.__mockControls.saveMode === "error") {
              return { data: null, error: { message: "STOREFRONT_HOMEPAGE_ADMIN_REQUIRED" } };
            }
            if (!Array.isArray(cfg.sections) || cfg.sections.length !== 4) {
              return { data: null, error: { message: "STOREFRONT_HOMEPAGE_CONFIG_INVALID_ROOT" } };
            }
            if (window.__mockControls.saveMode === "token_refresh") {
              window.__mockControls.triggerTokenRefresh();
              await new Promise(r => setTimeout(r, 60));
            }
            if (window.__mockControls.saveMode === "stale_edit") {
              await new Promise(r => setTimeout(r, 120));
            }
            writeDb(cfg);
            window.__mockControls.lastSavedPayload = cfg;
            return { data: cfg, error: null };
          }
          return { data: [], error: null };
        }
      };
    }
  };
})();
"""


def run_viewport_suite(browser, base_url, label, viewport):
    context = browser.new_context(viewport=viewport)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda err: errors.append(f"pageerror: {err}"))

    # Inject deterministic in-memory Sandbox RPC mock before page scripts and block external CDN/Supabase network
    page.add_init_script(MOCK_SUPABASE_JS)
    page.route("**/*supabase*", lambda route: route.abort())

    page.goto(f"{base_url}/sandbox/_admin.html", wait_until="domcontentloaded", timeout=20000)
    page.wait_for_selector("#save-button", state="visible", timeout=15000)
    page.wait_for_function("() => document.querySelector('#editor-content')?.children.length > 0", timeout=15000)
    page.wait_for_function("() => (document.querySelector('#dirty-label')?.textContent || '').includes('Sin cambios pendientes')", timeout=15000)

    # 1) Loaded 3-section Sandbox config cleanly; Save button starts disabled
    assert page.locator("#save-button").is_disabled(), f"[{label}] Save should start disabled"
    assert "Sin cambios pendientes" in page.locator("#dirty-label").inner_text(), f"[{label}] Unexpected initial dirty label"

    # 1b) Native color picker change (input + change, HEX synced by code) must mark the draft dirty
    page.evaluate(
        "() => { const c = document.querySelector('input[type=\"color\"][data-cta-style-color=\"fill\"]');"
        " c.value = '#1a2b3c'; c.dispatchEvent(new Event('input', { bubbles: true }));"
        " c.dispatchEvent(new Event('change', { bubbles: true })); }"
    )
    assert not page.locator("#save-button").is_disabled(), f"[{label}] Save must enable after the CTA color picker changes"
    assert "Cambios sin guardar" in page.locator("#dirty-label").inner_text(), f"[{label}] Color picker change must mark dirty"
    assert page.evaluate("() => document.querySelector('[data-cta-style-hex=\"fill\"]').value") == "#1a2b3c", f"[{label}] HEX must stay synced"
    page.reload(wait_until="domcontentloaded")
    page.wait_for_function("() => (document.querySelector('#dirty-label')?.textContent || '').includes('Sin cambios pendientes')", timeout=15000)

    # 2) Edit banner title, mobile image, category name, section visibility & order -> Save enables
    title_input = page.locator("[data-collection='banners'][data-index='0'][data-field='title']")
    title_input.fill("Portada actualizada Sandbox")
    mobile_input = page.locator("[data-collection='banners'][data-index='0'][data-field='mobile_image_url']")
    mobile_input.fill("https://xfrxvpzmderenmudegqt.supabase.co/storage/v1/object/public/sirevya-sandbox-admin/homepage/hero-mobile-v2.webp")
    cat_input = page.locator("[data-collection='categories'][data-index='0'][data-field='display_name']")
    cat_input.fill("Corsets Exclusivos")
    promo_active = page.locator("[data-collection='sections'][data-index='1'][data-field='active']")
    promo_active.check()
    # Move first section down to test section ordering
    page.locator("button[data-action='move-down'][data-collection='sections'][data-index='0']").click()

    assert not page.locator("#save-button").is_disabled(), f"[{label}] Save must enable after edits"
    assert "Cambios sin guardar" in page.locator("#dirty-label").inner_text(), f"[{label}] Dirty label must show unsaved changes"

    # 3) Save while same-user TOKEN_REFRESHED fires mid-flight -> MUST succeed & confirm
    page.evaluate("() => { window.__mockControls.saveMode = 'token_refresh'; }")
    page.locator("#save-button").click()
    page.wait_for_function(
        "() => (document.querySelector('#editor-status')?.textContent || '').includes('Portada guardada y verificada')",
        timeout=15000,
    )
    assert page.locator("#save-button").is_disabled(), f"[{label}] Save should disable after verified save"
    saved = page.evaluate("() => window.__mockControls.lastSavedPayload")
    assert saved is not None and len(saved["sections"]) == 4, f"[{label}] Saved payload must contain 4 sections"
    fav = [s for s in saved["sections"] if s["key"] == "favorites"][0]
    assert fav["active"] is False and fav["sort_order"] == 99, f"[{label}] Legacy favorites row must remain inactive"
    assert saved["banners"][0]["title"] == "Portada actualizada Sandbox"
    assert saved["categories"][0]["display_name"] == "Corsets Exclusivos"

    # 4) Reload page -> saved changes MUST persist
    page.reload(wait_until="domcontentloaded", timeout=20000)
    page.wait_for_function("() => document.querySelector('#editor-content')?.children.length > 0", timeout=15000)
    page.wait_for_function("() => (document.querySelector('#dirty-label')?.textContent || '').includes('Sin cambios pendientes')", timeout=15000)
    assert page.locator("[data-collection='banners'][data-index='0'][data-field='title']").input_value() == "Portada actualizada Sandbox"
    assert page.locator("[data-collection='categories'][data-index='0'][data-field='display_name']").input_value() == "Corsets Exclusivos"
    assert page.locator("#save-button").is_disabled(), f"[{label}] Save must be disabled after clean reload"

    # 4b) Hide the overlaid category label when the image already contains its own title.
    name_toggle = page.locator("[data-collection='categories'][data-index='0'][data-field='show_name']")
    assert name_toggle.is_checked(), f"[{label}] Existing category label should be visible by default"
    name_toggle.uncheck()
    name_input = page.locator("[data-collection='categories'][data-index='0'][data-field='display_name']")
    assert name_input.is_disabled() and name_input.input_value() == "", f"[{label}] Hidden label input should be blank and disabled"
    page.locator("#save-button").click()
    page.wait_for_function(
        "() => (document.querySelector('#editor-status')?.textContent || '').includes('Portada guardada y verificada')",
        timeout=15000,
    )
    hidden_saved = page.evaluate("() => window.__mockControls.lastSavedPayload.categories[0].display_name")
    assert hidden_saved == "\u200b", f"[{label}] Hidden state must persist using the invisible compatibility marker"
    page.reload(wait_until="domcontentloaded", timeout=20000)
    page.wait_for_function("() => document.querySelector('#editor-content')?.children.length > 0", timeout=15000)
    name_toggle = page.locator("[data-collection='categories'][data-index='0'][data-field='show_name']")
    name_input = page.locator("[data-collection='categories'][data-index='0'][data-field='display_name']")
    assert not name_toggle.is_checked(), f"[{label}] Hidden-label state must persist after reload"
    assert name_input.is_disabled() and name_input.input_value() == "", f"[{label}] Hidden label should remain blank after reload"
    name_toggle.check()
    assert name_input.is_enabled() and name_input.input_value() == "Corsets", f"[{label}] Re-enabling the label should restore the catalog category name"

    # 5) Stale response protection: edit during in-flight save -> older response must NOT clear dirty or overwrite newer edit
    page.locator("[data-collection='banners'][data-index='0'][data-field='title']").fill("Version 1 en vuelo")
    page.evaluate("() => { window.__mockControls.saveMode = 'stale_edit'; }")
    page.locator("#save-button").click()
    page.wait_for_timeout(30)
    page.locator("[data-collection='banners'][data-index='0'][data-field='title']").fill("Version 2 mas reciente")
    page.wait_for_function(
        "() => (document.querySelector('#editor-status')?.textContent || '').includes('hay cambios nuevos')",
        timeout=15000,
    )
    assert page.locator("[data-collection='banners'][data-index='0'][data-field='title']").input_value() == "Version 2 mas reciente"
    assert not page.locator("#save-button").is_disabled(), f"[{label}] Save must remain enabled when newer edits arrived mid-save"

    # 6) RPC failure -> clear error message, draft preserved, Save stays enabled
    page.evaluate("() => { window.__mockControls.saveMode = 'error'; }")
    page.locator("#save-button").click()
    page.wait_for_function(
        "() => (document.querySelector('#editor-status')?.textContent || '').includes('No se confirmó el guardado')",
        timeout=15000,
    )
    assert page.locator("[data-collection='banners'][data-index='0'][data-field='title']").input_value() == "Version 2 mas reciente"
    assert not page.locator("#save-button").is_disabled(), f"[{label}] Save must stay enabled after failed RPC"
    assert not errors, f"[{label}] Unexpected page errors: {errors}"
    context.close()
    print(f"PASS [{label}] connected Sandbox editor: 3-section load, dirty/Save, TOKEN_REFRESHED, reload persistence, stale-response guard, RPC error handling")


def run_local_draft_suite(browser, base_url):
    context = browser.new_context(viewport={"width": 1366, "height": 900})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda err: errors.append(f"pageerror: {err}"))
    page.goto(f"{base_url}/sandbox/_admin.html?preview=local", wait_until="domcontentloaded", timeout=20000)
    page.wait_for_function("() => document.querySelector('#editor-content')?.children.length > 0", timeout=15000)
    title_input = page.locator("[data-collection='banners'][data-index='0'][data-field='title']")
    title_input.fill("Borrador local persistente")
    assert not page.locator("#local-save-button").is_disabled()
    page.locator("#local-save-button").click()
    assert page.locator("#local-save-button").is_disabled()
    page.reload(wait_until="domcontentloaded", timeout=20000)
    page.wait_for_function("() => document.querySelector('#editor-content')?.children.length > 0", timeout=15000)
    assert page.locator("[data-collection='banners'][data-index='0'][data-field='title']").input_value() == "Borrador local persistente"
    assert not errors, f"[local] Unexpected page errors: {errors}"
    context.close()
    print("PASS [local] preview=local draft save and reload recovery")


def main():
    httpd, port = start_server()
    base_url = f"http://127.0.0.1:{port}"
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            run_viewport_suite(browser, base_url, "Desktop 1366x900", {"width": 1366, "height": 900})
            run_viewport_suite(browser, base_url, "Android 390x844", {"width": 390, "height": 844})
            run_local_draft_suite(browser, base_url)
            browser.close()
    finally:
        httpd.shutdown()


if __name__ == "__main__":
    main()
