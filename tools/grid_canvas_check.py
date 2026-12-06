#!/usr/bin/env python3
"""Independent check of the page's own grid rasteriser (Spatial Grid v3).

`tools/grid_sender_shots.py` makes the real page draw the symbol into
`#lampGrid` and saves the canvas as PNG. This script re-reads those pixels with
the layout spec written out in tools/luma_grid3.py — not imported from grid.js —
so a mistake shared by the drawing and the decoding code would still show up.
"""
import json, os, sys

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import luma_grid3 as G

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))


def close(a, b, tolerance=26):
    return all(abs(a[c] - b[c]) <= tolerance for c in range(3))


def white_box(image):
    """Bounding box of the bright quiet zone: the symbol plus 1.2 modules."""
    width, height = image.size
    pixels = image.load()
    xs, ys = [], []
    for y in range(0, height, 2):
        for x in range(0, width, 2):
            if min(pixels[x, y]) > 235:
                xs.append(x); ys.append(y)
    if not xs:
        return None
    return min(xs), min(ys), max(xs), max(ys)


def check(path):
    image = Image.open(path).convert("RGB")
    width, height = image.size
    problems = []
    box = white_box(image)
    if not box:
        return {"file": os.path.basename(path), "problems": ["no quiet zone found"]}
    x0, y0, x1, y1 = box
    span = max(x1 - x0, y1 - y0) + 1
    module = span / (G.MODULES + 2 * G.QUIET)
    left = x0 + G.QUIET * module
    top = y0 + G.QUIET * module

    def at(mx, my):
        return image.getpixel((min(width - 1, int(left + mx * module)), min(height - 1, int(top + my * module))))

    # quiet zone is white, the canvas around it is near black
    if not close(at(-.6, -.6), (255, 255, 255), 14):
        problems.append("quiet zone is not white: %s" % (at(-.6, -.6),))
    if max(image.getpixel((2, 2))) > 20:
        problems.append("canvas corner is not black")

    # four finders: outer ring black, ring gap white, centre black
    for fx, fy in G.FINDER_ORIGIN:
        for di, dj, want in ((3, 3, (0, 0, 0)), (0, 3, (0, 0, 0)), (1, 3, (255, 255, 255)), (3, 1, (255, 255, 255))):
            got = at(fx + di + .5, fy + dj + .5)
            if not close(got, want, 34):
                problems.append("finder (%d,%d) module (%d,%d) %s != %s" % (fx, fy, di, dj, got, want))

    # calibration strips on both edges
    for row in G.BAR_ROW:
        for centre, role, _width in G.BARS:
            want = G.BAR_COLORS[role]
            got = at(centre, row + 3.5)
            if not close(got, want, 48):
                problems.append("calibration strip y=%d x=%.1f = %s, wanted %s" % (row, centre, got, want))

    white = at(9, 3.5)
    black = at(11, 3.5)

    def classify(rgb):
        norm = [max(0.0, min(1.35, (rgb[c] - black[c]) / max(18.0, white[c] - black[c]))) for c in range(3)]
        targets = [(1, 0, 0), (0, 1, 0), (0, 0, 1), (1, 1, 1)]
        best, distance = 0, 1e9
        for index, target in enumerate(targets):
            value = sum((norm[c] - target[c]) ** 2 for c in range(3)) ** .5
            if value < distance:
                best, distance = index, value
        return best

    cells = []
    for row in range(G.SIZE):
        for col in range(G.SIZE):
            cells.append(classify(at(G.DATA + col + .5, G.DATA + row + .5)))

    markers = [cells[slot] for slot in G.CORNER_CELLS]
    if markers != G.CORNER_SYMBOLS:
        problems.append("orientation cells are %s, wanted %s" % (markers, G.CORNER_SYMBOLS))

    payload = [symbol for slot, symbol in enumerate(cells) if slot not in G.CORNER_CELLS]
    raw = bytearray()
    for at_index in range(0, len(payload) - 3, 4):
        raw.append(payload[at_index] << 6 | payload[at_index + 1] << 4 | payload[at_index + 2] << 2 | payload[at_index + 3])
    packet = G.parse(raw)

    # a hairline gap must exist between two neighbouring data tiles
    gap_white = False
    for row in range(G.SIZE):
        boundary = image.getpixel((int(left + (G.DATA + .5) * module), int(top + (G.DATA + row + .5) * module)))
        if max(boundary) > 220 and max(boundary) - min(boundary) < 22:
            gap_white = True
            break

    return {
        "file": os.path.basename(path),
        "size": [width, height],
        "module": round(module, 2),
        "bytes": list(raw),
        "packet": None if not packet else {"seq": packet["seq"], "len": packet["plan"]["length"], "tag": packet["tag"]},
        "crc": bool(packet),
        "markers": markers,
        "tile_gap": gap_white,
        "problems": problems,
    }


def main():
    directory = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "qa", "grid3", "canvas")
    results = []
    for index in range(3):
        path = os.path.join(directory, "canvas-%d.png" % index)
        if not os.path.exists(path):
            continue
        results.append(check(path))
    if not results:
        raise SystemExit("no canvas-*.png in " + directory)
    print(json.dumps(results, indent=1))
    for item in results:
        assert not item["problems"], item
        assert item["crc"], item
        assert item["packet"] is not None, item
        assert item["tile_gap"], "the data tiles must keep their hairline gap"
    seqs = [item["packet"]["seq"] for item in results]
    assert seqs == [0, 1, 2], "each saved canvas is the next frame of one message"
    print("GRID V3 CANVAS CHECK PASS")


main()
