'use strict';

// Lists every ASX exchange-traded product (ETFs, active, complex, structured) from the
// ASX monthly Investment Products report, the only free official source of the full list.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const PAGE = 'https://www.asx.com.au/issuers/investment-products/asx-investment-products-monthly-report';
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// Report links look like .../2026/excel/asx-investment-products-oct-2026-abs.xlsx ("july" is also used).
function latestReportUrl(html) {
  const links = [...new Set(html.match(/\/content\/dam\/asx\/issuers\/asx-investment-products-reports\/[^"']+?\.xlsx/g) || [])];
  const dated = links.map((l) => {
    const m = l.match(/-([a-z]+)-(\d{4})(?:-[a-z]+)?\.xlsx$/);
    const month = m ? MONTHS.indexOf(m[1].slice(0, 3)) : -1;
    return { l, key: m && month >= 0 ? Number(m[2]) * 12 + month : -1 };
  }).filter((x) => x.key >= 0).sort((a, b) => b.key - a.key);
  if (!dated.length) throw new Error('No investment products report found on the ASX page');
  return new URL(dated[0].l, PAGE).href;
}

const xmlText = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

// files: { 'xl/workbook.xml': text, ... } from the xlsx zip.
// Returns { CODE: { name, issuer, type } }.
function parseEtpList(files) {
  const strings = (files['xl/sharedStrings.xml'].match(/<si>[\s\S]*?<\/si>/g) || [])
    .map((si) => xmlText((si.match(/<t[^>]*>[\s\S]*?<\/t>/g) || []).map((t) => t.replace(/<[^>]+>/g, '')).join('')));
  const xml = files[`xl/${parseRel(files)}`] || '';
  const out = {};
  for (const row of xml.match(/<row [^>]*>[\s\S]*?<\/row>/g) || []) {
    const cells = {};
    for (const [, col, attrs, body] of row.matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const v = ((body || '').match(/<v>([\s\S]*?)<\/v>/) || [])[1] || '';
      cells[col] = /t="s"/.test(attrs) && v ? strings[Number(v)] : v;
    }
    const code = (cells.B || '').trim();
    if (cells.C && /^[A-Z0-9]{3,6}$/.test(code)) out[code] = { name: (cells.E || '').trim(), issuer: (cells.D || '').trim(), type: cells.C.trim() };
  }
  if (Object.keys(out).length < 100) throw new Error(`Only ${Object.keys(out).length} ETPs parsed from report`);
  return out;
}

async function fetchEtps() {
  const get = async (url) => {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
    return res;
  };
  const url = latestReportUrl(await (await get(PAGE)).text());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asx-etps-'));
  try {
    const file = path.join(dir, 'report.xlsx');
    fs.writeFileSync(file, Buffer.from(await (await get(url)).arrayBuffer()));
    const read = (name) => { try { return execFileSync('unzip', ['-p', file, name], { maxBuffer: 64 << 20 }).toString('utf8'); } catch { return ''; } };
    const files = { 'xl/workbook.xml': read('xl/workbook.xml'), 'xl/_rels/workbook.xml.rels': read('xl/_rels/workbook.xml.rels'), 'xl/sharedStrings.xml': read('xl/sharedStrings.xml') };
    const rel = parseRel(files);
    files[`xl/${rel}`] = read(`xl/${rel}`);
    return { url, etps: parseEtpList(files) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function parseRel(files) {
  const sheet = (files['xl/workbook.xml'].match(/<sheet [^>]*name="Spotlight ETP List"[^>]*>/) || [])[0];
  const rid = sheet && sheet.match(/r:id="([^"]+)"/)[1];
  const rel = rid && files['xl/_rels/workbook.xml.rels'].match(new RegExp(`Id="${rid}"[^>]*Target="([^"]+)"`));
  if (!rel) throw new Error('ETP list sheet not found in report');
  return rel[1].replace(/^\/?xl\//, '');
}

module.exports = { latestReportUrl, parseEtpList, fetchEtps };
