'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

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
    price: Number(input.price),
    fees: input.fees === undefined || input.fees === '' ? 0 : Number(input.fees),
    note: input.note ? String(input.note).slice(0, 200) : null,
  };
  if (!DATE_RE.test(tx.date) || isNaN(new Date(`${tx.date}T00:00:00Z`))) throw new Error(`Invalid date "${input.date}" (use YYYY-MM-DD)`);
  if (!TICKER_RE.test(tx.ticker)) throw new Error(`Invalid ticker "${input.ticker}"`);
  if (tx.type !== 'BUY' && tx.type !== 'SELL') throw new Error(`Type must be BUY or SELL, got "${input.type}"`);
  if (!(tx.units > 0)) throw new Error('Units must be greater than 0');
  if (!(tx.price > 0)) throw new Error('Price must be greater than 0');
  if (!(tx.fees >= 0)) throw new Error('Fees must be 0 or more');
  return tx;
}

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      ticker TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('BUY','SELL')),
      units REAL NOT NULL CHECK (units > 0),
      price REAL NOT NULL CHECK (price > 0),
      fees REAL NOT NULL DEFAULT 0,
      note TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_tx_ticker ON transactions(ticker, date);
  `);

  const insertStmt = db.prepare('INSERT INTO transactions (date, ticker, type, units, price, fees, note) VALUES (?, ?, ?, ?, ?, ?, ?)');

  return {
    list() {
      return db.prepare('SELECT id, date, ticker, type, units, price, fees, note FROM transactions ORDER BY date DESC, id DESC').all();
    },
    add(input) {
      const t = validate(input);
      const r = insertStmt.run(t.date, t.ticker, t.type, t.units, t.price, t.fees, t.note);
      return { id: Number(r.lastInsertRowid), ...t };
    },
    addMany(inputs) {
      const rows = inputs.map(validate);
      db.exec('BEGIN');
      try {
        for (const t of rows) insertStmt.run(t.date, t.ticker, t.type, t.units, t.price, t.fees, t.note);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return rows.length;
    },
    remove(id) {
      return db.prepare('DELETE FROM transactions WHERE id = ?').run(Number(id)).changes > 0;
    },
    close() { db.close(); },
  };
}

// CSV columns: date,ticker,type,units,price[,fees]. Header row optional.
function parseCsv(text) {
  const lines = String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const out = [];
  lines.forEach((line, i) => {
    const cols = line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
    if (i === 0 && /date/i.test(cols[0])) return;
    if (cols.length < 5) throw new Error(`Line ${i + 1}: expected date,ticker,type,units,price[,fees]`);
    const [date, ticker, type, units, price, fees] = cols;
    try {
      out.push(validate({ date, ticker, type, units, price, fees }));
    } catch (e) {
      throw new Error(`Line ${i + 1}: ${e.message}`);
    }
  });
  return out;
}

module.exports = { openDb, parseCsv, validate, normaliseTicker };
