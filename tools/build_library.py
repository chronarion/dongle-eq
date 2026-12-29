"""Builds ../lib.json (one curve per line) and ../targets.json from an AutoEq checkout.
usage: python3 -I build_library.py <AutoEq checkout> <IEF Neutral 2023 target txt> <out dir>"""
import json, math, subprocess, sys, io, tarfile, re
from pathlib import Path
repo, ief, out = sys.argv[1:4]
SRC = ['oratory1990', 'Super Review', 'Kuulokenurkka', 'kr0mka', 'Jaytiss', 'Hu-Fi', 'Foxtoldmeso']
GRID = [20 * 2 ** (i / 12) for i in range(120)]  # 20 Hz to 19.3 kHz, 1/12 octave

def parse(t):
    p = []
    for l in t.splitlines():
        a = re.split(r'[\s,;]+', l.strip())
        try: p.append((float(a[0]), float(a[1])))
        except (ValueError, IndexError): pass
    return sorted(p)

def resample(p):
    lf = [math.log2(f) for f, _ in p]
    def at(x):
        if x <= lf[0]: return p[0][1]
        if x >= lf[-1]: return p[-1][1]
        lo, hi = 0, len(lf) - 1
        while hi - lo > 1:
            m = (lo + hi) // 2
            if lf[m] <= x: lo = m
            else: hi = m
        return p[lo][1] + (p[hi][1] - p[lo][1]) * (x - lf[lo]) / (lf[hi] - lf[lo] or 1)
    v = []
    for g in GRID:  # triangular average over +-1/12 octave
        c = math.log2(g); s = w = 0
        for k in range(-4, 5):
            t = 1 - abs(k) / 5; s += t * at(c + k / 48); w += t
        v.append(s / w)
    return v

def norm(v):  # 0 dB = average of 400 Hz to 2.5 kHz
    m = [x for f, x in zip(GRID, v) if 400 <= f <= 2500]
    return [round((x - sum(m) / len(m)) * 10) for x in v]

raw = subprocess.run(['git', '-C', repo, 'archive', 'HEAD', 'targets'] + [f'measurements/{s}/data' for s in SRC if s not in ('Hu-Fi', 'Foxtoldmeso')], capture_output=True, check=True).stdout
files = {}
with tarfile.open(fileobj=io.BytesIO(raw)) as t:
    for m in t:
        if m.isfile() and m.name.endswith('.csv'): files[m.name] = t.extractfile(m).read().decode('utf-8', 'replace')
rows, bad = [], 0
for n, txt in files.items():
    a = n.split('/')
    if a[0] != 'measurements' or a[3] not in ('over-ear', 'in-ear'): continue
    p = parse(txt)
    if len(p) < 50 or p[0][0] > 40 or p[-1][0] < 15000: bad += 1; continue
    rows.append({'n': a[-1][:-4], 's': a[1], 'f': 'o' if a[3] == 'over-ear' else 'i', 'v': norm(resample(p))})
# tools/extra/<source>/<form>/<name> L.txt + R.txt: left and right averaged
for L in sorted((Path(__file__).parent / 'extra').glob('*/*/* L.txt')):
    a, b = (resample(parse(p.read_text(errors='replace'))) for p in (L, L.with_name(L.name.replace(' L.txt', ' R.txt'))))
    rows.append({'n': L.name[:-6], 's': L.parts[-3], 'f': 'o' if L.parts[-2] == 'over-ear' else 'i', 'v': norm([(x + y) / 2 for x, y in zip(a, b)])})
rows += json.loads((Path(__file__).parent / 'extra/converted.json').read_text())['rows']  # the note in that file says how these were made
rows.sort(key=lambda r: (r['n'].lower(), SRC.index(r['s'])))
with open(out + '/lib.json', 'w') as f:
    f.write('[\n' + ',\n'.join(json.dumps(r, ensure_ascii=False, separators=(',', ':')) for r in rows) + '\n]\n')
T = [('Harman over-ear 2018','o'),('Harman over-ear 2015','o'),('Harman over-ear 2013','o'),('oratory1990 optimum hifi over-ear','o'),
     ('Diffuse field GRAS KEMAR','o'),('Harman in-ear 2019','i'),('Harman in-ear 2017-2','i'),('Harman in-ear 2016','i'),('oratory1990 in-ear','i'),('AutoEq in-ear','i')]
LABEL = {'oratory1990 optimum hifi over-ear':'oratory1990 Optimum HiFi','Diffuse field GRAS KEMAR':'Diffuse field (KEMAR)','AutoEq in-ear':'AutoEq in-ear (flat bass)'}
ts = [{'n': LABEL.get(n, n), 'f': f, 'v': norm(resample(parse(files[f'targets/{n}.csv'])))} for n, f in T]
ts.insert(4, {'n': 'IEF Neutral 2023', 'f': 'o', 'v': norm(resample(parse(open(ief).read())))})
with open(out + '/targets.json', 'w') as f:
    f.write('[\n' + ',\n'.join(json.dumps(r, separators=(',', ':')) for r in ts) + '\n]\n')
print(len(rows), 'curves', bad, 'skipped', len(ts), 'targets')
