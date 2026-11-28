#!/usr/bin/env python3
"""Generate synthetic phantom studies for RoboDoc (no real patient data).

Outputs into web/public/studies/:
  s1/000.png ... s1/059.png   CT abdomen stack, 512x512, 8-bit grayscale
  s2/000.png                  Chest X-ray PA, 1024x1024, 8-bit grayscale
  manifest.json               per SPEC.md 4.4, dates computed from today
  CREDITS.md

Usage: python3 scripts/gen_phantoms.py [--date YYYY-MM-DD]
Needs: pip install pillow numpy
"""
import argparse
import datetime as dt
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "web" / "public" / "studies"
CT_SLICES = 60
CT_SIZE = 512
XR_SIZE = 1024
RNG = np.random.default_rng(7)  # fixed seed: same images every run


# ---------- helpers ----------

def ellipse_mask(shape, cx, cy, rx, ry, angle_deg=0.0):
    h, w = shape
    y, x = np.ogrid[:h, :w]
    a = math.radians(angle_deg)
    xr = (x - cx) * math.cos(a) + (y - cy) * math.sin(a)
    yr = -(x - cx) * math.sin(a) + (y - cy) * math.cos(a)
    return (xr / max(rx, 1e-3)) ** 2 + (yr / max(ry, 1e-3)) ** 2 <= 1.0


def bump(z, center, width):
    """Smooth 0..1 bump: 1 at center, 0 at center +/- width."""
    d = abs(z - center) / width
    return max(0.0, math.cos(min(d, 1.0) * math.pi / 2)) if d < 1 else 0.0


def finish(img, noise_sigma, blur_radius):
    img = img + RNG.normal(0, noise_sigma, img.shape)
    img = np.clip(img, 0, 255).astype(np.uint8)
    pil = Image.fromarray(img, mode="L")
    return pil.filter(ImageFilter.GaussianBlur(blur_radius))


# ---------- CT abdomen ----------

