"""The press for the Fun pictures: hand-placed shapes are inked, carved and printed like a lino block, then traced.

A picture is a function that draws on a `Block` in a square of 100 by 100. Points are written "x,y x,y* ...";
a star marks a sharp corner, everything else is a soft curve through the points.
"""
import math
import random

import numpy as np
import potrace
from PIL import Image, ImageDraw, ImageFilter

S = 8  # pixels to a unit
M = 6  # margin, in units, so that nothing is cut off at the edge
SIZE = (100 + 2 * M) * S


def pts(s):
    out = []
    for w in s.split():
        c = w.endswith('*')
        x, y = w.rstrip('*').split(',')
        out.append((float(x), float(y), c))
    return out


def curve(p, closed):
    """Catmull-Rom through the points, breaking at corners."""
    n = len(p)
    out = []
    for i in range(n if closed else n - 1):
        b, c = p[i], p[(i + 1) % n]
        a = p[(i - 1) % n] if closed or i > 0 else b
        d = p[(i + 2) % n] if closed or i < n - 2 else c
        if b[2]:
            a = b
        if c[2]:
            d = c
        # uneven spacing makes loops: hold the tangents to the length of the step
        step = math.dist(b[:2], c[:2]) or 1e-6
        la = math.dist(a[:2], c[:2]) or 1e-6
        ld = math.dist(b[:2], d[:2]) or 1e-6
        t1 = [(c[k] - a[k]) / la * step for k in (0, 1)]
        t2 = [(d[k] - b[k]) / ld * step for k in (0, 1)]
        for j in range(14):
            t = j / 14
            h1, h2 = 2 * t**3 - 3 * t**2 + 1, t**3 - 2 * t**2 + t
            h3, h4 = -2 * t**3 + 3 * t**2, t**3 - t**2
            out.append(tuple(h1 * b[k] + h2 * t1[k] + h3 * c[k] + h4 * t2[k] for k in (0, 1)))
    if not closed:
        out.append(p[-1][:2])
    return out


class Block:
    def __init__(self, seed):
        self.im = Image.new('L', (SIZE, SIZE), 0)
        self.d = ImageDraw.Draw(self.im)
        self.r = random.Random(seed)
        self.seed = seed
        self.m = (1, 0, 0, 1, 0, 0)

    def at(self, x=0, y=0, scale=1.0, rot=0.0, flip=False, about=(50, 50)):
        """Everything drawn after this is moved, turned and scaled about a point; at() puts it back."""
        c, s = math.cos(math.radians(rot)) * scale, math.sin(math.radians(rot)) * scale
        f = -1 if flip else 1
        ax, ay = about
        self.m = (c * f, s * f, -s, c, ax + x - c * f * ax + s * ay, ay + y - s * f * ax - c * ay)

    def _px(self, q):
        a, b, c, d, e, f = self.m
        return [((a * x + c * y + e + M) * S, (b * x + d * y + f + M) * S) for x, y in q]

    def poly(self, q, on=255):
        self.d.polygon(self._px(q), fill=on)

    def ink(self, *ss):
        for s in ss:
            self.poly(curve(pts(s), True))

    def cut(self, *ss):
        for s in ss:
            self.poly(curve(pts(s), True), 0)

    def brush(self, s, *w, on=255):
        """A stroke whose width runs through the given widths from end to end."""
        q = curve(pts(s), False)
        n = len(q)
        if len(w) == 1:
            w = (w[0], w[0])
        left, right = [], []
        for i, (x, y) in enumerate(q):
            u, v = q[max(0, i - 1)], q[min(n - 1, i + 1)]
            dx, dy = v[0] - u[0], v[1] - u[1]
            L = math.hypot(dx, dy) or 1e-6
            f = i / (n - 1) * (len(w) - 1)
            j = min(int(f), len(w) - 2)
            r = (w[j] + (w[j + 1] - w[j]) * (f - j)) / 2
            left.append((x - dy / L * r, y + dx / L * r))
            right.append((x + dy / L * r, y - dx / L * r))
            if i % 2 == 0 or i == n - 1:
                self.dot(x, y, r * 0.98, on, plain=True)
        for i in range(n - 1):
            self.poly([left[i], left[i + 1], right[i + 1], right[i]], on)

    def carve(self, s, *w):
        self.brush(s, *w, on=0)

    def dot(self, x, y, r, on=255, plain=False, ry=None):
        """A disc, a little out of round unless it is plain."""
        ry = ry or r
        k = 0 if plain else 0.05
        a, b = self.r.uniform(0, 6.3), self.r.uniform(0, 6.3)
        q = []
        for i in range(40):
            t = i / 40 * math.tau
            f = 1 + k * math.sin(2 * t + a) + k * 0.6 * math.sin(3 * t + b)
            q.append((x + math.cos(t) * r * f, y + math.sin(t) * ry * f))
        self.poly(q, on)

    def hole(self, x, y, r, ry=None):
        self.dot(x, y, r, 0, ry=ry)

    def star(self, x, y, n, ro, ri, rot=-90, on=255, wild=0.14):
        """A star cut freehand: no two points alike."""
        q = []
        for i in range(n * 2):
            a = math.radians(rot + i * 180 / n + self.r.uniform(-1, 1) * wild * 160 / n)
            r = (ri if i % 2 else ro) * (1 + self.r.uniform(-1, 1) * wild)
            q.append((x + math.cos(a) * r, y + math.sin(a) * r))
        self.poly(q, on)

    def eye(self, x, y, w=9, h=6, rot=0, pupil=0.34, look=0.0):
        """An almond eye, cut out, with the pupil left standing."""
        w, h = w * 1.3, h * 1.3
        c, s = math.cos(math.radians(rot)), math.sin(math.radians(rot))
        t = lambda u, v: f'{x + u * c - v * s},{y + u * s + v * c}'
        self.cut(' '.join([t(-w / 2, 0) + '*', t(-w * 0.1, -h / 2), t(w / 2, 0) + '*', t(w * 0.05, h / 2)]))
        self.dot(x + look * w * c, y + look * w * s, h * pupil)

    def tile(self, s=None):
        """A whole hand-cut block, to carve a picture out of."""
        j = lambda v: v + self.r.uniform(-1.6, 1.6)
        self.ink(s or f'{j(4)},{j(4)}* {j(50)},{j(3)} {j(96)},{j(4)}* {j(97)},{j(50)} {j(96)},{j(96)}* {j(50)},{j(97)} {j(4)},{j(96)}* {j(3)},{j(50)}')

    def gouge(self, *ss, w=2.6):
        """Short cuts of the chisel: in thick, out thin."""
        for s in ss:
            self.carve(s, w, w * 1.15, w * 0.25)


