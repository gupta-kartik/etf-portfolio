# etf-portfolio

Australian ETF portfolio tracker. Enter your ASX ETF transactions and see:

- **Overall gain/loss**: unrealised plus realised (average cost method)
- **Day gain/loss**: today's move on units held (units bought today use their buy price)
- **Return %**: total gain ÷ total purchase price (including brokerage)
- **Annual return %**: money-weighted annualised return (XIRR) from your actual cash flows
- **Latest news** for each ETF

Transactions are saved in your browser's local storage, so they are still there when you reopen the app. They are never uploaded: neither the hosted site nor the local server stores them. Only ticker codes are used to look up prices and news. Clearing your browser's site data deletes your transactions, and they don't sync between browsers or devices.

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

- fetches quotes and news for every ticker in `etfs.json` and writes them to `data/quotes.json` and `data/news/<TICKER>.json`
- publishes those files with the app (`dist/`), so the browser reads them from the same site

The workflow runs on every push to `main`, every 15 minutes during ASX trading hours (Mon to Fri), once each weekday evening, and on demand (**Actions → Deploy to GitHub Pages → Run workflow**). So on the hosted site:

- prices can be up to about 35 minutes old (Yahoo's delay plus the refresh interval), and GitHub can delay scheduled runs
- news is refreshed about every 3 hours
- only ETFs listed in `etfs.json` have prices and news. To add one, add its ASX code to `etfs.json` and push to `main`.

If a provider request fails during a build, the last good value from the live site is reused (quotes up to 24 hours old). If fewer than half the quotes load, the build fails and the current site stays up.

### Moving your transactions to the hosted site

Browser storage is tied to the site's address, so transactions entered at `http://localhost:3000` (or any other preview) don't appear on the GitHub Pages site automatically, and vice versa. To move them:

1. Open the old copy and click **Export CSV** (it downloads a file and also shows the CSV in the import box).
2. Open the hosted site, paste the CSV into **Import CSV** and click **Import**.

The old copy keeps its data until you clear it. Import adds rows, so import into an empty ledger to avoid duplicates.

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
