#!/usr/bin/env python3
"""Faithful proof renderer for photobook.json — mimics the editor's
getImageGeometry (fill + anchor + offset) and draws every spread to JPEG.

Usage: python3 render-proofs.py <project-dir> [out-dir]
  <project-dir>  folder containing photobook.json (default: cwd)
  [out-dir]      where spread-XX.jpg / cover.jpg / sheet-XX.jpg go
                 (default: <project-dir>/proofs)

Renders every content spread plus the cover as back | spine | front with the
8.5pt board overhang — the same layout the editor shows, so proofs can be
compared against the app 1:1. Text uses Georgia/Arial as stand-ins for
Lora/Inter (metric-similar; the PDF export embeds the real fonts).
Requires: pip install pillow.
"""
import json, os, math, sys
from PIL import Image, ImageDraw, ImageFont, ImageOps

PRJ = sys.argv[1] if len(sys.argv) > 1 else os.getcwd()
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(PRJ, "proofs")
os.makedirs(OUT, exist_ok=True)

# Remove stale renders first: a previous run with MORE spreads would
# otherwise leave orphan spread-XX/sheet-XX files that review pages keep
# showing (duplicate-looking previews). Only files this script produces are
# touched, and only inside OUT.
import glob
for pattern in ("spread-*.jpg", "sheet-*.jpg", "cover.jpg"):
    for stale in glob.glob(os.path.join(OUT, pattern)):
        os.remove(stale)

doc = json.load(open(f"{PRJ}/photobook.json"))["document"]
PW, PH = doc["page"]["width"], doc["page"]["height"]

# photo lookup: id -> (abs path, w, h)
photos = {}
for c in doc["collections"]:
    for p in c["photos"]:
        photos[p["id"]] = (os.path.join(PRJ, p["path"]), p["width"], p["height"], p["filename"])

SCALE = 1.15  # px per pt
SERIF = "/System/Library/Fonts/Supplemental/Georgia.ttf"
SERIF_B = "/System/Library/Fonts/Supplemental/Georgia Bold.ttf"
SANS = "/System/Library/Fonts/Supplemental/Arial.ttf"
SANS_B = "/System/Library/Fonts/Supplemental/Arial Bold.ttf"
for f in (SERIF, SERIF_B):
    if not os.path.exists(f):
        print("missing font", f)

def font(path, size_pt):
    try:
        return ImageFont.truetype(path, max(6, int(size_pt * SCALE)))
    except Exception:
        return ImageFont.load_default()

def render_image_frame(draw_img, frame, px_per_pt):
    c = frame["content"]
    pid = c.get("photoId")
    if pid not in photos:
        return
    path, iw, ih, fname = photos[pid]
    try:
        im = ImageOps.exif_transpose(Image.open(path))
        if im.mode == "RGBA":
            bg = Image.new("RGB", im.size, (255, 255, 255))
            bg.paste(im, mask=im.getchannel("A"))
            im = bg
        else:
            im = im.convert("RGB")
    except Exception as e:
        print("ERR open", fname, e)
        return
    rot = (c.get("rotation", 0) or 0) % 360
    if rot == 90:
        im = im.transpose(Image.ROTATE_270)  # 90 CW
    elif rot == 180:
        im = im.transpose(Image.ROTATE_180)
    elif rot == 270:
        im = im.transpose(Image.ROTATE_90)   # 270 CW = 90 CCW
    iw, ih = im.width, im.height
    fw, fh = frame["width"], frame["height"]
    fit = c.get("fit", "fill")
    if fit == "fit":
        s0 = min(fw / iw, fh / ih)
    else:
        s0 = max(fw / iw, fh / ih)
    cw, ch = iw * s0, ih * s0
    k = c.get("contentScale", 1) or 1
    tx = c.get("offsetX", 0) or 0
    ty = c.get("offsetY", 0) or 0
    ax = c.get("anchorX", 0.5)
    ay = c.get("anchorY", 0.5)
    if c.get("anchorX") is None and c.get("anchorY") is None and not tx and not ty and k == 1:
        if ih > iw and fh <= fw:
            ay = 0.3
    x0 = (fw - cw) * ax
    y0 = (fh - ch) * ay
    left = fw / 2 + (x0 - fw / 2) * k + tx
    top = fh / 2 + (y0 - fh / 2) * k + ty
    w = cw * k
    h = ch * k
    # visible region (frame-local)
    visL, visT = max(0, left), max(0, top)
    visR, visB = min(fw, left + w), min(fh, top + h)
    if visR <= visL or visB <= visT:
        return
    # scale photo to (w,h) then crop visible region
    target_w = max(1, int(round(w * px_per_pt)))
    target_h = max(1, int(round(h * px_per_pt)))
    scaled = im.resize((target_w, target_h), Image.LANCZOS)
    sx = int(round((visL - left) * px_per_pt))
    sy = int(round((visT - top) * px_per_pt))
    sw = max(1, int(round((visR - visL) * px_per_pt)))
    sh = max(1, int(round((visB - visT) * px_per_pt)))
    crop = scaled.crop((sx, sy, min(sx + sw, scaled.width), min(sy + sh, scaled.height)))
    fx = frame["x"] + visL
    fy = frame["y"] + visT
    draw_img.paste(crop, (int(round(fx * px_per_pt)), int(round(fy * px_per_pt))))

