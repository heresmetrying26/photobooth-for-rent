"""Dot coverage per patch, engine vs driver, every ink aligned the same way on both jobs (against the table's own prediction).
   python compare_density.py <nodes|rand> <engine jobs folder> <driver jobs folder> [paper ...]
   nodes: sim_<paper>_<q>.prn vs drv_<paper>_<q>.prn   rand: simr_... vs drvr_...   (q = std | high, paper = glossy | matte)
   'nodes' is the chart the tables were built from (a match there is partly by construction); 'rand' is the independent test."""
import sys
from jvm_compare_lib import Job, lut, expect, chart_colours, corr

LUTS = {('std', 'glossy'): 'LUT720_B64', ('high', 'glossy'): 'LUT1440_B64', ('std', 'matte'): 'LUT720_MATTE_B64', ('high', 'matte'): 'LUT1440_MATTE_B64'}


def main(chart, sim, drv, papers):
    cols = chart_colours(chart)
    luma = [(77 * r + 150 * g + 29 * b) >> 8 for r, g, b in cols]
    s_pre, d_pre = ('simr', 'drvr') if chart == 'rand' else ('sim', 'drv')
    print('chart: %s | MAE is on the 0-255 ink scale (mean ink level: C/M/Y about 25-55, K about 1-4)' % chart)
    for mode, scale in (('std', 1), ('high', 2)):
        for paper in papers:
            ref = [expect(lut(LUTS[(mode, paper)]), *c) for c in cols]
            dt = Job('%s/%s_%s_%s.prn' % (drv, d_pre, paper, mode)).aligned_table(ref, scale)
            st = Job('%s/%s_%s_%s.prn' % (sim, s_pre, paper, mode)).aligned_table(ref, scale)
            line = []
            for ch, nm in enumerate('CMYK'):
                e = [st[i][ch] for i in range(729)]; d = [dt[i][ch] for i in range(729)]
                line.append('%s corr %.3f MAE %.1f' % (nm, corr(e, d), sum(abs(a - b) for a, b in zip(e, d)) / 729))
            print('%-4s %-6s engine vs driver: %s' % (mode, paper, ' | '.join(line)), flush=True)
            for lo, hi, lab in ((0, 64, 'dark'), (64, 160, 'mid'), (160, 256, 'light')):
                ii = [i for i in range(729) if lo <= luma[i] < hi]
                mae = [sum(abs(st[i][c] - dt[i][c]) for i in ii) / max(1, len(ii)) for c in range(4)]
                print('       %-5s %3d patches  MAE C %.1f M %.1f Y %.1f K %.1f' % ((lab, len(ii)) + tuple(mae)))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4:] or ['glossy', 'matte'])
