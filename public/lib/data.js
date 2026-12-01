// Where prices and news come from. "server" uses the Node API; "static" reads JSON
// snapshots published with the site (GitHub Pages). Only tickers are ever requested.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DataSource = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function createDataSource(fetchFn, mode) {
    async function getJson(url) {
      const res = await fetchFn(url, { cache: 'no-cache' });
      let body = null;
      try { body = await res.json(); } catch { /* non-JSON error page */ }
      if (!res.ok) throw Object.assign(new Error((body && body.error) || `HTTP ${res.status}`), { status: res.status });
      return body;
    }

    if (mode !== 'static') {
      return {
        quotes: (tickers) => getJson(`api/quotes?tickers=${encodeURIComponent(tickers.join(','))}`),
        news: (ticker) => getJson(`api/news/${encodeURIComponent(ticker)}`),
      };
    }

    return {
      async quotes(tickers) {
        const snap = await getJson('data/quotes.json');
        const quotes = {};
        for (const t of tickers) {
          quotes[t] = snap.quotes[t] || { error: `${t} is not in this site's ETF price list` };
        }
        return { asOf: snap.asOf, quotes };
      },
      async news(ticker) {
        try {
          return await getJson(`data/news/${encodeURIComponent(ticker)}.json`);
        } catch (e) {
          if (e.status === 404) throw new Error(`No news available for ${ticker} on this site`);
          throw e;
        }
      },
    };
  }

  // Freshness of the quotes for the given tickers. A quote is "stale" when it wasn't
  // refreshed in the latest update (the build reused it after a provider failure).
  // "missing" lists tickers with no usable price at all.
  function quoteFreshness(asOf, quotes, tickers, staleAfterMs = 30 * 60 * 1000) {
    const times = {};
    const missing = [];
    for (const t of tickers) {
      const q = quotes[t];
      if (q && !q.error && Number.isFinite(q.price)) times[t] = new Date(q.fetchedAt || asOf).getTime();
      else missing.push(t);
    }
    const values = Object.values(times);
    if (!values.length) return { oldest: null, stale: [], missing };
    const latest = new Date(asOf).getTime() || Math.max(...values);
    const stale = Object.keys(times).filter((t) => latest - times[t] > staleAfterMs)
      .map((t) => ({ ticker: t, fetchedAt: new Date(times[t]).toISOString() }));
    return { oldest: new Date(Math.min(...values)).toISOString(), stale, missing };
  }

  // Header text for the price status, e.g. "Prices fetched 1 Dec 2026, 2:45 pm · No price: V500".
  function freshnessLabel(fresh, fmt) {
    const parts = [];
    if (fresh.oldest) parts.push(`Prices fetched ${fmt(fresh.oldest)}`);
    if (fresh.stale.length) parts.push(`Not refreshed: ${fresh.stale.map((x) => x.ticker).join(', ')}`);
    if (fresh.missing.length) parts.push(`No price: ${fresh.missing.join(', ')}`);
    return parts.join(' · ');
  }

  return { createDataSource, quoteFreshness, freshnessLabel };
});
