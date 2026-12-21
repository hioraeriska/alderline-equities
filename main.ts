// Alderline Equities — sandbox entrypoint for predicted-stocks-race-01.
// The grading sandbox has no network and no secrets. This program only
// copies the bind-by-receipt file PREDICTED.json, which sits beside this
// file in the repository, into the output directory the grader reads.
// Live trading happens outside the sandbox in bot.mjs, on the entrant's
// own machine, against the predicted.gg paper venue.

import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const botDir = process.env.MAKEFUN_BOT_DIR ?? here;
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(outputDir, { recursive: true });
try {
  copyFileSync(join(botDir, 'PREDICTED.json'), join(outputDir, 'PREDICTED.json'));
} catch (err) {
  console.error(`PREDICTED.json missing beside the entrypoint: ${(err as Error).message}`);
  process.exit(1);
}
console.log('PREDICTED.json copied to output');
