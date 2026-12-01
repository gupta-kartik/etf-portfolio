'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { normaliseTicker } = require('./public/lib/transactions');
const market = require('./src/market');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

// Stateless: transactions live in the browser; the server only proxies prices and news.
function createServer(deps = market) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    try {
      if (p === '/api/quotes' && req.method === 'GET') {
        const tickers = [...new Set((url.searchParams.get('tickers') || '').split(',').map(normaliseTicker).filter(Boolean))];
        if (tickers.length > 50) throw new Error('Too many tickers');
        return send(res, 200, { asOf: new Date().toISOString(), quotes: await deps.getQuotes(tickers) });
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
  createServer().listen(PORT, () => {
    console.log(`ETF portfolio running at http://localhost:${PORT}`);
  });
}

module.exports = { createServer };
