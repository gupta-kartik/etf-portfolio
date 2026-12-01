# etf-portfolio

Australian ETF portfolio tracker. Enter your ASX ETF transactions and see:

- **Overall gain/loss**: unrealised plus realised (average cost method)
- **Day gain/loss**: today's move on units held (units bought today use their buy price)
- **Return %**: total gain ÷ total purchase price (including brokerage)
- **Annual return %**: money-weighted annualised return (XIRR) from your actual cash flows
- **Latest news** for each ETF

Transactions are saved in your browser's local storage, so they are still there when you reopen the app. The server stores nothing; it only serves the page and fetches live prices and news. Clearing your browser's site data deletes your transactions, and they don't sync between browsers or devices.

## Run

Requires Node.js 18 or later. No `npm install` needed (zero dependencies).

```sh
npm start          # http://localhost:3000
npm test
```

Option: `PORT=4000 npm start`.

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