def ct_slice(i):
    """z goes from 0 (top of abdomen, near diaphragm) to 1 (pelvis)."""
    z = i / (CT_SLICES - 1)
    s = (CT_SIZE, CT_SIZE)
    img = np.zeros(s, dtype=np.float32)  # air = black
    cx, cy = 256, 262

    # Body outline: fat ring, then muscle/soft tissue inside.
    brx, bry = 205 - 10 * z, 150 - 6 * z
    img[ellipse_mask(s, cx, cy, brx, bry)] = 85          # subcutaneous fat
    img[ellipse_mask(s, cx, cy, brx - 14, bry - 12)] = 112  # soft tissue

    # Ribs in the upper slices: bright dots along the body wall.
    if z < 0.45:
        for deg in range(150, 391, 20):
            if 250 <= deg <= 290:
                continue  # front midline: cartilage, not bone
            t = math.radians(deg)
            img[ellipse_mask(s, cx + (brx - 20) * math.cos(t), cy + (bry - 18) * math.sin(t), 7, 5)] = 230

    # Liver (image left = patient right), large in upper slices.
    lw = bump(z, 0.2, 0.55)
    if lw > 0:
        img[ellipse_mask(s, cx - 70, cy - 10, 110 * lw + 10, 85 * lw + 8, -15)] = 142

    # Gallbladder: small dark oval at the liver's lower edge, middle slices.
    gw = bump(z, 0.45, 0.17)
    if gw > 0:
        img[ellipse_mask(s, cx - 60, cy + 35, 22 * gw + 2, 15 * gw + 2, 20)] = 70

    # Stomach (image right), upper slices, with an air pocket.
    sw = bump(z, 0.18, 0.3)
    if sw > 0:
        img[ellipse_mask(s, cx + 75, cy - 25, 60 * sw + 4, 45 * sw + 4, 10)] = 120
        img[ellipse_mask(s, cx + 85, cy - 50, 28 * sw + 1, 12 * sw + 1)] = 25

    # Spleen (image right, posterior), upper slices.
    pw = bump(z, 0.2, 0.25)
    if pw > 0:
        img[ellipse_mask(s, cx + 125, cy + 25, 32 * pw + 2, 50 * pw + 2, -25)] = 135

    # Kidneys, both sides of the spine, middle slices.
    kw = bump(z, 0.55, 0.28)
    if kw > 0:
        for side in (-1, 1):
            img[ellipse_mask(s, cx + side * 85, cy + 60, 30 * kw + 2, 42 * kw + 2, side * 25)] = 155
            img[ellipse_mask(s, cx + side * 78, cy + 60, 9 * kw, 14 * kw, side * 25)] = 95  # renal pelvis

    # Bowel loops in lower slices: soft tissue circles, some with air.
    bw = bump(z, 0.85, 0.35)
    if bw > 0:
        for j in range(14):
            ang = j * 2 * math.pi / 14 + z * 2
            r = 70 + 40 * math.sin(j * 1.7)
            lx, ly = cx + r * math.cos(ang), cy - 10 + 0.6 * r * math.sin(ang)
            img[ellipse_mask(s, lx, ly, 20 * bw + 2, 16 * bw + 2)] = 122
            if j % 3 == 0:
                img[ellipse_mask(s, lx, ly, 8 * bw, 6 * bw)] = 30

    # Aorta (bright with contrast) and inferior vena cava.
    img[ellipse_mask(s, cx + 14, cy + 52, 13, 13)] = 205
    img[ellipse_mask(s, cx - 22, cy + 50, 14, 11)] = 150

    # Spine: vertebral body plus posterior elements.
    img[ellipse_mask(s, cx, cy + 92, 30, 26)] = 238
    img[ellipse_mask(s, cx, cy + 92, 20, 16)] = 200  # marrow, slightly darker
    img[ellipse_mask(s, cx, cy + 128, 9, 16)] = 236   # spinous process
    for side in (-1, 1):
        img[ellipse_mask(s, cx + side * 26, cy + 118, 16, 7, side * 30)] = 230

    # Back muscles, either side of the spine.
    for side in (-1, 1):
        img[ellipse_mask(s, cx + side * 50, cy + 115, 30, 22)] = 118

    # Lower slices: iliac wings appear.
    iw = bump(z, 1.0, 0.25)
    if iw > 0:
        for side in (-1, 1):
            img[ellipse_mask(s, cx + side * 130, cy + 70, 45 * iw + 2, 12 * iw + 2, side * -35)] = 232

    return finish(img, noise_sigma=7, blur_radius=1.1)


# ---------- Chest X-ray ----------

