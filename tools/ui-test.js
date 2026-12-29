const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), out = process.argv[2];
const srv = http.createServer((q, r) => { const p = path.join(root, q.url === '/' ? 'index.html' : decodeURIComponent(q.url.split('?')[0])); if (!fs.existsSync(p)) { r.writeHead(404); return r.end(); } r.setHeader('content-type', { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' }[path.extname(p)] || 'text/plain'); r.end(fs.readFileSync(p)); }).listen(0, async () => {
  const b = await chromium.launch(), url = `http://localhost:${srv.address().port}/`, errs = []; process.on('unhandledRejection', e => { console.log('FAIL', e.message.split('\n').slice(0, 4).join(' ')); process.exit(1); }); let bad = 0; const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) bad++; };
  const page = await b.newPage({ viewport: { width: 1280, height: 900 } }); page.setDefaultTimeout(4000); page.on('pageerror', e => errs.push(e.message)); page.on('console', m => m.type() === 'error' && !/ERR_|Failed to load/.test(m.text()) && errs.push(m.text()));
  await page.route(/googleapis|gstatic/, r => r.abort()); await page.goto(url); await page.waitForSelector('#rows tr');
  const add = async (q, n) => { await page.click('#hps .add'); await page.fill('#q', q); await page.click(`#hits li:has-text("${n}") button`); };
  await add('empyrean 2 duo', 'Meze Empyrean 2 (Duo earpads)Over-ear, oratory1990'); await add('hd800s', 'Sennheiser HD 800 SOver-ear, oratory1990'); await add('psyche', 'Moondrop Psyche');
  ok(await page.locator('#hps button').count() === 4, 'three added'); ok((await page.inputValue('#tgt')) === 's:Harman in-ear 2019', 'in-ear target follows');
  await page.click('#hps button:has-text("Empyrean")'); ok((await page.locator('#rows tr').count()) === 8, 'micro 8 bands');
  await page.screenshot({ path: out + '/desk.png' });
  await page.click('[data-d=btr17]'); ok((await page.locator('#rows tr').count()) === 10, 'btr17 10 bands'); ok(await page.locator('#variant option').count() >= 5, 'pad and source variants ' + await page.locator('#variant option').count());
  await page.selectOption('#tgt', { label: 'Sennheiser HD 650' }); ok((await page.textContent('#kt')) === 'Sennheiser HD 650', 'sound like HD 650'); await page.click('#star');
  await page.click('#moreT'); await page.click('#tOwn'); await page.fill('#oN', 'My tilt'); await page.fill('#oP', 'nope'); await page.click('#own .main'); ok((await page.textContent('#oE')).length > 10, 'bad paste explained');
  await page.fill('#oP', Array.from({ length: 60 }, (_, i) => { const f = 20 * 2 ** (i / 6); return f.toFixed(1) + ', ' + (90 - i / 6).toFixed(2); }).join('\n')); await page.click('#own .main');
  ok((await page.textContent('#kt')) === 'My tilt', 'own target used'); ok(await page.locator('#tgt optgroup[label=Favourites] option').count() === 2, 'two favourites');
  await page.fill('#b0g', '3'); await page.locator('#b0g').blur(); ok(await page.isVisible('#refit'), 'edit can be undone');
  await page.click('#drop'); await page.click('#toast button'); ok(await page.locator('#hps button').count() === 4, 'remove then undo');
  await page.evaluate(() => { const k = 'dongle-eq-items', a = JSON.parse(localStorage[k]); a.push({ id: 'nocurve', kind: 'hp', name: 'Mystery X1', form: 'o', at: 1 }); localStorage[k] = JSON.stringify(a); });
  await page.reload(); await page.waitForSelector('#hps button:has-text("Mystery")'); ok(await page.locator('#tgt optgroup[label=Favourites] option').count() === 2, 'saved after reload'); await page.click('#hps button:has-text("Mystery")'); ok(await page.isVisible('#giveCurve'), 'an unknown headphone asks for a curve');
  await page.click('#hps button:has-text("800")'); await page.emulateMedia({ colorScheme: 'dark' }); await page.screenshot({ path: out + '/dark.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(100); await page.screenshot({ path: out + '/phone.png', fullPage: true });
  for (const w of [360, 720]) { await page.setViewportSize({ width: w, height: 800 }); ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll at ' + w); }
  ok(!errs.length, 'no script errors ' + errs.join(' | ')); await b.close(); srv.close(); process.exit(bad ? 1 : 0);
});