def noise(rs, cell):
    n = SIZE // cell + 3
    a = Image.fromarray((rs.random((n, n)) * 255).astype(np.uint8)).resize((n * cell, n * cell), Image.BICUBIC)
    return np.asarray(a)[:SIZE, :SIZE].astype(np.float32) / 255 - 0.5


def pull(b, wobble=1.0):
    """Print the block: the edge wanders like a blade, corners fill with ink, and it is a clean mask again."""
    rs = np.random.default_rng(b.seed)
    a = np.asarray(b.im)
    yy, xx = np.mgrid[0:SIZE, 0:SIZE]
    dx = (noise(rs, 60) * 1.5 + noise(rs, 20) * 0.32) * S * wobble
    dy = (noise(rs, 60) * 1.5 + noise(rs, 20) * 0.32) * S * wobble
    a = a[np.clip(yy + dy, 0, SIZE - 1).astype(int), np.clip(xx + dx, 0, SIZE - 1).astype(int)]
    f = np.asarray(Image.fromarray(a).filter(ImageFilter.GaussianBlur(0.5 * S))).astype(np.float32) / 255
    return f + noise(rs, 6) * 0.2 > 0.5


def trace(mask):
    """One compound path in a square of 1000 by 1000, in whole steps from point to point; what is carved is truly open."""
    solid = np.asarray(Image.fromarray((mask * 255).astype(np.uint8)).resize((SIZE // 2, SIZE // 2), Image.BOX)) > 127
    r = lambda p: (round((p.x * 2 / S - M) * 10), round((p.y * 2 / S - M) * 10))
    d = []
    for c in potrace.Bitmap(Image.fromarray(np.where(solid, 0, 255).astype(np.uint8))).trace(turdsize=12, alphamax=1.1, opttolerance=1.2):
        at = r(c.start_point)
        d.append(f'M{at[0]} {at[1]}')
        for s in c.segments:
            to = [r(s.c), r(s.end_point)] if s.is_corner else [r(s.c1), r(s.c2), r(s.end_point)]
            if s.is_corner:
                a, b = to
                d.append(f'l{a[0] - at[0]} {a[1] - at[1]} {b[0] - a[0]} {b[1] - a[1]}')
            else:
                d.append('c' + ' '.join(f'{x - at[0]} {y - at[1]}' for x, y in to))
            at = to[-1]
        d.append('z')
    return ''.join(d).replace(' -', '-')
