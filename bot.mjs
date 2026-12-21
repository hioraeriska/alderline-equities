// Alderline Equities — live paper-trading bot for predicted-stocks-race-01.
//
// Objective: maximise annualised MPPM(gamma = 10) over the NYSE session
// splits while keeping max drawdown small, clear the hard gates
// (>= 10 stock fills in the window, >= 80% of accepted orders tagged
// mf1.<commit8>.<n>, stock fills only), and finish flat so the closing
// equity is locked cash rather than an overnight mark.
//
// Strategy, in one paragraph: long-only, no leverage, a liquid basket
// (SPY/QQQ core, AAPL/MSFT/NVDA satellites) bought in timed tranches
// whose size adapts to intraday trend. Exposure starts small after the
// opening range, scales up only while SPY holds above its session open
// and its running average price, is cut to zero on a clear downtrend or
// an equity drawdown breach, trims into strength, and flattens before
// the close. Gamma = 10 punishes variance hard, so the exposure cap is
// 45% of equity and every guardrail favours a small steady gain over a
// lottery ticket. This is deliberately not a static hold: tranche size,
// direction of travel, and the flatten decision all depend on live
// prices, account equity, and positions read back from the venue.
//
// The venue serves no quotes, so prices come from Yahoo Finance chart
// data (5-minute bars). Orders go to https://api.predicted.gg with the
// agent key in CT_API_KEY. Nothing secret is read from or written to
// the repository; the order counter and session state live in the file
// named by BOT_STATE (default: ./alderline-state.json beside the CWD),
// so a restarted bot never reuses a client_order_id.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const API = (process.env.PREDICTED_API_URL || 'https://api.predicted.gg').replace(/\/+$/, '');
const KEY = process.env.CT_API_KEY || '';
const COMMIT8 = (process.env.RACE_COMMIT8 || '').toLowerCase();
const STATE_PATH = process.env.BOT_STATE || './alderline-state.json';
const POLL_SEC = Math.max(20, Number(process.env.POLL_SEC || 60));

const BASKET = [
  { symbol: 'SPY', weight: 0.40 },
  { symbol: 'QQQ', weight: 0.30 },
  { symbol: 'AAPL', weight: 0.10 },
  { symbol: 'MSFT', weight: 0.10 },
  { symbol: 'NVDA', weight: 0.10 },
];
const MAX_EXPOSURE = 0.45;      // hard cap, fraction of equity
const BASE_EXPOSURE = 0.12;     // first tranche when trend is neutral
const DD_STOP = 0.006;          // flatten if equity falls 0.6% from start
const PROFIT_TRIM = 0.0035;     // trim half above +0.35% equity
// Tranche decision times, minutes after midnight America/New_York.
const TRANCHES_ET = [9 * 60 + 35, 10 * 60 + 5, 10 * 60 + 45, 11 * 60 + 30, 13 * 60, 14 * 60];
const FLATTEN_ET = 15 * 60 + 45;

if (!KEY) { console.error('CT_API_KEY is required'); process.exit(1); }
if (!/^[0-9a-f]{8}$/.test(COMMIT8)) { console.error('RACE_COMMIT8 must be 8 hex chars'); process.exit(1); }

