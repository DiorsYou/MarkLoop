#!/usr/bin/env python3
"""
Apply MarkLoop's sketchbook launcher icon and warm-paper splash screen assets
to a generated Capacitor Android project (`apps/mobile/android/app/src/main/res`).

Usage:
  python3 scripts/apply-android-icons.py
  python3 scripts/apply-android-icons.py --res-dir /path/to/res --icon /path/to/icon-512.png
"""

from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
from pathlib import Path

PAPER_HEX = "#FAF6EC"
PAPER_RGBA = (250, 246, 236, 255)
TRANSPARENT_RGBA = (0, 0, 0, 0)

# Standard Android launcher icon dimensions (px)
ADAPTIVE_FOREGROUND_SIZES: dict[str, int] = {
    "mipmap-mdpi": 108,
    "mipmap-hdpi": 162,
    "mipmap-xhdpi": 216,
    "mipmap-xxhdpi": 324,
    "mipmap-xxxhdpi": 432,
}

LEGACY_ICON_SIZES: dict[str, int] = {
    "mipmap-mdpi": 48,
    "mipmap-hdpi": 72,
    "mipmap-xhdpi": 96,
    "mipmap-xxhdpi": 144,
    "mipmap-xxxhdpi": 192,
}

LAUNCHER_BACKGROUND_XML = f"""<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">{PAPER_HEX}</color>
</resources>
"""


def default_paths() -> tuple[Path, Path]:
    script_dir = Path(__file__).resolve().parent
    mobile_dir = script_dir.parent
    repo_root = mobile_dir.parent.parent
    icon_candidates = [
        repo_root / "apps" / "web" / "public" / "icons" / "icon-512.png",
        repo_root / "apps" / "desktop" / "assets" / "icon.png",
    ]
    icon_path = next((p for p in icon_candidates if p.is_file()), icon_candidates[0])
    res_dir = mobile_dir / "android" / "app" / "src" / "main" / "res"
    return icon_path, res_dir


def write_launcher_background_xml(res_dir: Path) -> Path:
    values_dir = res_dir / "values"
    values_dir.mkdir(parents=True, exist_ok=True)
    bg_xml = values_dir / "ic_launcher_background.xml"
    bg_xml.write_text(LAUNCHER_BACKGROUND_XML, encoding="utf-8", newline="\n")
    return bg_xml


def apply_with_pillow(icon_path: Path, res_dir: Path) -> dict[str, int]:
    from PIL import Image, ImageDraw

    resample = Image.Resampling.LANCZOS if hasattr(Image, "Resampling") else Image.LANCZOS
    src = Image.open(icon_path).convert("RGBA")

    def make_centered(canvas_size: tuple[int, int], logo_side: int, bg_rgba: tuple[int, int, int, int]) -> Image.Image:
        canvas = Image.new("RGBA", canvas_size, bg_rgba)
        logo = src.resize((logo_side, logo_side), resample)
        x = (canvas_size[0] - logo_side) // 2
        y = (canvas_size[1] - logo_side) // 2
        canvas.alpha_composite(logo, (x, y))
        return canvas

    def apply_circle_mask(img: Image.Image) -> Image.Image:
        w, h = img.size
        scale = 4
        mask_hi = Image.new("L", (w * scale, h * scale), 0)
        draw = ImageDraw.Draw(mask_hi)
        draw.ellipse((0, 0, w * scale - 1, h * scale - 1), fill=255)
        mask = mask_hi.resize((w, h), resample)
        out = Image.new("RGBA", (w, h), TRANSPARENT_RGBA)
        out.paste(img, (0, 0), mask)
        return out

    fg_count = 0
    for folder, size in ADAPTIVE_FOREGROUND_SIZES.items():
        target_dir = res_dir / folder
        target_dir.mkdir(parents=True, exist_ok=True)
        # 62% fits safely inside Android Adaptive Icon's 66dp/108dp safe zone
        logo_side = max(1, round(size * 0.62))
        fg = make_centered((size, size), logo_side, TRANSPARENT_RGBA)
        fg.save(target_dir / "ic_launcher_foreground.png", format="PNG", optimize=True)
        fg_count += 1

    legacy_count = 0
    for folder, size in LEGACY_ICON_SIZES.items():
        target_dir = res_dir / folder
        target_dir.mkdir(parents=True, exist_ok=True)
        logo_side = max(1, round(size * 0.84))
        square = make_centered((size, size), logo_side, PAPER_RGBA)
        square.save(target_dir / "ic_launcher.png", format="PNG", optimize=True)
        rounded = apply_circle_mask(square)
        rounded.save(target_dir / "ic_launcher_round.png", format="PNG", optimize=True)
        legacy_count += 2

    splash_count = 0
    for splash_path in sorted(res_dir.glob("drawable*/splash.png")):
        with Image.open(splash_path) as existing:
            sw, sh = existing.size
        logo_side = max(64, min(round(min(sw, sh) * 0.28), 360))
        splash = make_centered((sw, sh), logo_side, PAPER_RGBA)
        splash.save(splash_path, format="PNG", optimize=True)
        splash_count += 1

    return {
        "foreground": fg_count,
        "legacy": legacy_count,
        "splash": splash_count,
    }


