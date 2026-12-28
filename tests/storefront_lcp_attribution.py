#!/usr/bin/env python3
"""Atribuye el elemento LCP, su tiempo y la fase de red (TTFB/FCP/LCP) de la portada.

Uso: python3 tests/storefront_lcp_attribution.py --url http://127.0.0.1:8130/ --label main --repeat 2
"""
import argparse, json, sys
from playwright.sync_api import sync_playwright

MOBILE = dict(viewport={"width": 412, "height": 915}, device_scale_factor=2.625,
              is_mobile=True, has_touch=True,
              user_agent="Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36")
INIT = """
window.__lcp=null;window.__cls=0;
new PerformanceObserver(l=>{const e=l.getEntries().at(-1);const el=e.element;
 window.__lcp={t:Math.round(e.startTime),size:e.size,tag:el?el.tagName:null,cls:el?el.className:null,
 src:el?(el.currentSrc||el.src||''):null,id:el?el.id:null,text:el&&el.textContent?el.textContent.trim().slice(0,80):null,
 html:el?el.outerHTML.slice(0,200):null};}).observe({type:'largest-contentful-paint',buffered:true});
new PerformanceObserver(l=>{for(const e of l.getEntries())if(!e.hadRecentInput)window.__cls+=e.value;}).observe({type:'layout-shift',buffered:true});
"""


def run(p, url, throttle, wait):
    b = p.chromium.launch(args=["--disable-gpu"])
    ctx = b.new_context(**MOBILE)
    ctx.add_init_script(INIT)
    page = ctx.new_page()
    if throttle > 1:
        page.context.new_cdp_session(page).send("Emulation.setCPUThrottlingRate", {"rate": throttle})
    page.goto(url, wait_until="load", timeout=90000)
    page.wait_for_timeout(int(wait * 1000))
    r = page.evaluate("""() => { const n = performance.getEntriesByType('navigation')[0];
      const res = performance.getEntriesByType('resource').map(x=>({n:x.name.split('?')[0].split('/').pop().slice(0,50), start:Math.round(x.startTime), dur:Math.round(x.duration), size:x.transferSize}));
      return {lcp: window.__lcp, cls: Math.round(window.__cls*1000)/1000, ttfb: Math.round(n.responseStart), fcp: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime||0),
        dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd), html_bytes: n.transferSize,
        rpc: res.filter(x=>x.n.startsWith('rpc')).slice(0,20), imgs: res.filter(x=>/\.(jpg|jpeg|png|webp)$/i.test(x.n)||x.n.startsWith('products')).slice(0,15)}; }""")
    b.close()
    return r


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", required=True)
    ap.add_argument("--label", default="run")
    ap.add_argument("--repeat", type=int, default=2)
    ap.add_argument("--throttle", type=float, default=4)
    ap.add_argument("--wait", type=float, default=2.5)
    a = ap.parse_args()
    with sync_playwright() as p:
        for i in range(a.repeat):
            r = run(p, a.url, a.throttle, a.wait)
            print(f"### {a.label} run {i}")
            print("nav", {k: r[k] for k in ("ttfb", "fcp", "dcl", "load", "cls", "html_bytes")})
            print("lcp", r["lcp"])
            print("rpc", [(x["n"][:38], x["start"], x["dur"]) for x in r["rpc"]][:14])
            print("imgs", [(x["n"][:38], x["start"], x["dur"], x["size"]) for x in r["imgs"]][:10])


if __name__ == "__main__":
    sys.exit(main())
