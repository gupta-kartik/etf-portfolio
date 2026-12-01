'use strict';

const $ = (s) => document.querySelector(s);
const aud = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
const num = new Intl.NumberFormat('en-AU', { maximumFractionDigits: 4 });

const money = (v) => (v == null ? '–' : aud.format(v));
const pct = (v) => (v == null ? '–' : `${(v * 100).toFixed(2)}%`);
const localToday = () => new Date().toLocaleDateString('en-CA');
const sydneyToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date());
const store = Transactions.createStore(window.localStorage);
const signClass = (v) => (v == null || v === 0 ? '' : v > 0 ? 'pos' : 'neg');

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const c of children) e.append(c instanceof Node ? c : document.createTextNode(c ?? ''));
  return e;
}

const data = DataSource.createDataSource(window.fetch.bind(window), document.documentElement.dataset.source);

// Copies column headings onto cells so narrow screens can show each row as a labelled card.
function labelCells(table) {
  const heads = [...table.querySelectorAll('thead th')].map((th) => th.textContent.trim());
  table.querySelectorAll('tbody tr').forEach((tr) => [...tr.children].forEach((td, i) => { td.dataset.label = heads[i] || ''; }));
}

function card(label, value, sub, cls) {
  return el('div', { class: 'card' }, el('div', { class: 'label' }, label),
    el('div', { class: `value ${cls || ''}` }, value), el('div', { class: `sub ${cls || ''}` }, sub || ''));
}

function renderPortfolio(p) {
  const s = p.summary;
  const when = (iso) => new Date(iso).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' });
  const held = p.holdings.map((h) => h.ticker);
  const fresh = p.quotes ? DataSource.quoteFreshness(p.asOf, p.quotes, held) : { oldest: null, stale: [], missing: [] };
  $('#asof').textContent = p.quotes ? DataSource.freshnessLabel(fresh, when) : held.length ? 'Loading prices…' : '';
  $('#asof').className = fresh.stale.length || fresh.missing.length ? 'neg' : 'muted';
  $('#summary').replaceChildren(
    card('Market value', money(s.marketValue), `Cost base ${money(s.costBase)}`),
    card('Overall gain/loss', money(s.totalGain), `Unrealised ${money(s.unrealised)} · Realised ${money(s.realised)}`, signClass(s.totalGain)),
    card('Day gain/loss', money(s.dayGain), pct(s.dayGainPct), signClass(s.dayGain)),
    card('Return', pct(s.returnPct), `on ${money(s.invested)} invested`, signClass(s.returnPct)),
    card('Annual return', pct(s.annualReturn), 'money-weighted (XIRR)', signClass(s.annualReturn)),
  );

  const quoteErrors = p.holdings.filter((h) => h.quoteError).map((h) => `${h.ticker}: ${h.quoteError}`);
  const staleNotes = fresh.stale.map((x) => `${x.ticker}: price not refreshed since ${when(x.fetchedAt)}`);
  $('#errors').textContent = [...p.errors, ...quoteErrors, ...staleNotes].join(' · ');

  const rows = p.holdings.map((h) => el('tr', {},
    el('td', {}, el('strong', {}, h.ticker), el('div', { class: 'muted small' }, h.name || '')),
    el('td', {}, num.format(h.units)),
    el('td', {}, money(h.averageCost)),
    el('td', {}, fresh.missing.includes(h.ticker) ? el('span', { class: 'neg small' }, 'unavailable') : money(h.price)),
    el('td', {}, money(h.marketValue)),
    el('td', { class: signClass(h.dayGain) }, money(h.dayGain), el('div', { class: 'small' }, pct(h.dayGainPct))),
    el('td', { class: signClass(h.totalGain) }, money(h.totalGain)),
    el('td', { class: signClass(h.returnPct) }, pct(h.returnPct)),
    el('td', { class: signClass(h.annualReturn) }, pct(h.annualReturn)),
    el('td', {}, el('button', { class: 'link', onclick: () => loadNews(h.ticker) }, 'News')),
  ));
  $('#holdings tbody').replaceChildren(...(rows.length ? rows
    : [el('tr', {}, el('td', { colspan: 10, class: 'muted' }, 'No holdings yet. Add a transaction below.'))]));
  labelCells($('#holdings'));
}

function renderTransactions(txs) {
  const rows = txs.map((t) => el('tr', {},
    el('td', {}, t.date), el('td', {}, t.ticker), el('td', { class: t.type === 'BUY' ? 'pos' : 'neg' }, t.type),
    el('td', {}, num.format(t.units)), el('td', {}, money(t.total / t.units)), el('td', {}, money(t.total)),
    el('td', {}, el('button', { class: 'link danger', onclick: (ev) => removeTx(t, ev.currentTarget) }, 'Delete')),
  ));
  $('#txs tbody').replaceChildren(...(rows.length ? rows
    : [el('tr', {}, el('td', { colspan: 7, class: 'muted' }, 'No transactions.'))]));
  labelCells($('#txs'));
}

