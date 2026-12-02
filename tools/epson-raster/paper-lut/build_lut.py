import sys, os, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from extract_lut import *

def corr(xs, ys):
    n = len(xs); mx = sum(xs) / n; my = sum(ys) / n
    sxx = sum((x - mx) ** 2 for x in xs); syy = sum((y - my) ** 2 for y in ys); sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    return (sxy / (sxx * syy) ** 0.5) if sxx and syy else 0.0

class Job:
    def __init__(self, name):
        self.m, self.planes, (self.W, self.H) = recon(r'C:\temp\pb4u-cap\%s.prn' % name)
        self.x0, self.x1, self.y0, self.y1 = bbox_k(self.planes, self.W, self.H)
        self.sx = (self.x1 - self.x0 + 1) / 1140.0; self.sy = (self.y1 - self.y0 + 1) / 1740.0
    def patch(self, i, esc, dx=0, dy=0):
        cx, cy = i % 27, i // 27
        gx0 = int(self.x0 + (60 + 40 * cx + 10 - 30) * self.sx) + dx; gx1 = int(self.x0 + (60 + 40 * cx + 30 - 30) * self.sx) + dx
        gy0 = int(self.y0 + (60 + 62 * cy + 16 - 30) * self.sy) + dy; gy1 = int(self.y0 + (60 + 62 * cy + 46 - 30) * self.sy) + dy
        pl = self.planes[esc]; gx0 = max(0, gx0)
        tot = 0
        for y in range(max(0, gy0), min(self.H, gy1)):
            tot += sum(pl[y][gx0:gx1])
        return tot / (3.0 * (gy1 - gy0) * (gx1 - gx0)) * 255.0
    def search(self, esc, slot, emb, xr, yr, xs_step, ys_step):
        idx = list(range(0, 729, 7)); best = (-2, 0, 0)
        for dx in range(-xr, xr + 1, xs_step):
            for dy in range(-yr, yr + 1, ys_step):
                c = corr([self.patch(i, esc, dx, dy) for i in idx], [emb[i * 4 + slot] for i in idx])
                if c > best[0]: best = (c, dx, dy)
        # refine
        c0, bx, by = best
        for dx in range(bx - xs_step, bx + xs_step + 1, max(1, xs_step // 4)):
            for dy in range(by - ys_step, by + ys_step + 1, max(1, ys_step // 4)):
                c = corr([self.patch(i, esc, dx, dy) for i in idx], [emb[i * 4 + slot] for i in idx])
                if c > best[0]: best = (c, dx, dy)
        return best
    def table(self, shifts):
        out = []
        for i in range(729):
            row = [0.0] * 4
            for esc, slot in ((2, 0), (1, 1), (4, 2), (0, 3)):
                dx, dy = shifts.get(esc, (0, 0))
                row[slot] = self.patch(i, esc, dx, dy)
            out.append(row)
        return out

result = {}
for mode, scale in (('std', 1), ('high', 2)):
    gj = Job('cube_glossy_' + mode)
    emb = EMB[mode]
    sh = {}
    for esc, slot, nm in ((1, 1, 'M'), (4, 2, 'Y')):
        c, dx, dy = gj.search(esc, slot, emb, 72 * scale, 144, 12 * scale, 24)
        sh[esc] = (dx, dy)
        print(mode, nm, 'shift dx %d dy %d corr %.4f' % (dx, dy, c), flush=True)
    gt = gj.table(sh)
    # how well does the glossy extraction now match the app's embedded table
    for slot, nm in enumerate('CMYK'):
        a = [gt[i][slot] for i in range(729)]; b = [emb[i * 4 + slot] for i in range(729)]
        mae = sum(abs(x - y) for x, y in zip(a, b)) / 729
        print(mode, 'glossy vs embedded', nm, 'corr %.4f MAE %.2f' % (corr(a, b), mae), flush=True)
    del gj
    mj = Job('cube_matte_' + mode)
    mt = mj.table(sh)
    result[mode] = {'glossy': gt, 'matte': mt}
    del mj
json.dump(result, open(r'C:\temp\pb4u-cap\lut_tables.json', 'w'))
print('saved')
