#!/usr/bin/env python3
"""Sirevya storefront performance audit (Chromium, mobile and desktop emulation).

Loads a storefront URL, waits for the real catalog, then measures:
  - load timings (TTFB, DOMContentLoaded, load, FCP, LCP), long tasks and blocking time
  - request count and transfer bytes by resource type (duplicate RPCs included)
  - style recalculation / layout count, DOM node count, JS heap
  - frame intervals during a native vertical scroll
  - brush -> photo swap latency and frame intervals during the photo animation

Usage:
  python3 tests/storefront_performance_audit.py --url http://127.0.0.1:8123/ --label branch --repeat 3
Outputs one JSON line per run and a summary line "SUMMARY <label> <profile> <json>".
Read-only: the storefront only performs public catalog reads.
"""
from __future__ import annotations

import argparse
import json
import statistics
import sys
import time
from collections import Counter

from playwright.sync_api import sync_playwright

MOBILE = {
    "viewport": {"width": 412, "height": 915},
    "device_scale_factor": 2.625,
    "is_mobile": True,
    "has_touch": True,
    "user_agent": "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
}

OBSERVERS = r"""
window.__perf = { lcp: 0, fcp: 0, longTasks: [], cls: 0, frames: [], swap: [] };
try {
  new PerformanceObserver(list => {
    for (const e of list.getEntries()) window.__perf.lcp = Math.max(window.__perf.lcp, e.startTime + (e.renderTime || 0));
  }).observe({ type: 'largest-contentful-paint', buffered: true });
} catch (e) {}
try {
  new PerformanceObserver(list => {
    for (const e of list.getEntries()) if (e.name === 'first-contentful-paint') window.__perf.fcp = e.startTime;
  }).observe({ type: 'paint', buffered: true });
} catch (e) {}
try {
  new PerformanceObserver(list => {
    for (const e of list.getEntries()) window.__perf.longTasks.push({ start: e.startTime, dur: e.duration });
  }).observe({ type: 'longtask', buffered: true });
} catch (e) {}
try {
  new PerformanceObserver(list => {
    for (const e of list.getEntries()) if (!e.hadRecentInput) window.__perf.cls += e.value;
  }).observe({ type: 'layout-shift', buffered: true });
} catch (e) {}
window.__frameProbe = (ms) => new Promise(resolve => {
  const out = []; let last = 0; const t0 = performance.now();
  function step(t) {
    if (last) out.push(t - last);
    last = t;
    if (t - t0 < ms) requestAnimationFrame(step); else resolve(out);
  }
  requestAnimationFrame(step);
});
// Latency from brush to a new photo element being visible (data-index change + src change).
window.__watchSwaps = () => {
  window.__swapStart = performance.now();
  const grid = document.getElementById('grid');
  if (!grid) return;
  const mo = new MutationObserver(() => {
    const photos = [...grid.querySelectorAll('.photo')].filter(p => p.dataset.index === '1');
    if (photos.length && !photos[0].__seenSwap) {
      photos[0].__seenSwap = true;
      const img = photos[0].querySelector('img');
      const imgReady = () => window.__perf.swap.push({ total: performance.now() - window.__swapStart, decode: img ? img.decode ? 0 : 0 : 0 });
      img && img.complete && img.naturalWidth ? imgReady() : (img && img.addEventListener('load', imgReady, { once: true }));
    }
  });
  mo.observe(grid, { subtree: true, attributes: true, attributeFilter: ['data-index', 'src'] });
};
"""


def pct(values, p):
    if not values:
        return 0.0
    values = sorted(values)
    idx = min(len(values) - 1, max(0, int(round((p / 100) * (len(values) - 1)))))
    return round(values[idx], 2)