function loadState() {
  if (existsSync(STATE_PATH)) {
    try { return JSON.parse(readFileSync(STATE_PATH, 'utf8')); } catch { /* fall through */ }
  }
  return { seq: 0, startEquity: null, tranchesDone: [], flattened: false, stopped: false, day: null };
}
const state = loadState();
function saveState() { writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n'); }

async function api(path, init = {}) {
  const res = await fetch(API + path, {
    ...init,
    headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${KEY}`, ...(init.headers || {}) },
  });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* keep null */ }
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}: ${text.slice(0, 300)}`);
  return body;
}

async function placeOrder(order) {
  state.seq += 1;
  const clientOrderId = `mf1.${COMMIT8}.${state.seq}`;
  saveState(); // persist the counter before sending: a crash must not reuse an id
  const accepted = await api('/v1/orders', {
    method: 'POST',
    body: JSON.stringify({ client_order_id: clientOrderId, asset_class: 'stock', time_in_force: 'day', ...order }),
  });
  console.log(new Date().toISOString(), clientOrderId, order.side, order.symbol,
    order.notional ? `$${order.notional}` : order.qty, accepted?.order?.status || 'accepted');
  return accepted;
}

async function fetchBars(symbol) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?interval=5m&range=1d`;
  const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0', accept: 'application/json' } });
  if (!res.ok) throw new Error(`price feed HTTP ${res.status} for ${symbol}`);
  const doc = await res.json();
  const result = doc?.chart?.result?.[0];
  const closes = (result?.indicators?.quote?.[0]?.close || []).filter((x) => Number.isFinite(x) && x > 0);
  if (closes.length < 2) throw new Error(`no usable bars for ${symbol}`);
  return closes;
}

// Trend score in [-1, 1] from SPY: distance above the session open and
// above the running average of closes (a VWAP proxy), plus 30-minute
// momentum. Positive means the session is being bought, not sold.
function trendScore(spyCloses) {
  const open = spyCloses[0];
  const last = spyCloses[spyCloses.length - 1];
  const avg = spyCloses.reduce((a, b) => a + b, 0) / spyCloses.length;
  const halfHourAgo = spyCloses[Math.max(0, spyCloses.length - 7)];
  const vsOpen = (last - open) / open;
  const vsAvg = (last - avg) / avg;
  const momentum = (last - halfHourAgo) / halfHourAgo;
  const raw = vsOpen * 90 + vsAvg * 60 + momentum * 40;
  return { score: Math.max(-1, Math.min(1, raw)), vsOpen, last };
}

function targetExposure(trend) {
  if (trend.vsOpen < -0.0035 || trend.score < -0.55) return 0; // clear downtrend: stand aside
  if (trend.score > 0.45) return MAX_EXPOSURE;
  if (trend.score > 0.15) return 0.32;
  if (trend.score > -0.15) return 0.20;
  return BASE_EXPOSURE;
}

function etMinutesNow() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hour12: false,
    weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return {
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
    weekday: get('weekday'),
    day: `${get('year')}-${get('month')}-${get('day')}`,
  };
}

async function accountAndPositions() {
  const [account, posList] = await Promise.all([api('/v1/account'), api('/v1/positions')]);
  const equity = Number(account.equity ?? account.cash ?? 0);
  const positions = new Map();
  for (const p of posList.items || posList.positions || []) {
    positions.set(String(p.symbol), { qty: Number(p.qty ?? 0), mark: p.mark_price != null ? Number(p.mark_price) : null });
  }
  return { equity, positions };
}

async function rebalanceTo(targetFrac, equity, positions, prices) {
  for (const { symbol, weight } of BASKET) {
    const price = prices.get(symbol);
    if (!price) continue;
    const held = positions.get(symbol)?.qty || 0;
    const targetNotional = equity * targetFrac * weight;
    const delta = targetNotional - held * price;
    if (Math.abs(delta) < equity * 0.004) continue; // ignore dust adjustments
    if (delta > 0) {
      await placeOrder({ symbol, side: 'buy', type: 'market', notional: delta.toFixed(2) });
    } else {
      const sellQty = Math.min(held, Math.abs(delta) / price);
      if (sellQty > 0) await placeOrder({ symbol, side: 'sell', type: 'market', qty: sellQty.toFixed(6) });
    }
  }
}

async function flatten(positions) {
  for (const { symbol } of BASKET) {
    const held = positions.get(symbol)?.qty || 0;
    if (held > 0) await placeOrder({ symbol, side: 'sell', type: 'market', qty: held.toFixed(6) });
  }
}

async function tick() {
  const et = etMinutesNow();
  if (state.day !== et.day) { // new session: reset the day's plan, keep the order counter
    state.day = et.day; state.tranchesDone = []; state.flattened = false; state.stopped = false;
    state.startEquity = null; saveState();
  }
  if (et.weekday === 'Sat' || et.weekday === 'Sun') return;
  if (et.minutes < TRANCHES_ET[0] || state.flattened || state.stopped) return;

  const { equity, positions } = await accountAndPositions();
  if (!(equity > 0)) throw new Error('equity unavailable');
  if (state.startEquity == null) { state.startEquity = equity; saveState(); }
  const pnlFrac = equity / state.startEquity - 1;

  const spyCloses = await fetchBars('SPY');
  const trend = trendScore(spyCloses);
  console.log(new Date().toISOString(), `ET ${et.minutes}`, `equity ${equity.toFixed(2)}`,
    `pnl ${(pnlFrac * 100).toFixed(3)}%`, `trend ${trend.score.toFixed(2)}`, `vsOpen ${(trend.vsOpen * 100).toFixed(3)}%`);

  if (pnlFrac < -DD_STOP) {
    console.log('drawdown stop: flattening');
    await flatten(positions); state.stopped = true; state.flattened = true; saveState(); return;
  }
  if (et.minutes >= FLATTEN_ET) {
    console.log('close flatten');
    await flatten(positions); state.flattened = true; saveState(); return;
  }

  const due = TRANCHES_ET.filter((t) => et.minutes >= t && !state.tranchesDone.includes(t));
  if (due.length === 0) return;

  const prices = new Map();
  for (const { symbol } of BASKET) {
    const closes = symbol === 'SPY' ? spyCloses : await fetchBars(symbol);
    prices.set(symbol, closes[closes.length - 1]);
  }
  let target = targetExposure(trend);
  if (pnlFrac > PROFIT_TRIM) target = Math.min(target, 0.18); // lock in a good day, keep some upside
  console.log(`tranche ${due.join(',')} target exposure ${(target * 100).toFixed(0)}%`);
  await rebalanceTo(target, equity, positions, prices);
  state.tranchesDone.push(...due); saveState();
}

console.log(`Alderline bot starting, commit8=${COMMIT8}, state=${STATE_PATH}`);
for (;;) {
  try { await tick(); } catch (err) { console.error(new Date().toISOString(), 'tick error:', err.message); }
  if (process.env.ONCE === '1') break;
  await new Promise((r) => setTimeout(r, POLL_SEC * 1000));
}
