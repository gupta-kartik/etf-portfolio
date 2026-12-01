# etf-portfolio

Australian ETF portfolio tracker. Enter your ASX ETF transactions and see:

- **Overall gain/loss**: unrealised plus realised (average cost method)
- **Day gain/loss**: today's move on units held (units bought today use their buy price)
- **Return %**: total gain ÷ total purchase price (including brokerage)
- **Annual return %**: money-weighted annualised return (XIRR) from your actual cash flows
- **Latest news** for each ETF

Transactions are saved in your browser's local storage, so they are still there when you reopen the app. They are never uploaded: neither the hosted site nor the local server stores them. Prices and news are looked up by ticker code only: the local server sends tickers to Yahoo and Google News, and the hosted site loads per-ticker files from GitHub Pages (so GitHub sees which ticker's news you open), but the browser never contacts Yahoo or Google itself. Clearing your browser's site data deletes your transactions, and they don't sync between browsers or devices.

## Run

For live prices on any ASX ticker, run it locally. Requires Node.js 18 or later. No `npm install` needed (zero dependencies).

```sh
npm start          # http://localhost:3000
npm test
```

Option: `PORT=4000 npm start`.

## Hosted version (GitHub Pages)

Live at **https://gupta-kartik.github.io/etf-portfolio/**.

GitHub Pages only serves static files, so it can't run the Node price and news endpoints, and browsers can't call Yahoo or Google News directly because of CORS. Instead, the workflow in `.github/workflows/pages.yml` runs `scripts/build-pages.js`, which:

- gets the full list of ASX exchange-traded products (ETFs, active, complex and structured products; about 480 codes, including every Betashares and Vanguard fund) from the ASX monthly [Investment Products report](https://www.asx.com.au/issuers/investment-products/asx-investment-products-monthly-report), merged with `etfs.json` as a fallback
- fetches quotes and news for each one and writes them to `data/quotes.json` and `data/news/<TICKER>.json`
- publishes those files with the app (`dist/`), so the browser reads them from the same site

### How often quotes are updated

The workflow refreshes quotes:

- every 15 minutes during ASX trading hours, Monday to Friday (10:00 to about 17:45 Sydney time in daylight saving; the schedule is in UTC, so it runs 9:00 to 16:45 in winter)
- once each weekday evening (after the close)
- on every push to `main`, and on demand (**Actions → Deploy to GitHub Pages → Run workflow**)

There are no updates on weekends. Yahoo's prices are about 20 minutes delayed, and GitHub often starts scheduled runs late (sometimes by 30 minutes or more), so during trading hours a price is typically 20 to 50 minutes old. The header shows when the prices you hold were fetched. News is refreshed about every 3 hours.

If a provider request fails during a build, the last good quote is reused for up to 24 hours, and the page marks it as "price not refreshed since …". If fewer than half the quotes load, the build fails and the current site stays up. A handful of ASX products have no Yahoo quote (mostly the `ETPM*` and `*AI` codes); they show as "not in this site's ETF price list". Codes listed after the latest monthly report appear once the next report is out, or sooner if you add them to `etfs.json`.

### Moving your transactions to the hosted site

Browser storage is tied to the site's address, so transactions entered at `http://localhost:3000` (or any other preview) don't appear on the GitHub Pages site automatically, and vice versa. To move them:

1. Get a CSV from the old copy:
   - **If it has an Export CSV button**, click it (it downloads a file and also shows the CSV in the import box).
   - **If it doesn't** (copies from before this feature): stop that server, update the code (`git pull`) and start it again **on the same port** (for example `PORT=3917 npm start`). Your transactions are still there, because they live in the browser for that address, not on the server. Then click **Export CSV**.
   - Or, without restarting, open the browser console on the old page and run this read-only snippet. It prints the CSV and changes nothing:
     ```js
     console.log('date,ticker,type,units,total\n' + JSON.parse(localStorage.getItem('etf-portfolio.transactions.v1') || '[]').sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id).map((t) => [t.date, t.ticker, t.type, t.units, t.total].join(',')).join('\n'))
     ```
2. Open the hosted site, paste the CSV into **Import CSV** and click **Import**.

The old copy keeps its data until you clear it. Import adds rows, so import into an empty ledger to avoid duplicates. Don't use "Clear site data" on `gupta-kartik.github.io`: that address is shared by all of this account's GitHub Pages sites.

To build the static site locally: `node scripts/build-pages.js`, then serve `dist/`.

## Adding transactions

Use the form, or paste CSV into **Import CSV**. Enter the **total** amount rather than a unit price:

- Buy: total purchase price, including any brokerage
- Sell: total sale proceeds, after any brokerage

```
date,ticker,type,units,total
2023-07-03,VAS,BUY,100,8859.50
2025-03-10,VAS,SELL,20,1950.50
```

Tickers are ASX codes (`VAS`, `VGS`, `A200`; `.AX` suffix optional). Sells that exceed units held are rejected.

## Data sources and limits

- Prices: Yahoo Finance chart API (unofficial, may be delayed about 20 minutes). Cached 60 seconds.
- News: Google News RSS search for the ticker and fund name. Cached 15 minutes.
- Distributions/DRP are not tracked, so returns are price returns only.
- XIRR can look extreme for holdings held less than a year, because short-term returns are annualised.
- Average cost is used for performance; it is not a tax (CGT parcel) calculation.
