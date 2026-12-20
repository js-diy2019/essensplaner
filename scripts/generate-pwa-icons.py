#!/usr/bin/env python3
"""
M5 AP1: PWA-Icons aus dem App-Design ableiten (Amber-Akzent, Checklisten-
Motiv). Zeichnet auf der4fachen Zielgröße und skaliert antialiased herunter.

Ausgabe (alle lokal, keine externen CDNs):
  public/icon-192.png, public/icon-512.png   – Standard-Icons
  public/icon-maskable-512.png               – volle Fläche (Android-Sicherheitszone)
  public/apple-touch-icon.png                – iOS (180x180)
"""
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "public"
SS = 4  # Supersampling-Faktor

AMBER = (217, 119, 6, 255)     # amber-600 (App-Akzent)
WHITE = (255, 255, 255, 255)
LINE = (203, 213, 225, 255)    # slate-300 (Listenzeilen)
AMBER_DARK = (146, 64, 14, 255)  # amber-800 (Häkchen-Kästchen)


def checklist_motif(d: ImageDraw.ImageDraw, box: tuple[int, int, int, int]) -> None:
    """Weißer Zettel mit drei Checklistenzeilen; erste Zeile abgehakt."""
    x0, y0, x1, y1 = box
    w, h = x1 - x0, y1 - y0
    radius = max(8, w // 12)
    d.rounded_rectangle(box, radius=radius, fill=WHITE)

    rows = 3
    pad_x = w // 6
    box_size = w // 5
    gap = (h - rows * box_size) // (rows + 1)
    line_h = max(6, box_size // 3)
    for i in range(rows):
        cy = y0 + gap + i * (box_size + gap)
        cx = x0 + pad_x
        # Häkchen-Kästchen
        if i == 0:
            d.rounded_rectangle(
                (cx, cy, cx + box_size, cy + box_size),
                radius=max(4, box_size // 5),
                fill=AMBER_DARK,
            )
            s = box_size
            pts = [
                (cx + s * 0.24, cy + s * 0.52),
                (cx + s * 0.44, cy + s * 0.72),
                (cx + s * 0.78, cy + s * 0.30),
            ]
            lw = max(6, s // 6)
            d.line(pts, fill=WHITE, width=lw, joint="curve")
            r = lw // 2
            for px, py in (pts[0], pts[2]):
                d.ellipse((px - r, py - r, px + r, py + r), fill=WHITE)
        else:
            d.rounded_rectangle(
                (cx, cy, cx + box_size, cy + box_size),
                radius=max(4, box_size // 5),
                outline=AMBER_DARK,
                width=max(5, box_size // 9),
            )
        # Textzeile
        lx0 = cx + box_size + box_size // 2
        lx1 = x1 - pad_x
        ly = cy + box_size // 2
        d.rounded_rectangle(
            (lx0, ly - line_h // 2, lx1, ly + line_h // 2),
            radius=line_h // 2,
            fill=LINE,
        )


def make_icon(size: int, *, maskable: bool, radius_frac: float) -> Image.Image:
    big = size * SS
    img = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    if maskable:
        # Volle Fläche bis zum Rand (kein transparenter Rand):
        d.rectangle((0, 0, big, big), fill=AMBER)
        # Motiv in der zentralen Sicherheitszone (~68% der Fläche):
        m = int(big * 0.16)
        checklist_motif(d, (m, m, big - m, big - m))
    else:
        d.rounded_rectangle(
            (0, 0, big, big), radius=int(big * radius_frac), fill=AMBER
        )
        m = int(big * 0.17)
        checklist_motif(d, (m, m, big - m, big - m))

    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    targets = [
        ("icon-192.png", 192, False),
        ("icon-512.png", 512, False),
        ("icon-maskable-512.png", 512, True),
        ("apple-touch-icon.png", 180, False),
    ]
    for name, size, maskable in targets:
        img = make_icon(size, maskable=maskable, radius_frac=0.18)
        path = OUT / name
        img.save(path, "PNG", optimize=True)
        print(f"{path.name} ({size}x{size}, maskable={maskable})")


if __name__ == "__main__":
    main()
