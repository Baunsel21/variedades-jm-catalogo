#!/usr/bin/env python3
"""Read-only pixel audit of Sirevya's production product photos.

Downloads public image URLs through the storefront image Worker, detects clear
uniform letterbox margins, writes a CSV/JSON report, contact sheets and
candidate crops. It NEVER uploads, overwrites or deletes production images.
"""
from __future__ import annotations

import csv
import io
import json
import math
import os
import re
import sys
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from urllib.parse import quote

import requests
from PIL import Image, ImageDraw, ImageFont, ImageOps, ImageStat
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

ROOT = Path("photo-audit-output")
ROOT.mkdir(exist_ok=True)
ORIGINALS_DIR = ROOT / "originales"
ORIGINALS_DIR.mkdir(exist_ok=True)
CANDIDATE_DIR = ROOT / "candidate_crops"
CANDIDATE_DIR.mkdir(exist_ok=True)
CONTACT_DIR = ROOT / "contact_sheets"
CONTACT_DIR.mkdir(exist_ok=True)

BASE_URL = os.environ.get("IMAGE_WORKER_URL", "https://sirevya-images.variedadesjm99.workers.dev").rstrip("/")
MANIFEST_PATH = Path("scripts/product_photo_audit_manifest.json")
TILE_W, TILE_H = 190, 238
COLS, ROWS = 5, 10
WHITE = (255, 255, 255)
DARK = (30, 30, 30)


def session() -> requests.Session:
    s = requests.Session()
    retry = Retry(total=3, connect=3, read=3, backoff_factor=0.7,
                  status_forcelist=(408, 425, 429, 500, 502, 503, 504),
                  allowed_methods=frozenset(["GET"]))
    s.mount("https://", HTTPAdapter(max_retries=retry, pool_connections=10, pool_maxsize=10))
    s.headers.update({"User-Agent": "Sirevya-Product-Image-Audit/1.0"})
    return s


def fetch_one(item: dict) -> tuple[dict, bytes | None, str | None]:
    url = BASE_URL + "/" + quote(item["path"].lstrip("/"), safe="/")
    try:
        response = session().get(url, timeout=(12, 35))
        response.raise_for_status()
        content_type = response.headers.get("content-type", "").lower()
        if not content_type.startswith("image/") and not response.content.startswith((b"\xff\xd8", b"\x89PNG", b"RIFF")):
            return item, None, f"Respuesta no reconocida como imagen ({content_type or 'sin Content-Type'})"
        return item, response.content, None
    except Exception as exc:
        return item, None, f"{type(exc).__name__}: {exc}"


def line_colour_kind(line):
    """Return 'black', 'white', 'transparent', or None for a near-solid edge line."""
    import numpy as np
    arr = np.asarray(line).astype("int16")
    if arr.ndim == 1:
        return None
    if arr.shape[-1] == 4:
        alpha = arr[:, 3]
        if float((alpha <= 3).mean()) >= 0.995:
            return "transparent"
        arr = arr[:, :3]
    if arr.shape[-1] != 3:
        return None
    # Require almost the entire scanline to be neutral and near the same extreme.
    grey = arr.max(axis=1) - arr.min(axis=1)
    neutral = grey <= 9
    black = (arr.max(axis=1) <= 22) & neutral
    white = (arr.min(axis=1) >= 246) & neutral
    if float(black.mean()) >= 0.992:
        return "black"
    if float(white.mean()) >= 0.992:
        return "white"
    return None


def edge_run(image: Image.Image, side: str) -> tuple[int, str | None]:
    """Detect only a clear continuous neutral bar at one edge; conservative limits."""
    import numpy as np
    arr = np.asarray(image)
    w, h = image.size
    horizontal = side in ("top", "bottom")
    length = h if horizontal else w
    scan = arr if horizontal else np.transpose(arr, (1, 0, 2))
    if side in ("bottom", "right"):
        scan = scan[::-1]
    max_run = min(int(length * 0.18), length - 2)
    if max_run < 5:
        return 0, None
    colour = None
    run = 0
    for index in range(max_run):
        current = line_colour_kind(scan[index])
        if current is None:
            break
        if colour is None:
            colour = current
        if current != colour:
            break
        run += 1
    minimum = max(8, int(length * 0.012))
    if run < minimum:
        return 0, None
    # A bar should stop abruptly: the first line after it must cease to be uniform.
    if run < length and line_colour_kind(scan[run]) is not None:
        return 0, None
    # Avoid cropping a very large blank studio background as if it were letterboxing.
    if run > int(length * 0.15):
        return 0, None
    return run, colour


