(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Calc = factory();
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const DAY_MS = 86400000;

function toDate(d) {
  return d instanceof Date ? d : new Date(`${d}T00:00:00Z`);
}

// Money-weighted annual return. flows: [{ date, amount }], negative = money in.
function xirr(flows) {
  if (flows.length < 2) return null;
  const sorted = [...flows].sort((a, b) => toDate(a.date) - toDate(b.date));
  const t0 = toDate(sorted[0].date).getTime();
  const pts = sorted.map((f) => ({ t: (toDate(f.date).getTime() - t0) / (365 * DAY_MS), a: f.amount }));
  if (pts[pts.length - 1].t <= 0) return null;
  if (!pts.some((p) => p.a > 0) || !pts.some((p) => p.a < 0)) return null;

  const npv = (r) => pts.reduce((s, p) => s + p.a / Math.pow(1 + r, p.t), 0);
  const dnpv = (r) => pts.reduce((s, p) => s - (p.t * p.a) / Math.pow(1 + r, p.t + 1), 0);

  let r = 0.1;
  for (let i = 0; i < 100; i++) {
    const v = npv(r);
    const d = dnpv(r);
    if (!isFinite(v) || !isFinite(d) || d === 0) break;
    const next = r - v / d;
    if (next <= -0.999999 || !isFinite(next)) break;
    if (Math.abs(next - r) < 1e-10) return next;
    r = next;
  }

  // Bisection fallback.
  let lo = -0.999999;
  let hi = 1;
  while (npv(hi) > 0 && hi < 1e6) hi *= 2;
  let flo = npv(lo);
  if (flo * npv(hi) > 0) return null;
  for (let i = 0; i < 300; i++) {
    const mid = (lo + hi) / 2;
    const fm = npv(mid);
    if (Math.abs(fm) < 1e-9) return mid;
    if (flo * fm < 0) hi = mid;
    else { lo = mid; flo = fm; }
  }
  return (lo + hi) / 2;
}

// Uses the average cost method for cost base and realised gains.
function computeHolding(transactions, quote, today) {
  const txs = [...transactions].sort((a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1));
  let units = 0;
  let costBase = 0;
  let realised = 0;
  let invested = 0;
  const flows = [];
  const todayBuys = [];

  // t.total is the full cash amount: purchase cost incl. brokerage for BUY, net proceeds after brokerage for SELL.
  for (const t of txs) {
    const u = Number(t.units);
    const total = Number(t.total);
    if (t.type === 'BUY') {
      units += u;
      costBase += total;
      invested += total;
      flows.push({ date: t.date, amount: -total });
      if (t.date === today) todayBuys.push({ units: u, price: total / u });
    } else if (t.type === 'SELL') {
      if (u > units + 1e-9) {
        throw new Error(`${t.ticker}: sell of ${u} units on ${t.date} exceeds ${units} units held`);
      }
      const costOfSold = units > 0 ? (costBase / units) * u : 0;
      realised += total - costOfSold;
      costBase -= costOfSold;
      units -= u;
      if (units < 1e-9) { units = 0; costBase = 0; }
      flows.push({ date: t.date, amount: total });
    }
  }

  const price = quote && Number.isFinite(quote.price) ? quote.price : null;
  const prevClose = quote && Number.isFinite(quote.previousClose) ? quote.previousClose : null;
  const marketValue = price != null ? units * price : null;
  const unrealised = marketValue != null ? marketValue - costBase : null;
  const totalGain = unrealised != null ? unrealised + realised : null;

  // Units bought today earn (price - buy price), not (price - previous close).
  let dayGain = null;
  if (price != null && prevClose != null) {
    const boughtToday = todayBuys.reduce((s, b) => s + b.units, 0);
    const heldBefore = Math.max(0, units - boughtToday);
    // If some of today's buys were also sold today, scale their contribution down.
    const stillHeldShare = boughtToday > 0 ? Math.min(1, units / boughtToday) : 0;
    const todayBuyGain = todayBuys.reduce((s, b) => s + b.units * (price - b.price), 0);
    dayGain = heldBefore * (price - prevClose) + todayBuyGain * stillHeldShare;
  }
  const dayBase = prevClose != null ? units * prevClose : null;

  const allFlows = marketValue != null && units > 0 ? [...flows, { date: today, amount: marketValue }] : flows;
  const annualReturn = price != null ? xirr(allFlows) : null;

  return {
    units,
    averageCost: units > 0 ? costBase / units : null,
    costBase,
    invested,
    realised,
    price,
    previousClose: prevClose,
    marketValue,
    unrealised,
    totalGain,
    returnPct: totalGain != null && invested > 0 ? totalGain / invested : null,
    dayGain,
    dayGainPct: dayGain != null && dayBase ? dayGain / dayBase : null,
    annualReturn,
    flows,
  };
}

function computePortfolio(transactions, quotes, today) {
  const byTicker = new Map();
  for (const t of transactions) {
    if (!byTicker.has(t.ticker)) byTicker.set(t.ticker, []);
    byTicker.get(t.ticker).push(t);
  }

  const holdings = [];
  const errors = [];
  for (const [ticker, txs] of [...byTicker.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const q = quotes[ticker] || null;
    try {
      const h = computeHolding(txs, q, today);
      holdings.push({ ticker, name: q && q.name, currency: q && q.currency, quoteError: q && q.error, ...h });
    } catch (e) {
      errors.push(e.message);
    }
  }

  const sum = (k) => holdings.reduce((s, h) => s + (h[k] || 0), 0);
  const priced = holdings.every((h) => h.price != null || h.units === 0);
  const marketValue = priced ? sum('marketValue') : null;
  const invested = sum('invested');
  const totalGain = priced ? sum('totalGain') : null;
  const dayGain = priced ? sum('dayGain') : null;
  const dayBase = holdings.reduce((s, h) => s + (h.previousClose != null ? h.units * h.previousClose : 0), 0);

  const flows = holdings.flatMap((h) => h.flows);
  if (priced && marketValue > 0) flows.push({ date: today, amount: marketValue });

  for (const h of holdings) delete h.flows;

  return {
    holdings,
    errors,
    summary: {
      marketValue,
      costBase: sum('costBase'),
      invested,
      realised: sum('realised'),
      unrealised: priced ? sum('unrealised') : null,
      totalGain,
      returnPct: totalGain != null && invested > 0 ? totalGain / invested : null,
      dayGain,
      dayGainPct: dayGain != null && dayBase > 0 ? dayGain / dayBase : null,
      annualReturn: priced ? xirr(flows) : null,
    },
  };
}

return { xirr, computeHolding, computePortfolio };
});
