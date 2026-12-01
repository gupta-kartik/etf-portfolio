'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { xirr, computeHolding, computePortfolio } = require('../public/lib/calc');
const { parseCsv, toCsv, createStore, STORAGE_KEY } = require('../public/lib/transactions');
const { createServer } = require('../server');
const { parseRss } = require('../src/market');
const { createDataSource, quoteFreshness, freshnessLabel } = require('../public/lib/data');
const { latestReportUrl, parseEtpList } = require('../scripts/asx-etps');
const { buildSnapshot } = require('../scripts/build-pages');

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('xirr: doubling over two years is ~41.42% p.a.', () => {
  close(xirr([{ date: '2020-01-01', amount: -1000 }, { date: '2022-01-01', amount: 2000 }]), Math.SQRT2 - 1, 1e-3);
});

test('xirr: returns null without both inflows and outflows', () => {
  assert.equal(xirr([{ date: '2020-01-01', amount: -1000 }]), null);
  assert.equal(xirr([{ date: '2020-01-01', amount: -1 }, { date: '2021-01-01', amount: -1 }]), null);
});

test('computeHolding: average cost, realised and unrealised gains', () => {
  const txs = [
    { id: 1, ticker: 'VAS', date: '2023-01-01', type: 'BUY', units: 100, total: 9010 },
    { id: 2, ticker: 'VAS', date: '2023-06-01', type: 'BUY', units: 100, total: 10010 },
    { id: 3, ticker: 'VAS', date: '2024-01-01', type: 'SELL', units: 50, total: 5490 },
  ];
  const h = computeHolding(txs, { price: 120, previousClose: 118 }, '2024-06-01');
  // Cost base 19020 for 200 units => 95.10 avg.
  close(h.averageCost, 95.1);
  close(h.units, 150);
  close(h.realised, 50 * 110 - 10 - 50 * 95.1);
  close(h.unrealised, 150 * 120 - 150 * 95.1);
  close(h.totalGain, h.realised + h.unrealised);
  close(h.returnPct, h.totalGain / 19020);
  close(h.dayGain, 150 * 2);
  assert.ok(h.annualReturn > 0.1 && h.annualReturn < 0.5);
});

test('computeHolding: units bought today use buy price for day gain', () => {
  const txs = [
    { id: 1, ticker: 'VGS', date: '2024-01-01', type: 'BUY', units: 10, total: 1000 },
    { id: 2, ticker: 'VGS', date: '2024-06-01', type: 'BUY', units: 10, total: 1030 },
  ];
  const h = computeHolding(txs, { price: 105, previousClose: 100 }, '2024-06-01');
  close(h.dayGain, 10 * 5 + 10 * 2);
});

test('computeHolding: rejects selling more than held', () => {
  assert.throws(() => computeHolding([
    { id: 1, ticker: 'A200', date: '2024-01-01', type: 'SELL', units: 1, total: 100 },
  ], null, '2024-06-01'), /exceeds/);
});

test('computePortfolio: aggregates holdings and handles missing quotes', () => {
  const txs = [
    { id: 1, ticker: 'VAS', date: '2023-01-01', type: 'BUY', units: 10, total: 1000 },
    { id: 2, ticker: 'NDQ', date: '2023-01-01', type: 'BUY', units: 10, total: 500 },
  ];
  const p = computePortfolio(txs, { VAS: { price: 110, previousClose: 109 }, NDQ: { price: 60, previousClose: 61 } }, '2024-01-01');
  close(p.summary.marketValue, 1700);
  close(p.summary.totalGain, 200);
  close(p.summary.dayGain, 10 - 10);
  close(p.summary.returnPct, 200 / 1500);
  close(p.summary.annualReturn, 200 / 1500, 1e-3);

  const missing = computePortfolio(txs, { VAS: { price: 110, previousClose: 109 }, NDQ: { error: 'x' } }, '2024-01-01');
  assert.equal(missing.summary.totalGain, null);
});

test('parseCsv: total amount format, header optional, validates rows', () => {
  const rows = parseCsv('date,ticker,type,units,total\n2024-01-02,vas.ax,buy,10,964.50\n2024-02-02,VGS,SELL,5,550');
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { date: '2024-01-02', ticker: 'VAS', type: 'BUY', units: 10, total: 964.5 });
  assert.throws(() => parseCsv('2024-13-40,VAS,BUY,1,1'), /Line 1/);
  assert.throws(() => parseCsv('2024-01-02,VAS,BUY,10,95.5,9.5'), /date,ticker,type,units,total/);
});

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), raw: m };
}

