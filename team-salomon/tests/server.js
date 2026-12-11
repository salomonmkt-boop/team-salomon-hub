// 로컬 테스트용: Code.gs 를 Google 서비스 모의 객체와 함께 실행하고, 정적 사이트를 서빙합니다.
const fs = require('fs'), path = require('path'), http = require('http'), vm = require('vm'), crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const toSigned = (buf) => Array.from(buf, (b) => (b > 127 ? b - 256 : b));
const toBuf = (arr) => Buffer.from(arr.map((b) => (b < 0 ? b + 256 : b)));

function makeSheet(name) {
  let data = [];
  const sh = {
    name, _data: () => data,
    getDataRange: () => ({ getValues: () => (data.length ? data.map((r) => r.slice()) : [['']]) }),
    getRange(r, c, nr = 1, nc = 1) {
      const rg = {
        setValues(vals) { vals.forEach((row, i) => row.forEach((v, j) => set(r + i, c + j, v))); return rg; },
        setValue(v) { set(r, c, v); return rg; },
        setNumberFormat: () => rg, setFontWeight: () => rg, setBackground: () => rg, setFontColor: () => rg
      };
      return rg;
    },
    getMaxRows: () => 1000, getLastRow: () => data.length, setFrozenRows() {},
    deleteRow(i) { data.splice(i - 1, 1); }
  };
  function set(r, c, v) {
    while (data.length < r) data.push([]);
    const row = data[r - 1]; while (row.length < c) row.push('');
    if (typeof v === 'string' && v[0] === "'") v = v.slice(1); // 시트의 텍스트 접두어 동작 흉내
    row[c - 1] = v;
  }
  return sh;
}

function makeContext() {
  const sheets = {};
  const props = {}, cache = {};
  const ss = {
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => (sheets[n] = makeSheet(n)),
    getSheets: () => Object.values(sheets), deleteSheet() {}, setSpreadsheetTimeZone() {}, toast() {}
  };
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const ctx = {
    console, Date, JSON, Math, Number, String, Array, Object, RegExp, Error, isNaN, parseInt, Promise,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, getUi: () => { throw new Error('no ui'); } },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); },
      setProperties: (o) => Object.entries(o).forEach(([k, v]) => (props[k] = String(v))) }) },
    CacheService: { getScriptCache: () => ({ put: (k, v) => (cache[k] = v), get: (k) => cache[k] ?? null, remove: (k) => delete cache[k] }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ setMimeType() { return this; }, getContent: () => s }) },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      formatDate(d, tz, fmt) {
        const k = new Date(d.getTime() + 9 * 3600e3);
        const m = { yyyy: k.getUTCFullYear(), yy: pad(k.getUTCFullYear() % 100), MM: pad(k.getUTCMonth() + 1), dd: pad(k.getUTCDate()),
                    HH: pad(k.getUTCHours()), mm: pad(k.getUTCMinutes()), ss: pad(k.getUTCSeconds()) };
        return fmt.replace(/yyyy|yy|MM|dd|HH|mm|ss/g, (t) => m[t]);
      },
      newBlob: (s) => ({ getBytes: () => toSigned(Buffer.from(s, 'utf8')) }),
      computeHmacSha256Signature: (v, k) => toSigned(crypto.createHmac('sha256', toBuf(k)).update(toBuf(v)).digest())
    }
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps-script/Code.gs'), 'utf8'), ctx, { filename: 'Code.gs' });
  return { ctx, sheets, props, cache };
}

const env = makeContext();
env.ctx.setupSheets();
env.ctx.setAdminPassword_('salomon2027');
env.ctx.insertSampleData();

function call(body) { return env.ctx.doPost({ postData: { contents: body } }).getContent(); }
module.exports = { call, env };

if (require.main === module) {
  const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
  http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/api') {
      let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(call(b)); });
      return;
    }
    let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
    if (p === '/assets/js/config.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end("window.APP_CONFIG={API_URL:'/api',RACES_URL:'data/races.json'};"); }
    const f = path.join(ROOT, 'site', p);
    if (!f.startsWith(path.join(ROOT, 'site')) || !fs.existsSync(f)) { res.writeHead(404); return res.end('nf'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  }).listen(8765, () => console.log('http://localhost:8765'));
}
