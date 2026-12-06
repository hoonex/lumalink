#!/usr/bin/env python3
"""Independent Spatial Grid v3 model for the browser checks.

Nothing here is imported from dist/grid.js: the module layout, the packet
layout, the Reed-Solomon parity and the corner markers are written out again
from the specification, so a mistake shared by the drawing and the decoding
code would still show up when the page's own canvas is read back.
"""
import math

from PIL import Image

MODULES = 24
QUIET = 1.2
DATA = 7
SIZE = 10
FINDER = 7
FINDER_ORIGIN = [(0, 0), (17, 0), (0, 17), (17, 17)]
CENTRES = [(3.5, 3.5), (20.5, 3.5), (20.5, 20.5), (3.5, 20.5)]
LEVELS = [(255, 48, 64), (64, 255, 96), (64, 80, 255), (255, 255, 255)]
BARS = [(9, 0, 2), (11, 1, 2), (12.5, 2, 1), (13.5, 3, 1), (14.5, 4, 1)]
BAR_COLORS = [(255, 255, 255), (0, 0, 0), (255, 0, 0), (0, 255, 0), (0, 0, 255)]
BAR_ROW = [0, 17]
CORNER_CELLS = [0, 9, 99, 90]
CORNER_SYMBOLS = [0, 3, 3, 3]
BYTES = 24
BODY = 16
MEND = 5
BLOCK = 22
CHUNK = 11
TAG = 3
VERSION = 3
DWELL = 170
LIMIT = 64

# ── GF(256) and Reed-Solomon ────────────────────────────────────────────────
GF_EXP = [0] * 512
GF_LOG = [0] * 256
_value = 1
for _index in range(255):
    GF_EXP[_index] = _value
    GF_LOG[_value] = _index
    _value <<= 1
    if _value & 256:
        _value ^= 0x11D
for _index in range(255, 512):
    GF_EXP[_index] = GF_EXP[_index - 255]


def gf_mul(a, b):
    return GF_EXP[GF_LOG[a] + GF_LOG[b]] if a and b else 0


def gf_inv(a):
    return GF_EXP[255 - GF_LOG[a]]


def parity(values, count):
    """Systematic evaluation code: p(x) through (0..k-1, values), p(k..k+m-1)."""
    k = len(values)
    scale = []
    for slot in range(k):
        total = 1
        for other in range(k):
            if other != slot:
                total = gf_mul(total, slot ^ other)
        scale.append(gf_inv(total))
    out = []
    for step in range(count):
        x = k + step
        total = 0
        for slot in range(k):
            weight = 1
            for other in range(k):
                if other != slot:
                    weight = gf_mul(weight, x ^ other)
            total ^= gf_mul(values[slot], gf_mul(weight, scale[slot]))
        out.append(total)
    return out


def interpolate(points):
    """points: [(x, value)] with exactly k entries -> callable for any x."""
    k = len(points)
    scale = []
    for slot in range(k):
        total = 1
        for other in range(k):
            if other != slot:
                total = gf_mul(total, points[slot][0] ^ points[other][0])
        scale.append(gf_inv(total))

    def evaluate(x):
        total = 0
        for slot in range(k):
            weight = 1
            for other in range(k):
                if other != slot:
                    weight = gf_mul(weight, x ^ points[other][0])
            total ^= gf_mul(points[slot][1], gf_mul(weight, scale[slot]))
        return total
    return evaluate


def crc16(data):
    crc = 0xFFFF
    for byte in data:
        crc ^= byte << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) & 0xFFFF if crc & 0x8000 else (crc << 1) & 0xFFFF
    return crc


# ── packets ─────────────────────────────────────────────────────────────────
def plan(length):
    size = max(0, min(LIMIT, int(length)))
    k = max(1, math.ceil(size / CHUNK))
    m = min(8, max(3, math.ceil(k / 2)))
    return {"k": k, "m": m, "n": k + m, "length": size}


def chunks_for(tag, data):
    spec = plan(len(data))
    chunks = []
    for slot in range(spec["k"]):
        chunk = bytearray(CHUNK)
        piece = data[slot * CHUNK:(slot + 1) * CHUNK]
        chunk[:len(piece)] = piece
        chunks.append(bytes(chunk))
    originals = chunks[:]
    for step in range(spec["m"]):
        extra = bytearray(CHUNK)
        for at in range(CHUNK):
            extra[at] = parity([chunk[at] for chunk in originals], spec["m"])[step]
        chunks.append(bytes(extra))
    return spec, [bytes(tag[:TAG]).ljust(TAG, b"\0")], chunks


def packet_bytes(length, tag, seq, chunk):
    body = bytearray([seq, VERSION, length & 255, tag[0], tag[1], tag[2]])
    body += chunk
    body = bytearray(body[:BLOCK])
    body += bytearray(parity(list(body), MEND))
    check = crc16(body)
    return bytes(body) + bytes([check >> 8, check & 255])


def frames_for(tag, data):
    spec, tags, chunks = chunks_for(tag, data)
    out = []
    for seq, chunk in enumerate(chunks):
        raw = packet_bytes(spec["length"], tags[0], seq, chunk)
        out.append({"seq": seq, "bytes": raw, "cells": cells_of(raw)})
    return spec, out


def cells_of(raw):
    cells = [0] * (SIZE * SIZE)
    for slot, symbol in zip(CORNER_CELLS, CORNER_SYMBOLS):
        cells[slot] = symbol
    at = 0
    for byte in raw:
        for shift in (6, 4, 2, 0):
            while at in CORNER_CELLS:
                at += 1
            cells[at] = (byte >> shift) & 3
            at += 1
    return cells