test('store: persists to storage, rejects oversells and unsafe deletes', () => {
  const storage = memoryStorage();
  const store = createStore(storage);
  const buy1 = store.add({ date: '2024-01-02', ticker: 'VAS', type: 'BUY', units: 10, total: 1000 });
  assert.throws(() => store.add({ date: '2024-02-02', ticker: 'VAS', type: 'SELL', units: 50, total: 5000 }), /exceeds/);
  store.addMany(parseCsv('2024-03-01,VAS,BUY,10,1100'));
  const sell = store.add({ date: '2024-04-01', ticker: 'VAS', type: 'SELL', units: 15, total: 1800 });

  // A fresh store on the same storage sees the saved data (simulates reopening the app).
  const reopened = createStore(storage);
  assert.equal(reopened.list().length, 3);
  assert.equal(JSON.parse(storage.raw.get(STORAGE_KEY)).length, 3);

  assert.throws(() => reopened.remove(buy1.id), /later sell/);
  reopened.remove(sell.id);
  reopened.remove(buy1.id);
  assert.deepEqual(reopened.list().map((t) => t.date), ['2024-03-01']);
  assert.throws(() => reopened.remove(999), /not found/);
});

test('parseRss: extracts items', () => {
  const xml = '<rss><channel><item><title>VAS &amp; friends</title><link>https://ex.com/a</link><pubDate>Mon, 30 Nov 2026 01:00:00 GMT</pubDate><source url="x">AFR</source></item></channel></rss>';
  assert.deepEqual(parseRss(xml), [{ title: 'VAS & friends', link: 'https://ex.com/a', source: 'AFR', published: '2026-11-30T01:00:00.000Z' }]);
});

test('API: stateless quotes and news endpoints', async (t) => {
  const fake = {
    getQuotes: async (tickers) => Object.fromEntries(tickers.map((x) => [x, { price: 120, previousClose: 119 }])),
    getQuote: async () => ({ name: 'Fake ETF' }),
    getNews: async () => [{ title: 'Hello', link: 'https://ex.com' }],
  };
  const server = createServer(fake).listen(0);
  t.after(() => server.close());
  const base = `http://localhost:${server.address().port}`;

  const q = await (await fetch(`${base}/api/quotes?tickers=vas.ax,VGS,VAS`)).json();
  assert.deepEqual(Object.keys(q.quotes), ['VAS', 'VGS']);
  const n = await (await fetch(`${base}/api/news/VAS`)).json();
  assert.equal(n.items[0].title, 'Hello');
  assert.equal((await fetch(`${base}/api/transactions`)).status, 404);
  assert.equal((await fetch(`${base}/lib/transactions.js`)).status, 200);
});

test('static data source: reads relative snapshots and reports unsupported tickers', async () => {
  const files = {
    'data/quotes.json': { asOf: 'T', quotes: { VAS: { price: 100, previousClose: 99 } } },
    'data/news/VAS.json': { ticker: 'VAS', items: [{ title: 'Hi' }] },
  };
  const urls = [];
  const fakeFetch = async (url) => {
    urls.push(url);
    return files[url] ? { ok: true, json: async () => files[url] } : { ok: false, status: 404, json: async () => { throw new Error('html'); } };
  };
  const ds = createDataSource(fakeFetch, 'static');
  const q = await ds.quotes(['VAS', 'ZZZ']);
  assert.equal(q.quotes.VAS.price, 100);
  assert.match(q.quotes.ZZZ.error, /not in this site/);
  assert.equal((await ds.news('VAS')).items[0].title, 'Hi');
  await assert.rejects(ds.news('ZZZ'), /No news available for ZZZ/);
  assert.ok(urls.every((u) => !u.startsWith('/')));
});

test('buildSnapshot: reuses recent previous data when a provider fails', async () => {
  const now = new Date('2026-12-01T03:00:00Z');
  const deps = {
    getQuote: async (t) => { if (t !== 'VAS') throw new Error('429'); return { name: `${t} ETF`, price: 1 }; },
    getNews: async (t) => { if (t === 'VAS') throw new Error('down'); return [{ title: t }]; },
  };
  const previous = {
    quotes: { quotes: { VGS: { price: 2, fetchedAt: '2026-12-01T02:00:00Z' }, OLD: { price: 3, fetchedAt: '2026-11-01T00:00:00Z' } } },
    news: async (t) => (t === 'VAS' ? { ticker: 'VAS', items: [], fetchedAt: '2026-11-30T00:00:00Z' } : null),
  };
  const s = await buildSnapshot(['VAS', 'VGS', 'OLD'], deps, previous, now);
  assert.equal(s.quotes.quotes.VAS.price, 1);
  assert.equal(s.quotes.quotes.VGS.price, 2);
  assert.equal(s.quotes.quotes.OLD, undefined);
  assert.deepEqual(s.news.VGS.items, [{ title: 'VGS' }]);
  assert.equal(s.news.VAS.fetchedAt, '2026-11-30T00:00:00Z');
  assert.deepEqual(s.failed, ['OLD: 429']);
});

test('toCsv: export round-trips through parseCsv, oldest first', () => {
  const store = createStore(memoryStorage());
  store.addMany(parseCsv('2024-01-02,VAS,BUY,10,964.5\n2024-03-01,VAS,SELL,4,450\n2023-05-05,VGS,BUY,2.5,250'));
  const csv = toCsv(store.list());
  assert.equal(csv.split('\n')[1], '2023-05-05,VGS,BUY,2.5,250');
  assert.deepEqual(parseCsv(csv), parseCsv('2023-05-05,VGS,BUY,2.5,250\n2024-01-02,VAS,BUY,10,964.5\n2024-03-01,VAS,SELL,4,450'));
});

