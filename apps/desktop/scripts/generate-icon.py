"""
Generate crisp Manga Sketchbook icons for 圈圈划划 (MarkLoop):
- apps/desktop/assets/icon.png (256x256 RGBA)
- apps/desktop/assets/icon.ico (multi-size Windows ICO: 16..256)
"""

from pathlib import Path
from PIL import Image, ImageDraw

ASSETS_DIR = Path(__file__).resolve().parent.parent / "assets"
ASSETS_DIR.mkdir(parents=True, exist_ok=True)

SIZE = 1024  # 4x supersampling for razor-sharp anti-aliased strokes

CREAM = (250, 246, 236, 255)      # #FAF6EC warm paper
CARD = (255, 253, 248, 255)       # #FFFDF8 bright page
INK = (30, 29, 27, 255)           # #1E1D1B charcoal manga ink
MINT = (212, 243, 228, 255)       # #D4F3E4 spine mint accent
YELLOW = (253, 240, 196, 255)     # #FDF0C4 highlighter strip
CORAL = (247, 173, 157, 255)      # #F7AD9D bookmark ribbon
CORAL_LIGHT = (252, 223, 216, 255)# #FCDFD8 highlight
SKY = (212, 236, 253, 255)        # #D4ECFD pencil sparkle badge
DOT = (207, 199, 182, 200)        # #CFC7B6 subtle dot-grid


def draw_icon() -> Image.Image:
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    # Hard offset manga shadow (solid ink squircle behind notebook)
    shadow_box = (116, 126, 944, 954)
    d.rounded_rectangle(shadow_box, radius=190, fill=INK)

    # Main plump warm-cream sketchbook squircle body
    body_box = (80, 90, 908, 918)
    d.rounded_rectangle(body_box, radius=190, fill=CREAM)

    # Subtle dot-grid pattern inside the right page area
    for gx in range(310, 860, 64):
        for gy in range(210, 840, 64):
            d.ellipse((gx - 5, gy - 5, gx + 5, gy + 5), fill=DOT)

    # Left mint sketchbook spine band (clipped neatly to left side of squircle)
    spine_mask = Image.new("L", (SIZE, SIZE), 0)
    sm_draw = ImageDraw.Draw(spine_mask)
    sm_draw.rounded_rectangle((96, 106, 892, 902), radius=174, fill=255)

    spine_layer = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    sl_draw = ImageDraw.Draw(spine_layer)
    sl_draw.rectangle((80, 90, 260, 918), fill=MINT)
    # Spine vertical charcoal seam
    sl_draw.rectangle((246, 90, 274, 918), fill=INK)
    img.alpha_composite(Image.composite(spine_layer, Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0)), spine_mask))
    d = ImageDraw.Draw(img)

    # Plump notebook binding rings / clasp notches along the spine
    for ry in (270, 490, 710):
        d.rounded_rectangle((128, ry - 26, 224, ry + 26), radius=24, fill=CARD, outline=INK, width=20)

    # Bookmark ribbon hanging cleanly from top-right edge (drawn before outer outline rim)
    ribbon_pts = [
        (648, 108),
        (778, 108),
        (778, 376),
        (713, 316),
        (648, 376),
    ]
    d.polygon(ribbon_pts, fill=CORAL)
    # Inner subtle sheen on ribbon
    d.rectangle((670, 122, 696, 322), fill=CORAL_LIGHT)
    # Crisp charcoal ink outline on ribbon sides & notch
    d.line([(648, 108), (648, 376), (713, 316), (778, 376), (778, 108)], fill=INK, width=26, joint="curve")

    # Warm yellow highlighter strip behind top header sketch line
    d.rounded_rectangle((334, 242, 608, 316), radius=24, fill=YELLOW)

    # Bold manga sketch lines (title + 3 tidy notebook lines)
    # Header stroke
    d.rounded_rectangle((352, 264, 586, 298), radius=17, fill=INK)
    # Line 1
    d.rounded_rectangle((352, 412, 804, 444), radius=16, fill=INK)
    # Line 2
    d.rounded_rectangle((352, 514, 756, 546), radius=16, fill=INK)
    # Line 3 (shorter, leaving space for pencil badge)
    d.rounded_rectangle((352, 616, 612, 648), radius=16, fill=INK)

    # Cute manga checkbox + check stroke on the bottom left of page
    d.rounded_rectangle((352, 708, 434, 790), radius=18, fill=CARD, outline=INK, width=18)
    d.line([(374, 750), (390, 766), (414, 734)], fill=INK, width=16, joint="curve")
    d.rounded_rectangle((462, 734, 594, 766), radius=16, fill=INK)

    # Bottom-right hand-drawn pencil / 4-point ink sparkle emblem badge
    badge_box = (646, 636, 838, 828)
    d.ellipse((656, 646, 848, 838), fill=INK)  # tiny offset shadow
    d.ellipse(badge_box, fill=SKY, outline=INK, width=24)

    # Bold 4-point manga sparkle star inside the sky badge
    cx, cy = 742, 732
    star = [
        (cx, cy - 64),
        (cx + 18, cy - 18),
        (cx + 64, cy),
        (cx + 18, cy + 18),
        (cx, cy + 64),
        (cx - 18, cy + 18),
        (cx - 64, cy),
        (cx - 18, cy - 18),
    ]
    d.polygon(star, fill=INK)

    # Crisp outer charcoal ink outline around the whole squircle notebook
    d.rounded_rectangle(body_box, radius=190, outline=INK, width=38)

    return img


def main() -> None:
    master = draw_icon()

    png_path = ASSETS_DIR / "icon.png"
    ico_path = ASSETS_DIR / "icon.ico"

    icon_256 = master.resize((256, 256), Image.Resampling.LANCZOS)
    icon_256.save(png_path, format="PNG", optimize=True)

    # Multi-resolution Windows ICO so taskbar, Alt+Tab, and Explorer all look razor sharp
    master.save(
        ico_path,
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )

    print(f"[icon] Generated {png_path} ({png_path.stat().st_size} bytes)")
    print(f"[icon] Generated {ico_path} ({ico_path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
