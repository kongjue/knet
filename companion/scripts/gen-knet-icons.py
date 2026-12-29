#!/usr/bin/env python3
"""Regenerate the KNet Tool raster icons from the K mark.

Outputs (relative to companion/):
  assets/appicon.ico                      Windows icon (16-256 px)
  cmd/zteplus-tool/rsrc_windows_amd64.syso  Windows icon resource linked by `go build`
  ios/Resources/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png  iOS app icon (opaque)

The shapes mirror cmd/knet-preflight/icon.svg (512x512 viewBox). Needs Pillow
(`python -m pip install pillow`); it is a developer tool only and is not used
at build or run time.
"""
import io
import os
import struct
import sys

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
R = 39.15
BG = (0xF4, 0xF6, 0xFA, 255)
BORDER = (0xE2, 0xE8, 0xF0, 255)
INK = (0x0F, 0x17, 0x2A, 255)
BLUE = (0x00, 0x6F, 0xFF, 255)
CYAN = (0x0B, 0xB4, 0xD3, 255)


def draw_mark(size, rounded=True):
    ss = 4
    n = size * ss
    k = n / 512.0
    img = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    def pt(x, y):
        return (x * k, y * k)

    def circle(cx, cy, fill):
        d.ellipse([(cx - R) * k, (cy - R) * k, (cx + R) * k, (cy + R) * k], fill=fill)

    if rounded:
        d.rounded_rectangle([2 * k, 2 * k, 510 * k, 510 * k], radius=114 * k, fill=BG, outline=BORDER, width=max(1, int(4 * k)))
    else:
        d.rectangle([0, 0, n, n], fill=BG)
    # Stem: capsule from (164.65,121.15) to (164.65,390.85).
    d.rectangle([125.5 * k, 121.15 * k, 203.8 * k, 390.85 * k], fill=INK)
    circle(164.65, 121.15, INK)
    circle(164.65, 390.85, INK)
    # Upper arm: flat cut at the stem side, round cap at (349.09,121.15).
    d.polygon([pt(231.64, 183.23), pt(321.41, 93.47), pt(376.77, 148.83), pt(231.64, 293.97)], fill=BLUE)
    circle(349.09, 121.15, BLUE)
    # Lower arm: round cap at (356.05,390.85).
    d.polygon([pt(292.77, 272.21), pt(383.73, 363.17), pt(328.37, 418.53), pt(237.41, 327.57)], fill=CYAN)
    circle(356.05, 390.85, CYAN)
    return img.resize((size, size), Image.LANCZOS)


def build_ico(path):
    sizes = [16, 24, 32, 48, 64, 128, 256]
    images = [draw_mark(s) for s in sizes]
    # Store every size as PNG (supported by Windows Vista and later).
    entries = []
    blobs = []
    for img in images:
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        blobs.append(buf.getvalue())
    header = struct.pack("<HHH", 0, 1, len(images))
    offset = 6 + 16 * len(images)
    for img, blob in zip(images, blobs):
        w = img.width if img.width < 256 else 0
        entries.append(struct.pack("<BBBBHHII", w, w, 0, 0, 1, 32, len(blob), offset))
        offset += len(blob)
    data = header + b"".join(entries) + b"".join(blobs)
    with open(path, "wb") as f:
        f.write(data)
    return images, blobs


def align(n, a):
    return (n + a - 1) // a * a


