// Talks to the dongles over WebHID. No page code here.
//
// The message formats were worked out from devicePEQ (Copyright 2024 Jerome O'Flaherty, free to use, copy,
// modify and distribute, github.com/jeromeof/devicePEQ), the measurements published by Contour
// (github.com/Chronosauros/contour), what FiiO's own web app sends, and for the BTR25 the notes from a real
// one in dacctl (github.com/jeyraof/dacctl).
//
// An "image" is a whole EQ as the dongle holds it: { dev, slot, pre, bands: [[bytes]] }. Backing up, pushing,
// checking and undoing all work on images, so an undo puts back the same bytes that were read.
const DONGLE = (() => {
  const EQS = typeof EQ !== 'undefined' ? EQ : require('./eq.js');
  const range = (a, n) => Array.from({ length: n }, (_, i) => ({ id: a + i, name: 'USER' + (i + 1) }));
  const DEV = {
    micro: { kind: 'wp', report: 75, pad: 63, is: d => d.vendorId === 0x3302 && d.productId === 0xC20F, filter: { vendorId: 0x3302, productId: 0xC20F }, rate: 93750, plays: 'bytes', pre: [-30, 0] },
    max: { kind: 'wp', report: 75, pad: 63, is: d => d.vendorId === 0x3302 && d.productId === 0x43CC, filter: { vendorId: 0x3302, productId: 0x43CC }, rate: 96000, plays: 'registers', pre: [-30, 0] },
    btr17: { kind: 'fiio', report: 7, pad: 0, is: d => d.vendorId === 0x2972 && /btr17/i.test(d.productName), filter: { vendorId: 0x2972 }, slots: range(160, 10), pre: [-24, 0], settle: 2000, move: 1000, gap: 100, crc: true, hint: ' On the BTR17 itself, check that its PEQ isn’t set to OFF, then unplug it, plug it back in and try again.' },
    // sw: it has an EQ switch, which starts off. echo: it confirms each write, and drops one now and then. keeps: a write lasts without a save command.
    btr25: { kind: 'fiio', report: 7, pad: 63, is: d => d.vendorId === 0x2972 && (d.productId === 0x95 || /btr25/i.test(d.productName)), filter: { vendorId: 0x2972 }, slots: range(160, 10), pre: [-24, 0], move: 1000, gap: 100, crc: true, sw: true, echo: true, keeps: true, tries: 5, hint: ' Unplug the BTR25, plug it back in and try again.' },
  };
  const api = { DEV, pace: 1, trace: [] }, nap = ms => new Promise(r => setTimeout(r, ms * api.pace));
  const name = k => EQS.DEVICES[k].name, lo = x => x & 255, hi = x => (x >> 8) & 255, s16 = x => x > 32767 ? x - 65536 : x;
  const fault = (m, x) => Object.assign(new Error(m), x);

  const note = x => { api.trace.push(x); if (api.trace.length > 300) api.trace.shift(); }, hexes = b => [...b].map(x => x.toString(16).padStart(2, '0')).join(' ').replace(/( 00){4,}$/, ' 00…');

  /* ---- finding and opening ---- */
  const outs = c => [...(c.outputReports || []).map(r => r.reportId), ...(c.children || []).flatMap(outs)];
  const carries = (k, d) => DEV[k].is(d) && (d.collections || []).flatMap(outs).includes(DEV[k].report);
  // Which dongles are plugged in. The browser only lists ones this page has been allowed to use.
  async function here() { const l = await navigator.hid.getDevices(); return Object.keys(DEV).filter(k => l.some(d => carries(k, d))); }
  // One question for all of them: whatever is chosen tells us which dongle it is.
  async function allow() {
    const got = await navigator.hid.requestDevice({ filters: Object.values(DEV).map(D => D.filter) });
    if (!got.length) throw fault('No dongle was allowed. If yours wasn’t in the list, unplug it, plug it back in and try again.');
    const k = Object.keys(DEV).find(k => got.some(d => DEV[k].is(d))); if (!k) throw fault(`“${got[0].productName}” isn’t one of the dongles this works with.`);
    if (!got.some(d => carries(k, d)) && !(await here()).includes(k)) throw fault(`The ${name(k)} was found, but not its EQ connection.`);
    return k;
  }
  function watch(f) { for (const e of ['connect', 'disconnect']) navigator.hid.addEventListener(e, f); }
  async function connect(k) { // a dongle shows up as several connections; use the one that carries the EQ messages
    const D = DEV[k], pick = l => l.find(d => carries(k, d));
    let d = pick(await navigator.hid.getDevices());
    if (!d) {
      const got = await navigator.hid.requestDevice({ filters: [D.filter] });
      if (!got.length) throw fault(`No dongle was picked. If the ${name(k)} wasn’t in the list, unplug it, plug it back in and try again.`);
      if (!got.some(D.is)) throw fault(`That was “${got[0].productName}”, not the ${name(k)}. Nothing was changed.`);
      d = pick(got) || pick(await navigator.hid.getDevices());
      if (!d) throw fault(`The ${name(k)} was found, but not its EQ connection. Nothing was changed.`);
    }
    if (!d.opened) try { await d.open(); } catch { throw fault(`The ${name(k)} is busy. Close any other EQ tool or app that’s using it and try again.`); }
    const ids = (c, w) => (c[w] || []).map(r => r.reportId).join(',') || '-';
    note(`${d.productName} ${d.vendorId.toString(16)}:${d.productId.toString(16)} ` + (d.collections || []).map(c => `[page ${c.usagePage?.toString(16)} in ${ids(c, 'inputReports')} out ${ids(c, 'outputReports')}]`).join(' '));
    return d;
  }
  const send = (d, D, bytes) => { const b = new Uint8Array(Math.max(D.pad, bytes.length)); b.set(bytes); note('> ' + hexes(b)); return d.sendReport(D.report, b); };
  async function ask(d, D, bytes, match, what) { // a question that gets no answer is asked again
    for (let t = 0; t < (D.tries || 3); t++) {
      let off; const answer = new Promise(res => {
        const on = e => { const b = new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength); note(`< ${e.reportId}: ${hexes(b)}`); if (e.reportId === D.report && match(b)) res(b); };
        d.addEventListener('inputreport', on); const tm = setTimeout(() => res(null), 1000 * api.pace); off = () => { clearTimeout(tm); d.removeEventListener('inputreport', on); };
      });
      try { await send(d, D, bytes); const b = await answer; if (b) return b; } finally { off(); }
    }
    note('no answer'); throw fault(`The dongle didn’t answer${what ? ` when asked for ${what}` : ''}.${D.hint || ''}`);
  }

  /* ---- CrinEar: the Protocol Micro and Protocol Max ---- */
  const TYPE = { PK: 2, LS: 1, HS: 3 };
  function coefficients({ type, f, g, q }, rate) { // five signed Q30 numbers: b0, b1, b2, -a1, -a2
    const A = 10 ** (g / 40), w = 2 * Math.PI * f / rate, c = Math.cos(w), al = Math.sin(w) / (2 * q); let b0, b1, b2, a0, a1, a2;
    if (type === 'PK') { b0 = 1 + al * A; b1 = a1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a2 = 1 - al / A; }
    else { const s = type === 'LS' ? 1 : -1, k = 2 * Math.sqrt(A) * al, p = A + 1, m = A - 1; b0 = A * (p - s * m * c + k); b1 = s * 2 * A * (m - s * p * c); b2 = A * (p - s * m * c - k); a0 = p + s * m * c + k; a1 = -s * 2 * (m + s * p * c); a2 = p + s * m * c - k; }
    return [b0, b1, b2, -a1, -a2].map(x => Math.round(x / a0 * 2 ** 30));
  }
  const wp = {
    band(k, f) { // 20 bytes of coefficients, then frequency, Q, gain and type
      const D = DEV[k], d = EQS.DEVICES[k], real = f.type === 'PK' ? f : { ...f, q: Math.max(.1, f.q * EQS.BUTTER / d.shelfQ) }, c = coefficients(real, D.rate);
      if (D.plays === 'bytes' && c.some(x => x >= 2 ** 31 || x < -(2 ** 31))) throw fault(`The ${f.f} Hz band is too wide and strong for the ${d.name}. Lower its gain or raise its Q.`);
      const q = Math.round(f.q * 256), g = Math.round(f.g * 256);
      return [...c.flatMap(x => [x & 255, (x >> 8) & 255, (x >> 16) & 255, (x >> 24) & 255]), lo(f.f), hi(f.f), lo(q), hi(q), lo(g), hi(g), TYPE[f.type]];
    },
    filter: b => ({ type: ({ 1: 'LS', 2: 'PK', 3: 'HS' })[b[26]] || '?', f: b[20] | b[21] << 8, q: (b[22] | b[23] << 8) / 256, g: s16(b[24] | b[25] << 8) / 256 }),
    same: (a, b) => a.slice(20, 27).every((x, i) => x === b[20 + i]),
    async read(d, k) {
      const D = DEV[k], n = EQS.DEVICES[k].bands, bands = [], slot = (await ask(d, D, [0x80, 9, 0], b => b[0] === 0x80 && b[1] === 9 && b.length > 35))[35];
      for (let i = 0; i < n; i++) bands.push([...(await ask(d, D, [0x80, 9, 0, 0, i, 0], b => b[0] === 0x80 && b[1] === 9 && b[4] === i && b.length > 35)).slice(7, 34)]);
      const g = await ask(d, D, [0x80, 3, 0], b => b[0] === 0x80 && b[1] === 3); return { dev: k, slot, pre: g[4] > 127 ? g[4] - 256 : g[4], bands };
    },
    async write(d, k, im) { // the order and the gaps are the ones proven to survive an unplug on both of these
      const D = DEV[k];
      for (const [i, b] of im.bands.entries()) { await send(d, D, [1, 9, 0x18, 0, i, 0, 0, ...b, 0, im.slot, 0]); await nap(20); }
      await nap(100); await send(d, D, [1, 3, 2, 0, lo(im.pre)]); await nap(50);
      await send(d, D, [1, 5, 0]); await nap(20); await send(d, D, [1, 0x17, 0]); await nap(20);
      await send(d, D, [1, 0x0A, 4, 0, 0, 255, 255, 0]); await nap(50); await send(d, D, [1, 1, 1, 0]); await nap(200);
    },
  };

  /* ---- FiiO: the BTR17 and BTR25 ----
     Saving is 0x19, as in FiiO's own app. Never send 0x21 here: FiiO's app calls that one RESET_TO_FACTORY.
     0x1A is the EQ switch. Never write it to a BTR17: a working one reads 0 there and FiiO's app leaves it alone.
     A BTR25 has a real switch, tested on one, and nothing is heard while it's off. */
  const GET = 0xBB, SET = 0xAA, C = { band: 0x15, slot: 0x16, gain: 0x17, count: 0x18, save: 0x19, sw: 0x1A }, WHAT = { 0x1A: 'its EQ switch', 0x15: 'a band', 0x16: 'its preset', 0x17: 'its preamp', 0x18: 'its number of bands' };
  const crc8 = a => { let c = 0; for (const x of a) { c ^= x; for (let i = 0; i < 8; i++) c = c & 1 ? c >> 1 ^ 0x8C : c >> 1; } return c; };
  let seq = 0;
  const frame = (D, head, cmd, data = []) => { const n = D.crc ? seq = (seq + 1) & 65535 : 0, a = [head, head === GET ? 0x0B : 0x0A, hi(n), lo(n), cmd, data.length, ...data]; return [...a, D.crc ? crc8(a) : 0, 0xEE]; };
  const get = async (d, D, cmd, data = [], also = () => true) => { const b = await ask(d, D, frame(D, GET, cmd, data), b => b[0] === GET && b[1] === 0x0B && b[4] === cmd && b[5] > 0 && also(b), WHAT[cmd]); await nap(D.gap); return b; };
  const set = async (d, D, cmd, data, ms = D.echo ? D.gap : 150) => {
    const f = frame(D, SET, cmd, data); if (D.echo) await ask(d, D, f, b => b[0] === SET && b[1] === 0x0A && b[4] === cmd && b[6] === data[0]); else await send(d, D, f); await nap(ms);
  };
  const fiio = {
    band: (k, f) => { const g = Math.round(f.g * 10), q = Math.round(f.q * 100); return [hi(g), lo(g), hi(f.f), lo(f.f), hi(q), lo(q), { PK: 0, LS: 1, HS: 2 }[f.type]]; },
    filter: b => ({ type: ['PK', 'LS', 'HS'][b[6]] || '?', g: s16(b[0] << 8 | b[1]) / 10, f: b[2] << 8 | b[3], q: (b[4] << 8 | b[5]) / 100 }),
    // FiiO units are known to store a Q a hundredth or two away from the one they were given.
    same: (a, b) => [0, 1, 2, 3, 6].every(i => a[i] === b[i]) && Math.abs((a[4] << 8 | a[5]) - (b[4] << 8 | b[5])) <= 2,
    async start(d, k, slot, wake) { // returns the preset it was on, then moves to the one we want
      const D = DEV[k]; if (!D.slots.some(s => s.id === slot)) throw fault('Only the USER slots can be used.');
      const n = (await get(d, D, C.count))[6]; if (n !== EQS.DEVICES[k].bands) throw fault(`The ${name(k)} says it has ${n} bands and this expects ${EQS.DEVICES[k].bands}. Nothing was changed.`);
      let off = !!D.sw && !(await get(d, D, C.sw))[6]; const woke = off && wake;
      if (woke) { await set(d, D, C.sw, [1], 300); if (!(await get(d, D, C.sw))[6]) throw fault(`The ${name(k)}’s EQ is switched off and didn’t switch on. Nothing was changed.`); off = false; }
      const was = (await get(d, D, C.slot))[6]; if (was !== slot && off) throw fault(`The ${name(k)}’s EQ is switched off, so only the slot it’s on can be checked. Click a version to switch the EQ on.`); // FiiO's app won't change slot while it's off
      if (was !== slot) await fiio.go(d, k, slot); return { was, off, woke };
    },
    async go(d, k, slot) { const D = DEV[k]; await set(d, D, C.slot, [slot], D.move); if ((await get(d, D, C.slot))[6] !== slot) throw fault(`The ${name(k)} didn’t switch to that slot. Nothing was changed.`); },
    async read(d, k, slot) {
      const D = DEV[k], g = await get(d, D, C.gain), bands = [];
      for (let i = 0; i < EQS.DEVICES[k].bands; i++) bands.push([...(await get(d, D, C.band, [i], b => b[6] === i)).slice(7, 14)]);
      return { dev: k, slot, pre: s16(g[6] << 8 | g[7]), bands };
    },
    async write(d, k, im, now) { // turn down first and up last, so the change never gets louder than either EQ
      const D = DEV[k], g = v => set(d, D, C.gain, [hi(v), lo(v)]), low = Math.min(now.pre, im.pre); await g(low);
      for (const [i, b] of im.bands.entries()) await set(d, D, C.band, [i, ...b]);
      if (low !== im.pre) await g(im.pre); if (!D.keeps) await set(d, D, C.save, [im.slot], D.settle);
    },
  };

  /* ---- what the page uses ---- */
  const KIND = { wp, fiio }, of = k => KIND[DEV[k].kind];
  function image(k, fs, pre, slot) {
    const D = DEV[k], d = EQS.DEVICES[k]; if (fs.length > d.bands) throw fault(`The ${d.name} has only ${d.bands} bands.`);
    for (const f of fs) if (!TYPE[f.type] || (f.type === 'HS' && !d.hs) || !(f.f >= 20 && f.f <= 20000) || !(f.g >= d.min && f.g <= d.max) || !(f.q >= d.qmin && f.q <= d.qmax)) throw fault(`The ${f.f} Hz band is outside what the ${d.name} accepts.`);
    if (!Number.isInteger(pre) || pre < D.pre[0] || pre > D.pre[1]) throw fault(`This EQ needs a preamp of ${pre} dB and the ${d.name} stops at ${D.pre[0]}. Turn down Bass, or lower the biggest boost.`);
    const all = [...fs.map(f => f.off ? { ...f, g: 0 } : f)]; while (all.length < d.bands) all.push({ type: 'PK', f: 1000, g: 0, q: 1 });
    return { dev: k, slot: slot ?? 0, pre: D.kind === 'fiio' ? pre * 10 : pre, bands: all.map(f => of(k).band(k, f)) };
  }
  const same = (a, b) => a.dev === b.dev && a.pre === b.pre && a.bands.length === b.bands.length && a.bands.every((x, i) => of(a.dev).same(x, b.bands[i]));
  const describe = im => { // the level holder below isn't an EQ, so it's left out
    const fs = im.bands.map(of(im.dev).filter), on = fs.filter(f => f.g); if (on.length === 1 && on[0].type === 'PK' && on[0].f === HOLD.f && on[0].q === HOLD.q && on[0].g > 0 && on[0].g <= HOLD.g) on[0].g = 0;
    return { pre: DEV[im.dev].kind === 'fiio' ? im.pre / 10 : im.pre, fs };
  };
  // The Protocol Max plays everything 5 dB quieter, on top of its preamp, while any band boosts (Contour's measurements).
  // Nobody has measured this on the Micro, where the extra band does no harm.
  // Going flat would switch that off and get louder, so keeping the level means keeping one boost, up where nobody hears it.
  const HOLD = { type: 'PK', f: 20000, g: 4, q: 10 };
  function quiet(im, eq) { // a flat image that plays as loud as this EQ
    const g = Math.min(HOLD.g, Math.max(...eq.bands.map(b => of(im.dev).filter(b).g))), bands = [...im.bands];
    if (DEV[im.dev].kind === 'wp' && g > 0) bands[bands.length - 1] = wp.band(im.dev, { ...HOLD, g }); return { ...im, bands, pre: eq.pre };
  }
  const usable = im => ({ ...im, bands: im.bands.map(b => { const f = of(im.dev).filter(b); return f.type === '?' && f.f === 65535 ? of(im.dev).band(im.dev, { type: 'PK', f: 1000, g: 0, q: 1 }) : b; }) }); // never-used bands read as all ones
  const read = async (d, k, slot) => usable(await of(k).read(d, k, slot));

  // Puts an image on the dongle. backup(image) gets what was there and has to finish before anything is written.
  async function put(im, { backup, step = () => {} } = {}) {
    const k = im.dev, D = DEV[k]; step('Connecting…'); const d = await connect(k); let wrote = false, now, woke = false;
    try {
      step('Copying what’s on it now…'); if (D.kind === 'fiio') ({ woke } = await fiio.start(d, k, im.slot, true));
      now = await read(d, k, im.slot); const want = { ...im, ...(D.kind === 'wp' ? { slot: now.slot } : {}) }; await backup?.(now);
      for (let t = 1; t <= 3; t++) { // a dongle can miss a message, so write again until it reads back right
        step(t === 1 ? 'Writing the EQ…' : `Some of it didn’t take. Writing again, try ${t} of 3…`); wrote = true; await of(k).write(d, k, want, now);
        step('Reading it back…'); now = await read(d, k, im.slot); if (same(now, want)) return { before: now, tries: t, woke };
      }
      throw fault(`The ${name(k)} doesn’t read back the EQ it was given, after three tries.`);
    } catch (e) { throw fault(e.name === 'Error' ? e.message : `The connection to the ${name(k)} dropped.`, { wrote }); } finally { try { await d.close(); } catch {} }
  }
  async function check(k, slot) { // only reads, and leaves a FiiO on the preset it was playing
    const d = await connect(k), F = DEV[k].kind === 'fiio';
    try { const { was, off } = F ? await fiio.start(d, k, slot) : {}, im = await read(d, k, slot); if (F && was !== slot) await set(d, DEV[k], C.slot, [was], 300); return off ? { ...im, off } : im; }
    catch (e) { throw fault(e.name === 'Error' ? e.message : `The connection to the ${name(k)} dropped.`); } finally { try { await d.close(); } catch {} }
  }
  return Object.assign(api, { ready: () => typeof navigator !== 'undefined' && !!navigator.hid, here, allow, watch, image, same, describe, quiet, put, check, coefficients, crc8 });
})();
if (typeof module !== 'undefined') module.exports = DONGLE;
