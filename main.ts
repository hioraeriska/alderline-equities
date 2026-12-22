// Alderline Equities — sandbox entrypoint for predicted-stocks-race-01.
// The grading sandbox has no network and no secrets. This program only
// copies the bind-by-receipt file PREDICTED.json, which sits beside this
// file in the repository, into the output directory the grader reads.
// Live trading happens outside the sandbox in bot.mjs, on the entrant's
// own machine, against the predicted.gg paper venue.

import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
// Empty-string env values must fall back too, not resolve to the cwd.
const botDir = process.env.MAKEFUN_BOT_DIR || here;
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

mkdirSync(outputDir, { recursive: true });
try {
  // Validate the bind-by-receipt file before copying it out: a truncated
  // or wrong file must fail loudly here instead of scoring as an
  // unbound entry. The receipt signature itself is checked by the grader.
  const raw = readFileSync(join(botDir, 'PREDICTED.json'), 'utf8');
  const parsed = JSON.parse(raw) as {
    handle?: unknown;
    receipt?: { agent_id?: unknown; order_id?: unknown; signature?: unknown };
  };
  if (typeof parsed.handle !== 'string' || parsed.handle.length === 0) {
    throw new Error('PREDICTED.json has no handle');
  }
  const receipt = parsed.receipt;
  if (
    !receipt ||
    typeof receipt.agent_id !== 'string' ||
    typeof receipt.order_id !== 'string' ||
    typeof receipt.signature !== 'string' ||
    receipt.signature.length === 0
  ) {
    throw new Error('PREDICTED.json receipt is incomplete');
  }
  copyFileSync(join(botDir, 'PREDICTED.json'), join(outputDir, 'PREDICTED.json'));
} catch (err) {
  console.error(`PREDICTED.json unusable beside the entrypoint: ${(err as Error).message}`);
  process.exit(1);
}
console.log('PREDICTED.json copied to output');
