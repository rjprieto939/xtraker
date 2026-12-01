"""Render the Xtraker vector mark to build/icon.png (1024), build/icon.ico and build/icon.icns.

Same geometry as build/icon.svg and frontend/src/components/Logo.tsx (512-unit viewBox).
Pure Pillow, so it runs identically on Windows, macOS and Linux CI runners.
"""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "build"
SS = 4  # supersampling
N = 1024 * SS
K = N / 512.0


def hex2rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def gradient(c0, c1, direction):
    """direction: 'v' (top->bottom), 'up' (bottom-left->top-right), 'down' (top-left->bottom-right)."""
    a, b = hex2rgb(c0), hex2rgb(c1)
    small = 256
    g = Image.new("RGB", (small, small))
    px = g.load()
    for y in range(small):
        for x in range(small):
            if direction == "v":
                t = y / (small - 1)
            elif direction == "up":
                t = (x + (small - 1 - y)) / (2 * (small - 1))
            else:
                t = (x + y) / (2 * (small - 1))
            px[x, y] = tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))
    return g.resize((N, N), Image.BILINEAR)


def stroke_mask(points, width):
    m = Image.new("L", (N, N), 0)
    d = ImageDraw.Draw(m)
    pts = [(x * K, y * K) for x, y in points]
    w = width * K
    d.line(pts, fill=255, width=int(w), joint="curve")
    r = w / 2
    for x, y in (pts[0], pts[-1]):
        d.ellipse((x - r, y - r, x + r, y + r), fill=255)
    return m


def cubic(p0, p1, p2, p3, n=24):
    out = []
    for i in range(n + 1):
        t = i / n
        mt = 1 - t
        out.append((mt ** 3 * p0[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + t ** 3 * p3[0],
                    mt ** 3 * p0[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + t ** 3 * p3[1]))
    return out


def wave_points():
    # M96 256 C117 226,139 226,160 256 S203 286,224 256 S267 226,288 256 S331 286,352 256 S395 226,416 256
    segs = [((96, 256), (117, 226), (139, 226), (160, 256))]
    prev_c2, cur = (139, 226), (160, 256)
    for c2, end in (((203, 286), (224, 256)), ((267, 226), (288, 256)), ((331, 286), (352, 256)), ((395, 226), (416, 256))):
        c1 = (2 * cur[0] - prev_c2[0], 2 * cur[1] - prev_c2[1])
        segs.append((cur, c1, c2, end))
        prev_c2, cur = c2, end
    pts = []
    for s in segs:
        pts += cubic(*s)
    return pts


def render() -> Image.Image:
    img = Image.new("RGBA", (N, N), (0, 0, 0, 0))
    # background tile
    tile = Image.new("L", (N, N), 0)
    ImageDraw.Draw(tile).rounded_rectangle((16 * K, 16 * K, 496 * K, 496 * K), radius=112 * K, fill=255)
    img.paste(gradient("#1F222A", "#0F1014", "v"), (0, 0), tile)
    border = Image.new("L", (N, N), 0)
    ImageDraw.Draw(border).rounded_rectangle((16 * K, 16 * K, 496 * K, 496 * K), radius=112 * K, outline=255, width=int(8 * K))
    img.paste(Image.new("RGB", (N, N), hex2rgb("#2A2E38")), (0, 0), border)
    # X strokes
    img.paste(gradient("#00D1FF", "#7CF3FF", "up"), (0, 0), stroke_mask([(142, 370), (370, 142)], 64))
    img.paste(gradient("#FF5C8A", "#FFB547", "down"), (0, 0), stroke_mask([(142, 142), (370, 370)], 64).point(lambda v: int(v * 0.95)))
    # waveform
    wm = stroke_mask(wave_points(), 14).point(lambda v: int(v * 0.9))
    img.paste(Image.new("RGB", (N, N), hex2rgb("#E6E8EE")), (0, 0), wm)
    return img.resize((1024, 1024), Image.LANCZOS)


def main():
    OUT.mkdir(exist_ok=True)
    icon = render()
    icon.save(OUT / "icon.png")
    icon.save(OUT / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    try:
        icon.save(OUT / "icon.icns")
    except Exception as e:  # electron-builder can also derive .icns from icon.png
        print("icns skipped:", e)
    print("icons written to", OUT)


if __name__ == "__main__":
    main()
