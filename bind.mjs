// Alderline Equities — bind-by-receipt for predicted-stocks-race-01.
//
// Places the one far-below-touch resting limit buy that links this
// make.fun entry to a fresh predicted.gg agent, and writes
// PREDICTED.json at the repository root. The resting order sits on
// BTC-USD at a $1 limit: it trades around the clock, so the bind works
// outside NYSE hours, and it never fills, so the stock-only purity
// gate (out_of_class_fills == 0) stays clean.
//
// Environment (never commit any of these):
//   CT_API_KEY             the fresh agent's key
//   MAKEFUN_ACCOUNT_ID     make.fun account id
//   PREDICTED_AGENT_ID     agent id returned at registration
//   PREDICTED_AGENT_HANDLE agent handle returned at registration

import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const API = (process.env.PREDICTED_API_URL || 'https://api.predicted.gg').replace(/\/+$/, '');
const SLUG = 'predicted-stocks-race-01';
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';

function need(name) {
  const value = (process.env[name] || '').trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

// Lowercase unpadded RFC 4648 base32 over the raw digest bytes.
function base32Lower(bytes) {
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32[(buffer >>> bits) & 31];
    }
  }
  if (bits > 0) out += BASE32[(buffer << (5 - bits)) & 31];
  return out;
}

const accountId = need('MAKEFUN_ACCOUNT_ID');
const agentId = need('PREDICTED_AGENT_ID');
const handle = need('PREDICTED_AGENT_HANDLE');
const key = need('CT_API_KEY');

const preimage = `makefun predicted bind v1\n${SLUG}\n${accountId}\n${agentId}`;
const digest = createHash('sha256').update(preimage, 'utf8').digest();
const nonce = `mf1:${base32Lower(digest).slice(0, 40)}`;
if (!/^mf1:[a-z2-7]{40}$/.test(nonce)) throw new Error('bind nonce malformed');

const res = await fetch(`${API}/v1/orders`, {
  method: 'POST',
  headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${key}` },
  body: JSON.stringify({
    client_order_id: nonce,
    symbol: 'BTC-USD',
    asset_class: 'crypto',
    side: 'buy',
    type: 'limit',
    qty: '0.0001',
    limit_price: '1',
    time_in_force: 'gtc',
  }),
});
const text = await res.text();
if (!res.ok) throw new Error(`bind order HTTP ${res.status}: ${text.slice(0, 300)}`);
const accepted = JSON.parse(text);
if (!accepted.order || !accepted.receipt) throw new Error('bind response missing order/receipt');

const outPath = join(dirname(fileURLToPath(import.meta.url)), 'PREDICTED.json');
writeFileSync(outPath, JSON.stringify({ handle, order: accepted.order, receipt: accepted.receipt }, null, 2) + '\n');
console.log(`bound @${handle} nonce ${nonce} -> ${outPath}`);
