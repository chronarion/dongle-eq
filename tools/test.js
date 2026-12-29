const EQ = require('../eq.js'), fs = require('fs'), L = JSON.parse(fs.readFileSync(__dirname + '/../lib.json')), T = JSON.parse(fs.readFileSync(__dirname + '/../targets.json'));
let bad = 0; const ok = (c, m) => { if (!c) { bad++; console.log('FAIL', m); } };
// independent check of the filter maths: a shelf reaches its gain, a peak hits its gain at centre
const r = EQ.curve([{ type: 'PK', f: 640, g: 6, q: 1 }], EQ.DEVICES.max); ok(Math.abs(r[60] - 6) < .01, 'peak ' + r[60]);
for (const [t, a, b] of [['LS', 0, 119], ['HS', 119, 0]]) { const s = EQ.curve([{ type: t, f: 600, g: -5, q: 1 }], EQ.DEVICES.max); ok(Math.abs(s[a] + 5) < .1 && Math.abs(s[b]) < .1, t + s[a] + s[b]); }
const pick = [['Meze Empyrean 2 (Duo earpads)', 'oratory1990'], ['Sennheiser HD 800 S', 'oratory1990'], ['Meze 109 Pro', 'oratory1990'], ['Moondrop Psyche', 'Jaytiss'], ['Moondrop Psyche', 'Hu-Fi']];
const run = (h, t, d) => {
  const err = h.v.map((x, i) => (t.v[i] - x) / 10), t0 = Date.now(), f = EQ.fit(err, d), ms = Date.now() - t0, m = EQ.curve(f, d);
  ok(f.length === d.bands, 'bands'); ok(f.every(x => x.g >= d.min && x.g <= d.max && x.q >= d.qmin && x.q <= d.qmax && x.f >= 20 && x.f <= 20000 && (x.type !== 'HS' || d.hs)), 'limits ' + JSON.stringify(f));
  ok(Math.max(...m) + EQ.preamp(f, d) <= .06, 'clips'); return [EQ.miss(err, 1e4), EQ.miss(err.map((e, i) => e - m[i]), 1e4), EQ.preamp(f, d), ms, f];
};
for (const [n, s] of pick) { const h = L.find(x => x.n === n && x.s === s), t = T.find(x => x.n === (h.f === 'o' ? 'Harman over-ear 2018' : 'Harman in-ear 2019'));
  for (const k in EQ.DEVICES) { const [a, b, p, ms, f] = run(h, t, EQ.DEVICES[k]); console.log(n, s, k, a.toFixed(2), '->', b.toFixed(2), 'pre', p, ms + 'ms'); if (k === 'micro' && s !== 'Hu-Fi') console.log(EQ.text(f, EQ.DEVICES[k])); } }
let S = [0, 0, 0, 0, 0]; const sample = L.filter((_, i) => i % 24 === 0);
for (const h of sample) for (const k of ['micro', 'btr17']) { const [a, b, , ms] = run(h, T.find(x => x.f === h.f), EQ.DEVICES[k]); S[0]++; S[1] += a; S[2] += b; S[3] = Math.max(S[3], ms); S[4] += b > a; }
const big = sample.filter(h => EQ.fit(h.v.map((x, i) => (T.find(t => t.f === h.f).v[i] - x) / 10), EQ.DEVICES.max).some(f => f.type === 'PK' && f.g > 8)).length; console.log('fits with a peak boost over 8 dB:', big, 'of', sample.length);
console.log('sample', S[0], 'before', (S[1] / S[0]).toFixed(2), 'after', (S[2] / S[0]).toFixed(2), 'slowest', S[3] + 'ms', 'worse', S[4]);
const re = /Filter\s*\d+:\s*(\S+)\s*(\S+)\s*Fc\s*(\S+)\s*Hz\s*Gain\s*(\S+)\s*dB(\s*Q\s*(\S+))?/; // Hangout's own import pattern
ok(EQ.text([{ type: 'LS', f: 105, g: 5, q: 1 }], EQ.DEVICES.max).split('\n').filter(l => re.test(l)).length === 1, 'import format');
const rt = EQ.parse([EQ.GRID.map((f, i) => f + '\t' + (80 + L[0].v[i] / 10)).join('\n')]); ok(Math.max(...rt.map((x, i) => Math.abs(x - L[0].v[i]))) < 30, 'parse');
{ const all = new Set([...sample, ...L.filter(h => pick.some(p => p[0] === h.n) || /ARTA/.test(h.n))]), jobs = [...all].slice(-60); let n = 0, slow = 0; const cost = {};
  for (const h of jobs) for (const cap of [10, 6, 2, 0]) { const t = T.find(x => x.f === h.f), d = EQ.DEVICES[n % 2 ? 'max' : 'micro'], e = h.v.map((x, i) => (t.v[i] - x) / 10), t0 = Date.now(), f = EQ.fitWithin(e, d, 1e4, cap); slow = Math.max(slow, Date.now() - t0); n++;
    ok(EQ.preamp(f, d) >= -cap && Math.max(...EQ.curve(f, d)) <= cap + .06, 'over the limit ' + h.n + cap); const free = EQ.fit(e, d); if (EQ.preamp(free, d) >= -cap) ok(JSON.stringify(free) === JSON.stringify(f), 'limit changed a fit that was already inside it');
    const c = EQ.curve(f, d), ask = e.map(x => Math.min(x, cap)); (cost[cap] ??= []).push(EQ.miss(ask.map((x, i) => x - c[i]), 1e4)); }
  console.log('preamp limit:', n, 'fits, slowest', slow + 'ms, average distance from the capped curve', Object.entries(cost).map(([k, v]) => `-${k}: ${(v.reduce((a, b) => a + b) / v.length).toFixed(2)}`).join('  ')); }
console.log(bad ? bad + ' FAILED' : 'all checks passed'); process.exit(bad ? 1 : 0);
