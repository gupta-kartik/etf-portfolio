// Transaction validation, CSV parsing and browser storage. Runs in the browser and in Node tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./calc'));
  else root.Transactions = factory(root.Calc);
})(typeof self !== 'undefined' ? self : this, function (Calc) {
  'use strict';

  const STORAGE_KEY = 'etf-portfolio.transactions.v1';
  const TICKER_RE = /^[A-Z0-9]{2,6}$/;
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  function normaliseTicker(t) {
    return String(t || '').trim().toUpperCase().replace(/^ASX:/, '').replace(/\.AX$/, '');
  }

  function validate(input) {
    const tx = {
      date: String(input.date || '').trim(),
      ticker: normaliseTicker(input.ticker),
      type: String(input.type || '').trim().toUpperCase(),
      units: Number(input.units),
      total: Number(input.total),
    };
    if (!DATE_RE.test(tx.date) || isNaN(new Date(`${tx.date}T00:00:00Z`))) throw new Error(`Invalid date "${input.date}" (use YYYY-MM-DD)`);
    if (!TICKER_RE.test(tx.ticker)) throw new Error(`Invalid ticker "${input.ticker}"`);
    if (tx.type !== 'BUY' && tx.type !== 'SELL') throw new Error(`Type must be BUY or SELL, got "${input.type}"`);
    if (!(tx.units > 0)) throw new Error('Units must be greater than 0');
    if (!(tx.total > 0)) throw new Error('Total amount must be greater than 0');
    return tx;
  }

  // CSV columns: date,ticker,type,units,total. Header row optional.
  function parseCsv(text) {
    const lines = String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const out = [];
    lines.forEach((line, i) => {
      const cols = line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
      if (i === 0 && /date/i.test(cols[0])) return;
      if (cols.length !== 5) throw new Error(`Line ${i + 1}: expected date,ticker,type,units,total`);
      const [date, ticker, type, units, total] = cols;
      try {
        out.push(validate({ date, ticker, type, units, total }));
      } catch (e) {
        throw new Error(`Line ${i + 1}: ${e.message}`);
      }
    });
    return out;
  }

  // Inverse of parseCsv, oldest first, so an export can be imported on another site or browser.
  function toCsv(txs) {
    const rows = [...txs].sort((a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1))
      .map((t) => [t.date, t.ticker, t.type, t.units, t.total].join(','));
    return ['date,ticker,type,units,total', ...rows].join('\n') + '\n';
  }

  function sorted(txs) {
    return [...txs].sort((a, b) => (a.date === b.date ? b.id - a.id : a.date < b.date ? 1 : -1));
  }

  function assertConsistent(txs) {
    const { errors } = Calc.computePortfolio(txs, {}, '9999-12-31');
    if (errors.length) throw new Error(errors.join('; '));
  }

  function createStore(storage) {
    function read() {
      const raw = storage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const data = JSON.parse(raw);
      if (!Array.isArray(data)) throw new Error('Saved transactions are not in the expected format');
      return data;
    }
    function write(txs) {
      storage.setItem(STORAGE_KEY, JSON.stringify(txs));
    }
    function nextId(txs) {
      return txs.reduce((m, t) => Math.max(m, t.id), 0) + 1;
    }

    return {
      list() {
        return sorted(read());
      },
      addMany(inputs) {
        const txs = read();
        let id = nextId(txs);
        const rows = inputs.map((x) => ({ id: id++, ...validate(x) }));
        if (!rows.length) throw new Error('No transactions to add');
        const all = [...txs, ...rows];
        assertConsistent(all);
        write(all);
        return rows;
      },
      add(input) {
        return this.addMany([input])[0];
      },
      remove(id) {
        const txs = read();
        const rest = txs.filter((t) => t.id !== id);
        if (rest.length === txs.length) throw new Error('Transaction not found');
        try {
          assertConsistent(rest);
        } catch (e) {
          throw new Error(`Can't delete: a later sell depends on it (${e.message})`);
        }
        write(rest);
      },
    };
  }

  return { STORAGE_KEY, normaliseTicker, validate, parseCsv, toCsv, createStore };
});