def run(url, profile, repeat, throttle):
    results = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path="/usr/bin/chromium", args=["--no-sandbox"])
        for i in range(repeat):
            ctx_kwargs = dict(MOBILE) if profile == "mobile" else {"viewport": {"width": 1366, "height": 860}}
            ctx = browser.new_context(**ctx_kwargs)
            page = ctx.new_page()
            requests = []
            page.on("request", lambda r: requests.append(r.url))
            cdp = ctx.new_cdp_session(page)
            cdp.send("Network.enable")
            cdp.send("Performance.enable")
            sizes = {}
            page.on("response", lambda r: sizes.__setitem__(r.url, (r.headers.get("content-length") and int(r.headers["content-length"])) or 0))
            page.add_init_script(OBSERVERS)
            if throttle:
                cdp.send("Emulation.setCPUThrottlingRate", {"rate": 4})
            t0 = time.time()
            page.goto(url, wait_until="load", timeout=90000)
            load_s = time.time() - t0
            page.wait_for_function("document.querySelectorAll('#grid .card').length > 0", timeout=60000)
            # Vista de catálogo real: en la portada #grid está oculto y las tarjetas visibles
            # las pinta el carrusel editorial; se mide el roce sobre el catálogo real.
            nav_time = page.evaluate("() => ({load: performance.getEntriesByType('navigation')[0].loadEventEnd, dcl: performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd, ttfb: performance.getEntriesByType('navigation')[0].responseStart})")
            cards = page.evaluate("document.querySelectorAll('#grid .card').length")
            page.wait_for_timeout(2500)
            nav = page.evaluate("""() => { const n = performance.getEntriesByType('navigation')[0];
              return { ttfb: n.responseStart, dcl: n.domContentLoadedEventEnd, load: n.loadEventEnd, transfer: n.transferSize }; }""")
            perf = page.evaluate("() => window.__perf")
            metrics = {m["name"]: m["value"] for m in cdp.send("Performance.getMetrics")["metrics"]}
            # Native vertical scroll: 1600 px with 16 steps.
            scroll_frames = page.evaluate("""async () => {
              const probe = window.__frameProbe(1500);
              let y = 0;
              for (let i = 0; i < 16; i++) { y += 100; window.scrollTo(0, y); await new Promise(r => requestAnimationFrame(r)); }
              return probe; }""")
            page.evaluate("window.scrollTo(0, 0)")
            page.wait_for_timeout(300)
            t_cat = time.time()
            try:
                page.goto(url.rstrip("/") + "/categorias/corsets/", wait_until="load", timeout=60000)
                page.wait_for_function("(() => { const p = document.querySelector('#grid .card .photo'); return p && p.getBoundingClientRect().width > 0; })()", timeout=60000)
                cat_load = round(time.time() - t_cat, 2)
            except Exception:
                cat_load = -1
            page.wait_for_timeout(500)
            # Brush one visible card and measure swap latency + frames during the animation.
            page.evaluate("window.__watchSwaps()")
            swap = page.evaluate("""async () => {
              const card = [...document.querySelectorAll('#grid .card .photo')].find(p => p.getBoundingClientRect().width > 0);
              if (!card) return null;
              const r = card.getBoundingClientRect();
              const x = r.left + r.width / 2, y = r.top + r.height / 2;
              const touch = (type, tx, ty) => {
                const t = new Touch({ identifier: 7, target: card, clientX: tx, clientY: ty });
                const ev = new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === 'touchend' ? [] : [t], changedTouches: [t], targetTouches: [] });
                card.dispatchEvent(ev);
              };
              const frames = window.__frameProbe(1300);
              const t0 = performance.now();
              const tMove = performance.now();
              touch('touchstart', x, y);
              touch('touchmove', x - 5, y);
              const evStart = performance.now() - tMove;
              // Latencia hasta que la tarjeta muestra la foto 2 con su nueva imagen cargada.
              let swapLatency = -1;
              for (let i = 0; i < 120; i++) {
                if (card.dataset.index === '1') {
                  const im = card.querySelector('img');
                  if (im && im.complete && im.naturalWidth > 0) { swapLatency = performance.now() - tMove; break; }
                }
                await new Promise(r => requestAnimationFrame(r));
              }
              window.__perf.swap.push({ total: swapLatency });
              const fr = await frames;
              touch('touchend', x - 5, y);
              await new Promise(r => setTimeout(r, 50));
              return { eventCost: evStart, frames: fr, swaps: window.__perf.swap }; }""")
            rpc = Counter(u.split("/rpc/")[1].split("?")[0] for u in requests if "/rpc/" in u)
            lt = [t["dur"] for t in perf["longTasks"]]
            long_after_load = [t["dur"] for t in perf["longTasks"] if t["start"] > nav["load"]]
            scroll_jank = [f for f in scroll_frames if f > 33.4]
            brush_frames = (swap or {}).get("frames", [])
            brush_jank = [f for f in brush_frames if f > 33.4]
            res = {
                "run": i,
                "profile": profile,
                "ttfb_ms": round(nav["ttfb"]),
                "fcp_ms": round(perf["fcp"]),
                "lcp_ms": round(perf["lcp"]),
                "dcl_ms": round(nav["dcl"]),
                "load_ms": round(nav["load"]),
                "wait_load_s": round(load_s, 2),
                "cls": round(perf["cls"], 4),
                "long_tasks": len(lt),
                "long_tasks_total_ms": round(sum(lt)),
                "long_tasks_after_load": len(long_after_load),
                "long_tasks_after_load_ms": round(sum(long_after_load)),
                "requests": len(requests),
                "rpc_requests": sum(rpc.values()),
                "duplicate_rpc": {k: v for k, v in rpc.items() if v > 1},
                "cards": cards,
                "layout_count": int(metrics.get("LayoutCount", 0)),
                "recalc_style_count": int(metrics.get("RecalcStyleCount", 0)),
                "nodes": int(metrics.get("Nodes", 0)),
                "js_event_listeners": int(metrics.get("JSEventListeners", 0)),
                "script_duration_s": round(metrics.get("ScriptDuration", 0), 2),
                "task_duration_s": round(metrics.get("TaskDuration", 0), 2),
                "scroll_frames": len(scroll_frames),
                "scroll_janky_frames": len(scroll_jank),
                "scroll_p95_frame_ms": pct(scroll_frames, 95),
                "brush_event_cost_ms": round((swap or {}).get("eventCost", -1), 2),
                "brush_swap_latency_ms": round((swap or {}).get("swaps", [{}])[0].get("total", -1), 1) if swap and swap.get("swaps") else None,
                "brush_frames": len(brush_frames),
                "brush_janky_frames": len(brush_jank),
                "brush_p95_frame_ms": pct(brush_frames, 95),
                "category_load_s": cat_load,
                "image_requests": sum(1 for u in requests if u.split("?")[0].lower().endswith((".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif"))),
            }
            results.append(res)
            print("RUN", json.dumps(res), flush=True)
            ctx.close()
        browser.close()
    keys = [k for k in results[0] if isinstance(results[0][k], (int, float)) and k not in ("run", "cards")]
    summary = {"profile": profile, "runs": repeat, "cards": results[0]["cards"]}
    for k in keys:
        vals = [r[k] for r in results if r[k] is not None and r[k] >= 0]
        summary[k + "_median"] = round(statistics.median(vals), 2) if vals else None
    print("SUMMARY", json.dumps(summary))
    return summary


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://127.0.0.1:8123/")
    ap.add_argument("--label", default="branch")
    ap.add_argument("--profile", choices=["mobile", "desktop", "both"], default="both")
    ap.add_argument("--repeat", type=int, default=3)
    ap.add_argument("--no-throttle", action="store_true")
    a = ap.parse_args()
    profiles = ["mobile", "desktop"] if a.profile == "both" else [a.profile]
    for prof in profiles:
        print(f"### {a.label} {prof}")
        run(a.url, prof, a.repeat, not a.no_throttle)
        sys.stdout.flush()
