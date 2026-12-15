# Shapes every timer string the way a text engine does and replays the snowfall from the glyphs.
import os, sys, uharfbuzz as hb
from fontTools.ttLib import TTFont
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from mkfont import GROUPS, U, TW, VIS
DIR = sys.argv[1]   # usage: python3 verify.py <font dir>

DIGITS = "zero one two three four five six seven eight nine".split()
def shape(path, text):
    face = hb.Face(open(path, "rb").read()); font = hb.Font(face); buf = hb.Buffer()
    buf.add_str(text); buf.guess_segment_properties(); hb.shape(font, buf)
    return [(font.glyph_to_string(i.codepoint), p.x_advance) for i, p in zip(buf.glyph_infos, buf.glyph_positions)]

def times():
    for m in range(10):
        for s in range(60): yield f"{m}:{s:02d}", s
    for t, s in [("12:34", 34), ("59:59", 59), ("1:02:03", 3), ("12:00:01", 1), ("123:45:07", 7), ("0.07", 7), ("‎0:41", 41), ("1∶2∶3", None)]: yield t, s

bad = 0
for name, fall, area, drift in GROUPS + [("Blink", 0, 0, 0)]:
    path = f"{DIR}/GardenSnow{name}.ttf"
    for text, s in times():
        run = shape(path, text)
        got = [g for g in run if g[0] not in ("blank", "colon", "period", "ratio", "fwcolon") and g[0] not in DIGITS]
        want = [] if s is None else [(("off" if s % 2 else "on") if name == "Blink" else f"f{s // 2}", TW * U)]
        if got != want: bad += 1; print("WRONG", name, repr(text), got, want)
        if sum(a for _, a in run) != (TW * U if s is not None else 0): bad += 1; print("WIDTH", name, repr(text))
print("shaping:", "ok" if not bad else f"{bad} wrong", "for 5 fonts x", len(list(times())), "strings")

# Replay: where is every flake at each step of the 60 s loop? One step = 2 s / fall.
for name, fall, area, drift in GROUPS:
    f = TTFont(f"{DIR}/GardenSnow{name}.ttf"); glyf = f["glyf"]
    xs = glyf["tile"].getCoordinates(glyf)[0]
    def flakes(c):
        comp = glyf[f"f{c}"].components[0]
        return {(xs[i][0] // U + comp.x // U, xs[i][1] // U + comp.y // U) for i in range(0, len(xs), 4)}
    period = 30 * fall; frames = [flakes(c) for c in range(30)]
    seen = lambda c, j: {(x, y - j) for x, y in frames[c] if 0 <= y - j < VIS}       # sub-step j is the view pushed j pixels down
    steps = [seen(c, j) for c in range(30) for j in range(fall)]
    wrong = 0
    for n, now in enumerate(steps):
        nxt = steps[(n + 1) % len(steps)]; dxs = {0} if (n + 1) % fall else {-1, 0, 1}
        if not any({(x + dx, y - 1) for x, y in now if y >= 1} == {p for p in nxt if p[1] < VIS - 1} for dx in dxs): wrong += 1
    small = sum(1 for x, y in steps[0] if 0 <= x < 243 and y < 159)
    print(f"{name}: {len(steps)} steps per loop, every flake moves 1 px per step: {'ok' if not wrong else str(wrong) + ' wrong'}; "
          f"{small} flakes over a small widget (site: {243 * 159 // area}); {len(xs)} points; pattern repeats every {period} px")