def detect_borders(image: Image.Image) -> dict:
    bands = {}
    for side in ("top", "bottom", "left", "right"):
        px, colour = edge_run(image, side)
        if px:
            bands[side] = {"px": px, "colour": colour}
    w, h = image.size
    left = bands.get("left", {}).get("px", 0)
    right = bands.get("right", {}).get("px", 0)
    top = bands.get("top", {}).get("px", 0)
    bottom = bands.get("bottom", {}).get("px", 0)
    # Never suggest a crop that removes >15% from one edge or >24% overall.
    valid = (
        left < w * 0.15 and right < w * 0.15 and
        top < h * 0.15 and bottom < h * 0.15 and
        (left + right) < w * 0.24 and (top + bottom) < h * 0.24
    )
    box = (left, top, w - right, h - bottom)
    if box[2] - box[0] < w * 0.55 or box[3] - box[1] < h * 0.55:
        valid = False
    return {"bands": bands, "crop_box": box if bands and valid else None, "crop_valid": bool(bands and valid)}


def label_for(item: dict, index: int) -> str:
    products = item.get("products", [])
    names = ", ".join(dict.fromkeys((p.get("name") or "Producto") for p in products))
    category = next((p.get("category", "") for p in products if p.get("category")), "")
    return f"{index:03d} | {names[:38]} | {category[:26]}"