def render_text_frame(draw, frame):
    c = frame["content"]
    text = c.get("text", "")
    fs = c.get("fontSize", 14)
    fam = c.get("fontFamily", "")
    bold = c.get("fontWeight") == "bold"
    if "Playfair" in fam or "Georgia" in fam or "serif" in fam:
        fpath = SERIF_B if bold else SERIF
    else:
        fpath = SANS_B if bold else SANS
    f = font(fpath, fs)
    color = c.get("color", "#1a1a1a")
    align = c.get("textAlign", "left")
    x = frame["x"] * SCALE
    y = frame["y"] * SCALE
    w = frame["width"] * SCALE
    lines = text.split("\n")
    lh = fs * 1.3 * SCALE
    for i, line in enumerate(lines):
        if align == "center":
            tw = draw.textlength(line, font=f)
            draw.text((x + (w - tw) / 2, y + i * lh), line, font=f, fill=color)
        elif align == "right":
            tw = draw.textlength(line, font=f)
            draw.text((x + w - tw, y + i * lh), line, font=f, fill=color)
        else:
            draw.text((x + 3, y + i * lh), line, font=f, fill=color)

def render_spread(spread, out_path):
    pages = sorted(spread["pages"], key=lambda p: p["number"])
    W = int(round(PW * len(pages) * SCALE))
    H = int(round(PH * SCALE))
    img = Image.new("RGB", (W, H), (255, 255, 255))
    draw = ImageDraw.Draw(img)
    for pi, page in enumerate(pages):
        ox = pi * PW * SCALE
        # page boundary line
        if pi > 0:
            draw.line([(ox, 0), (ox, H)], fill=(220, 220, 220), width=1)
        # composite all image frames of the page onto one layer, then paste once
        layer = Image.new("RGB", (int(round(PW * SCALE)), H), (255, 255, 255))
        for frame in sorted(page["frames"], key=lambda f: f.get("zIndex", 0)):
            if frame["content"]["type"] == "image":
                render_image_frame(layer, frame, SCALE)
        img.paste(layer, (int(round(ox)), 0))
        if pi > 0:
            draw.line([(ox, 0), (ox, H)], fill=(220, 220, 220), width=1)
        for frame in sorted(page["frames"], key=lambda f: f.get("zIndex", 0)):
            if frame["content"]["type"] == "text":
                f2 = dict(frame)
                f2["x"] = frame["x"] + pi * PW
                render_text_frame(draw, f2)
    # spread label
    draw.rectangle([0, 0, W, 18], fill=(30, 30, 30))
    nums = "–".join(str(p["number"]) for p in pages)
    draw.text((6, 3), f"pages {nums}", font=font(SANS_B, 10), fill=(255, 220, 100))
    img.save(out_path, quality=85)
    return img

def render_rotated_text(img, frame, ox_px, oh):
    """Spine text: app rotation 270 == reads bottom-to-top == PIL rotate 90 CCW.
    Rendered into the frame box, rotated, pasted centered on the frame center
    (the app rotates around the center; spine frames use panel-local coords)."""
    c = frame["content"]
    fs = c.get("fontSize", 14)
    fam = c.get("fontFamily", "")
    bold = c.get("fontWeight") == "bold"
    if "Playfair" in fam or "Georgia" in fam or "serif" in fam:
        fpath = SERIF_B if bold else SERIF
    else:
        fpath = SANS_B if bold else SANS
    f = font(fpath, fs)
    w = max(1, int(round(frame["width"] * SCALE)))
    h = max(1, int(round(frame["height"] * SCALE)))
    tmp = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(tmp)
    text = c.get("text", "")
    tw = d.textlength(text, font=f)
    d.text(((w - tw) / 2, (h - fs * SCALE) / 2), text, font=f, fill=c.get("color", "#1a1a1a"))
    rot = tmp.rotate(90, expand=True)
    cx = ox_px + (frame["x"] + frame["width"] / 2) * SCALE
    cy = (frame["y"] + oh + frame["height"] / 2) * SCALE
    img.paste(rot, (int(round(cx - rot.width / 2)), int(round(cy - rot.height / 2))), rot)

