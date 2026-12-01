'use strict';

const $ = (s) => document.querySelector(s);
const aud = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
const num = new Intl.NumberFormat('en-AU', { maximumFractionDigits: 4 });

const money = (v) => (v == null ? '–' : aud.format(v));
const pct = (v) => (v == null ? '–' : `${(v * 100).toFixed(2)}%`);
const localToday = () => new Date().toLocaleDateString('en-CA');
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

async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || res.statusText);
  return body;
}

function card(label, value, sub, cls) {
  return el('div', { class: 'card' }, el('div', { class: 'label' }, label),
    el('div', { class: `value ${cls || ''}` }, value), el('div', { class: `sub ${cls || ''}` }, sub || ''));
}

function renderPortfolio(p) {
  const s = p.summary;
  $('#asof').textContent = `Updated ${new Date(p.asOf).toLocaleTimeString('en-AU')}`;
  $('#summary').replaceChildren(
    card('Market value', money(s.marketValue), `Cost base ${money(s.costBase)}`),
    card('Overall gain/loss', money(s.totalGain), `Unrealised ${money(s.unrealised)} · Realised ${money(s.realised)}`, signClass(s.totalGain)),
    card('Day gain/loss', money(s.dayGain), pct(s.dayGainPct), signClass(s.dayGain)),
    card('Return', pct(s.returnPct), `on ${money(s.invested)} invested`, signClass(s.returnPct)),
    card('Annual return', pct(s.annualReturn), 'money-weighted (XIRR)', signClass(s.annualReturn)),
  );

  const quoteErrors = p.holdings.filter((h) => h.quoteError).map((h) => `${h.ticker}: ${h.quoteError}`);
  $('#errors').textContent = [...p.errors, ...quoteErrors].join(' · ');

  const rows = p.holdings.map((h) => el('tr', {},
    el('td', {}, el('strong', {}, h.ticker), el('div', { class: 'muted small' }, h.name || '')),
    el('td', {}, num.format(h.units)),
    el('td', {}, money(h.averageCost)),
    el('td', {}, money(h.price)),
    el('td', {}, money(h.marketValue)),
    el('td', { class: signClass(h.dayGain) }, money(h.dayGain), el('div', { class: 'small' }, pct(h.dayGainPct))),
    el('td', { class: signClass(h.totalGain) }, money(h.totalGain)),
    el('td', { class: signClass(h.returnPct) }, pct(h.returnPct)),
    el('td', { class: signClass(h.annualReturn) }, pct(h.annualReturn)),
    el('td', {}, el('button', { class: 'link', onclick: () => loadNews(h.ticker) }, 'News')),
  ));
  $('#holdings tbody').replaceChildren(...(rows.length ? rows
    : [el('tr', {}, el('td', { colspan: 10, class: 'muted' }, 'No holdings yet. Add a transaction below.'))]));
}

function renderTransactions(txs) {
  const rows = txs.map((t) => el('tr', {},
    el('td', {}, t.date), el('td', {}, t.ticker), el('td', { class: t.type === 'BUY' ? 'pos' : 'neg' }, t.type),
    el('td', {}, num.format(t.units)), el('td', {}, money(t.price)), el('td', {}, money(t.fees)),
    el('td', {}, money(t.type === 'BUY' ? t.units * t.price + t.fees : t.units * t.price - t.fees)),
    el('td', {}, el('button', { class: 'link danger', onclick: (ev) => removeTx(t, ev.currentTarget) }, 'Delete')),
  ));
  $('#txs tbody').replaceChildren(...(rows.length ? rows
    : [el('tr', {}, el('td', { colspan: 8, class: 'muted' }, 'No transactions.'))]));
}

async function loadNews(ticker) {
  $('#news-section').hidden = false;
  $('#news-title').textContent = `Latest news: ${ticker}`;
  $('#news').replaceChildren(el('li', { class: 'muted' }, 'Loading…'));
  $('#news-section').scrollIntoView({ behavior: 'smooth' });
  try {
    const { name, items } = await api(`/api/news/${encodeURIComponent(ticker)}`);
    if (name) $('#news-title').textContent = `Latest news: ${ticker} (${name})`;
    $('#news').replaceChildren(...(items.length ? items.map((n) => el('li', {},
      el('a', { href: n.link, target: '_blank', rel: 'noopener noreferrer' }, n.title),
      el('div', { class: 'muted small' }, [n.source, n.published && new Date(n.published).toLocaleDateString('en-AU')].filter(Boolean).join(' · ')),
    )) : [el('li', { class: 'muted' }, 'No recent news found.')]));
  } catch (e) {
    $('#news').replaceChildren(el('li', { class: 'error' }, e.message));
  }
}

async function refresh() {
  try {
    const [txs, portfolio] = await Promise.all([api('/api/transactions'), api('/api/portfolio')]);
    renderTransactions(txs);
    renderPortfolio(portfolio);
  } catch (e) {
    $('#errors').textContent = e.message;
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
    await api(`/api/transactions/${t.id}`, { method: 'DELETE' });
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
    await api('/api/transactions', { method: 'POST', body: JSON.stringify(data) });
    $('#form-msg').textContent = 'Added.';
    $('#form-msg').className = 'msg pos';
    ev.target.reset();
    ev.target.date.value = localToday();
    refresh();
  } catch (e) {
    $('#form-msg').textContent = e.message;
    $('#form-msg').className = 'msg neg';
  }
});

$('#import').addEventListener('click', async () => {
  try {
    const { imported } = await api('/api/import', { method: 'POST', body: JSON.stringify({ csv: $('#csv').value }) });
    $('#import-msg').textContent = `Imported ${imported} transactions.`;
    $('#import-msg').className = 'msg pos';
    $('#csv').value = '';
    refresh();
  } catch (e) {
    $('#import-msg').textContent = e.message;
    $('#import-msg').className = 'msg neg';
  }
});

$('#refresh').addEventListener('click', refresh);
document.querySelector('#tx-form [name=date]').value = localToday();
refresh();
