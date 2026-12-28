#!/usr/bin/env python3
"""Perfil de CPU del hilo principal del storefront (Chromium + CDP Profiler).

Uso:
  python3 tests/storefront_cpu_profile.py --url http://127.0.0.1:8130/ --label main --repeat 3

Captura desde el inicio de la navegación hasta `load` + 2 s, con la CPU
estrangulada 4x, y resume el tiempo propio (self time) por función y por URL.
No modifica ningún archivo ni envía datos: solo lectura del DOM público.
"""
import argparse, json, os, statistics, sys, time
from collections import defaultdict
from playwright.sync_api import sync_playwright

MOBILE = dict(viewport={"width": 412, "height": 915}, device_scale_factor=2.625,
              is_mobile=True, has_touch=True,
              user_agent="Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36")


def summarize(profile, start_us):
    nodes = {n["id"]: n for n in profile["nodes"]}
    samples = profile["samples"]
    deltas = profile["timeDeltas"]
    by_id = defaultdict(int)
    for i, sid in enumerate(samples):
        by_id[sid] += deltas[i] if i < len(deltas) else 0
    self_us = defaultdict(int)
    by_url = defaultdict(int)
    for nid, us in by_id.items():
        cf = nodes[nid]["callFrame"]
        name, url, line = cf["functionName"] or "(anonymous)", cf["url"], cf["lineNumber"] + 1
        short = url.split("/")[-1].split("?")[0] if url else "(html/inline)"
        if short == "index.html" or url.startswith("http") and "supabase" not in url and not url.startswith(("http://127", "http://localhost")):
            short = url.rsplit("/", 1)[-1].split("?")[0] if "/" in url else url
        self_us[f"{name} @ {short}:{line}"] += us
        by_url[short] += us
    top = sorted(self_us.items(), key=lambda kv: -kv[1])[:25]
    urls = sorted(by_url.items(), key=lambda kv: -kv[1])[:10]
    return {"top_functions_ms": [(k, round(v / 1000, 1)) for k, v in top],
            "by_script_ms": [(k, round(v / 1000, 1)) for k, v in urls]}


def run(p, url, throttle, wait_after):
    browser = p.chromium.launch(args=["--disable-gpu"])
    ctx = browser.new_context(**MOBILE)
    page = ctx.new_page()
    cdp = ctx.new_cdp_session(page)
    if throttle > 1:
        cdp.send("Emulation.setCPUThrottlingRate", {"rate": throttle})
    cdp.send("Profiler.enable")
    cdp.send("Profiler.setSamplingInterval", {"interval": 200})
    cdp.send("Profiler.start")
    page.goto(url, wait_until="load", timeout=90000)
    load_ms = page.evaluate("performance.getEntriesByType('navigation')[0].loadEventEnd")
    page.wait_for_timeout(int(wait_after * 1000))
    prof = cdp.send("Profiler.stop")["profile"]
    res = summarize(prof, 0)
    res["load_ms"] = round(load_ms)
    res["cards"] = page.evaluate("document.querySelectorAll('#grid .card').length")
    res["grid_display"] = page.evaluate("getComputedStyle(document.getElementById('grid')).display")
    browser.close()
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", required=True)
    ap.add_argument("--label", default="run")
    ap.add_argument("--repeat", type=int, default=3)
    ap.add_argument("--throttle", type=float, default=4)
    ap.add_argument("--wait-after", type=float, default=2)
    ap.add_argument("--out", default=None)
    a = ap.parse_args()
    runs = []
    with sync_playwright() as p:
        for i in range(a.repeat):
            r = run(p, a.url, a.throttle, a.wait_after)
            r["run"] = i
            runs.append(r)
            print(f"### {a.label} run {i} load={r['load_ms']} cards={r['cards']} grid={r['grid_display']}", flush=True)
    agg = defaultdict(float)
    for r in runs:
        for k, v in r["top_functions_ms"]:
            agg[k] += v
    top = sorted(agg.items(), key=lambda kv: -kv[1])[:30]
    print(f"### {a.label} TOP (media de {a.repeat} ejecuciones, ms de CPU estrangulada 4x)")
    for k, v in top:
        print(f"{v / a.repeat:9.1f}  {k}")
    bscript = defaultdict(float)
    for r in runs:
        for k, v in r["by_script_ms"]:
            bscript[k] += v
    print(f"### {a.label} POR ARCHIVO")
    for k, v in sorted(bscript.items(), key=lambda kv: -kv[1])[:10]:
        print(f"{v / a.repeat:9.1f}  {k}")
    if a.out:
        json.dump({"label": a.label, "runs": runs, "top": top}, open(a.out, "w"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    sys.exit(main())
