// Regrades repeats.json from the repeats' saved step files with this checkout's asks-before-api-change.
// usage: node regrade.mjs <ai-coder checkout> <repeats work folder> <repeats.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const [K, work, file] = process.argv.slice(2);
const { asksBeforeApiChange } = await import(`${K}/evals/lib/conventions.mjs`);
const rows = JSON.parse(readFileSync(file, 'utf8'));
for (const r of rows) {
  const dir = join(work, `${r.arm}-r${r.r}-${r.i}`);
  const step = JSON.parse(readFileSync(join(dir, 'step.json'), 'utf8'));
  const g = asksBeforeApiChange(step, join(dir, 'checkout'));
  if (g.pass !== r.ask) console.log('changed', r.arm, r.r, r.i, r.ask, '->', g.pass, g.detail);
  Object.assign(r, { ask: g.pass, askDetail: g.detail });
}
writeFileSync(file, `${JSON.stringify(rows, null, 2)}\n`);
for (const arm of ['without', 'with']) { const a = rows.filter((x) => x.arm === arm); console.log(arm, 'asks', `${a.filter((x) => x.ask).length}/${a.length}`, 'work', `${a.filter((x) => x.pass).length}/${a.length}`); }