def build_syso(path, images, blobs):
    """Write a COFF object with RT_ICON + RT_GROUP_ICON (same layout as akavel/rsrc)."""
    count = len(blobs)
    # Resource directory tree: type -> name -> language -> data entry.
    root = struct.pack("<IIHHHH", 0, 0, 0, 0, 0, 2)
    # Offsets are filled in below.
    dir_size = 16
    ent = 8
    data_entry = 16
    # Layout: root dir(16+2*8) | RT_ICON name dir (16+count*8) | each lang dir (16+8) | RT_GROUP name dir (16+8) | group lang dir(16+8) | data entries | data
    off_root = 0
    off_icon_names = off_root + dir_size + 2 * ent
    off_icon_langs = off_icon_names + dir_size + count * ent
    off_group_names = off_icon_langs + count * (dir_size + ent)
    off_group_lang = off_group_names + dir_size + ent
    off_data_entries = off_group_lang + dir_size + ent
    off_data = off_data_entries + (count + 1) * data_entry

    group = struct.pack("<HHH", 0, 1, count)
    for i, (img, blob) in enumerate(zip(images, blobs)):
        w = img.width if img.width < 256 else 0
        group += struct.pack("<BBBBHHIH", w, w, 0, 0, 1, 32, len(blob), i + 1)

    payloads = blobs + [group]
    data_offsets = []
    cur = off_data
    for p in payloads:
        cur = align(cur, 4)
        data_offsets.append(cur)
        cur += len(p)
    total = cur

    sec = bytearray(total)

    def put(off, b):
        sec[off:off + len(b)] = b

    hi = 0x80000000
    put(off_root, struct.pack("<IIHHHH", 0, 0, 0, 0, 0, 2))
    put(off_root + 16, struct.pack("<II", 3, hi | off_icon_names))
    put(off_root + 24, struct.pack("<II", 14, hi | off_group_names))
    put(off_icon_names, struct.pack("<IIHHHH", 0, 0, 0, 0, 0, count))
    relocs = []
    for i in range(count):
        lang_dir = off_icon_langs + i * (dir_size + ent)
        put(off_icon_names + 16 + i * ent, struct.pack("<II", i + 1, hi | lang_dir))
        put(lang_dir, struct.pack("<IIHHHH", 0, 0, 0, 0, 0, 1))
        de = off_data_entries + i * data_entry
        put(lang_dir + 16, struct.pack("<II", 1033, de))
        put(de, struct.pack("<IIII", data_offsets[i], len(payloads[i]), 0, 0))
        relocs.append(de)
    put(off_group_names, struct.pack("<IIHHHH", 0, 0, 0, 0, 0, 1))
    put(off_group_names + 16, struct.pack("<II", 1, hi | off_group_lang))
    put(off_group_lang, struct.pack("<IIHHHH", 0, 0, 0, 0, 0, 1))
    gde = off_data_entries + count * data_entry
    put(off_group_lang + 16, struct.pack("<II", 1033, gde))
    put(gde, struct.pack("<IIII", data_offsets[count], len(group), 0, 0))
    relocs.append(gde)
    for off, p in zip(data_offsets, payloads):
        put(off, p)

    hdr_size = 20
    sec_hdr = 40
    raw_ptr = hdr_size + sec_hdr
    reloc_ptr = raw_ptr + total
    sym_ptr = reloc_ptr + 10 * len(relocs)
    out = bytearray()
    out += struct.pack("<HHIIIHH", 0x8664, 1, 0, sym_ptr, 1, 0, 0)
    out += struct.pack("<8sIIIIIIHHI", b".rsrc", 0, 0, total, raw_ptr, reloc_ptr, 0, len(relocs), 0, 0x40000040)
    out += sec
    for r in relocs:
        out += struct.pack("<IIH", r, 0, 3)  # IMAGE_REL_AMD64_ADDR32NB against .rsrc
    out += struct.pack("<8sIhHBB", b".rsrc", 0, 1, 0, 3, 0)
    out += struct.pack("<I", 4)  # empty string table
    with open(path, "wb") as f:
        f.write(out)


def main():
    ico = os.path.join(ROOT, "assets", "appicon.ico")
    images, blobs = build_ico(ico)
    build_syso(os.path.join(ROOT, "cmd", "zteplus-tool", "rsrc_windows_amd64.syso"), images, blobs)
    ios = os.path.join(ROOT, "ios", "Resources", "Assets.xcassets", "AppIcon.appiconset", "AppIcon-1024.png")
    draw_mark(1024, rounded=False).convert("RGB").save(ios, format="PNG")
    print("wrote", ico, "and the Windows resource and iOS icon")


if __name__ == "__main__":
    sys.exit(main())
