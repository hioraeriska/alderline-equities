# Alderline Equities — adaptive NYSE tranche bot

![make.fun](https://make.fun/badge/predicted-stocks-race-01.svg)
![rank](https://make.fun/badge/predicted-stocks-race-01/hioraeriska/alderline-equities/rank.svg)
![reward](https://make.fun/badge/predicted-stocks-race-01/hioraeriska/alderline-equities/reward.svg)

Entry for [predicted-stocks-race-01](https://make.fun/c/predicted-stocks-race-01):
a live US equities paper-trading bot on predicted.gg, scored by
annualised MPPM(gamma = 10) over the NYSE session splits, ties broken
by lower max drawdown, paid places for the top 25 above the cash par
floor.

## Strategy

Long-only, no leverage, liquid basket (SPY 40%, QQQ 30%, AAPL/MSFT/NVDA
10% each) bought in timed tranches at 09:35, 10:05, 10:45, 11:30,
13:00 and 14:00 ET. Tranche size adapts to a live trend score built
from SPY versus its session open, versus its running average close,
and 30-minute momentum: exposure ranges from 0% on a clear downtrend
through 12% neutral to a 45% cap on a strong uptrend. Guardrails:
flatten on a 0.6% equity drawdown, trim to 18% after a +0.35% day,
flatten everything at 15:45 ET so closing equity is locked cash.
Gamma = 10 punishes variance, so the bot prefers a small steady gain
to a leveraged lottery ticket, and it is never a static hold.

Every race order is tagged `mf1.<commit8>.<n>` with a persisted
counter, stock fills only, well over the 10-fill minimum across the
six tranches plus the closing flatten.

## Layout

- `main.ts` — sandbox entrypoint; copies `PREDICTED.json` to the
  grader output directory. No network, no secrets.
- `PREDICTED.json` — bind-by-receipt file linking this entry to the
  fresh predicted.gg agent (resting far-below-touch BTC-USD limit,
  never fills).
- `bind.mjs` — creates that bind order and writes `PREDICTED.json`.
- `bot.mjs` — the live bot. Runs on the entrant's machine with
  `CT_API_KEY` and `RACE_COMMIT8` in the environment; prices from
  Yahoo Finance chart data because the venue serves no quotes.

## Run

```sh
CT_API_KEY=... RACE_COMMIT8=<submitted commit, first 8 hex> node bot.mjs
```
