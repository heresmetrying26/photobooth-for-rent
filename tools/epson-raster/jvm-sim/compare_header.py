"""Header check: are the engine's remote commands and page set-up identical to the driver's job (time stamp and job id aside)?
   python compare_header.py <engine jobs folder> <driver jobs folder>
   engine files: sim_<paper>_<std|high>.prn   driver files: drv_<paper>_<std|high>.prn   (paper = glossy | matte)"""
import sys
from jvm_compare_lib import EJob


def head(path):
    j = EJob(path)
    rem = [(c[0], bytes(c[1]).hex()) for r in j.remote for c in r if c[0] not in ('TI', 'JH')]
    return rem, [(c, bytes(b).hex()) for c, b in j.setup]


def main(sim, drv):
    bad = 0
    for name in ('glossy_std', 'glossy_high', 'matte_std', 'matte_high'):
        hs, ss = head('%s/sim_%s.prn' % (sim, name)); hd, sd = head('%s/drv_%s.prn' % (drv, name))
        d1 = [(a, b) for a, b in zip(hs, hd) if a != b] + ([('len', (len(hs), len(hd)))] if len(hs) != len(hd) else [])
        d2 = [(a, b) for a, b in zip(ss, sd) if a != b] + ([('len', (len(ss), len(sd)))] if len(ss) != len(sd) else [])
        bad += bool(d1 or d2)
        print('%-12s remote %d vs %d: %s | set-up %d vs %d: %s' % (name, len(hs), len(hd), d1 or 'identical', len(ss), len(sd), d2 or 'identical'))
    print('OK: engine header == driver header for all four' if not bad else 'DIFFERENCES FOUND')
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1], sys.argv[2]))
