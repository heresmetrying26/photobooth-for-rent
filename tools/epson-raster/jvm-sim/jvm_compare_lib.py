"""Shared helpers for comparing an engine job (jvm-sim) with a driver job (file-port capture) on the same 27 x 27 patch chart."""
import os, sys, re, base64
HERE = os.path.dirname(os.path.abspath(__file__))
RASTER = os.path.abspath(os.path.join(HERE, '..'))
sys.path.insert(0, RASTER)
from epsonjob import Job as EJob          # noqa: E402  (tools/epson-raster/epsonjob.py)
from recon import recon                   # noqa: E402  (tools/epson-raster/recon.py)

KT = os.path.join(RASTER, '..', '..', 'android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'EpsonL3210RasterJob.kt')
INK = (2, 1, 4, 0)            # job colour codes in C, M, Y, K order


def lut(name):
    """One of LUT720_B64 / LUT1440_B64 / LUT720_MATTE_B64 / LUT1440_MATTE_B64 from the engine source (729 x CMYK bytes)."""
    return base64.b64decode(re.search(name + r' =\s*"([^"]+)"', open(KT, encoding='utf8').read()).group(1))


def _idx(v):
    return (7, (v - 224) / 31.0) if v >= 224 else (v >> 5, (v & 31) / 32.0)


def expect(l, r, g, b):
    """The table's own prediction for a colour: the same trilinear lookup the engine does."""
    (ri, rf), (gi, gf), (bi, bf) = _idx(r), _idx(g), _idx(b)
    out = [0.0] * 4
    for dr, wr in ((0, 1 - rf), (1, rf)):
        for dg, wg in ((0, 1 - gf), (1, gf)):
            for db, wb in ((0, 1 - bf), (1, bf)):
                o = ((ri + dr) * 81 + (gi + dg) * 9 + (bi + db)) * 4
                for c in range(4):
                    out[c] += l[o + c] * wr * wg * wb
    return out


LV = (0, 32, 64, 96, 128, 160, 192, 224, 255)


def chart_colours(chart):
    """The colour of each of the 729 patches. chart = 'nodes' (every node of the 9x9x9 cube) or 'rand' (pseudo-random, between nodes)."""
    if chart == 'rand':
        return [((i * 73 + 29) % 256, (i * 151 + 71) % 256, (i * 211 + 113) % 256) for i in range(729)]
    return [(LV[i // 81], LV[(i // 9) % 9], LV[i % 9]) for i in range(729)]


def corr(xs, ys):
    n = len(xs); mx = sum(xs) / n; my = sum(ys) / n
    sxx = sum((x - mx) ** 2 for x in xs); syy = sum((y - my) ** 2 for y in ys); sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    return (sxy / (sxx * syy) ** 0.5) if sxx and syy else 0.0


class Job:
    """A job turned into per-ink dot planes by recon.py; the black frame of the chart gives its position."""
    def __init__(self, path):
        self.m, self.planes, (self.W, self.H) = recon(path)
        K = self.planes[0]
        ys = [y for y in range(self.H) if any(K[y])]
        self.y0, self.y1 = ys[0], ys[-1]
        self.x0 = min(next(i for i, v in enumerate(K[y]) if v) for y in ys[::7])
        self.x1 = max(len(K[y]) - 1 - next(i for i, v in enumerate(reversed(K[y])) if v) for y in ys[::7])
        self.sx = (self.x1 - self.x0 + 1) / 1140.0; self.sy = (self.y1 - self.y0 + 1) / 1740.0

    def patch(self, i, esc, dx=0, dy=0):
        cx, cy = i % 27, i // 27
        gx0 = max(0, int(self.x0 + (60 + 40 * cx + 10 - 30) * self.sx) + dx); gx1 = int(self.x0 + (60 + 40 * cx + 30 - 30) * self.sx) + dx
        gy0 = int(self.y0 + (60 + 62 * cy + 16 - 30) * self.sy) + dy; gy1 = int(self.y0 + (60 + 62 * cy + 46 - 30) * self.sy) + dy
        pl = self.planes[esc]; tot = 0
        for y in range(max(0, gy0), min(self.H, gy1)):
            tot += sum(pl[y][gx0:gx1])
        return tot / (3.0 * (gy1 - gy0) * (gx1 - gx0)) * 255.0     # mean drop size 0..255 over the middle of the patch

    def search(self, esc, slot, ref, xr, yr, xs, ys):
        """Offset (in dots) of one ink's plane that best matches the reference table: recon.py places the inks a few dots apart."""
        idx = list(range(0, 729, 7)); best = (-2, 0, 0)
        for dx in range(-xr, xr + 1, xs):
            for dy in range(-yr, yr + 1, ys):
                c = corr([self.patch(i, esc, dx, dy) for i in idx], [ref[i][slot] for i in idx])
                if c > best[0]: best = (c, dx, dy)
        _, bx, by = best
        for dx in range(bx - xs, bx + xs + 1, max(1, xs // 4)):
            for dy in range(by - ys, by + ys + 1, max(1, ys // 4)):
                c = corr([self.patch(i, esc, dx, dy) for i in idx], [ref[i][slot] for i in idx])
                if c > best[0]: best = (c, dx, dy)
        return best

    def aligned_table(self, ref, scale):
        """729 x CMYK dot coverage, each ink read at the offset that best matches `ref` (the same rule for every job)."""
        sh = {esc: self.search(esc, slot, ref, 72 * scale, 144, 12 * scale, 24)[1:] for slot, esc in enumerate(INK)}
        return [[self.patch(i, esc, *sh[esc]) for esc in INK] for i in range(729)]
