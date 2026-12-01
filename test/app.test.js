'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { xirr, computeHolding, computePortfolio } = require('../src/calc');
const { openDb, parseCsv } = require('../src/db');
const { createServer } = require('../server');
const { parseRss } = require('../src/market');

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
    { id: 1, ticker: 'VAS', date: '2023-01-01', type: 'BUY', units: 100, price: 90, fees: 10 },
    { id: 2, ticker: 'VAS', date: '2023-06-01', type: 'BUY', units: 100, price: 100, fees: 10 },
    { id: 3, ticker: 'VAS', date: '2024-01-01', type: 'SELL', units: 50, price: 110, fees: 10 },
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
    { id: 1, ticker: 'VGS', date: '2024-01-01', type: 'BUY', units: 10, price: 100, fees: 0 },
    { id: 2, ticker: 'VGS', date: '2024-06-01', type: 'BUY', units: 10, price: 103, fees: 0 },
  ];
  const h = computeHolding(txs, { price: 105, previousClose: 100 }, '2024-06-01');
  close(h.dayGain, 10 * 5 + 10 * 2);
});

test('computeHolding: rejects selling more than held', () => {
  assert.throws(() => computeHolding([
    { id: 1, ticker: 'A200', date: '2024-01-01', type: 'SELL', units: 1, price: 100, fees: 0 },
  ], null, '2024-06-01'), /exceeds/);
});

test('computePortfolio: aggregates holdings and handles missing quotes', () => {
  const txs = [
    { id: 1, ticker: 'VAS', date: '2023-01-01', type: 'BUY', units: 10, price: 100, fees: 0 },
    { id: 2, ticker: 'NDQ', date: '2023-01-01', type: 'BUY', units: 10, price: 50, fees: 0 },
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

test('parseCsv: header optional, validates rows', () => {
  const rows = parseCsv('date,ticker,type,units,price,fees\n2024-01-02,vas.ax,buy,10,95.5,9.5\n2024-02-02,VGS,BUY,5,110');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].ticker, 'VAS');
  assert.equal(rows[1].fees, 0);
  assert.throws(() => parseCsv('2024-13-40,VAS,BUY,1,1'), /Line 1/);
});

test('parseRss: extracts items', () => {
  const xml = '<rss><channel><item><title>VAS &amp; friends</title><link>https://ex.com/a</link><pubDate>Mon, 30 Nov 2026 01:00:00 GMT</pubDate><source url="x">AFR</source></item></channel></rss>';
  assert.deepEqual(parseRss(xml), [{ title: 'VAS & friends', link: 'https://ex.com/a', source: 'AFR', published: '2026-11-30T01:00:00.000Z' }]);
});

test('API: transactions persist and portfolio is computed', async (t) => {
  const db = openDb(':memory:');
  const fake = {
    getQuotes: async (tickers) => Object.fromEntries(tickers.map((x) => [x, { price: 120, previousClose: 119, name: 'Fake ETF' }])),
    getQuote: async () => ({ name: 'Fake ETF' }),
    getNews: async () => [{ title: 'Hello', link: 'https://ex.com' }],
  };
  const server = createServer(db, fake).listen(0);
  t.after(() => server.close());
  const base = `http://localhost:${server.address().port}`;
  const post = (p, body) => fetch(base + p, { method: 'POST', body: JSON.stringify(body) });

  let r = await post('/api/transactions', { date: '2024-01-02', ticker: 'VAS', type: 'BUY', units: 10, price: 100, fees: 0 });
  assert.equal(r.status, 201);
  r = await post('/api/transactions', { date: '2024-02-02', ticker: 'VAS', type: 'SELL', units: 50, price: 100 });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /exceeds/);
  r = await post('/api/import', { csv: '2024-03-01,VAS,BUY,10,110,0' });
  assert.equal((await r.json()).imported, 1);

  const p = await (await fetch(`${base}/api/portfolio`)).json();
  close(p.summary.marketValue, 2400);
  close(p.summary.totalGain, 300);
  close(p.summary.dayGain, 20);

  const txs = await (await fetch(`${base}/api/transactions`)).json();
  assert.equal(txs.length, 2);
  await post('/api/transactions', { date: '2024-04-01', ticker: 'VAS', type: 'SELL', units: 15, price: 120 });
  const buy = txs.find((x) => x.date === '2024-03-01');
  r = await fetch(`${base}/api/transactions/${buy.id}`, { method: 'DELETE' });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /later sell/);
  const sell = (await (await fetch(`${base}/api/transactions`)).json()).find((x) => x.type === 'SELL');
  r = await fetch(`${base}/api/transactions/${sell.id}`, { method: 'DELETE' });
  assert.equal(r.status, 200);
  r = await fetch(`${base}/api/transactions/${txs[0].id}`, { method: 'DELETE' });
  assert.equal(r.status, 200);
  assert.equal((await (await fetch(`${base}/api/transactions`)).json()).length, 1);

  const n = await (await fetch(`${base}/api/news/VAS`)).json();
  assert.equal(n.items[0].title, 'Hello');
});