async function loadNews(ticker) {
  $('#news-section').hidden = false;
  $('#news-title').textContent = `Latest news: ${ticker}`;
  $('#news').replaceChildren(el('li', { class: 'muted' }, 'Loading…'));
  $('#news-section').scrollIntoView({ behavior: 'smooth' });
  try {
    const { name, items, fetchedAt } = await data.news(ticker);
    if (name) $('#news-title').textContent = `Latest news: ${ticker} (${name})`;
    if (fetchedAt) $('#news-title').append(el('span', { class: 'muted small' }, ` · fetched ${new Date(fetchedAt).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' })}`));
    $('#news').replaceChildren(...(items.length ? items.map((n) => el('li', {},
      el('a', { href: n.link, target: '_blank', rel: 'noopener noreferrer' }, n.title),
      el('div', { class: 'muted small' }, [n.source, n.published && new Date(n.published).toLocaleDateString('en-AU')].filter(Boolean).join(' · ')),
    )) : [el('li', { class: 'muted' }, 'No recent news found.')]));
  } catch (e) {
    $('#news').replaceChildren(el('li', { class: 'error' }, e.message));
  }
}

function showError(msg) {
  $('#errors').textContent = msg;
}

// Renders saved transactions immediately, then fills in live prices.
async function refresh() {
  let txs;
  try {
    txs = store.list();
  } catch (e) {
    return showError(`Could not read saved transactions: ${e.message}`);
  }
  renderTransactions(txs);
  const today = sydneyToday();
  renderPortfolio({ asOf: new Date().toISOString(), ...Calc.computePortfolio(txs, {}, today) });
  const tickers = [...new Set(txs.map((t) => t.ticker))];
  if (!tickers.length) return;
  try {
    const { asOf, quotes } = await data.quotes(tickers);
    renderPortfolio({ asOf, quotes, ...Calc.computePortfolio(txs, quotes, today) });
  } catch (e) {
    showError(`Could not load prices: ${e.message}`);
  }
}

// Two-click confirm in the page; native confirm() is blocked in some embedded browsers.
async function removeTx(t, btn) {
  if (btn.dataset.armed !== '1') {
    btn.dataset.armed = '1';
    btn.textContent = 'Confirm?';
    setTimeout(() => { btn.dataset.armed = ''; btn.textContent = 'Delete'; }, 4000);
    return;
  }
  btn.disabled = true;
  btn.textContent = 'Deleting…';
  try {
    store.remove(t.id);
    $('#txs-msg').textContent = `Deleted ${t.type} ${num.format(t.units)} ${t.ticker} on ${t.date}.`;
    $('#txs-msg').className = 'msg pos';
  } catch (e) {
    $('#txs-msg').textContent = `Delete failed: ${e.message}`;
    $('#txs-msg').className = 'msg neg';
  }
  await refresh();
}

$('#tx-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const data = Object.fromEntries(new FormData(ev.target));
  try {
    store.add(data);
    $('#form-msg').textContent = 'Added.';
    $('#form-msg').className = 'msg pos';
    ev.target.reset();
    ev.target.date.value = localToday();
    updateTotalLabel();
    refresh();
  } catch (e) {
    $('#form-msg').textContent = e.message;
    $('#form-msg').className = 'msg neg';
  }
});

$('#import').addEventListener('click', async () => {
  try {
    const imported = store.addMany(Transactions.parseCsv($('#csv').value)).length;
    $('#import-msg').textContent = `Imported ${imported} transactions.`;
    $('#import-msg').className = 'msg pos';
    $('#csv').value = '';
    refresh();
  } catch (e) {
    $('#import-msg').textContent = e.message;
    $('#import-msg').className = 'msg neg';
  }
});

// Downloads a CSV and also shows it in the box, in case downloads are blocked (e.g. embedded browsers).
$('#export').addEventListener('click', () => {
  try {
    const txs = store.list();
    const csv = Transactions.toCsv(txs);
    $('#csv').value = csv;
    const a = el('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: `etf-transactions-${localToday()}.csv` });
    document.body.append(a); a.click(); a.remove();
    $('#import-msg').textContent = `Exported ${txs.length} transactions. The CSV is also shown above; import it on another site or browser.`;
    $('#import-msg').className = 'msg pos';
  } catch (e) {
    $('#import-msg').textContent = `Export failed: ${e.message}`;
    $('#import-msg').className = 'msg neg';
  }
});

function updateTotalLabel() {
  $('#total-label').textContent = $('#tx-form [name=type]').value === 'SELL'
    ? 'Total sale proceeds (after any brokerages)'
    : 'Total purchase price (including any brokerages)';
}

$('#tx-form [name=type]').addEventListener('change', updateTotalLabel);
$('#refresh').addEventListener('click', refresh);
document.querySelector('#tx-form [name=date]').value = localToday();
refresh();