def parse(raw):
    if len(raw) != BYTES:
        return None
    if crc16(raw[:BLOCK]) != (raw[BLOCK] << 8 | raw[BLOCK + 1]):
        return None
    if raw[1] != VERSION:
        return None
    spec = plan(raw[2])
    if raw[0] >= spec["n"]:
        return None
    return {"seq": raw[0], "tag": list(raw[3:6]), "payload": raw[6:6 + CHUNK], "plan": spec}


def recover(packets, spec):
    if len(packets) < spec["k"]:
        return None
    chosen = packets[:spec["k"]]
    data = bytearray(spec["length"])
    for at in range(CHUNK):
        curve = interpolate([(packet["seq"], packet["payload"][at]) for packet in chosen])
        for slot in range(spec["k"]):
            index = slot * CHUNK + at
            if index < spec["length"]:
                data[index] = curve(slot)
    return bytes(data)


# ── symbol ──────────────────────────────────────────────────────────────────
BAR_TABLE = [-1] * MODULES
for _x, _role, _width in BARS:
    for _step in range(_width):
        BAR_TABLE[int(_x) + _step] = _role


def module_color(i, j, cells):
    in_column = i < 7 or i >= 17
    in_row = j < 7 or j >= 17
    if in_column and in_row:
        di = i - 17 if i >= 17 else i
        dj = j - 17 if j >= 17 else j
        ring = max(abs(di - 3), abs(dj - 3))
        return (0, 0, 0) if ring == 3 or ring <= 1 else (255, 255, 255)
    if in_row and 0 <= BAR_TABLE[i]:
        return BAR_COLORS[BAR_TABLE[i]]
    if DATA <= i < DATA + SIZE and DATA <= j < DATA + SIZE and cells:
        return LEVELS[cells[(j - DATA) * SIZE + (i - DATA)] & 3]
    return (255, 255, 255)


def symbol_image(cells, module=12):
    """Flat symbol (RGBA, quiet zone transparent outside the white border)."""
    from PIL import ImageDraw
    span = MODULES + QUIET * 2
    size = int(round(span * module))
    image = Image.new("RGBA", (size, size), (5, 5, 7, 0))
    draw = ImageDraw.Draw(image)
    left = (size - MODULES * module) / 2
    quiet = QUIET * module
    draw.rectangle([left - quiet, left - quiet, left + MODULES * module + quiet, left + MODULES * module + quiet],
                   fill=(255, 255, 255, 255))
    for j in range(MODULES):
        for i in range(MODULES):
            colour = module_color(i, j, cells)
            if colour == (255, 255, 255):
                continue
            draw.rectangle([left + i * module, left + j * module,
                            left + (i + 1) * module - 1, left + (j + 1) * module - 1],
                           fill=colour + (255,))
    pad = max(1, module * 0.06)
    for row in range(SIZE):
        for col in range(SIZE):
            symbol = cells[row * SIZE + col] & 3
            if symbol == 3:
                continue
            x0 = left + (DATA + col) * module + pad
            y0 = left + (DATA + row) * module + pad
            draw.rectangle([x0, y0, x0 + module - pad * 2 - 1, y0 + module - pad * 2 - 1],
                           fill=LEVELS[symbol] + (255,))
    return image


def quad(cx, cy, size, tilt=0.0, perspective=0.0, squash=1.0):
    half = size / 2.0
    near = half * (1 + perspective)
    far = half * (1 - perspective)
    points = [(-far, -near), (far, -near), (half, near), (-half, near)]
    points = [(x, y * squash) for x, y in points]
    cos, sin = math.cos(tilt), math.sin(tilt)
    return [(cx + x * cos - y * sin, cy + x * sin + y * cos) for x, y in points]


def find_coeffs(destination, source):
    """PIL PERSPECTIVE coefficients mapping output pixels back to the source."""
    matrix = []
    for (dx, dy), (sx, sy) in zip(destination, source):
        matrix.append([dx, dy, 1, 0, 0, 0, -sx * dx, -sx * dy, sx])
        matrix.append([0, 0, 0, dx, dy, 1, -sy * dx, -sy * dy, sy])
    # Gaussian elimination on 8x9
    rows = len(matrix)
    for column in range(8):
        pivot = max(range(column, rows), key=lambda r: abs(matrix[r][column]))
        if abs(matrix[pivot][column]) < 1e-12:
            return None
        matrix[column], matrix[pivot] = matrix[pivot], matrix[column]
        scale = matrix[column][column]
        for at in range(column, 9):
            matrix[column][at] /= scale
        for row in range(rows):
            if row == column:
                continue
            factor = matrix[row][column]
            if not factor:
                continue
            for at in range(column, 9):
                matrix[row][at] -= factor * matrix[column][at]
    return [matrix[row][8] for row in range(8)]


def paste_symbol(scene, cells, destination, module=12):
    """Draws the symbol onto an RGB PIL image through a projective quad."""
    symbol = symbol_image(cells, module)
    span = symbol.size[0]
    source = [(0, 0), (span, 0), (span, span), (0, span)]
    coeffs = find_coeffs(destination, source)
    if not coeffs:
        return scene
    warped = symbol.transform(scene.size, Image.PERSPECTIVE, coeffs, resample=Image.BILINEAR)
    scene.paste(warped, (0, 0), warped)
    return scene
