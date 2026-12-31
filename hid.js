// Talks to the dongles over WebHID. No page code here.
//
// The message formats were worked out from devicePEQ (Copyright 2024 Jerome O'Flaherty, free to use, copy,
// modify and distribute, github.com/jeromeof/devicePEQ), the measurements published by Contour
// (github.com/Chronosauros/contour), what FiiO's own web app sends, for the BTR25 the notes from a real
// one in dacctl (github.com/jeyraof/dacctl), and for the DX9 Discrete dacctl's notes on Topping's own web app.
//
// An "image" is a whole EQ as the dongle holds it: { dev, slot, pre, bands: [[bytes]] }. Backing up, pushing,
// checking and undoing all work on images, so an undo puts back the same bytes that were read.
const DONGLE = (() => {
  const EQS = typeof EQ !== 'undefined' ? EQ : require('./eq.js');
  const range = (a, n, p = 'USER') => Array.from({ length: n }, (_, i) => ({ id: a + i, name: p + (i + 1) }));
  const DEV = {
    micro: { kind: 'wp', report: 75, pad: 63, is: d => d.vendorId === 0x3302 && d.productId === 0xC20F, filter: { vendorId: 0x3302, productId: 0xC20F }, rate: 93750, plays: 'bytes', pre: [-30, 0] },
    max: { kind: 'wp', report: 75, pad: 63, is: d => d.vendorId === 0x3302 && d.productId === 0x43CC, filter: { vendorId: 0x3302, productId: 0x43CC }, rate: 96000, plays: 'registers', pre: [-30, 0] },
    btr17: { kind: 'fiio', report: 7, pad: 0, is: d => d.vendorId === 0x2972 && /btr17/i.test(d.productName), filter: { vendorId: 0x2972 }, slots: range(160, 10), pre: [-24, 0], settle: 2000, move: 1000, gap: 100, crc: true, hint: ' On the BTR17 itself, check that its PEQ isn’t set to OFF, then unplug it, plug it back in and try again.' },
    // sw: it has an EQ switch, which starts off. echo: it confirms each write, and drops one now and then. keeps: a write lasts without a save command.
    btr25: { kind: 'fiio', report: 7, pad: 63, is: d => d.vendorId === 0x2972 && (d.productId === 0x95 || /btr25/i.test(d.productName)), filter: { vendorId: 0x2972 }, slots: range(160, 10), pre: [-24, 0], move: 1000, gap: 100, crc: true, sw: true, echo: true, keeps: true, tries: 5, hint: ' Unplug the BTR25, plug it back in and try again.' },
    // Several Topping models share this USB id and use the same numbers for other things, so go by name. This one says DX9D or DX9 Discrete.
    dx9: { kind: 'topping', report: 0, pad: 16, is: d => d.vendorId === 0x152A && /DX9D/.test(d.productName.normalize('NFKC').toUpperCase().replace(/[\s_-]/g, '')), filter: { vendorId: 0x152A, productId: 0x8750 }, slots: range(0, 10, 'EQ'), pre: [-12, 0] },
  };
  const api = { DEV, pace: 1, trace: [], have: {} }, nap = ms => new Promise(r => setTimeout(r, ms * api.pace));
  const name = k => EQS.DEVICES[k].name, lo = x => x & 255, hi = x => (x >> 8) & 255, s16 = x => x > 32767 ? x - 65536 : x;
  const fault = (m, x) => Object.assign(new Error(m), x);

  const note = x => { api.trace.push(x); if (api.trace.length > 500) api.trace.shift(); }, hexes = b => [...b].map(x => x.toString(16).padStart(2, '0')).join(' ').replace(/( 00){4,}$/, ' 00…');

  /* ---- finding and opening ---- */
  const outs = c => [...(c.outputReports || []).map(r => r.reportId), ...(c.children || []).flatMap(outs)];
  const carries = (k, d) => DEV[k].is(d) && (d.collections || []).flatMap(outs).includes(DEV[k].report);
  // Which dongles are plugged in. The browser only lists ones this page has been allowed to use.
  async function here() { const l = await navigator.hid.getDevices(); return Object.keys(DEV).filter(k => l.some(d => carries(k, d))); }
  // One question for all of them: whatever is chosen tells us which dongle it is.
  async function allow() {
    const got = await navigator.hid.requestDevice({ filters: Object.values(DEV).map(D => D.filter) });
    if (!got.length) throw fault('Nothing was allowed. If yours wasn’t in the list, unplug it, plug it back in and try again.');
    const k = Object.keys(DEV).find(k => got.some(d => DEV[k].is(d))); if (!k) throw fault(`“${got[0].productName}” isn’t one of the devices this works with.`);
    if (!got.some(d => carries(k, d)) && !(await here()).includes(k)) throw fault(`The ${name(k)} was found, but not its EQ connection.`);
    return k;
  }
  function watch(f) { for (const e of ['connect', 'disconnect']) navigator.hid.addEventListener(e, f); }
  async function connect(k) { // a dongle shows up as several connections; use the one that carries the EQ messages
    const D = DEV[k], pick = l => l.find(d => carries(k, d));
    let d = pick(await navigator.hid.getDevices());
    if (!d) {
      const got = await navigator.hid.requestDevice({ filters: [D.filter] });
      if (!got.length) throw fault(`Nothing was picked. If the ${name(k)} wasn’t in the list, unplug it, plug it back in and try again.`);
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
    note('no answer'); throw fault(`The device didn’t answer${what ? ` when asked for ${what}` : ''}.${D.hint || ''}`);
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
  const GET = 0xBB, SET = 0xAA, C = { band: 0x15, slot: 0x16, gain: 0x17, count: 0x18, save: 0x19, sw: 0x1A }, WHAT = { 0x1A: 'its EQ switch', 0x15: 'a band', 0x16: 'its slot', 0x17: 'its preamp', 0x18: 'its number of bands' };
  const crc8 = a => { let c = 0; for (const x of a) { c ^= x; for (let i = 0; i < 8; i++) c = c & 1 ? c >> 1 ^ 0x8C : c >> 1; } return c; };
  let seq = 0;
  const frame = (D, head, cmd, data = []) => { const n = D.crc ? seq = (seq + 1) & 65535 : 0, a = [head, head === GET ? 0x0B : 0x0A, hi(n), lo(n), cmd, data.length, ...data]; return [...a, D.crc ? crc8(a) : 0, 0xEE]; };
  const get = async (d, D, cmd, data = [], also = () => true) => { const b = await ask(d, D, frame(D, GET, cmd, data), b => b[0] === GET && b[1] === 0x0B && b[4] === cmd && b[5] > 0 && also(b), WHAT[cmd]); await nap(D.gap); return b; };
  const set = async (d, D, cmd, data, ms = D.echo ? D.gap : 150) => {
    const f = frame(D, SET, cmd, data); if (D.echo) await ask(d, D, f, b => b[0] === SET && b[1] === 0x0A && b[4] === cmd && b[6] === data[0]); else await send(d, D, f); await nap(ms);
  };
  const fiio = {
    level: p => p * 10, db: p => p / 10,
    band: (k, f) => { const g = Math.round(f.g * 10), q = Math.round(f.q * 100); return [hi(g), lo(g), hi(f.f), lo(f.f), hi(q), lo(q), { PK: 0, LS: 1, HS: 2 }[f.type]]; },
    filter: b => ({ type: ['PK', 'LS', 'HS'][b[6]] || '?', g: s16(b[0] << 8 | b[1]) / 10, f: b[2] << 8 | b[3], q: (b[4] << 8 | b[5]) / 100 }),
    // FiiO units are known to store a Q a hundredth or two away from the one they were given.
    same: (a, b) => [0, 1, 2, 3, 6].every(i => a[i] === b[i]) && Math.abs((a[4] << 8 | a[5]) - (b[4] << 8 | b[5])) <= 2,
    async start(d, k, slot, wake) { // returns the preset it was on, then moves to the one we want
      const D = DEV[k]; if (!D.slots.some(s => s.id === slot)) throw fault('Only the USER slots can be used.');
      const n = (await get(d, D, C.count))[6]; if (n !== EQS.DEVICES[k].bands) throw fault(`The ${name(k)} says it has ${n} bands and this expects ${EQS.DEVICES[k].bands}. Nothing was changed.`);
      let off = !!D.sw && !(await get(d, D, C.sw))[6]; const woke = off && wake;
      if (woke) { await set(d, D, C.sw, [1], 300); if (!(await get(d, D, C.sw))[6]) throw fault(`The ${name(k)}’s EQ is switched off and didn’t switch on. Nothing was changed.`); off = false; }
      const was = (await get(d, D, C.slot))[6]; if (was !== slot && off) throw fault(`The ${name(k)}’s EQ is switched off, so only the slot it’s on can be checked. Push a preset to switch the EQ on.`); // FiiO's app won't change slot while it's off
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

  /* ---- Topping: the DX9 Discrete ----
     From dacctl's study of Topping's own web app. A real one on V0.38 has answered it, but nobody has pushed to one yet, so it does only what that app
     does, writes nothing until the device has described itself the expected way, and sends only the numbers in N and the
     0x9xxx ones that hold an EQ. 0x110B adds an EQ, and only goes out when asked for. Never 0x710B (factory reset), 0x712E (firmware) or 0x110A (delete). 0x1111, which the
     app sends when it disconnects, is left out: nobody knows what it does, and closing the app's tab doesn't send it. */
  const N = { hello: 0x1101, list: 0x1120, up: 0x1106, ver: 0x1202, add: 0x110B, trial: 0x7137, pick: 0x110E, state: 0x710C, on: 0x7132, alive: 0x7134, which: 0x1206, playing: 0x1204 }, AWAKE = 0, ON = 54, SLOT = 55, LOAD = 0x9E01; // LOAD is never sent: the DX9 puts it round an EQ it loads by itself, 1 before and 0 after
  const LEVEL = [0x2000000, 0x1C851EB, 0x196B228, 0x16A77C4, 0x1430CCB, 0x11FEB28, 0x1009B95, 0x0E4B3A2, 0x0CBD4AE, 0x0B5AA0C, 0x0A1E881, 0x091F8C2, 0x0821900]; // the app's own numbers for a preamp of 0 to −12 dB
  const links = new WeakMap(), blank = [0, 1, 0, 632, 7070], fits = w => w[AWAKE] < 2 && w[10] < 2 && w[11] < 8 && w[12] < 11 && w[9] < 199 && w[32] < 2 && w[ON] < 2 && w[SLOT] < 10;
  const tx = (d, cmd, v, type = 0x20, of = 1, i = 1) => d.sendReport(0, Uint8Array.from([0x22, 0x33, type, of, i, hi(cmd), lo(cmd), v >>> 24, v >>> 16 & 255, v >>> 8 & 255, v & 255, 0, 0, 0x66, 0x77, 0]));
  function hear(s, b) { // its answers come as long runs of numbered messages, and anything may arrive in between
    const o = b[0] === 0x22 && b[1] === 0x33 ? 0 : b[1] === 0x22 && b[2] === 0x33 ? 1 : -1; if (o < 0 || b[o + 13] !== 0x66 || b[o + 14] !== 0x77) return;
    const n = b[o + 3], i = b[o + 4], cmd = b[o + 5] << 8 | b[o + 6], v = (b[o + 7] << 24 | b[o + 8] << 16 | b[o + 9] << 8 | b[o + 10]) >>> 0;
    if ([0x7130, 0x7131, 0x7144, N.alive].includes(cmd)) return; // its level meters
    if (cmd === LOAD) { s.heard = Date.now(); if (v) s.load = new Map(); else if (s.load) { const g = n => s.load.get(n), on = Array.from({ length: 11 }, (_, i) => i + 1).filter(b => g(0x9000 | b << 8 | 5)); s.loads++; note(`< it loaded an EQ by itself: preamp ${topping.db(g(0x9C01))}, on: ` + (on.map(b => [1, 2, 3, 4].map(j => g(0x9000 | b << 8 | j) | 0).join(' ')).join(', ') || 'nothing')); s.load = null; } return; }
    if (cmd >> 12 === 9) { s.heard = Date.now(); s.load?.set(cmd, v); s.echo.set(cmd, v); if (s.sent.has(cmd) && s.sent.get(cmd) !== v) s.odd++; return; } // it repeats every value it takes, and sends its own when a page connects
    if (cmd === N.trial && n === 3) { s.tr = i ? [...s.tr, v] : [v]; if (s.tr.length === 3) { s.trial = { on: s.tr[0] >>> 24 > 0, was: s.tr[0] >>> 8 & 255 }; note('< trying an EQ out: ' + (s.trial.on ? 'yes, ' + s.tr.map(x => x.toString(16)).join(' ') : 'no')); } return; }
    if (cmd === N.state && n === 56) { // 56 settings, counted from 0 or from 1
      s.heard = Date.now(); if (i === s.from + s.set.length) s.set.push(v); else { s.from = i === 1 ? 1 : 0; s.set = i < 2 ? [v] : []; }
      if (s.set.length === 56) { note('< settings ' + s.set.map(x => x.toString(16)).join(' ')); if (fits(s.set)) s.state = s.set; else s.strange = true; s.set = []; s.from = 0; }
    } else if (cmd === N.up) { // how many EQs, one more number, then 78 for each EQ
      s.heard = Date.now(); if (n === 2 && i === 0) s.up = v < 11 ? { n: v, head: false, w: [] } : null; else if (n === 2 && i === 1 && s.up && !s.up.head) s.up.head = true;
      else if (s.up?.head && n === 78 && i === s.up.w.length % 78) s.up.w.push(v); else s.up = null; // one missing: ask for all of it again
      if (s.up?.head && s.up.w.length === 78 * s.up.n) { s.list = Array.from({ length: s.up.n }, (_, i) => eqAt(s.up.w, i)); s.up = null; note(`< ${s.list.length} EQs`); }
    } else { if (cmd === N.ver) s.ver = +v.toString(16) || 0; if (cmd >> 8 !== 0x71 && cmd !== 0x1203 && cmd !== 0x1207 || cmd === 0x7102) note('< ' + hexes(b)); } // its firmware, one digit at a time: 0x38 is V0.38. Its serial number and other settings stay out of the details
  }
  const old = s => s.ver > 0 && s.ver < 46, vNo = n => 'V' + (n / 100).toFixed(2); // Topping's own web app needs V0.46 too. V0.38 sends its EQs but never its settings (seen on a real one)
  function eqAt(w, i) { const a = w.slice(78 * i, 78 * i + 78), band = p => [+((a[p] & 255) === 1), a[p] >> 8 & 255, a[p] << 8 >> 24, a[p + 1], a[p + 2]]; return { made: a[3] >>> 24, name: a.slice(0, 4).flatMap(x => [x & 255, x >> 8 & 255, x >> 16 & 255, x >>> 24]).slice(0, 15).map(c => String.fromCharCode(c)).join('').split('\0')[0].replace(/[^ -~]/g, '').trim(), on: [a[4], a[6]].map(x => +((x & 255) === 1)), pre: [a[5], a[7]], b: [8, 41].map(o => Array.from({ length: 11 }, (_, t) => band(o + 3 * t))) }; }
  const brief = r => JSON.stringify({ name: r.name, on: r.on, pre: r.pre, b: JSON.stringify(r.b[0]) === JSON.stringify(r.b[1]) ? r.b[0] : r.b }); // left alone when right is the same
  async function until(d, s, done, ms) { // waits as long as it keeps talking
    const t0 = s.heard = Date.now(); while (!done()) { const t = Date.now(); if (t - s.heard > ms * api.pace || t - t0 > 40000 * api.pace) return false; if (t - s.beat > 5000 * api.pace) { s.beat = t; await tx(d, N.alive, 1); } await nap(20); } return true;
  }
  const still = (d, s, ms) => until(d, s, () => false, ms); // until it has said nothing about its EQs for this long
  // Asked for another EQ, a real one says yes and then does nothing, for 4 s at least, until it's asked these two things as well. Topping's page asks them, and it loads the EQ right after each answer
  async function turn(d, slot) { await tx(d, N.pick, slot); await nap(240); await tx(d, N.which, 0, 0x10); await tx(d, N.playing, 0, 0x10); await nap(120); }
  async function want(d, s, what, done) { for (let t = 0; t < (old(s) ? 1 : 3); t++) { if (t || what !== 'list' || !(s.list || s.up)) await (what === 'list' ? tx(d, N.list, 1) : tx(d, N.state, 0, 0x10)); if (await until(d, s, done, 4000)) return true; const n = what === 'list' ? s.up?.w.length : s.set.length; note(`no ${what}${n ? `, only ${n} parts of it` : ''}`); } return false; }
  async function grow(d, k, s, im) { // adds an EQ the way Topping's app does, sent whole, then looked for in the list
    await until(d, s, () => !s.up, 1500); const old = s.list, n = old.length, now = JSON.stringify(old), x = both(im);
    let nm = `EQ${n + 1}`; for (let i = 1; old.some(e => e.name.toLowerCase() === nm.toLowerCase()); i++) nm = `EQ${n + 1}(${i})`;
    const b = [...nm].map(c => c.charCodeAt(0)); while (b.length < 15) b.push(0); b.push(11); const pre = x.pre.map(p => Math.min(p || LEVEL[0], LEVEL[0]));
    const w = [0, 4, 8, 12].map(i => b[i] | b[i + 1] << 8 | b[i + 2] << 16 | b[i + 3] << 24); w.push(x.on[0], pre[0], x.on[1], pre[1]); for (const c of x.b) for (const [on, type, g, f, q] of c) w.push(on | type << 8 | (g & 255) << 16, f, q);
    note(`> add ${nm} after ${n}`); for (const [i, v] of w.entries()) { await tx(d, N.add, v, 0x20, w.length, i); if (i % 10 === 9) await nap(20); } await nap(120);
    for (let t = 0; t < 3; t++) { s.list = s.up = null; if (!await want(d, s, 'list', () => s.list)) throw fault(`The ${name(k)} didn’t send its EQs back after I added one. Wake it and choose Check what’s on it.`); if (s.list.length > n) break; await nap(200); } // a list it had already begun can come first
    api.have[k] = s.list.map(e => e.name); const same = JSON.stringify(s.list.slice(0, n)) === now; if (same && s.list.length === n) throw fault(`The ${name(k)} didn’t add an EQ. Nothing was changed.`);
    if (!same || s.list.length !== n + 1 || s.list[n].name !== nm) throw fault(`The ${name(k)}’s list of EQs isn’t what I expected after adding one, so I stopped. Look it over at home.toppingaudio.com.`); s.added = `EQ${n + 1}`;
  }
  const both = im => { const c = b => [b[0], Math.min(5, Math.max(1, b[1])), Math.min(120, Math.max(-120, b[2])), Math.min(20000, Math.max(20, b[3])), Math.min(150000, Math.max(1000, b[4]))], r = im.raw || { on: [1, 1], pre: [im.pre, im.pre], b: [0, 1].map(() => [...im.bands, ...Array(11).fill(blank)].slice(0, 11)) }; return { ...r, b: r.b.map(l => l.map(c)) }; }; // left and right, 11 bands each. The app shows ten, so the last stays off
  const topping = {
    level: p => LEVEL[-p], db: v => { const i = LEVEL.indexOf(v); return i > 0 ? -i : v ? Math.round(200 * Math.log10(v / LEVEL[0])) / 10 || 0 : 0; },
    band: (k, f) => f.g ? [1, { PK: 1, LS: 4, HS: 5 }[f.type], Math.round(f.g * 10), Math.round(f.f), Math.round(f.q * 1e4)] : blank, // Topping's page lists an unused band as “off, 0 dB” unless it's exactly this
    filter: b => { const cut = b[1] === 2 || b[1] === 3; return { type: !b[0] ? 'PK' : { 1: 'PK', 4: 'LS', 5: 'HS' }[b[1]] || '?', g: b[0] ? b[2] / 10 || (cut ? .1 : 0) : 0, f: b[3], q: b[4] / 1e4 }; },
    equal(a, b) {
      const x = both(a), y = both(b); return [0, 1].every(c => x.on[c] === y.on[c] && Math.abs(topping.db(x.pre[c]) - topping.db(y.pre[c])) < .15 && x.b[c].every((p, i) => { const q = y.b[c][i]; return p[0] === q[0] && (!p[0] || ([1, 2, 3].every(j => p[j] === q[j]) && Math.abs(p[4] - q[4]) <= 50)); }));
    },
    async meet(d) {
      const s = { odd: 0, loads: 0, load: null, echo: new Map(), sent: new Map(), tr: [], trial: null, from: 0, set: [], state: null, up: null, list: null, heard: 0, beat: Date.now(), on: e => hear(s, new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength)) }; links.set(d, s); d.addEventListener('inputreport', s.on);
      await tx(d, N.hello, 2); await nap(100); await tx(d, N.list, 1); await nap(100); return s;
    },
    async names(d, k) { const s = await topping.meet(d); if (await until(d, s, () => s.list, 2500)) api.have[k] = s.list.map(e => e.name); }, // what its EQs are called. Only reads
    async start(d, k, slot, wake, add) {
      const s = await topping.meet(d);
      if (!await want(d, s, 'settings', () => s.state)) throw fault(s.strange ? `This ${name(k)} describes itself in a way I don’t know, so I left it alone. Nothing was changed.` : old(s) ? `This ${name(k)} has firmware ${vNo(s.ver)}, and setting its EQ from a browser needs V0.46 or newer. Get the update from Topping’s support page, then try again. Nothing was changed.` : `The ${name(k)} didn’t answer. Wake it if it’s in standby. It also needs firmware V0.46 or newer. Nothing was changed.`);
      if (!s.state[AWAKE]) throw fault(`The ${name(k)} is in standby. Wake it and try again. Nothing was changed.`);
      if (!await want(d, s, 'list', () => s.list)) throw fault(`The ${name(k)} didn’t send its EQs. Nothing was changed.`);
      const n = s.list.length, more = n ? `has ${n} EQ${n > 1 ? 's' : ''}, so EQ${slot + 1} isn’t there yet` : 'has no EQs yet'; api.have[k] = s.list.map(e => e.name);
      if (add && s.list[slot]) throw fault(`This ${name(k)} already has an EQ${slot + 1}, so I left it alone. Push again to replace it. Nothing was changed.`);
      if (!s.list[slot]) { if (!add || slot !== n) throw fault(`The ${name(k)} ${more}. To add one, press Add EQ${n + 1} and push. Nothing was changed.`); await grow(d, k, s, add); }
      s.own = s.list[slot]; if (wake) note('it had ' + brief(s.own)); let over = false; const asks = async () => { s.trial = null; await tx(d, N.trial, 0, 0x10); await until(d, s, () => s.trial, 600); return s.trial?.on; };
      if (wake && await asks()) { // Topping's page left it trying an EQ out, and nothing written then is kept. End that the way the page does
        for (const [i, v] of [s.trial.was << 8, 0, 0].entries()) await tx(d, N.trial, v, 0x20, 3, i); await nap(40); over = true; if (await asks()) note('still trying an EQ out');
      }
      if (wake && (s.added || over || s.state[SLOT] !== slot)) { await turn(d, slot); await still(d, s, 600); if (!await want(d, s, 'settings', () => s.state[SLOT] === slot)) throw fault(`The ${name(k)} didn’t switch to that slot. Nothing was changed.`); } // what follows is written to the slot it's on
      let woke = false; if (wake && !s.state[ON]) { // on before anything is written, in the order Topping's page uses. Written while off, a real one took it all, then had its old preamp, switches and bands back once it was on
        const was = JSON.stringify(s.list[slot]); await tx(d, N.on, 1); await nap(250); if (!await want(d, s, 'settings', () => s.state[ON])) throw fault(`The ${name(k)}’s PEQ is switched off and didn’t switch on. Switch PEQ on from its own menu and push again. Nothing was changed.`);
        s.list = s.up = null; if (!await want(d, s, 'list', () => s.list)) throw fault(`The ${name(k)} didn’t send its EQs. Nothing was changed.`); woke = true; note('switched its EQ on' + (JSON.stringify(s.list[slot]) === was ? '' : ', and that changed it from ' + was));
      }
      return { off: !s.state[ON], added: s.added, woke };
    },
    async read(d, k, slot) { // it sends every EQ in turn, so stop listening once ours has come
      const s = links.get(d), here = () => s.list ? s.list[slot] : s.up?.w.length >= 78 * (slot + 1) ? eqAt(s.up.w, slot) : null;
      if (!await want(d, s, 'list', here)) throw fault(`The ${name(k)} didn’t send its EQs back.`);
      const raw = here(), l = raw.b[0]; return { dev: k, slot, pre: raw.on[0] ? raw.pre[0] : LEVEL[0], bands: l.slice(0, l[10][0] ? 11 : 10).map(b => raw.on[0] ? b : [0, ...b.slice(1)]), raw };
    },
    async write(d, k, im, now) { // the app's order and pauses, but turned down first and up last, so the change never gets louder than either EQ
      const s = links.get(d), x = both(im), send = (c, n) => { s.sent.set(c, n >>> 0); return tx(d, c, n); }, v = p => p || LEVEL[0], low = x.pre.map((p, c) => Math.min(v(p), v(both(now).pre[c]))), pre = p => [[0x9C01, p[0]], [0x9C02, x.on[0]], [0x9C03, p[1]], [0x9C04, x.on[1]]];
      await until(d, s, () => !s.up, 1500); s.echo.clear(); s.sent.clear(); const all = pre(low);
      for (let t = 0; t < 11; t++) for (const c of [0, 1]) { const [on, type, g, f, q] = x.b[c][t]; [type, f, g, q, on].forEach((n, j) => all.push([0x9000 | (t + 1) << 8 | 5 * c + j + 1, n])); }
      note(`> EQ to slot ${im.slot + 1}: ${brief(x)}`); for (const [i, [cmd, n]] of all.entries()) { await send(cmd, n); if (i > 3 && (i - 3) % 20 === 0) await nap(10); } await nap(85);
      if (x.pre.some((p, c) => v(p) !== low[c])) { for (const [cmd, n] of pre(x.pre)) await send(cmd, n); await nap(85); }
      const got = () => [...s.sent].filter(([c, n]) => s.echo.get(c) === n).length; await until(d, s, () => got() === s.sent.size, 500); s.took = got() / s.sent.size; note(`< repeated ${got()} of ${s.sent.size} values`);
    },
    // A real one plays what it's sent, and even lists it, but loads its own stored EQ again whenever a page says hello. So say hello again and see what's left.
    // Ending the session, staying connected for 12 s and sending each value by itself first, as Topping's page does, changed nothing on a real one
    async again(d, k, want) {
      const s = links.get(d); await until(d, s, () => !s.up, 1500); await d.close(); await nap(120);
      for (let t = 0; !d.opened; t++) try { await d.open(); } catch { if (t > 7) throw fault(`The ${name(k)} didn’t come back after the EQ was written. Plug it in again and choose Check what’s on it.`); await nap(500); }
      s.state = s.trial = s.list = s.up = null; s.odd = 0; await tx(d, N.hello, 2); await nap(100);
      for (const [cmd, type] of [[N.state, 0x10], [0x710F, 0x20], [0x7145, 0x10], [N.trial, 0x10], [0x1201, 0x10], [N.ver, 0x10], [0x1204, 0x10], [0x1206, 0x10]]) await tx(d, cmd, 0, type);
      await nap(200); const im = await topping.read(d, k, want.slot); note(`< on hello it sent ${s.odd} values unlike ours`); return im;
    },
    /* The one time an EQ outlived a new connection, the DX9 had loaded another EQ (it marks that itself), gone back, been sent its EQ whole, and been left alone for
       6 s. So do all of that. Asking for another EQ without making it load, renaming the EQ, sending the left and right mode again and waiting a minute changed nothing. */
    async commit(d, k, s, want) {
      const slot = want.slot, to = (s.list || []).map((e, i) => ({ i, own: +(e.made > 0), pre: Math.max(...e.pre) })).filter(e => e.i !== slot).sort((a, b) => a.own - b.own || a.pre - b.pre)[0]; // a built-in one says when it's loaded. The quietest of them
      if (!to) { note('no other EQ to switch to'); return; }
      s.loads = 0; note(`> switch to EQ${to.i + 1}`); await turn(d, to.i); if (!await until(d, s, () => s.loads, 3000)) note(`it didn’t say it loaded EQ${to.i + 1}`); await still(d, s, 1000); // it sends it twice
      for (let t = 0; ; t++) { // what's written goes to the slot it's on, so be sure of that first
        note(`> back to EQ${slot + 1}`); await turn(d, slot); await still(d, s, 1000); s.state = null; await tx(d, N.state, 0, 0x10); if (await until(d, s, () => s.state, 4000) && s.state[SLOT] === slot) break;
        if (t > 1) throw fault(`The ${name(k)} didn’t switch back to EQ${slot + 1}. Pick EQ${slot + 1} from its own menu.`);
      }
      await topping.write(d, k, want, want);
    },
    async kept(d, k, want, now, { step, hurry }) {
      const s = links.get(d), live = { ...want, live: true }, soon = async ms => await until(d, s, () => hurry?.(), ms) && (note('not waiting to see if it’s kept'), true); if (s.took && s.took < 1) return null;
      step('It’s playing. Making sure it’s kept…'); if (await soon(2500) || api.way === 'none') return live;
      step('Switching to another EQ and back, so it’s stored. You’ll hear the other one for a moment…'); await topping.commit(d, k, s, want); if (s.took && s.took < 1) return null;
      step('Giving it a few seconds to store it…'); if (await soon(6000)) return live;
      step('Reconnecting to see if it stayed…'); let im; for (let t = 1; t <= 2; t++) { im = await topping.again(d, k, want); if (!same(im, want)) { note(`not kept${t > 1 ? ' the second time' : ''}. It has ` + brief(im.raw)); break; } if (t > 1) { api.way = 'commit'; note('kept'); return im; } } // a real one has kept an EQ through one connection and lost it at the next
      if (!s.took) return null; api.way = 'none'; await topping.write(d, k, want, im); return live;
    },
    async finish(d, k, slot) { // asks what it's playing now, and switches its EQ on once ours is in place
      const s = links.get(d), was = s.state; s.state = null; await want(d, s, 'settings', () => s.state); s.state ||= was;
      if (s.state[SLOT] !== slot) throw fault(`The EQ is saved in EQ${slot + 1}, but the ${name(k)} is playing EQ${s.state[SLOT] + 1}. Pick EQ${slot + 1} from its own menu.`);
      if (s.state[ON]) return false; await tx(d, N.on, 1); await nap(250); if (await want(d, s, 'settings', () => s.state[ON])) return true;
      throw fault(`The EQ is saved on the ${name(k)}, but its PEQ is switched off and didn’t switch on. Switch PEQ on from its own menu.`);
    },
    end(d) { const s = links.get(d); if (s) d.removeEventListener('inputreport', s.on); links.delete(d); },
  };

  /* ---- what the page uses ---- */
  const KIND = { wp, fiio, topping }, of = k => KIND[DEV[k].kind];
  function image(k, fs, pre, slot) {
    const D = DEV[k], d = EQS.DEVICES[k]; if (fs.length > d.bands) throw fault(`The ${d.name} has only ${d.bands} bands.`);
    for (const f of fs) if (!TYPE[f.type] || (f.type === 'HS' && !d.hs) || !(f.f >= 20 && f.f <= 20000) || !(f.g >= d.min && f.g <= d.max) || !(f.q >= d.qmin && f.q <= d.qmax)) throw fault(`The ${f.f} Hz band is outside what the ${d.name} accepts.`);
    if (!Number.isInteger(pre) || pre < D.pre[0] || pre > D.pre[1]) throw fault(`This EQ needs a preamp of ${pre} dB and the ${d.name} stops at ${D.pre[0]}. Turn down Bass, or lower the biggest boost.`);
    const all = [...fs.map(f => f.off ? { ...f, g: 0 } : f)]; while (all.length < d.bands) all.push({ type: 'PK', f: 1000, g: 0, q: 1 });
    return { dev: k, slot: slot ?? 0, pre: of(k).level?.(pre) ?? pre, bands: all.map(f => of(k).band(k, f)) };
  }
  const same = (a, b) => a.dev === b.dev && of(a.dev).equal ? of(a.dev).equal(a, b) : a.dev === b.dev && a.pre === b.pre && a.bands.length === b.bands.length && a.bands.every((x, i) => of(a.dev).same(x, b.bands[i]));
  const describe = im => { // the level holder below isn't an EQ, so it's left out
    const fs = im.bands.map(of(im.dev).filter), on = fs.filter(f => f.g); if (on.length === 1 && on[0].type === 'PK' && on[0].f === HOLD.f && on[0].q === HOLD.q && on[0].g > 0 && on[0].g <= HOLD.g) on[0].g = 0;
    return { pre: of(im.dev).db?.(im.pre) ?? im.pre, fs, ...(im.raw && !topping.equal(im, { ...im, raw: { on: [im.raw.on[0], im.raw.on[0]], pre: [im.raw.pre[0], im.raw.pre[0]], b: [im.raw.b[0], im.raw.b[0]] } }) ? { split: true } : {}) }; // split: left and right differ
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
  let recent = null; // what's playing but wasn't seen stored
  async function put(im, { backup, step = () => {}, add, hurry } = {}) { // add: the slot isn't there yet, so make it. hurry: says when there's another to push, so don't wait for this one to be stored
    const k = im.dev, D = DEV[k]; step('Connecting…'); const d = await connect(k); let wrote = false, now, woke = false, added;
    try {
      step('Copying what’s on it now…'); if (of(k).start) ({ woke = false, added } = await of(k).start(d, k, im.slot, true, add && im));
      now = await read(d, k, im.slot); if (recent?.id === k + im.slot && Date.now() - recent.at < 30000) now = recent.im; recent = null; const want = { ...im, ...(D.kind === 'wp' ? { slot: now.slot } : {}) }; await backup?.(added ? image(k, [], 0, im.slot) : now);
      for (let t = 1; t <= 3; t++) { // a dongle can miss a message, so write again until it reads back right
        step(t === 1 ? 'Writing the EQ…' : `Some of it didn’t take. Writing again, try ${t} of 3…`); wrote = true; await of(k).write(d, k, want, now);
        step('Reading it back…'); const was = now; now = of(k).kept ? await of(k).kept(d, k, want, was, { step, hurry }) : await read(d, k, im.slot); if (!now) { now = was; continue; } if (now.live) recent = { id: k + im.slot, im: want, at: Date.now() }; if (same(now, want)) { wrote = false; note((now.live ? 'playing, not kept: ' : 'read back the same: ') + JSON.stringify(now)); if (await of(k).finish?.(d, k, im.slot)) { woke = true; if (of(k).kept && !now.live) { const s = links.get(d); s.list = s.up = null; const z = await read(d, k, im.slot); if (!same(z, want)) { note('switching it on brought back ' + JSON.stringify(z)); now = z; wrote = true; continue; } } } return { before: now, tries: t, woke, added, live: now.live }; } note('read back ' + JSON.stringify(now));
      }
      throw fault(`The ${name(k)} doesn’t read back the EQ it was given, after three tries.`);
    } catch (e) { const m = e.name === 'Error' ? e.message : `The connection to the ${name(k)} dropped.`, x = links.get(d)?.added; throw fault(x ? m.replace(' Nothing was changed.', '') + ` ${x} was added, with this EQ in it.` : m, { wrote }); } finally { of(k).end?.(d); try { await d.close(); } catch {} }
  }
  async function names(k) { if (!of(k).names) return; const d = await connect(k); try { await of(k).names(d, k); } finally { of(k).end?.(d); try { await d.close(); } catch {} } }
  async function check(k, slot) { // only reads, and leaves the device on the preset it was playing
    const d = await connect(k), F = DEV[k].kind === 'fiio';
    try { const { was, off } = await of(k).start?.(d, k, slot) || {}, im = await read(d, k, slot); if (F && was !== slot) await set(d, DEV[k], C.slot, [was], 300); note('holds ' + JSON.stringify(im)); return off ? { ...im, off } : im; }
    catch (e) { throw fault(e.name === 'Error' ? e.message : `The connection to the ${name(k)} dropped.`); } finally { of(k).end?.(d); try { await d.close(); } catch {} }
  }
  return Object.assign(api, { ready: () => typeof navigator !== 'undefined' && !!navigator.hid, here, allow, watch, image, same, describe, quiet, put, check, names, coefficients, crc8 });
})();
if (typeof module !== 'undefined') module.exports = DONGLE;
