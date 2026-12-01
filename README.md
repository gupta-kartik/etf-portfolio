# etf-portfolio

Australian ETF portfolio tracker. Enter your ASX ETF transactions and see:

- **Overall gain/loss**: unrealised plus realised (average cost method)
- **Day gain/loss**: today's move on units held (units bought today use their buy price)
- **Return %**: total gain ÷ total capital invested (including brokerage)
- **Annual return %**: money-weighted annualised return (XIRR) from your actual cash flows
- **Latest news** for each ETF

Transactions are stored in a local SQLite file (`data/portfolio.db`), so they persist across restarts.

## Run

Requires Node.js 22.5 or later. No `npm install` needed (zero dependencies; uses built-in `node:sqlite`).

```sh
npm start          # http://localhost:3000
npm test
```

Options: `PORT=4000 npm start`, `DB_PATH=/path/to/my.db npm start`.

## Adding transactions

Use the form, or paste CSV into **Import CSV**:

```
date,ticker,type,units,price,fees
2023-07-03,VAS,BUY,100,88.50,9.50
2025-03-10,VAS,SELL,20,98.00,9.50
```

Tickers are ASX codes (`VAS`, `VGS`, `A200`; `.AX` suffix optional). Sells that exceed units held are rejected.

## Data sources and limits

- Prices: Yahoo Finance chart API (unofficial, may be delayed about 20 minutes). Cached 60 seconds.
- News: Google News RSS search for the ticker and fund name. Cached 15 minutes.
- Distributions/DRP are not tracked, so returns are price returns only.
- XIRR can look extreme for holdings held less than a year, because short-term returns are annualised.
- Average cost is used for performance; it is not a tax (CGT parcel) calculation.
