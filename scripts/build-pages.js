'use strict';

// Builds the static GitHub Pages site into dist/: the browser app plus JSON snapshots
// of quotes and news for every ASX exchange-traded product. Transactions are never involved.
const fs = require('node:fs');
const path = require('node:path');
const market = require('../src/market');
const asx = require('./asx-etps');

const ROOT = path.join(__dirname, '..');
const QUOTE_MAX_AGE = 24 * 60 * 60 * 1000;
const NEWS_MAX_AGE = 3 * 60 * 60 * 1000;

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}

// previous: { quotes: {asOf, quotes}, news(ticker) -> {fetchedAt, ...} | null } from the live site.
async function buildSnapshot(tickers, deps, previous, now = new Date()) {
  const prevQuotes = (previous.quotes && previous.quotes.quotes) || {};
  const quotes = {};
  const failed = [];
  await mapLimit(tickers, 5, async (t) => {
    try {
      quotes[t] = { ...(await deps.getQuote(t)), fetchedAt: now.toISOString() };
    } catch (e) {
      const old = prevQuotes[t];
      if (old && now - new Date(old.fetchedAt) < QUOTE_MAX_AGE) quotes[t] = old;
      else failed.push(`${t}: ${e.message}`);
    }
  });

  const news = {};
  await mapLimit(Object.keys(quotes), 3, async (t) => {
    const old = await previous.news(t);
    if (old && now - new Date(old.fetchedAt) < NEWS_MAX_AGE) { news[t] = old; return; }
    try {
      news[t] = { ticker: t, name: quotes[t].name, items: await deps.getNews(t, quotes[t].name), fetchedAt: now.toISOString() };
    } catch (e) {
      if (old) news[t] = old;
      else failed.push(`${t} news: ${e.message}`);
    }
  });

  return { quotes: { asOf: now.toISOString(), quotes }, news, failed };
}

function previousFrom(baseUrl) {
  if (!baseUrl) return { quotes: null, news: async () => null };
  const get = async (p) => {
    try {
      const res = await fetch(new URL(p, baseUrl), { signal: AbortSignal.timeout(10000) });
      return res.ok ? await res.json() : null;
    } catch { return null; }
  };
  return { load: () => get('data/quotes.json'), news: (t) => get(`data/news/${t}.json`) };
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name); const d = path.join(dest, e.name);
    if (e.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
  }
}

async function main() {
  const out = path.join(ROOT, 'dist');
  const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'etfs.json'), 'utf8'));
  let listed = [];
  try {
    const r = await asx.fetchEtps();
    listed = Object.keys(r.etps);
    console.log(`ASX list: ${listed.length} products from ${r.url}`);
  } catch (e) {
    console.log(`ASX list unavailable (${e.message}); using etfs.json only`);
  }
  const tickers = [...new Set([...seed, ...listed])].sort();
  const prev = previousFrom(process.env.PREVIOUS_SITE_URL);
  if (prev.load) prev.quotes = await prev.load();

  const snap = await buildSnapshot(tickers, market, prev);
  const ok = Object.keys(snap.quotes.quotes).length;
  console.log(`Quotes: ${ok}/${tickers.length}. News: ${Object.keys(snap.news).length}.`);
  if (snap.failed.length) console.log(`Failed:\n  ${snap.failed.join('\n  ')}`);
  if (ok < tickers.length / 2) throw new Error('Too few quotes; refusing to publish a broken site');

  fs.rmSync(out, { recursive: true, force: true });
  copyDir(path.join(ROOT, 'public'), out);
  const index = path.join(out, 'index.html');
  fs.writeFileSync(index, fs.readFileSync(index, 'utf8').replace('<html lang="en">', '<html lang="en" data-source="static">'));
  fs.mkdirSync(path.join(out, 'data', 'news'), { recursive: true });
  fs.writeFileSync(path.join(out, 'data', 'quotes.json'), JSON.stringify(snap.quotes));
  for (const [t, n] of Object.entries(snap.news)) {
    fs.writeFileSync(path.join(out, 'data', 'news', `${t}.json`), JSON.stringify(n));
  }
  fs.writeFileSync(path.join(out, '.nojekyll'), '');
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });

module.exports = { buildSnapshot };