def make_contact_sheet(entries: list[dict], file_key: str, title: str, mode: str = "original"):
    if not entries:
        return
    per_page = COLS * ROWS
    pages = math.ceil(len(entries) / per_page)
    font = ImageFont.load_default()
    for page in range(pages):
        group = entries[page * per_page:(page + 1) * per_page]
        sheet = Image.new("RGB", (COLS * TILE_W, ROWS * TILE_H + 36), (245, 243, 244))
        draw = ImageDraw.Draw(sheet)
        draw.text((10, 10), f"{title} — hoja {page + 1}/{pages}", fill=DARK, font=font)
        for slot, entry in enumerate(group):
            x = (slot % COLS) * TILE_W
            y = 36 + (slot // COLS) * TILE_H
            image_path = entry.get("crop_path") if mode == "crop" else entry.get("local_path")
            if not image_path or not Path(image_path).exists():
                continue
            try:
                im = Image.open(image_path).convert("RGB")
                im.thumbnail((TILE_W - 12, 178), Image.Resampling.LANCZOS)
                px = x + (TILE_W - im.width) // 2
                sheet.paste(im, (px, y + 4))
                text = label_for(entry["item"], entry["index"])
                draw.text((x + 5, y + 186), text[:35], fill=DARK, font=font)
                ratio = entry.get("ratio", 0)
                details = f"{entry.get('width')}x{entry.get('height')}  {ratio:.2f}:1"
                bands = entry.get("band_summary", "")
                draw.text((x + 5, y + 202), details[:30], fill=(90, 90, 90), font=font)
                draw.text((x + 5, y + 218), bands[:30], fill=(123, 23, 48), font=font)
            except Exception:
                pass
        sheet.save(CONTACT_DIR / f"{file_key}_{page + 1:02d}.jpg", quality=88, optimize=True)


def main():
    manifest_doc = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    items = manifest_doc["images"]
    print(f"Manifest: {len(items)} unique paths; {manifest_doc.get('unique_paths')} unique paths.")
    downloaded = []
    failures = []
    with ThreadPoolExecutor(max_workers=8) as pool:
        futures = [pool.submit(fetch_one, item) for item in items]
        for future in as_completed(futures):
            item, data, error = future.result()
            if error or data is None:
                failures.append({"path": item["path"], "error": error or "No data"})
                continue
            downloaded.append((item, data))
    print(f"Downloaded {len(downloaded)}/{len(items)}; failures: {len(failures)}")

    if not downloaded:
        (ROOT / "download_failures.json").write_text(json.dumps(failures, ensure_ascii=False, indent=2), encoding="utf-8")
        raise SystemExit("No se pudo descargar ninguna fotografía desde el Worker público.")

    try:
        import numpy  # noqa: F401
    except ImportError:
        raise SystemExit("numpy is required for pixel analysis")

    reports = []
    border_candidates = []
    tall_candidates = []
    all_entries = []

    for index, (item, data) in enumerate(sorted(downloaded, key=lambda pair: pair[0]["path"]), start=1):
        try:
            im = Image.open(io.BytesIO(data))
            im = ImageOps.exif_transpose(im)
            im.load()
            width, height = im.size
            ratio = width / height if height else 0
            detection = detect_borders(im)
            bands = detection["bands"]
            band_summary = ", ".join(f"{side}:{v['px']}px {v['colour']}" for side, v in bands.items())
            entry = {
                "index": index,
                "item": item,
                "width": width,
                "height": height,
                "ratio": ratio,
                "bands": bands,
                "band_summary": band_summary or "none",
                "local_path": "",
                "crop_path": "",
            }
            ext = (Path(item["path"]).suffix or ".jpg").lower()
            safe = f"{index:03d}_{re.sub(r'[^a-zA-Z0-9_-]+','_',Path(item['path']).stem)[:36]}"
            # Preserve exact source bytes in the original bundle. Do not re-encode or rotate
            # these copies: the archive is the recoverable source backup.
            original_path = ORIGINALS_DIR / item["path"]
            original_path.parent.mkdir(parents=True, exist_ok=True)
            original_path.write_bytes(data)
            entry["original_path"] = str(original_path)
            # In addition to exact originals, create small thumbnails for visual contact sheets.
            thumb = im.convert("RGBA" if im.mode == "RGBA" else "RGB")
            thumb_path = ROOT / "contact_thumbs" / f"{safe}.jpg"
            thumb_path.parent.mkdir(exist_ok=True)
            thumb.convert("RGB").thumbnail((TILE_W - 12, 178), Image.Resampling.LANCZOS)
            thumb = thumb.convert("RGB")
            thumb.thumbnail((TILE_W - 12, 178), Image.Resampling.LANCZOS)
            thumb.save(thumb_path, quality=82)
            entry["local_path"] = str(thumb_path)

            crop_box = detection["crop_box"]
            if bands:
                border_candidates.append(entry)
                if crop_box:
                    crop = im.crop(crop_box)
                    crop_path = CANDIDATE_DIR / f"{safe}{ext}"
                    save_format = "JPEG" if ext in (".jpg", ".jpeg") else ("PNG" if ext == ".png" else "WEBP" if ext == ".webp" else None)
                    if save_format == "JPEG":
                        crop = crop.convert("RGB")
                        crop.save(crop_path, format=save_format, quality=94, optimize=True)
                    elif save_format:
                        crop.save(crop_path, format=save_format)
                    else:
                        crop.convert("RGB").save(crop_path, format="JPEG", quality=94, optimize=True)
                        crop_path = crop_path.with_suffix(".jpg")
                    entry["crop_path"] = str(crop_path)
                    entry["crop_box"] = list(crop_box)
                    entry["crop_percent"] = round(100 * (1 - ((crop_box[2]-crop_box[0]) * (crop_box[3]-crop_box[1]) / (width*height))), 2)
                entry["band_summary"] = band_summary or "none"

            if ratio < 0.58 or ratio > 1.80:
                tall_candidates.append(entry)

            role = sorted(set(p.get("role", "") for p in item.get("products", [])))
            product_names = sorted(set(p.get("name", "") for p in item.get("products", [])))
            categories = sorted(set(p.get("category", "") for p in item.get("products", [])))
            reports.append({
                "index": index,
                "path": item["path"],
                "products": " | ".join(product_names),
                "categories": " | ".join(categories),
                "roles": " | ".join(role),
                "width": width,
                "height": height,
                "aspect_ratio_width_over_height": round(ratio, 4),
                "band_top_px": bands.get("top", {}).get("px", 0),
                "band_bottom_px": bands.get("bottom", {}).get("px", 0),
                "band_left_px": bands.get("left", {}).get("px", 0),
                "band_right_px": bands.get("right", {}).get("px", 0),
                "band_colours": band_summary,
                "crop_generated": bool(entry.get("crop_path")),
                "crop_percent_removed": entry.get("crop_percent", 0),
                "very_portrait_or_landscape": ratio < 0.58 or ratio > 1.80,
                "status": "review_band" if bands else ("review_aspect" if ratio < 0.58 or ratio > 1.80 else "no_clear_bars_detected"),
            })
            all_entries.append(entry)
        except Exception as exc:
            failures.append({"path": item["path"], "error": f"Decode error: {type(exc).__name__}: {exc}"})

    make_contact_sheet(all_entries, "all_photos", "Todas las fotos del catálogo")
    make_contact_sheet(border_candidates, "border_candidates", "Posibles franjas uniformes")
    make_contact_sheet(tall_candidates, "extreme_aspect", "Fotos de proporción muy alargada")
    valid_crops = [entry for entry in border_candidates if entry.get("crop_path")]
    make_contact_sheet(valid_crops, "cropped_candidates", "Recortes candidatos", mode="crop")

    if reports:
        with (ROOT / "photo_audit.csv").open("w", newline="", encoding="utf-8-sig") as file:
            writer = csv.DictWriter(file, fieldnames=list(reports[0].keys()))
            writer.writeheader()
            writer.writerows(reports)

    # Build a separate ZIP containing every unique original image, at the exact original
    # relative storage path. Include an index connecting every file to its product references.
    originals_zip = ROOT / "sirevya_originales_catalogo.zip"
    index_rows = []
    with zipfile.ZipFile(originals_zip, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        for entry in all_entries:
            original_path = Path(entry["original_path"])
            archive_name = "originales/" + entry["item"]["path"].lstrip("/")
            archive.write(original_path, arcname=archive_name)
            product_refs = entry["item"].get("products", [])
            index_rows.append({
                "archive_path": archive_name,
                "source_storage_path": entry["item"]["path"],
                "products": " | ".join(sorted(set(p.get("name", "") for p in product_refs))),
                "product_ids": " | ".join(sorted(set(p.get("product_id", "") for p in product_refs))),
                "categories": " | ".join(sorted(set(p.get("category", "") for p in product_refs))),
                "roles": " | ".join(sorted(set(p.get("role", "") for p in product_refs))),
                "width": entry["width"],
                "height": entry["height"],
            })
        with (ROOT / "indice_originales.csv").open("w", newline="", encoding="utf-8-sig") as file:
            writer = csv.DictWriter(file, fieldnames=list(index_rows[0].keys()) if index_rows else [])
            if index_rows:
                writer.writeheader()
                writer.writerows(index_rows)
        archive.write(ROOT / "indice_originales.csv", arcname="indice_originales.csv")
        archive.write(MANIFEST_PATH, arcname="manifest_produccion.json")

    summary = {
        "manifest_unique_paths": len(items),
        "downloaded_and_decoded": len(reports),
        "download_or_decode_failures": len(failures),
        "original_files_saved": sum(1 for e in all_entries if e.get("original_path") and Path(e["original_path"]).exists()),
        "original_archive": str(originals_zip),
        "original_archive_bytes": originals_zip.stat().st_size if originals_zip.exists() else 0,
        "possible_uniform_edge_bands": len(border_candidates),
        "safe_crop_derivatives_generated_for_review": len(valid_crops),
        "very_portrait_or_landscape": len(tall_candidates),
        "no_clear_bars_detected": sum(1 for row in reports if row["status"] == "no_clear_bars_detected"),
        "note": "Audit only. Original production objects and database references were not changed.",
    }
    (ROOT / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    (ROOT / "download_failures.json").write_text(json.dumps(failures, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False))
    if failures:
        print("First download/decode failures:", json.dumps(failures[:8], ensure_ascii=False))
    print(f"Created {originals_zip} with {len(all_entries)} original image files and an index; also created contact sheets and crop previews.")


if __name__ == "__main__":
    main()
