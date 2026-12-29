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
  const devs = { micro: new WP(0xC20F, 'Protocol Micro', 8), max: new WP(0x43CC, 'Protocol Max', 10), btr17: new FiiO(0x2972, 0x0088, 'FIIO BTR17', 10, 240, true), btr25: new FiiO(0x2972, 0x0095, 'FIIO BTR25', 10, 169, true, true), other: new FiiO(0x2972, 0x0001, 'FIIO KA17', 3, 240) };
  const allowed = new Set(), ev = new EventTarget(), hid = { addEventListener: (t, f) => ev.addEventListener(t, f), getDevices: async () => [...allowed].filter(k => !devs[k].out && !devs[k].dead).map(k => devs[k]), requestDevice: async ({ filters }) => { const f = filters.find(f => !opt.plugged || (devs[opt.plugged].vendorId === f.vendorId && (!f.productId || f.productId === devs[opt.plugged].productId))); if (opt.cancel) return []; const k = opt.wrong || opt.plugged || Object.keys(devs).find(k => devs[k].vendorId === f.vendorId && (!f.productId || devs[k].productId === f.productId)); allowed.add(k); const twin = { vendorId: devs[k].vendorId, productId: devs[k].productId, productName: devs[k].productName, collections: [{ usagePage: 12, outputReports: [], children: [] }] }; return [twin, devs[k]]; } };
  const plug = k => { devs[k].out = false; ev.dispatchEvent(new Event('connect')); }, unplug = (k, forget) => { devs[k].replug(); devs[k].out = true; if (forget) allowed.delete(k); ev.dispatchEvent(new Event('disconnect')); };
  for (const k of opt.known || []) allowed.add(k);
  return { hid, plug, unplug, devs, log, allowed, opt };
}
if (typeof module !== 'undefined') module.exports = mockHID;
