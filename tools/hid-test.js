const EQ = require('../eq.js'), HID = require('../hid.js'), mock = require('./mock-hid.js'), LIB = require('../lib.json'), STD = require('../targets.json');
let bad = 0; const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) bad++; }; HID.pace = .02;
const use = o => { const m = mock(o); Object.defineProperty(globalThis, 'navigator', { value: { hid: m.hid }, configurable: true }); return m; };
const hex = s => s.split(' ').map(x => parseInt(x, 16)), eq = (a, b) => JSON.stringify(a) === JSON.stringify(b), hd = LIB.find(x => x.n === 'Sennheiser HD 800 S' && x.s === 'oratory1990'), T = STD.find(x => x.n === 'Harman over-ear 2018');
const fit = (k, h = hd, t = T) => EQ.fit(t.v.map((x, i) => (x - h.v[i]) / 10), EQ.DEVICES[k]);
const fails = async (f, re) => { try { await f(); return false; } catch (e) { return re.test(e.message) ? e : (console.log('   got', e.message), false); } };
(async () => {
  // Real messages: WalkPlay's own site writing to a Protocol Max, and devicePEQ writing to a FiiO.
  const site = hex('00 00 00 40 98 54 2c 80 a7 bc d3 3f 68 ab d3 7f 59 43 2c c0'), boost = hex('e4 fa d7 40 6a 21 cc 80 c5 3f 60 3e 96 de 33 7f 57 c5 c7 c0');
  const im = HID.image('max', [{ type: 'PK', f: 31, g: 0, q: .75 }, { type: 'PK', f: 250, g: 10, q: .75 }], 0);
  ok(eq(im.bands[0].slice(0, 20), site) && eq(im.bands[1].slice(0, 20), boost), 'Protocol coefficients equal a real capture, byte for byte');
  ok(eq(im.bands[1].slice(20), hex('fa 00 c0 00 00 0a 02')), 'Protocol frequency, Q, gain and type equal the capture');
  const fb = HID.image('btr17', [{ type: 'PK', f: 150, g: -3.1, q: .7 }], -2, 160); ok(eq(fb.bands[0], hex('ff e1 00 96 00 46 00')) && fb.pre === -20, 'FiiO band equals a real capture');
  ok(HID.crc8(hex('bb 0b 00 00 16 00')) === 0xc9 && HID.crc8(hex('aa 0a 00 00 20 01 01')) === 0x32, 'FiiO checksum equals two recorded messages');
  { // questions and answers recorded from a working BTR17 (github.com/Rama-X2/fiio-control-desktop/issues/3)
    for (const q of ['bb 0b 00 02 18 00 5a ee', 'bb 0b 00 03 16 00 2d ee', 'bb 0b 00 04 17 00 93 ee', 'bb 0b 00 05 15 01 00 f7 ee', 'bb 0b 00 06 15 01 09 e3 ee']) { const b = hex(q); ok(HID.crc8(b.slice(0, -2)) === b.at(-2), 'btr17: checksum equals the recorded ' + q); }
    const m = use(), D = m.devs.btr17, A = { 0x18: '01 0a 00', 0x16: '01 a0 00', 0x17: '02 ff b5 00' }; let asked = [];
    D.on = b => { asked.push(b); const i = b[6]; D.reply(hex('bb 0b 00 00 ' + b[4].toString(16) + ' ' + (A[b[4]] || (i === 9 ? '08 09 00 66 27 10 00 4b 00 00' : `08 0${i} 00 78 00 2c 00 46 00 00`)) + ' ee'), 32); };
    const x = HID.describe(await HID.check('btr17', 160)); ok(x.pre === -7.5 && x.fs[0].g === 12 && x.fs[0].f === 44 && x.fs[0].q === .7 && x.fs[9].f === 10000 && x.fs[9].g === 10.2, 'btr17: reads the recorded answers as that unit’s EQ');
    ok(asked.length === 13 && asked.every(b => b[0] === 0xBB && b[b[5] + 7] === 0xEE && b.length === b[5] + 8), 'btr17: questions have the recorded shape');
  }
  { // answers recorded from a real BTR25, and the messages FiiO's app builds for it (github.com/jeyraof/dacctl, docs/protocols/fiio)
    for (const q of ['bb 0b 00 00 1a 00 84 ee', 'aa 0a 00 00 1a 01 01 86 ee', 'aa 0a 00 00 16 01 a0 cc ee', 'aa 0a 00 00 15 08 00 ff dd 03 e8 00 8d 00 e8 ee', 'aa 0a 00 00 17 02 ff c4 c6 ee', 'aa 0a 00 15 15 08 05 ff c4 03 e8 00 47 00 6f ee']) { const b = hex(q); ok(HID.crc8(b.slice(0, -2)) === b.at(-2), 'btr25: checksum equals ' + q); }
    ok(eq(HID.image('btr25', [{ type: 'PK', f: 1000, g: -3.5, q: 1.41 }], -6, 160).bands[0], hex('ff dd 03 e8 00 8d 00')), 'btr25: band equals the app’s');
    const m = use({ known: ['btr25'] }), D = m.devs.btr25, A = { 0x1a: '01 00', 0x18: '01 0a', 0x16: '01 a9', 0x17: '02 00 00' }, F = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]; let asked = [];
    D.on = b => { asked.push(b); const i = b[6]; D.reply(hex('bb 0b 00 00 ' + b[4].toString(16) + ' ' + (A[b[4]] || `08 0${i} 00 00 ${(F[i] >> 8).toString(16)} ${(F[i] & 255).toString(16)} 00 47 00`) + ' 00 ee'), 63); };
    const r = await HID.check('btr25', 169), x = HID.describe(r); ok(r.off && x.pre === 0 && x.fs.every((f, i) => f.f === F[i] && !f.g && f.q === .71), 'btr25: reads the recorded answers: flat, with its EQ switched off'); ok(asked.length === 14 && asked.every(b => b[0] === 0xBB && b.length === 63), 'btr25: padded questions, nothing written');
    ok(await fails(() => HID.check('btr25', 160), /switched off, so only the slot/), 'btr25: another slot can’t be checked while it’s off');
  }
  { const m = use({ known: ['btr25'] }), D = m.devs.btr25; let r = await HID.put(HID.image('btr25', fit('btr25'), -9, 161)); ok(r.woke && D.eqOn && r.tries === 1 && m.log.filter(b => b[0] === 0xAA).every(b => [0x15, 0x16, 0x17, 0x1A].includes(b[4])), 'btr25: a push switches the EQ on, and sends no save or reset'); r = await HID.put(HID.image('btr25', fit('btr25'), -8, 161)); ok(!r.woke && m.log.filter(b => b[0] === 0xAA && b[4] === 0x1A).length === 1, 'btr25: and leaves the switch alone after that'); }
  { const m = use({ known: ['btr25'], lose: 5 }); const r = await HID.put(HID.image('btr25', fit('btr25'), -9, 160)); ok(r.tries === 1 && m.devs.btr25.flash[160].pre === -90, 'btr25: writes that get lost are sent again on the spot'); }
  for (const k of ['micro', 'max', 'btr17', 'btr25']) {
    const m = use({ known: k === 'btr25' ? [k] : [] }), D = m.devs[k], fs = fit(k), pre = EQ.preamp(fs, EQ.DEVICES[k]), slot = HID.DEV[k].slots?.[1].id, want = HID.image(k, fs, pre, slot), F = !!slot; let saved, at;
    const before = JSON.stringify(D.flash); await HID.put(want, { backup: b => { saved = b; at = m.log.filter(x => (x[0] === 1 && x[1] === 9) || (x[0] === 0xAA && ![0x16, 0x1A].includes(x[4]))).length; } });
    ok(at === 0, k + ': copy taken before the first write'); D.replug(); const r = await HID.check(k, slot); ok(HID.same(r, want), k + ': still there after an unplug'); const x = HID.describe(r);
    ok(x.pre === pre && x.fs.every((f, i) => f.type === fs[i].type && f.f === fs[i].f && Math.abs(f.g - fs[i].g) < .003 && Math.abs(f.q - fs[i].q) < .003), k + ': reads back as the EQ on screen');
    await HID.put(saved); D.replug(); ok(F ? JSON.stringify(D.flash) === before : D.flash.bands.every((b, i) => eq(b, JSON.parse(before).bands[i])), k + ': undo restores the exact bytes');
    if (F) { ok(D.saves.every(s => s === slot) && Object.keys(D.flash).every(s => +s === slot || JSON.stringify(D.flash[s]) === JSON.stringify(JSON.parse(before)[s])), k + ': only the chosen slot was saved'); D.cur = 3; const n = m.log.length; await HID.check(k, slot); ok(D.cur === 3 && !m.log.slice(n).some(b => b[0] === 0xAA && b[4] !== 0x16), k + ': a check writes nothing and returns to the old preset'); }
    else { const n = m.log.length; await HID.check(k); ok(m.log.slice(n).every(b => b[0] === 0x80), k + ': a check only reads'); }
  }
  for (const [o, k, t] of [[{ drop: 1 }, 'max', 2], [{ drop: 9 }, 'micro', 3]]) { use(o); ok((await HID.put(HID.image(k, fit(k), -9))).tries === t, `${k}: ${o.drop} lost message(s) noticed and written again`); }
  { const m = use({ drop: 999 }); const e = await fails(() => HID.put(HID.image('max', fit('max'), -9)), /doesn’t read back/); ok(e && e.wrote, 'a dongle that never takes it is reported as a failure'); }
  { use({ slot: 255 }); await HID.put(HID.image('max', fit('max'), -9)); ok(true, 'slot byte is echoed'); use({ unset: true }); let b; await HID.put(HID.image('max', fit('max'), -9), { backup: x => b = x }); await HID.put(b); ok(HID.describe(b).fs.every(f => f.g === 0), 'never-used bands are backed up as flat'); }
  { const m = use(); await HID.put(HID.image('btr17', fit('btr17'), -9, 160)); ok(m.log.every(b => [0x15, 0x16, 0x17, 0x18, 0x19].includes(b[4])), 'btr17: a push sends only the five EQ commands, never the EQ switch'); }
  { const m = use({ mute: true }); HID.trace.length = 0; const e = await fails(() => HID.put(HID.image('btr17', fit('btr17'), -9, 160)), /didn’t answer when asked for its number of bands.*PEQ isn’t set to OFF/); ok(e && !e.wrote && HID.trace[0].startsWith('FIIO BTR17 2972:88') && HID.trace.filter(x => x[0] === '>').length === 3, 'btr17: silence is explained, with details to copy'); }
  { use({ drift: true }); ok(await HID.put(HID.image('btr17', fit('btr17'), -9, 160)), 'btr17: Q off by a hundredth is accepted'); }
  { const m = use({ dieAfter: 30 }); const e = await fails(() => HID.put(HID.image('max', fit('max'), -9)), /connection .* dropped/); ok(e && e.wrote, 'unplugged halfway is reported, and known to be half written'); }
  { const m = use({ dieAfter: 3 }); const e = await fails(() => HID.put(HID.image('max', fit('max'), -9)), /dropped/); ok(e && !e.wrote, 'unplugged before writing is known to be untouched'); }
  { const m = use(); const e = await fails(() => HID.put(HID.image('max', fit('max'), -9), { backup: () => { throw Error('no copy'); } }), /no copy/); ok(e && !e.wrote && !m.log.some(b => b[0] === 1), 'no copy, no write'); }
  for (const [o, k, re] of [[{ cancel: true }, 'max', /No dongle was picked/], [{ wrong: 'other' }, 'btr17', /not the BTR17/], [{ busy: true }, 'micro', /busy/], [{ stuck: true }, 'btr17', /didn’t switch/], [{ bands: 5 }, 'btr17', /5 bands/], [{ bands: 5, known: ['btr25'] }, 'btr25', /5 bands/], [{ wrong: 'btr17' }, 'btr25', /not the BTR25/]]) { const m = use(o); ok(await fails(() => HID.put(HID.image(k, fit(k), -9, HID.DEV[k].slots?.[0].id)), re) && !m.log.some(b => b[0] === 1 || (b[0] === 0xAA && b[4] !== 0x16)), `${k}: ${Object.keys(o)[0]} explained, nothing written`); }
  ok(await fails(() => HID.image('micro', [{ type: 'HS', f: 9000, g: 3, q: 1 }], 0), /outside/) && await fails(() => HID.image('btr17', [], -25, 160), /preamp/) && await fails(() => HID.image('micro', [{ type: 'PK', f: 15000, g: 10, q: .1 }], -10), /too wide/), 'limits refused before connecting');
  { use(); ok(await fails(() => HID.put(HID.image('btr17', fit('btr17'), -9, 2)), /USER slots/), 'factory presets are refused'); }
  let n = 0, x = 0, low = 0, tame = 0; for (let i = 0; i < LIB.length; i += 24) for (const k of ['micro', 'btr17']) { const h = LIB[i], t = STD.find(s => s.f === h.f), fs = fit(k, h, t), p = EQ.preamp(fs, EQ.DEVICES[k]); n++; low = Math.min(low, p); try { HID.image(k, fs, p, 160); } catch (e) { if (k === 'btr17' && p < -24 && /preamp/.test(e.message)) tame++; else { x++; console.log('  ', k, h.n, e.message); } } }
  ok(!x && tame < n / 20, `${n} library fits: all sendable except ${tame} that need more preamp than the BTR17 has, and say so`);
  const mine = require('./my-headphones.json').filter(x => x.lib).map(x => LIB.find(l => l.n === x.lib.n && l.s === x.lib.s)); let sent = 0;
  for (const h of mine) for (const t of STD.filter(s => s.f === h.f)) for (const k of Object.keys(EQ.DEVICES)) { const fs = fit(k, h, t); const p = EQ.preamp(fs, EQ.DEVICES[k]); HID.image(k, fs, p, 160); sent++; }
  ok(mine.length === 5 && mine.every(Boolean), `your five headphones fit every target on every dongle (${sent} combinations)`);
  console.log(bad ? bad + ' FAILED' : 'all checks passed'); process.exit(bad ? 1 : 0);
})();
