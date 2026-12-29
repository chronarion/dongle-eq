// Puts the page, its code, measurements and photos into one file, dongle-eq.html, and copies it to docs/ for GitHub Pages: node tools/build_standalone.js
const fs = require('fs'), path = require('path'), R = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const pics = Object.fromEntries(fs.readdirSync(path.join(__dirname, '../pics')).filter(f => f.endsWith('.webp')).map(f => [f.slice(0, -5), 'data:image/webp;base64,' + fs.readFileSync(path.join(__dirname, '../pics', f)).toString('base64')])), js = s => s.replace(/<\/script/gi, '<\\/script'), data = `window.DATA={lib:${R('lib.json').trim()},targets:${R('targets.json').trim()},mine:${JSON.stringify(JSON.parse(R('tools/my-headphones.json')))},pics:${JSON.stringify(pics)}};`.replace(/</g, '\\u003c');
const tag = '<script src="eq.js"></script>', page = R('index.html'); if (page.split(tag).length !== 2) throw Error('eq.js tag not found once');
fs.writeFileSync(path.join(__dirname, '..', 'dongle-eq.html'), page.replace(tag, () => `<script>\n${js(R('eq.js'))}\n${js(R('hid.js'))}\n${data}\n</script>`));
fs.mkdirSync(path.join(__dirname, '../docs'), { recursive: true }); fs.copyFileSync(path.join(__dirname, '../dongle-eq.html'), path.join(__dirname, '../docs/index.html'));
console.log('dongle-eq.html', (fs.statSync(path.join(__dirname, '..', 'dongle-eq.html')).size / 1e6).toFixed(2) + ' MB');
