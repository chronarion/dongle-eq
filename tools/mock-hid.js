// Pretend dongles that follow the published behaviour of each family. Works in Node and in a page.
function mockHID(opt = {}) {
  const log = [], out = r => [{ usagePage: 0xFF00, usage: 1, outputReports: [{ reportId: r }], inputReports: [{ reportId: r }] }], copy = x => JSON.parse(JSON.stringify(x));
  class Dev extends EventTarget {
    constructor(v, p, n, r) { super(); Object.assign(this, { vendorId: v, productId: p, productName: n, collections: out(r), r, opened: false, dead: false }); }
    async open() { if (opt.busy) throw new DOMException('Failed to open the device.', 'NotAllowedError'); this.opened = true; } async close() { this.opened = false; }
    reply(b, len = 63) { const a = new Uint8Array(len); a.set(b); setTimeout(() => { const e = new Event('inputreport'); e.reportId = this.r; e.data = new DataView(a.buffer); this.dispatchEvent(e); }, 1); }
    async sendReport(id, b) { if (this.dead || !this.opened) throw new DOMException('Failed to write the report.', 'NotAllowedError'); if (id !== this.r) throw Error('wrong report ' + id); b = [...b]; log.push(b); if (opt.dieAfter && log.length >= opt.dieAfter) this.dead = true; this.on(b); }
    replug() { this.dead = false; this.opened = false; this.ram = copy(this.flash); }
  }
  class WP extends Dev {
    constructor(p, n, bands) { super(0x3302, p, n, 75); const flat = i => { const a = Array(27).fill(0); a[3] = 0x40; a[20] = 31 * 2 ** i & 255; a[21] = 31 * 2 ** i >> 8; a[22] = 182; a[26] = 2; return a; }; this.n = bands; this.slot = opt.slot ?? 0; this.ram = { pre: 0, bands: Array.from({ length: bands }, (_, i) => opt.unset ? Array(27).fill(255) : flat(i)) }; this.flash = copy(this.ram); this.drop = opt.drop || 0; }
    level() { const boost = this.ram.bands.some(b => ((b[24] | b[25] << 8) << 16 >> 16) / 256 > 1); return this.ram.pre - (this.n === 10 && boost ? 5 : 0); } // a real Max drops 5 dB by itself while a band boosts
    on(b) {
      if (b[0] === 0x80 && b[1] === 9) { if (b.length > 63) throw Error('too long'); const i = b[4], r = [0x80, 9, 0, 0, i, 0, 0, ...this.ram.bands[i], 0, this.slot]; return this.reply(r); }
      if (b[0] === 0x80 && b[1] === 3) return this.reply([0x80, 3, 2, 0, this.ram.pre & 255]);
      if (b[0] !== 1) throw Error('unknown message ' + b);
      if (b[1] === 9) { if (b[2] !== 0x18 || b[4] >= this.n || b[35] !== this.slot) throw Error('bad band message ' + b); if (this.drop) { this.drop--; return; } this.ram.bands[b[4]] = b.slice(7, 34); }
      else if (b[1] === 3) this.ram.pre = b[4] > 127 ? b[4] - 256 : b[4];
      else if (b[1] === 1) { if (b[2] !== 1) throw Error('that turns the EQ off'); this.flash = copy(this.ram); }
      else if (![5, 0x17, 0x0A].includes(b[1])) throw Error('forbidden command ' + b[1]);
    }
  }
  class FiiO extends Dev {
    constructor(v, p, n, users, off, crc, real) { super(v, p, n, 7); this.crc = crc; this.real25 = real; this.eqOn = !!opt.eqOn; this.lose = opt.lose || 0; this.off = off; this.users = users; this.cur = off; const e = () => ({ pre: 0, bands: Array.from({ length: 10 }, (_, i) => [0, 0, 32 * 2 ** i >> 8, 32 * 2 ** i & 255, 0, 100, 0]) }); this.flash = Object.fromEntries(Array.from({ length: users }, (_, i) => [160 + i, e()])); this.ram = copy(this.flash); this.saves = []; this.n25 = 0; }
    keep() { if (this.real25) this.flash[this.cur] = copy(this.ram[this.cur]); }
    crc8(a) { let c = 0; for (const x of a) { c ^= x; for (let i = 0; i < 8; i++) c = c & 1 ? c >> 1 ^ 0x8C : c >> 1; } return c; }
    on(b) {
      if (opt.mute) return; const [h, h2, , , cmd, len] = b, d = b.slice(6, 6 + len), S = this.ram[this.cur], say = x => this.reply([h, h2, 0, 0, cmd, x.length, ...x, 0, 0xEE], this.crc && !this.real25 ? 32 : this.real25 ? 63 : 65);
      if (b[7 + len] !== 0xEE) throw Error('bad ending'); if (this.crc && b[6 + len] !== this.crc8(b.slice(0, 6 + len))) throw Error('bad checksum');
      if (this.real25 && b.length !== 63) throw Error('not padded'); if (this.real25 && h === 0xAA && this.lose && ++this.n25 % this.lose === 0) return; // a BTR25 misses a write now and then, and stays silent
      if (cmd === 0x21 || cmd === 0x1B || cmd === 0x1C) throw Error('FACTORY RESET SENT');
      if (h === 0xBB && h2 === 0x0B) {
        if (cmd === 0x16) return say([this.cur]); if (cmd === 0x18) return say([opt.bands || 10]); if (cmd === 0x1A && this.real25) return say([+this.eqOn]); if (cmd === 0x1A && this.crc) return say([0]); // a real BTR17 says 0 here with its EQ working
        if (cmd === 0x17) return S ? say([S.pre >> 8 & 255, S.pre & 255]) : this.reply([0xBB, 0x0B, 0, 0, 0x18, 1, 0, 0, 0xEE], 65);
        if (cmd === 0x15) return say([d[0], ...(S ? S.bands[d[0]] : Array(7).fill(0))]);
      } else if (h === 0xAA && h2 === 0x0A) {
        if (this.real25 && cmd === 0x1A) { this.eqOn = !!d[0]; return say(d); } if (this.real25 && !this.eqOn) throw Error('changed something with the EQ off');
        if (cmd === 0x16) { if (!opt.stuck) this.cur = d[0]; return say(d); } if (cmd === 0x1A) throw Error('EQ SWITCH WRITTEN');
        if (!S) throw Error('wrote to a factory preset');
        if (cmd === 0x17) { S.pre = (d[0] << 8 | d[1]) << 16 >> 16; this.keep(); return say(d); }
        if (cmd === 0x15) { S.bands[d[0]] = d.slice(1); if (opt.drift) S.bands[d[0]][5]++; this.keep(); return say(d); }
        if (cmd === 0x19) { if (this.real25) throw Error('a BTR25 needs no save'); if (d[0] !== this.cur) throw Error('saved to the wrong slot'); this.saves.push(d[0]); this.flash[d[0]] = copy(S); return this.reply([0, 0xEE, 0, 0x66], 65); }
      }
      throw Error('forbidden command ' + b);
    }
  }
  // A DX9 Discrete as dacctl's notes describe it. Anything outside the few commands it should get is an error.
  const V38 = [[[1, 0x1101, 1], [1, 0x1201, 0x101], [1, 0x1202, 0x38], [1, 0x1203, 0x54507370], [1, 0x1204, 0x81], [1, 0x1107, 44100], [1, 0x1206, 0]], [[1, 0x1201, 0x101], [1, 0x1203, 0x54507370], [1, 0x1204, 0x81], [1, 0x1112, 0], [1, 0x1116, 0], [1, 0x1204, 0xC1]]]; // what a real DX9 Discrete on V0.38 sent: no settings, however often it's asked
  class DX9 extends Dev {
    constructor(name) {
      super(0x152A, 0x8750, name, 0); this.collections = [{ usagePage: 12, inputReports: [{ reportId: 0 }], outputReports: [] }, { usagePage: 1, usage: 0, inputReports: [{ reportId: 0 }], outputReports: [{ reportId: 0 }] }]; const o = opt.dx9 || {}; this.o = o; this.cur = o.cur ?? 0; this.on1 = o.on !== false; this.awake = !o.standby; this.t = 0; this.q = []; this.lost = o.lose || 0; this.torn = o.torn || 0; this.picks = []; this.trying = !!o.trying; this.ended = []; this.live = null; // live: what plays, which it stores by itself a while after the last change
      const b = () => Array.from({ length: 11 }, () => [0, 1, 0, 632, 7070]); this.flash = Array.from({ length: o.count ?? 10 }, (_, i) => ({ name: 'EQ' + (i + 1), n: 11, on: [1, 1], pre: [0x2000000, 0x2000000], b: [b(), b()] })); if (this.flash[1]) { const F = this.flash[1]; F.pre = [0x16A77E5, 0x16A77E5]; for (const c of [0, 1]) { F.b[c][0] = [1, 4, 25, 105, 7100]; F.b[c][3] = [1, 2, 0, 18000, 7070]; F.b[c][10] = [1, 1, -20, 3000, 14100]; } F.b[1][0] = [1, 4, 30, 105, 7100]; } this.o.fill?.(this.flash); this.kept = JSON.parse(JSON.stringify(this.flash)); // kept: what it goes back to when its EQ is switched on
    }
    replug() { this.dead = this.opened = false; }
    say(n, i, cmd, v) { const f = [0x22, 0x33, 0x20, n, i, cmd >> 8, cmd & 255, v >>> 24, v >>> 16 & 255, v >>> 8 & 255, v & 255, 0xAB, 0xCD, 0x66, 0x77, 0], a = Uint8Array.from(this.o.shift ? [0, ...f.slice(0, 15)] : f); this.q.push(a); if (this.q.length === 1) { this.t = Date.now(); this.pump(); } }
    pump() { setTimeout(() => { for (let n = this.o.slow ? Math.floor((Date.now() - this.t) / this.o.slow) : 100; n > 0 && this.q.length; n--) { this.t += this.o.slow || 0; const e = new Event('inputreport'); e.reportId = 0; e.data = new DataView(this.q.shift().buffer); if (this.opened) this.dispatchEvent(e); } if (this.q.length) this.pump(); }, 1); } // in order, and slowly if asked
    store() { if (this.live && !this.trying && !this.o.forgets) { this.flash[this.cur] = this.live; this.stores = (this.stores || 0) + 1; if (this.on1 && !this.o.commit) this.kept[this.cur] = JSON.parse(JSON.stringify(this.live)); } if (!this.trying) this.live = null; }
    trial() { [this.trying ? (1 << 24 | 2 << 16 | this.cur << 8) >>> 0 : 0xFF00, this.trying ? 7 : 0, this.trying ? 9 : 0].forEach((v, i) => this.say(3, i, 0x7137, v)); }
    back() { const F = this.flash[this.cur], K = this.kept[this.cur]; this.live = null; if (!K) return; F.on = [...K.on]; F.pre = [...K.pre]; F.b.forEach((l, c) => l.forEach((b, i) => { if (K.b[c][i][0]) l[i] = [...K.b[c][i]]; else b[0] = 0; })); } // the mix a real one was left with: the old preamp and switches, and the old values of the bands that were on
    load(F) { this.say(1, 1, 0x9E01, 1); F.pre.forEach((p, c) => { this.say(1, 1, 0x9C01 + 2 * c, p); this.say(1, 1, 0x9C02 + 2 * c, F.on[c]); }); for (let t = 0; t < 11; t++) for (const c of [0, 1]) { const [on, type, g, f, q] = F.b[c][t], a = 0x9000 | (t + 1) << 8 | 5 * c; if (on) [type, f, g >>> 0, q].forEach((v, j) => this.say(1, 1, a + j + 1, v)); this.say(1, 1, a + 5, on); } this.say(1, 1, 0x9E01, 0); } // how a real one announces an EQ it loads by itself
    move(v) { // a real one says yes at once, but only leaves the EQ it was on, storing it, when it's then asked which one it's on
      if (this.o.jammed && v >= 5) return; clearTimeout(this.sv); this.store(); this.live = null; if (this.left === undefined) this.left = this.cur; else if (this.left === v) this.left = undefined; this.cur = v;
    }
    moved() { if (this.left === undefined || this.o.lazy) return; if (this.o.commit === 'pick') this.kept[this.left] = JSON.parse(JSON.stringify(this.flash[this.left])); this.left = undefined; this.moves = [...(this.moves || []), this.cur]; const F = this.flash[this.cur]; if (!F.n) { this.load(F); this.load(F); } }
    settings() { const w = Array(56).fill(0); w[0] = +this.awake; w[9] = this.o.odd ? 900 : 61; w[46] = 0x46; w[54] = +this.on1; w[55] = this.cur; w.forEach((x, i) => this.say(56, i + (this.o.one ? 1 : 0), 0x710C, x)); }
    configs() {
      this.say(2, 0, 0x1106, this.flash.length); this.say(2, 1, 0x1106, this.cur); const torn = this.torn && this.torn--;
      this.flash.forEach((F, j) => { const nm = [...F.name].map(c => c.charCodeAt(0)); while (nm.length < 15) nm.push(0); nm.push(F.n); const w = [0, 4, 8, 12].map(i => (nm[i] | nm[i + 1] << 8 | nm[i + 2] << 16 | nm[i + 3] << 24) >>> 0); w.push(F.on[0], F.pre[0], F.on[1], F.pre[1]); for (const c of [0, 1]) for (const [on, t, g, f, q] of F.b[c]) w.push((on | t << 8 | (g & 255) << 16) >>> 0, f, q); w.push(0, 0, 0, 0); w.forEach((x, i) => { if (!(torn && j === 0 && i === 40)) this.say(78, i, 0x1106, x); }); });
    }
    on(b) {
      if (b.length !== 16 || b[0] !== 0x22 || b[1] !== 0x33 || (b[5] === 0x11 && b[6] === 0x0B ? b[2] !== 0x20 || b[3] !== 74 || b[4] !== (this.made ||= []).length : b[5] === 0x71 && b[6] === 0x37 && b[2] === 0x20 ? b[3] !== 3 || b[4] !== this.ended.length : b[3] !== 1 || b[4] !== 1) || b[11] || b[12] || b[13] !== 0x66 || b[14] !== 0x77 || b[15]) throw Error('bad frame ' + b); const cmd = b[5] << 8 | b[6], v = (b[7] << 24 | b[8] << 16 | b[9] << 8 | b[10]) >>> 0; if (opt.mute) return;
      if (b[2] === 0x10) { if (cmd === 0x7137 && !v) return this.trial(); if ([0x7145, 0x1201, 0x1202, 0x1204, 0x1206].includes(cmd) && !v) { this.say(1, 1, cmd, 1); if (cmd === 0x1206 && this.o.commit) this.moved(); return; } if (cmd !== 0x710C || v) throw Error('forbidden read ' + cmd.toString(16)); return this.o.v38 ? 0 : this.settings(); } if (b[2] !== 0x20) throw Error('bad type');
      if (cmd === 0x1101 && v === 2) { this.hello = true; if (this.o.commit) { clearTimeout(this.sv); this.store(); this.left = undefined; if (JSON.stringify(this.flash[this.cur]) !== JSON.stringify(this.kept[this.cur])) { this.back(); this.load(this.flash[this.cur]); } this.say(1, 1, 0x1112, 0); [...'50-SECRET-SN'].forEach((c, i) => this.say(12, i, 0x7133, c.charCodeAt(0))); } if (this.o.v38) return V38[0].forEach(f => this.say(1, ...f)); if (this.o.dump) { this.settings(); this.configs(); } return this.say(1, 1, 0x7102, 61); } if (!this.hello) throw Error('no session'); if (cmd === 0x1120 && v === 1) { if (this.awake) this.configs(); if (this.o.v38) V38[1].forEach(f => this.say(1, ...f)); return; } if (cmd === 0x7134 && v === 1) return; if (cmd === 0x710F && !v) return this.say(1, 1, cmd, 2);
      if (!this.awake) throw Error('written to in standby'); if (cmd === 0x110B) {
        this.made.push(v); if (this.made.length < 74) return; const w = this.made, c = w.slice(0, 4).flatMap(x => [x & 255, x >> 8 & 255, x >> 16 & 255, x >>> 24]), band = p => { const t = w[p] >> 8 & 255, g = w[p] << 8 >> 24; if ((w[p] & 255) > 1 || w[p] >>> 24 || t < 1 || t > 5 || Math.abs(g) > 120 || w[p + 1] < 20 || w[p + 1] > 20000 || w[p + 2] < 1000 || w[p + 2] > 150000) throw Error('bad new band'); return [w[p] & 255, t, g, w[p + 1], w[p + 2]]; }; this.made = [];
        if (c[15] !== 11 || w[4] > 1 || w[6] > 1 || w[5] > 0x2000000 || w[7] > 0x2000000 || !w[5] || !w[7]) throw Error('bad new EQ'); if (this.flash.length > 9) throw Error('no room'); this.adds = (this.adds || 0) + 1; if (this.o.noadd) return;
        this.flash.push({ name: String.fromCharCode(...c.slice(0, 15)).split('\0')[0], n: 11, on: [w[4], w[6]], pre: [w[5], w[7]], b: [8, 41].map(o => Array.from({ length: 11 }, (_, t) => band(o + 3 * t))) }); this.kept.push(JSON.parse(JSON.stringify(this.flash.at(-1)))); return;
      }
      if (cmd === 0x7137) { this.ended.push(v); if (v >>> 24) throw Error('started a trial'); if (this.ended.length === 3) { this.ended = []; this.trying = false; this.live = null; } return; }
      if (cmd === 0x110E) { if (!this.flash[v]) throw Error('no such EQ'); this.picks.push(v); this.trying = false; if (this.o.commit) { this.move(v); return; } clearTimeout(this.sv); this.live = null; if (!opt.stuck) this.cur = v; return; } if (cmd === 0x7132 && v === 1) { if (this.o.deaf) return; if (!this.on1) { clearTimeout(this.sv); this.store(); this.back(); }
        this.on1 = true; return; }
      if (cmd >> 12 !== 9) throw Error('forbidden command ' + cmd.toString(16)); const F = this.live ||= JSON.parse(JSON.stringify(this.flash[this.cur])), ch = (cmd & 255) > 5 ? 1 : 0, band = (cmd >> 8 & 15) - 1, p = (cmd & 255) - 1; if (this.lost && cmd === 0x9103) { this.lost--; return; } clearTimeout(this.sv); this.sv = setTimeout(() => this.store(), this.o.saves ?? 20); if (!this.o.quiet) { this.say(1, 1, cmd, v); if (!(cmd % 7)) this.say(15, 3, 0x7131, 0xD5D6E7DB); }
      if (cmd >= 0x9C01 && cmd <= 0x9C04) { const c = p >> 1; if (p & 1) { if (v > 1) throw Error('bad switch'); F.on[c] = v; } else { if (v > 0x2000000 || v < 0x809BB6) throw Error('preamp out of range ' + v); F.pre[c] = v; } this.loud = Math.max(this.loud || 0, F.pre[c]); return; }
      if (cmd >= 0x9101 && cmd <= 0x9B0A && p < 10) { const k = p % 5, s = v | 0; if (k === 0 ? v < 1 || v > 5 : k === 1 ? v < 20 || v > 20000 : k === 2 ? s < -120 || s > 120 : k === 3 ? v < 1000 || v > 150000 : v > 1) throw Error('out of range ' + cmd.toString(16) + ' ' + v); F.b[ch][band][[1, 3, 2, 4, 0][k]] = k === 2 ? s : v; return; }
      throw Error('forbidden command ' + cmd.toString(16));
    }
  }
  const devs = { micro: new WP(0xC20F, 'Protocol Micro', 8), max: new WP(0x43CC, 'Protocol Max', 10), btr17: new FiiO(0x2972, 0x0088, 'FIIO BTR17', 10, 240, true), btr25: new FiiO(0x2972, 0x0095, 'FIIO BTR25', 10, 169, true, true), other: new FiiO(0x2972, 0x0001, 'FIIO KA17', 3, 240), dx9: new DX9('Topping DX9 Discrete'), dx5: new DX9('DX5 II') };
  const allowed = new Set(), ev = new EventTarget(), hid = { addEventListener: (t, f) => ev.addEventListener(t, f), getDevices: async () => [...allowed].filter(k => !devs[k].out && !devs[k].dead).map(k => devs[k]), requestDevice: async ({ filters }) => { const f = filters.find(f => !opt.plugged || (devs[opt.plugged].vendorId === f.vendorId && (!f.productId || f.productId === devs[opt.plugged].productId))); if (opt.cancel) return []; const k = opt.wrong || opt.plugged || Object.keys(devs).find(k => devs[k].vendorId === f.vendorId && (!f.productId || devs[k].productId === f.productId)); allowed.add(k); const twin = { vendorId: devs[k].vendorId, productId: devs[k].productId, productName: devs[k].productName, collections: [{ usagePage: 12, outputReports: [], children: [] }] }; return [twin, devs[k]]; } };
  const plug = k => { devs[k].out = false; ev.dispatchEvent(new Event('connect')); }, unplug = (k, forget) => { devs[k].replug(); devs[k].out = true; if (forget) allowed.delete(k); ev.dispatchEvent(new Event('disconnect')); };
  for (const k of opt.known || []) allowed.add(k);
  return { hid, plug, unplug, devs, log, allowed, opt };
}
if (typeof module !== 'undefined') module.exports = mockHID;
