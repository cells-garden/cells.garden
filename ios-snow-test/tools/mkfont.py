#!/usr/bin/env python3
"""Snow as a font.

iOS keeps a line of timer text ("0:07") ticking inside a widget without running any
app code. These fonts turn that text into pictures: the two digits of the seconds
become one glyph, and that glyph is a whole frame of falling snow.

  GardenSnowFar1 / Far2 / Mid / Near   seconds 00..59 -> frame 0..29 (one frame per 2 s)
  GardenSnowBlink                      even seconds -> a solid block, odd seconds -> nothing

Usage: python3 mkfont.py <out dir>
"""
import random
import sys
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

UPM, U = 1024, 16          # 16 font units per art pixel: 1 em = 64 art pixels
TW, VIS = 540, 192         # widest scene and tallest sky, in art pixels
DIG = "zero one two three four five six seven eight nine".split()
SEP = {":": "colon", ".": "period", ",": "comma", "∶": "ratio", "：": "fwcolon"}
HID = [0x20, 0xA0, 0x2D, 0x2007, 0x2009, 0x202F, 0x200E, 0x200F, 0x2212, *range(0x202A, 0x202F), *range(0x2066, 0x206A)]
SWAY = {1: [0, 1, 1, 0, -1, -1], 2: [0, 1, 2, 2, 1, 0, -1, -2, -2, -1], 3: [0, 1, 2, 3, 3, 2, 1, 0, -1, -2, -3, -3, -2, -1, 0]}
# name, art pixels fallen per 2 s, art pixels of sky per flake, sideways drift
GROUPS = [("Far1", 3, 640, 1), ("Far2", 4, 640, 1), ("Mid", 6, 750, 2), ("Near", 10, 1600, 3)]


def box(pen, x0, y0, x1, y1):
    pen.moveTo((x0 * U, y0 * U)), pen.lineTo((x0 * U, y1 * U)), pen.lineTo((x1 * U, y1 * U)), pen.lineTo((x1 * U, y0 * U)), pen.closePath()


def build(name, glyphs, wide, pick, path):
    """glyphs: extra glyphs by name; wide: the ones as wide as the scene; pick(seconds) -> glyph name."""
    empty = TTGlyphPen(None).glyph
    glyphs = {".notdef": empty(), "blank": empty(), **{g: empty() for g in DIG + list(SEP.values())}, **glyphs}
    fb = FontBuilder(UPM, isTTF=True)
    fb.setupGlyphOrder(list(glyphs))
    fb.setupCharacterMap({**{0x30 + i: g for i, g in enumerate(DIG)}, **{ord(c): g for c, g in SEP.items()}, **{c: "blank" for c in HID}})
    fb.setupGlyf(glyphs)
    glyf = fb.font["glyf"]
    fb.setupHorizontalMetrics({g: (TW * U if g in wide else 0, getattr(glyf[g], "xMin", 0)) for g in glyphs})
    fb.setupHorizontalHeader(ascent=VIS * U, descent=0, lineGap=0)
    fb.setupNameTable({"familyName": name, "styleName": "Regular", "fullName": name, "psName": name})
    fb.setupOS2(version=4, sTypoAscender=VIS * U, sTypoDescender=0, sTypoLineGap=0, usWinAscent=VIS * U, usWinDescent=0, fsSelection=0xC0)
    fb.setupPost()
    pairs = "\n".join(f"  sub {DIG[s // 10]} {DIG[s % 10]} by {pick(s)};" for s in range(60))
    every = "\n".join(f"feature {f} {{ lookup LAST; }} {f};" for f in ("ccmp", "rlig", "liga", "calt"))
    # Only the last pair of digits is the seconds: a pair before a separator or a digit (minutes, hours) stays blank.
    addOpenTypeFeaturesFromString(fb.font, f"""languagesystem DFLT dflt; languagesystem latn dflt;
@dig = [{' '.join(DIG)}]; @sep = [{' '.join(SEP.values())}];
lookup SEC {{\n{pairs}\n}} SEC;
lookup LAST {{ ignore sub @dig' @dig' @sep; ignore sub @dig' @dig' @dig; sub @dig' lookup SEC @dig'; }} LAST;
{every}""")
    fb.save(path)


def snow(out, name, fall, area, drift):
    rnd, period = random.Random(name), 30 * fall      # after 60 s the field has moved one period: the loop closes
    pen = TTGlyphPen(None)
    for _ in range(round((TW + 8) * period / area)):
        x, y = rnd.randrange(-4, TW + 4), rnd.randrange(period)
        for k in range(-(-VIS // period) + 1):         # copies above, to fill the sky as the field falls
            box(pen, x, y + k * period, x + 1, y + k * period + 1)
    glyphs, sway = {"tile": pen.glyph()}, SWAY[drift]
    for c in range(30):
        pen = TTGlyphPen(glyphs)
        pen.addComponent("tile", (1, 0, 0, 1, sway[c % len(sway)] * U, -fall * c * U))
        glyphs[f"f{c}"] = pen.glyph()
    build("GardenSnow" + name, glyphs, {f"f{c}" for c in range(30)}, lambda s: f"f{s // 2}", f"{out}/GardenSnow{name}.ttf")


def blink(out):
    pen = TTGlyphPen(None)
    box(pen, 0, 0, TW, VIS)
    build("GardenSnowBlink", {"on": pen.glyph(), "off": TTGlyphPen(None).glyph()}, {"on", "off"}, lambda s: "off" if s % 2 else "on", f"{out}/GardenSnowBlink.ttf")


if __name__ == "__main__":
    for g in GROUPS:
        snow(sys.argv[1], *g)
    blink(sys.argv[1])
