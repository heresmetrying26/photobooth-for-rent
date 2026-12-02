import sys, os, re, base64, json
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from recon import recon

KT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', 'android', 'app', 'src', 'main', 'java', 'com', 'photobooth4u', 'booth', 'EpsonL3210RasterJob.kt')
src = open(KT, encoding='utf8').read()
def emb(name):
    m = re.search(name + r'_B64 =\s*"([^"]+)"', src)
    return base64.b64decode(m.group(1))
EMB = {'std': emb('LUT720'), 'high': emb('LUT1440')}

def bbox_k(planes, W, H):
    K = planes[0]
    ys = [y for y in range(H) if any(K[y])]
    y0, y1 = ys[0], ys[-1]
    xs0 = min(next(i for i, v in enumerate(K[y]) if v) for y in ys[::7] if any(K[y]))
    xs1 = max(len(K[y]) - 1 - next(i for i, v in enumerate(reversed(K[y])) if v) for y in ys[::7] if any(K[y]))
    return xs0, xs1, y0, y1

def extract(path):
    m, planes, (W, H) = recon(path)
    x0, x1, y0, y1 = bbox_k(planes, W, H)
    sx = (x1 - x0 + 1) / 1140.0; sy = (y1 - y0 + 1) / 1740.0
    print(path.split('\\')[-1], m['h_dpi'], m['v_dpi'], 'frame', x0, x1, y0, y1, 'dots/px', round(sx, 3), round(sy, 3), flush=True)
    xstep = m['h_dpi'] // 360
    out = [[0.0] * 4 for _ in range(729)]       # C M Y K like the Kotlin LUT
    order = [(2, 0), (1, 1), (4, 2), (0, 3)]
    for i in range(729):
        cx, cy = i % 27, i // 27
        # central 50% of the patch (bitmap px 60+40cx .. +40 wide, 62 tall)
        bx0, bx1 = 60 + 40 * cx + 10, 60 + 40 * cx + 30
        by0, by1 = 60 + 62 * cy + 16, 60 + 62 * cy + 46
        gx0 = int(x0 + (bx0 - 30) * sx); gx1 = int(x0 + (bx1 - 30) * sx)
        gy0 = int(y0 + (by0 - 30) * sy); gy1 = int(y0 + (by1 - 30) * sy)
        rows = gy1 - gy0
        cells = rows * (gx1 - gx0)
        for esc, slot in order:
            tot = 0
            pl = planes[esc]
            for y in range(gy0, gy1):
                tot += sum(pl[y][gx0:gx1])
            out[i][slot] = tot / (3.0 * cells) * 255.0
    return out

if __name__ == '__main__':
    res = {}
    for name in ['cube_glossy_std', 'cube_glossy_high', 'cube_matte_std', 'cube_matte_high']:
        res[name] = extract(r'C:\temp\pb4u-cap\%s.prn' % name)
    json.dump(res, open(r'C:\temp\pb4u-cap\cube_raw.json', 'w'))
    print('saved')
