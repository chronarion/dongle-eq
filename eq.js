// EQ engine: shared frequency grid, filter maths, automatic fitting and text export. No page code here.
const EQ = (() => {
  const GRID = Array.from({ length: 120 }, (_, i) => 20 * 2 ** (i / 12)), FS = 96000, BUTTER = Math.SQRT1_2;
  // shelfQ is the number the device must be given to play a plain 0.71 shelf. The two Protocols read a
  // shelf's Q as a slope, where 1.00 means the same thing as 0.71 on a FiiO.
  const DEVICES = {
    micro: { name: 'Protocol Micro', maker: 'CrinEar', bands: 8, min: -10, max: 10, qmin: .1, qmax: 10, hs: false, shelfQ: 1 },
    max: { name: 'Protocol Max', maker: 'CrinEar', bands: 10, min: -10, max: 10, qmin: .1, qmax: 10, hs: true, shelfQ: 1 },
    btr17: { name: 'BTR17', maker: 'FiiO', bands: 10, min: -24, max: 12, qmin: .25, qmax: 8, hs: true, shelfQ: .71 },
    btr25: { name: 'BTR25', maker: 'FiiO', bands: 10, min: -24, max: 12, qmin: .25, qmax: 8, hs: true, shelfQ: .71 },
    dx9: { name: 'DX9 Discrete', maker: 'Topping', bands: 10, min: -12, max: 12, qmin: .1, qmax: 15, hs: true, shelfQ: .71, room: 12 }, // room: the most preamp it has
  };
  const COS = GRID.map(f => { const w = 2 * Math.PI * f / FS; return [Math.cos(w), Math.cos(2 * w)]; });

  function response({ type, f, g, q }, out, sign = 1) {
    if (!g) return out;
    const A = 10 ** (g / 40), w = 2 * Math.PI * f / FS, c = Math.cos(w), al = Math.sin(w) / (2 * q);
    let b0, b1, b2, a0, a1, a2;
    if (type === 'PK') { b0 = 1 + al * A; b1 = a1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a2 = 1 - al / A; }
    else {
      const s = type === 'LS' ? 1 : -1, k = 2 * Math.sqrt(A) * al, p = A + 1, m = A - 1;
      b0 = A * (p - s * m * c + k); b1 = s * 2 * A * (m - s * p * c); b2 = A * (p - s * m * c - k);
      a0 = p + s * m * c + k; a1 = -s * 2 * (m + s * p * c); a2 = p + s * m * c - k;
    }
    const n0 = b0 * b0 + b1 * b1 + b2 * b2, n1 = 2 * b1 * (b0 + b2), n2 = 2 * b0 * b2;
    const d0 = a0 * a0 + a1 * a1 + a2 * a2, d1 = 2 * a1 * (a0 + a2), d2 = 2 * a0 * a2;
    for (let i = 0; i < out.length; i++) {
      const [x, y] = COS[i];
      out[i] += sign * 10 * Math.log10((n0 + n1 * x + n2 * y) / (d0 + d1 * x + d2 * y));
    }
    return out;
  }
  const sum = fs => { const o = new Float64Array(120); for (const f of fs) if (!f.off) response(f, o); return o; };
  // Filters as shown to the user carry the device's own shelf Q; turn that back into a real Q to draw it.
  const played = (fs, d) => fs.map(f => f.type === 'PK' ? f : { ...f, q: Math.max(.1, f.q * BUTTER / d.shelfQ) });
  const curve = (fs, d) => sum(played(fs, d));

  function smooth(v) { // treble detail differs from ear to ear, so follow its trend and not each spike
    return v.map((_, i) => {
      const r = GRID[i] > 8000 ? 4 : GRID[i] > 5000 ? 2 : 1; let s = 0, n = 0;
      for (let k = -r; k <= r; k++) if (v[i + k] !== undefined) { const w = r + 1 - Math.abs(k); s += w * v[i + k]; n += w; }
      return s / n;
    });
  }
  function solve(M, y) { // Gaussian elimination
    const n = y.length;
    for (let i = 0; i < n; i++) {
      let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
      [M[i], M[p]] = [M[p], M[i]]; [y[i], y[p]] = [y[p], y[i]];
      for (let r = i + 1; r < n; r++) { const k = M[r][i] / (M[i][i] || 1e-12); if (!k) continue; for (let c = i; c < n; c++) M[r][c] -= k * M[i][c]; y[r] -= k * y[i]; }
    }
    for (let i = n - 1; i >= 0; i--) { for (let c = i + 1; c < n; c++) y[i] -= M[i][c] * y[c]; y[i] /= M[i][i] || 1e-12; }
    return y;
  }
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

  // err: dB to add at each grid point. top: highest frequency to correct.
  function fit(err, d, top = 10000) {
    // Past the top, ask for less and less change, reaching none half an octave later.
    const past = f => Math.log2(f / top) * 2;
    const e = smooth(Array.from(err)).map((x, i) => GRID[i] <= top ? x : x * Math.max(0, 1 - past(GRID[i]))), W = GRID.map(f => f <= top ? 1 : .25);
    const TAME = .06; // cost of gain, so two filters never fight each other for a tiny improvement
    const lim = f => f.type === 'LS' ? [40, 250] : f.type === 'HS' ? [4000, Math.max(5000, Math.min(11000, top))] : [22, top];
    const box = f => {
      const [a, b] = lim(f); f.f = clamp(f.f, a, b); f.g = clamp(f.g, Math.max(d.min, -15), Math.min(d.max, 12));
      f.q = f.type === 'PK' ? clamp(f.q, Math.max(.4, d.qmin), Math.min(f.f > 5000 ? 3 : 5, d.qmax)) : BUTTER; return f;
    };
    const keys = f => f.type === 'PK' ? ['f', 'g', 'q'] : ['f', 'g'];
    const cost = (fs, r) => { let s = 0; for (let i = 0; i < 120; i++) s += W[i] * r[i] * r[i]; for (const f of fs) s += TAME * f.g * f.g; return s; };
    const resid = fs => { const m = sum(fs); return e.map((x, i) => x - m[i]); };
    function refine(fs, rounds) { // Levenberg-Marquardt
      let r = resid(fs), c = cost(fs, r), mu = .05;
      for (let t = 0; t < rounds; t++) {
        const P = fs.flatMap((f, i) => keys(f).map(k => [i, k])), J = P.map(([i, k]) => {
          const h = { ...fs[i] }, st = k === 'g' ? .05 : .01; h[k] = k === 'g' ? h.g + st : h[k] * Math.exp(st);
          const o = new Float64Array(120); response(h, o); response(fs[i], o, -1); return o.map(x => x / st);
        });
        const n = P.length, M = P.map((_, a) => P.map((_, b) => { let s = 0; for (let i = 0; i < 120; i++) s += W[i] * J[a][i] * J[b][i]; return s; }));
        const y = P.map(([i, k], a) => { let s = k === 'g' ? -TAME * fs[i].g : 0; for (let x = 0; x < 120; x++) s += W[x] * J[a][x] * r[x]; return s; });
        for (let a = 0; a < n; a++) M[a][a] += (P[a][1] === 'g' ? TAME : 0) + mu * (M[a][a] + .5);
        const step = solve(M, y), nx = fs.map(f => ({ ...f }));
        P.forEach(([i, k], a) => { if (k === 'g') nx[i].g += clamp(step[a], -3, 3); else nx[i][k] *= Math.exp(clamp(step[a], -.4, .4)); });
        nx.forEach(box); const nr = resid(nx), nc = cost(nx, nr);
        if (nc < c) { const done = c - nc < 1e-4 * c; fs = nx; r = nr; c = nc; mu = Math.max(mu / 3, 1e-4); if (done) break; } else { mu *= 4; if (mu > 1e4) break; }
      }
      return fs;
    }
    const mean = (a, b) => { let s = 0, n = 0; GRID.forEach((f, i) => { if (f >= a && f <= b) { s += e[i]; n++; } }); return s / n; };
    let fs = [box({ type: 'LS', f: 105, g: mean(25, 60), q: BUTTER })];
    if (d.hs) fs.push(box({ type: 'HS', f: 9000, g: mean(8000, Math.max(9500, top)), q: BUTTER }));
    fs = refine(fs, 8);
    while (fs.length < d.bands) { // put each new peak where the most error is left, then settle them all
      const r = resid(fs); let best = 0, at = 40, w = 2;
      for (let i = 0; i < 120; i++) if (GRID[i] <= top) for (const h of [1, 3, 6]) {
        let s = 0; for (let k = -h; k <= h; k++) s += (r[i + k] || 0) * (W[i + k] || 0); s = Math.abs(s) / Math.sqrt(2 * h + 1);
        if (s > best) { best = s; at = i; w = h; }
      }
      fs = refine([...fs, box({ type: 'PK', f: GRID[at], g: r[at] * .8, q: 12 / (2 * w + 1) * .9 })], 8);
    }
    fs = refine(fs, 60);
    return fs.map(f => ({ type: f.type, f: Math.round(f.f), g: Math.round(f.g * 10) / 10, q: f.type === 'PK' ? Math.round(f.q * 100) / 100 : d.shelfQ }))
      .sort((a, b) => a.f - b.f);
  }
  // Whole dB, because that is all the dongles store. Rounded away from clipping.
  const preamp = (fs, d) => -Math.ceil(Math.max(0, ...curve(fs, d)) - .05) || 0;
  // The same fit, but never needing more than `cap` dB of preamp: boosts stop short of the target instead.
  function fitWithin(err, d, top, cap) {
    let fs = fit(err, d, top), at = cap;
    for (let t = 0; t < 5 && preamp(fs, d) < -cap; t++) {
      fs = fit(err.map(x => Math.min(x, at)), d, top); const over = Math.max(...curve(fs, d)) - cap; if (over > .05) at -= Math.max(.1, over);
    }
    while (preamp(fs, d) < -cap) fs = fs.map(f => f.g > 0 ? { ...f, g: Math.floor(f.g * 9) / 10 } : f); // a last little overshoot
    return fs;
  }
  // Filling the narrow dip near 9 kHz is one more peak on top of a finished EQ, so moving it changes nothing else.
  const bump = (f, g) => ({ type: 'PK', f, g, q: 5 });
  function dip(left) { // where that peak fits best. left: what the EQ falls short by at each grid point
    const w = left.map((x, i) => GRID[i] >= 6000 && GRID[i] <= 13000 ? Math.max(0, x) : 0); let best = Infinity, o = { f: 9000, g: 0 };
    for (let f = 6500; f <= 12000; f += 100) {
      const u = sum([bump(f, 4)]); let a = 0, b = 0, c = 0; w.forEach((x, i) => { a += u[i] * x; b += u[i] * u[i]; });
      const g = Math.min(8, Math.round(8 * a / b) / 2), v = sum([bump(f, g)]); w.forEach((x, i) => { c += (x - v[i]) ** 2; }); if (g && c < best) { best = c; o = { f, g }; }
    }
    return o;
  }
  function fill(fs, d, cap, { f, g }) { // as much of it as the preamp limit leaves room for
    const c = curve(fs, d), over = g => { const b = sum([bump(f, g)]); return Math.max(...c.map((x, i) => x + b[i])) > cap + .05; }; g = Math.min(g, d.max);
    while (g > 0 && over(g)) g = Math.round(g * 10 - 1) / 10;
    return g > 0 ? [...fs, bump(f, g)].sort((a, b) => a.f - b.f) : fs;
  }
  const miss = (err, top) => { let s = 0, n = 0; GRID.forEach((f, i) => { if (f <= top) { s += Math.abs(err[i]); n++; } }); return s / n; };
  const text = (fs, d) => [`Preamp: ${preamp(fs, d).toFixed(1)} dB`, ...fs.map((f, i) =>
    `Filter ${i + 1}: ${f.off ? 'OFF' : 'ON'} ${{ PK: 'PK', LS: 'LSC', HS: 'HSC' }[f.type]} Fc ${f.f} Hz Gain ${f.g.toFixed(1)} dB Q ${f.q.toFixed(2)}`)].join('\r\n') + '\r\n';

  // Reads "frequency dB" text from REW, squig.link, AutoEq or a spreadsheet. Several texts are averaged (left and right).
  function parse(texts) {
    const all = texts.map(t => {
      const p = []; for (const l of t.split(/\r?\n/)) { const a = l.trim().split(/[\s,;]+/).map(Number); if (a.length > 1 && a[0] > 0 && isFinite(a[1])) p.push(a); }
      p.sort((a, b) => a[0] - b[0]);
      if (p.length < 20) throw new Error('That needs at least 20 lines, each with a frequency and a level in dB.');
      if (p[0][0] > 60 || p[p.length - 1][0] < 10000) throw new Error('The curve has to reach from 60 Hz or lower to 10 kHz or higher.');
      const at = x => { let hi = p.findIndex(q => q[0] >= x); if (hi < 0) return p[p.length - 1][1]; if (!hi) return p[0][1]; const [a, b] = [p[hi - 1], p[hi]]; return a[1] + (b[1] - a[1]) * Math.log(x / a[0]) / Math.log(b[0] / a[0] || 1.0001); };
      return GRID.map(f => { let s = 0, w = 0; for (let k = -4; k <= 4; k++) { const t = 5 - Math.abs(k); s += t * at(f * 2 ** (k / 48)); w += t; } return s / w; });
    });
    const v = GRID.map((_, i) => all.reduce((s, a) => s + a[i], 0) / all.length), m = v.filter((_, i) => GRID[i] >= 400 && GRID[i] <= 2500);
    const mid = m.reduce((a, b) => a + b) / m.length; return v.map(x => Math.round((x - mid) * 10));
  }
  return { GRID, DEVICES, BUTTER, response, curve, fit, fitWithin, dip, fill, preamp, miss, text, parse };
})();
if (typeof module !== 'undefined') module.exports = EQ;
