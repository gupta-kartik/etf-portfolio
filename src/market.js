'use strict';

// Yahoo rate-limits some full browser user agents; a short UA is accepted.
const UA = 'Mozilla/5.0';
const QUOTE_TTL = 60 * 1000;
const NEWS_TTL = 15 * 60 * 1000;
const cache = new Map();

async function cached(key, ttl, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}

async function fetchText(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  return res.text();
}

async function getQuote(ticker) {
  return cached(`q:${ticker}`, QUOTE_TTL, async () => {
    const qs = `/v8/finance/chart/${encodeURIComponent(ticker)}.AX?range=1d&interval=1d`;
    let text;
    try {
      text = await fetchText(`https://query1.finance.yahoo.com${qs}`);
    } catch {
      text = await fetchText(`https://query2.finance.yahoo.com${qs}`);
    }
    const data = JSON.parse(text);
    const meta = data && data.chart && data.chart.result && data.chart.result[0] && data.chart.result[0].meta;
    if (!meta || !Number.isFinite(meta.regularMarketPrice)) throw new Error(`No price found for ${ticker}.AX`);
    const previousClose = Number.isFinite(meta.chartPreviousClose) ? meta.chartPreviousClose
      : Number.isFinite(meta.previousClose) ? meta.previousClose : null;
    return {
      price: meta.regularMarketPrice,
      previousClose,
      currency: meta.currency,
      name: meta.longName || meta.shortName || ticker,
      marketTime: meta.regularMarketTime ? new Date(meta.regularMarketTime * 1000).toISOString() : null,
    };
  });
}

async function getQuotes(tickers) {
  const entries = await Promise.all(tickers.map(async (t) => {
    try {
      return [t, await getQuote(t)];
    } catch (e) {
      return [t, { error: e.message }];
    }
  }));
  return Object.fromEntries(entries);
}

function decode(s) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n))
    .replace(/&amp;/g, '&')
    .trim();
}

function tag(xml, name) {
  const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`));
  return m ? decode(m[1]) : null;
}

function parseRss(xml, limit = 10) {
  const items = [];
  const re = /<item>([\s\S]*?)<\/item>/g;
  let m;
  while ((m = re.exec(xml)) && items.length < limit) {
    const it = m[1];
    const link = tag(it, 'link');
    if (!link || !/^https?:\/\//.test(link)) continue;
    items.push({
      title: tag(it, 'title'),
      link,
      source: tag(it, 'source'),
      published: tag(it, 'pubDate') ? new Date(tag(it, 'pubDate')).toISOString() : null,
    });
  }
  return items;
}

async function getNews(ticker, name) {
  return cached(`n:${ticker}`, NEWS_TTL, async () => {
    const q = name && name !== ticker ? `"${ticker}" OR "${name}" ASX ETF` : `"${ticker}" ASX ETF`;
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-AU&gl=AU&ceid=AU:en`;
    const items = parseRss(await fetchText(url), 15);
    return items.sort((a, b) => (b.published || '').localeCompare(a.published || '')).slice(0, 10);
  });
}

module.exports = { getQuote, getQuotes, getNews, parseRss };
