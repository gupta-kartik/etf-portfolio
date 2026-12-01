'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { openDb, parseCsv, validate, normaliseTicker } = require('./src/db');
const { computePortfolio } = require('./src/calc');
const market = require('./src/market');

const PORT = Number(process.env.PORT) || 3000;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'portfolio.db');
const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };

function sydneyToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date());
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 1e6) { reject(new Error('Body too large')); req.destroy(); }
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

// Rejects new rows that would sell more units than are held at that date.
function assertConsistent(db, newRows) {
  const all = [...db.list(), ...newRows.map((t, i) => ({ id: Number.MAX_SAFE_INTEGER - newRows.length + i, ...t }))];
  const { errors } = computePortfolio(all, {}, sydneyToday());
  if (errors.length) throw new Error(errors.join('; '));
}

function createServer(db, deps = market) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    try {
      if (p === '/api/transactions' && req.method === 'GET') return send(res, 200, db.list());
      if (p === '/api/transactions' && req.method === 'POST') {
        const tx = validate(await readBody(req));
        assertConsistent(db, [tx]);
        return send(res, 201, db.add(tx));
      }
      if (p === '/api/import' && req.method === 'POST') {
        const { csv } = await readBody(req);
        const rows = parseCsv(csv || '');
        if (!rows.length) throw new Error('No transactions found in CSV');
        assertConsistent(db, rows);
        return send(res, 201, { imported: db.addMany(rows) });
      }
      const del = p.match(/^\/api\/transactions\/(\d+)$/);
      if (del && req.method === 'DELETE') {
        const id = Number(del[1]);
        const rest = db.list().filter((t) => t.id !== id);
        const { errors } = computePortfolio(rest, {}, sydneyToday());
        if (errors.length) throw new Error(`Can't delete: a later sell depends on it (${errors.join('; ')})`);
        return db.remove(id) ? send(res, 200, { ok: true }) : send(res, 404, { error: 'Not found' });
      }
      if (p === '/api/portfolio' && req.method === 'GET') {
        const txs = db.list();
        const tickers = [...new Set(txs.map((t) => t.ticker))];
        const quotes = await deps.getQuotes(tickers);
        const today = sydneyToday();
        return send(res, 200, { asOf: new Date().toISOString(), today, ...computePortfolio(txs, quotes, today) });
      }
      const news = p.match(/^\/api\/news\/([A-Za-z0-9.:]+)$/);
      if (news && req.method === 'GET') {
        const ticker = normaliseTicker(news[1]);
        let name = null;
        try { name = (await deps.getQuote(ticker)).name; } catch { /* news still works without the fund name */ }
        return send(res, 200, { ticker, name, items: await deps.getNews(ticker, name) });
      }
      if (p.startsWith('/api/')) return send(res, 404, { error: 'Not found' });

      if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
      const file = path.join(PUBLIC, p === '/' ? 'index.html' : path.normalize(p));
      if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
        res.writeHead(404); return res.end('Not found');
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      send(res, 400, { error: e.message });
    }
  });
}

if (require.main === module) {
  const db = openDb(DB_PATH);
  createServer(db).listen(PORT, () => {
    console.log(`ETF portfolio running at http://localhost:${PORT} (db: ${DB_PATH})`);
  });
}

module.exports = { createServer };