test('quoteFreshness reports the oldest fetch and quotes reused from an earlier update', () => {
  const asOf = '2026-11-27T03:00:00.000Z';
  const quotes = {
    VAS: { price: 1, fetchedAt: asOf },
    VGS: { price: 1, fetchedAt: '2026-11-26T22:00:00.000Z' },
    V500: { error: 'missing' },
  };
  const f = quoteFreshness(asOf, quotes, ['VAS', 'VGS', 'V500']);
  assert.equal(f.oldest, '2026-11-26T22:00:00.000Z');
  assert.deepEqual(f.missing, ['V500']);
  assert.deepEqual(f.stale, [{ ticker: 'VGS', fetchedAt: '2026-11-26T22:00:00.000Z' }]);
  assert.deepEqual(quoteFreshness(asOf, quotes, ['VAS']).stale, []);
  assert.deepEqual(quoteFreshness(asOf, quotes, ['V500']), { oldest: null, stale: [], missing: ['V500'] });
  assert.deepEqual(quoteFreshness(asOf, quotes, ['ZZZ']).missing, ['ZZZ']);
  // Server mode quotes have no fetchedAt; they are as fresh as the response.
  assert.deepEqual(quoteFreshness(asOf, { VAS: { price: 1 } }, ['VAS']), { oldest: asOf, stale: [], missing: [] });
});

test('freshnessLabel shows fetch time, stale and missing prices in the header', () => {
  const fmt = (iso) => iso.slice(0, 16);
  const asOf = '2026-11-27T03:00:00.000Z';
  const quotes = { VAS: { price: 1, fetchedAt: asOf }, VGS: { price: 1, fetchedAt: '2026-11-26T22:00:00.000Z' }, V500: { error: 'x' } };
  assert.equal(freshnessLabel(quoteFreshness(asOf, quotes, ['VAS', 'VGS', 'V500']), fmt),
    'Prices fetched 2026-11-26T22:00 · Not refreshed: VGS · No price: V500');
  assert.equal(freshnessLabel(quoteFreshness(asOf, quotes, ['V500']), fmt), 'No price: V500');
  assert.equal(freshnessLabel(quoteFreshness(asOf, quotes, ['VAS']), fmt), 'Prices fetched 2026-11-27T03:00');
});

test('latestReportUrl picks the newest monthly ASX investment products report', () => {
  const base = '/content/dam/asx/issuers/asx-investment-products-reports';
  const html = `<a href="${base}/2025/excel/asx-investment-products-dec-2025-abs.xlsx">
    <a href="${base}/2026/excel/asx-investment-products-july-2026-abs.xlsx">
    <a href="${base}/2026/excel/asx-investment-products-oct-2026-abs.xlsx">
    <a href="${base}/2026/excel/asx-investment-products-feb-2026-abs.xlsx">`;
  assert.equal(latestReportUrl(html), `https://www.asx.com.au${base}/2026/excel/asx-investment-products-oct-2026-abs.xlsx`);
  assert.throws(() => latestReportUrl('<html></html>'), /No investment products report/);
});

test('parseEtpList reads codes from the Spotlight ETP List sheet and skips category rows', () => {
  const strings = ['Equity - Australia', 'VAS', 'ETF', 'Vanguard', 'Vanguard Australian Shares Index ETF', 'GMVW', 'Complex', 'VanEck', 'Geared &amp; Co'];
  const row = (n, cells) => `<row r="${n}">${cells}</row>`;
  const s = (col, n, i) => `<c r="${col}${n}" t="s"><v>${i}</v></c>`;
  const rows = [row(11, s('B', 11, 0))];
  for (let i = 0; i < 100; i++) rows.push(row(20 + i, `<c r="B${20 + i}"><v>${100 + i}</v></c><c r="C${20 + i}"><v>x</v></c>`));
  rows.push(row(12, s('B', 12, 1) + s('C', 12, 2) + s('D', 12, 3) + s('E', 12, 4)));
  rows.push(row(13, s('B', 13, 5) + s('C', 13, 6) + s('D', 13, 7) + s('E', 13, 8)));
  const files = {
    'xl/workbook.xml': '<sheets><sheet name="Summary" sheetId="1" r:id="rId1"/><sheet name="Spotlight ETP List" sheetId="3" r:id="rId3"/></sheets>',
    'xl/_rels/workbook.xml.rels': '<Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId3" Target="worksheets/sheet3.xml"/>',
    'xl/sharedStrings.xml': strings.map((t) => `<si><t>${t}</t></si>`).join(''),
    'xl/worksheets/sheet3.xml': `<sheetData>${rows.join('')}</sheetData>`,
  };
  const etps = parseEtpList(files);
  assert.deepEqual(etps.VAS, { name: 'Vanguard Australian Shares Index ETF', issuer: 'Vanguard', type: 'ETF' });
  assert.deepEqual(etps.GMVW, { name: 'Geared & Co', issuer: 'VanEck', type: 'Complex' });
  assert.equal(etps['Equity - Australia'], undefined);
  assert.equal(Object.keys(etps).length, 102);
});