def apply_with_imagemagick(icon_path: Path, res_dir: Path) -> dict[str, int]:
    im_bin = shutil.which("magick") or shutil.which("convert")
    if not im_bin:
        raise RuntimeError("Neither Pillow (PIL) nor ImageMagick (magick/convert) is installed.")

    def run_im(args: list[str]) -> None:
        subprocess.run([im_bin, *args], check=True)

    fg_count = 0
    for folder, size in ADAPTIVE_FOREGROUND_SIZES.items():
        target_dir = res_dir / folder
        target_dir.mkdir(parents=True, exist_ok=True)
        logo_side = max(1, round(size * 0.62))
        run_im([
            str(icon_path),
            "-resize", f"{logo_side}x{logo_side}",
            "-background", "none",
            "-gravity", "center",
            "-extent", f"{size}x{size}",
            str(target_dir / "ic_launcher_foreground.png"),
        ])
        fg_count += 1

    legacy_count = 0
    for folder, size in LEGACY_ICON_SIZES.items():
        target_dir = res_dir / folder
        target_dir.mkdir(parents=True, exist_ok=True)
        logo_side = max(1, round(size * 0.84))
        sq_path = target_dir / "ic_launcher.png"
        rd_path = target_dir / "ic_launcher_round.png"
        run_im([
            str(icon_path),
            "-resize", f"{logo_side}x{logo_side}",
            "-background", PAPER_HEX,
            "-gravity", "center",
            "-extent", f"{size}x{size}",
            str(sq_path),
        ])
        half = size / 2.0
        run_im([
            str(sq_path),
            "(",
            "-size", f"{size}x{size}",
            "xc:none",
            "-fill", "white",
            "-draw", f"circle {half},{half} {half},0",
            ")",
            "-alpha", "set",
            "-compose", "DstIn",
            "-composite",
            str(rd_path),
        ])
        legacy_count += 2

    splash_count = 0
    identify_bin = shutil.which("identify")
    for splash_path in sorted(res_dir.glob("drawable*/splash.png")):
        if identify_bin:
            dims = subprocess.check_output([identify_bin, "-format", "%w %h", str(splash_path)], text=True).strip()
            sw, sh = (int(v) for v in dims.split()[:2])
        else:
            dims = subprocess.check_output([im_bin, "identify", "-format", "%w %h", str(splash_path)], text=True).strip()
            sw, sh = (int(v) for v in dims.split()[:2])
        logo_side = max(64, min(round(min(sw, sh) * 0.28), 360))
        run_im([
            str(icon_path),
            "-resize", f"{logo_side}x{logo_side}",
            "-background", PAPER_HEX,
            "-gravity", "center",
            "-extent", f"{sw}x{sh}",
            str(splash_path),
        ])
        splash_count += 1

    return {
        "foreground": fg_count,
        "legacy": legacy_count,
        "splash": splash_count,
    }


def main(argv: list[str] | None = None) -> int:
    default_icon, default_res = default_paths()
    parser = argparse.ArgumentParser(description="Apply MarkLoop Android launcher icons and splash screens.")
    parser.add_argument("--icon", type=Path, default=default_icon, help="Path to source 512x512 RGBA PNG icon")
    parser.add_argument("--res-dir", type=Path, default=default_res, help="Path to Android app/src/main/res directory")
    args = parser.parse_args(argv)

    icon_path = args.icon.resolve()
    res_dir = args.res_dir.resolve()

    if not icon_path.is_file():
        print(f"[android-icons] ERROR: Source icon not found: {icon_path}", file=sys.stderr)
        return 1
    if not res_dir.is_dir():
        print(f"[android-icons] ERROR: Android res directory not found: {res_dir}", file=sys.stderr)
        return 1

    bg_xml = write_launcher_background_xml(res_dir)
    try:
        import PIL  # noqa: F401
        backend = "pillow"
        counts = apply_with_pillow(icon_path, res_dir)
    except ImportError:
        backend = "imagemagick"
        counts = apply_with_imagemagick(icon_path, res_dir)

    print(
        f"[android-icons] Applied MarkLoop Android branding via {backend}: "
        f"bg={bg_xml.name} ({PAPER_HEX}), "
        f"foreground={counts['foreground']}, legacy={counts['legacy']}, splash={counts['splash']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