def chest_xray():
    n = XR_SIZE
    y, x = np.ogrid[:n, :n]

    def layer(draw_fn):
        im = Image.new("L", (n, n), 0)
        draw_fn(ImageDraw.Draw(im))
        return np.asarray(im, dtype=np.float32) / 255.0

    img = np.full((n, n), 14.0, dtype=np.float32)
    # Shoulders and thorax soft tissue (rounded, no hard corners).
    body = layer(lambda d: (d.ellipse([30, 110, n - 30, 520], fill=255),
                            d.ellipse([120, 150, n - 120, n + 260], fill=255)))
    body = np.asarray(Image.fromarray((body * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(18)),
                      dtype=np.float32) / 255.0
    img += body * 125
    # Lungs: darker, with a top-to-bottom gradient and faint vessel markings.
    lungs = layer(lambda d: (d.ellipse([205, 235, 500, 900], fill=255),
                             d.ellipse([530, 235, 825, 885], fill=255)))
    lungs = np.asarray(Image.fromarray((lungs * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(10)),
                       dtype=np.float32) / 255.0
    markings = RNG.normal(0, 1, (n // 8, n // 8))
    markings = np.asarray(Image.fromarray(((markings + 3) * 40).clip(0, 255).astype(np.uint8))
                          .resize((n, n), Image.BICUBIC).filter(ImageFilter.GaussianBlur(6)),
                          dtype=np.float32) - 120
    grad = 0.75 + 0.35 * (y / n)
    img -= lungs * (95 * grad - markings * 0.25)
    # Ribs (posterior arcs), fainter than the spine.
    ribs = layer(lambda d: [ (d.arc([150, 260 + k * 60 - 40, 520, 260 + k * 60 + 110], 195, 345, fill=255, width=11),
                              d.arc([505, 260 + k * 60 - 40, 875, 260 + k * 60 + 110], 195, 345, fill=255, width=11))
                             for k in range(9)])
    img += ribs * 45
    # Clavicles.
    clav = layer(lambda d: (d.line([(230, 235), (480, 275)], fill=255, width=20),
                            d.line([(800, 235), (545, 275)], fill=255, width=20)))
    img += clav * 60
    # Mediastinum and spine column.
    med = layer(lambda d: d.rounded_rectangle([465, 170, 560, n], radius=40, fill=255))
    img = img * (1 - med * 0.7) + med * 0.7 * 190
    # Heart shadow, bulging to the image right (patient left), semi-opaque.
    heart = layer(lambda d: d.ellipse([450, 530, 765, 845], fill=255))
    heart = np.asarray(Image.fromarray((heart * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(14)),
                       dtype=np.float32) / 255.0
    img = img * (1 - heart * 0.75) + heart * 0.75 * 172
    # Diaphragm and abdomen below the lungs.
    dia = layer(lambda d: (d.ellipse([170, 850, 520, 1150], fill=255),
                           d.ellipse([510, 830, 860, 1130], fill=255)))
    dia = np.asarray(Image.fromarray((dia * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(12)),
                     dtype=np.float32) / 255.0
    img = img * (1 - dia * 0.85) + dia * 0.85 * 160
    # Vignette, like a real radiograph.
    r = np.sqrt((x - n / 2) ** 2 + (y - n / 2) ** 2) / (n / 2)
    img *= np.clip(1.12 - 0.3 * r, 0.6, 1.0)
    return finish(img, noise_sigma=4, blur_radius=2.5)


# ---------- manifest ----------

def last_weekday(today, weekday):
    """Most recent given weekday strictly before today (Mon=0 ... Sun=6)."""
    delta = (today.weekday() - weekday) % 7 or 7
    return today - dt.timedelta(days=delta)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--date", help="Demo date YYYY-MM-DD (default: today)")
    args = ap.parse_args()
    today = dt.date.fromisoformat(args.date) if args.date else dt.date.today()
    tuesday = last_weekday(today, 1)

    (OUT / "s1").mkdir(parents=True, exist_ok=True)
    (OUT / "s2").mkdir(parents=True, exist_ok=True)

    ct_files = []
    for i in range(CT_SLICES):
        name = f"s1/{i:03d}.png"
        ct_slice(i).save(OUT / name, optimize=True)
        ct_files.append(name)
    chest_xray().save(OUT / "s2/000.png", optimize=True)

    manifest = {
        "patients": [
            {"id": "p1", "name": "Jordan Rivera", "age": 58,
             "procedure": "Laparoscopic cholecystectomy"}
        ],
        "studies": [
            {
                "id": "s1", "patientId": "p1", "modality": "CT", "bodyPart": "abdomen",
                "description": "CT abdomen with contrast",
                "date": tuesday.isoformat(),
                "slices": ct_files,
                "windows": {"default": [0, 255], "soft_tissue": [60, 200],
                            "bone": [150, 255], "lung": [0, 100]},
            },
            {
                "id": "s2", "patientId": "p1", "modality": "XR", "bodyPart": "chest",
                "description": "Chest X-ray PA",
                "date": today.isoformat(),
                "slices": ["s2/000.png"],
                "windows": {"default": [0, 255]},
            },
        ],
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    (OUT / "CREDITS.md").write_text(
        "# Image credits\n\nAll images are synthetic, generated by `scripts/gen_phantoms.py`. "
        "No real patient data.\n"
    )
    print(f"Wrote {CT_SLICES} CT slices (dated {tuesday}), 1 chest X-ray (dated {today}) to {OUT}")


if __name__ == "__main__":
    main()
