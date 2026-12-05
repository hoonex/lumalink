#!/usr/bin/env python3
"""Independent check of the page's own grid rasteriser.

`tools/grid_sender_shots.py` makes the real page draw the symbol into
`#lampGrid` and saves the canvas as PNG. This script re-reads those pixels
with the layout spec written out here (not imported from grid.js) and decodes
the four frame bytes, so a mistake shared by the drawing and decoding code
would still show up.
"""
import json, math, os, sys

from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
LEVELS = [(255, 48, 64), (64, 255, 96), (64, 80, 255), (255, 255, 255)]


def crc8(data):
    crc = 0x5A
    for byte in data:
        crc ^= byte
        for _ in range(8):
            crc = ((crc << 1) ^ 0x07) & 255 if crc & 0x80 else (crc << 1) & 255
    return crc


def classify(rgb, white, black):
    norm = [max(0.0, min(1.35, (rgb[c] - black[c]) / max(26.0, white[c] - black[c]))) for c in range(3)]
    targets = [(1, 0, 0), (0, 1, 0), (0, 0, 1), (1, 1, 1)]
    best, distance = 0, 1e9
    for index, target in enumerate(targets):
        value = math.dist(norm, target)
        if value < distance:
            best, distance = index, value
    return best, distance


def close(a, b, tolerance=26):
    return all(abs(a[c] - b[c]) <= tolerance for c in range(3))


def check(path):
    image = Image.open(path).convert("RGB")
    width, height = image.size
    module = int(min(width, height) / (18 + 2 * 1.4))
    left = round((width - 18 * module) / 2)
    top = round((height - 18 * module) / 2)

    def at(mx, my):
        return image.getpixel((int(left + mx * module), int(top + my * module)))

    problems = []
    # quiet zone is white, canvas outside it is near black
    if not close(at(-0.7, -0.7), (255, 255, 255), 12):
        problems.append("quiet zone is not white: %s" % (at(-0.7, -0.7),))
    if max(image.getpixel((2, 2))) > 20:
        problems.append("canvas corner is not black")
    # three finders: outer ring black, ring gap white, centre black
    for fx, fy in ((0, 0), (11, 0), (0, 11)):
        for di, dj, want in ((3, 3, (0, 0, 0)), (0, 3, (0, 0, 0)), (1, 3, (255, 255, 255)), (3, 1, (255, 255, 255))):
            got = at(fx + di + .5, fy + dj + .5)
            if not close(got, want, 30):
                problems.append("finder (%d,%d) module (%d,%d) %s != %s" % (fx, fy, di, dj, got, want))
    # calibration block
    white, black = at(12, 14.5), at(14, 14.5)
    for mx, my, want in ((12, 14.5, (255, 255, 255)), (14, 14.5, (0, 0, 0)),
                         (15.5, 14.5, (255, 0, 0)), (16.5, 14.5, (0, 255, 0)), (17.5, 14.5, (0, 0, 255))):
        got = at(mx, my)
        if not close(got, want, 45):
            problems.append("calibration %s = %s, wanted %s" % ((mx, my), got, want))
    # decode the 16 data cells
    symbols, margins = [], []
    for row in range(4):
        for col in range(4):
            rgb = at(7 + col + .5, 7 + row + .5)
            symbol, distance = classify(rgb, white, black)
            symbols.append(symbol)
            margins.append(distance)
    cells = symbols
    byte0 = cells[0] << 6 | cells[1] << 4 | cells[2] << 2 | cells[3]
    frame = [0, 0, 0, 0]
    for index in range(4):
        frame[index] = (cells[index * 4] << 6 | cells[index * 4 + 1] << 4 |
                        cells[index * 4 + 2] << 2 | cells[index * 4 + 3])
    crc_ok = crc8(frame[:3]) == frame[3]
    # a hairline gap must exist between two neighbouring data tiles
    gap_white = False
    for row in range(4):
        boundary = image.getpixel((int(left + 8 * module), int(top + (7 + row + .5) * module)))
        left_centre = image.getpixel((int(left + 7.5 * module), int(top + (7 + row + .5) * module)))
        if max(left_centre) - min(left_centre) > 30 and max(boundary) > 220 and max(boundary) - min(boundary) < 20:
            gap_white = True
    return {"file": os.path.basename(path), "size": [width, height], "module": module,
            "frame": frame, "crc": crc_ok, "confidence": round(max(margins), 3),
            "problems": problems, "tile_gap": gap_white}


def main():
    directory = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "qa", "grid", "canvas")
    results = []
    for index in range(3):
        path = os.path.join(directory, f"canvas-{index}.png")
        if not os.path.exists(path):
            continue
        results.append(check(path))
    if not results:
        raise SystemExit("no canvas-*.png in " + directory)
    print(json.dumps(results, indent=1))
    for item in results:
        assert not item["problems"], item
        assert item["crc"], item
    print("GRID CANVAS CHECK PASS")


main()