def render_cover(spread, out_path):
    """Cover proof matching the EDITOR convention (EditorCanvas.tsx):
    panels left-to-right = back cover | spine | front cover, spine panel is
    doc.spineWidth wide (middle), back/front full page width, panels extend
    COVER_OVERHANG_PT above/below the page area, edge-touching images extend
    into the overhang, spine text rotated 270 (bottom-to-top)."""
    pages = {p["number"]: p for p in spread["pages"]}
    order = [0, -1, -2]                      # back | spine | front
    spine_w = doc.get("spineWidth") or 103
    oh = 8.5                                 # COVER_OVERHANG_PT
    widths = [PW, spine_w, PW]
    panel_h = PH + 2 * oh
    W = int(round(sum(widths) * SCALE))
    H = int(round(panel_h * SCALE))
    img = Image.new("RGB", (W, H), (255, 255, 255))
    draw = ImageDraw.Draw(img)
    ox = 0.0
    for pi, num in enumerate(order):
        pw = widths[pi]
        page = pages.get(num)
        if pi > 0:
            draw.line([(ox, 0), (ox, H)], fill=(220, 220, 220), width=1)
        if page is not None:
            layer = Image.new("RGB", (int(round(pw * SCALE)), H), (255, 255, 255))
            for frame in sorted(page["frames"], key=lambda f: f.get("zIndex", 0)):
                if frame["content"]["type"] != "image":
                    continue
                f2 = dict(frame)
                f2["y"] = frame["y"] + oh
                # edge-touching images extend into the overhang (outer edges)
                if frame["y"] <= 0.01:
                    f2["y"] = 0.0
                    f2["height"] = frame["height"] + oh
                if frame["y"] + frame["height"] >= PH - 0.01:
                    f2["height"] = frame["height"] + oh
                render_image_frame(layer, f2, SCALE)
            img.paste(layer, (int(round(ox)), 0))
            for frame in sorted(page["frames"], key=lambda f: f.get("zIndex", 0)):
                if frame["content"]["type"] != "text":
                    continue
                rot = frame.get("rotation", 0) or 0
                if rot % 360 == 0:
                    f2 = dict(frame)
                    f2["x"] = frame["x"] + ox / SCALE
                    f2["y"] = frame["y"] + oh
                    render_text_frame(draw, f2)
                else:
                    render_rotated_text(img, frame, ox, oh)
        ox += pw * SCALE
    draw.rectangle([0, 0, W, 18], fill=(30, 30, 30))
    draw.text((6, 3), "cover: back | spine | front (editor layout)", font=font(SANS_B, 10), fill=(255, 220, 100))
    img.save(out_path, quality=85)
    return img

spreads = [s for s in doc["spreads"] if s.get("type") != "cover"]
paths = []
for i, s in enumerate(spreads):
    p = f"{OUT}/spread-{i:02d}.jpg"
    render_spread(s, p)
    paths.append(p)
# cover spread (back | spine | front, editor layout) — rendered fresh every
# run so cover text/photo changes always show up in the proof
cover = next((s for s in doc["spreads"] if s.get("type") == "cover"), None)
if cover:
    render_cover(cover, f"{OUT}/cover.jpg")
print(f"rendered {len(paths)} spreads to {OUT}")

# contact sheets: 2 spreads per sheet (stacked vertically), 6 sheets total-ish
per_sheet = 2
for si in range(0, len(paths), per_sheet * 4):
    group = paths[si: si + per_sheet * 4]
    ims = [Image.open(p) for p in group]
    w = max(im.width for im in ims)
    h = sum(im.height for im in ims) + 8 * (len(ims) - 1)
    sheet = Image.new("RGB", (w, h), (40, 40, 40))
    y = 0
    for im in ims:
        sheet.paste(im, (0, y))
        y += im.height + 8
    out = f"{OUT}/sheet-{si // (per_sheet * 4):02d}.jpg"
    sheet.save(out, quality=82)
    print("sheet:", out, sheet.size)
