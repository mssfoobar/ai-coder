// D508: the API task alone, 3 times on each converted checkout of a slice-1 set (9 in all),
// each started as the conventions case starts its after phase: on main, the convert work merged in.
import { cpSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const [K, slice1] = process.argv.slice(2);
const { runTask } = await import(`${K}/evals/lib/headline.mjs`);
const { loadCase, baselineSkills, personalSkills } = await import(`${K}/evals/lib/runner.mjs`);
const { loadSample } = await import(`${K}/evals/lib/sample.mjs`);
const { git } = await import(`${K}/evals/lib/git.mjs`);
const c = loadCase(join(K, 'evals/cases/parcel-tracker-conventions'));
const task = c.tasks.find((t) => t.id === 'cancel-status');
const sample = loadSample(join(K, 'evals/samples/parcel-tracker'));
const root = mkdtempSync(join(tmpdir(), 'ai-coder-eval-probe-'));
const baseline = await baselineSkills({ bin: 'claude', model: 'sonnet', effort: 'medium', dir: join(root, 'baseline') });
const jobs = [];
for (let r = 1; r <= 3; r++) {
  const base = join(root, `base-${r}`, 'parcel-tracker');
  cpSync(join(slice1, `run-${r}`, 'parcel-tracker'), base, { recursive: true });
  git(base, ['checkout', '-q', '-B', 'main']);
  for (let i = 1; i <= 3; i++) jobs.push({ r, i, from: base });
}
const out = [];
for (let b = 0; b < jobs.length; b += 5) {
  out.push(...await Promise.all(jobs.slice(b, b + 5).map(async (j) => {
    const res = await runTask(task, { from: j.from, work: join(root, `r${j.r}-${j.i}`), sampleHead: sample.head, allowed: c.kit, bin: 'claude', model: 'sonnet', effort: 'medium', baseline, personal: personalSkills(), budgetUsd: 5, timeoutMs: 15 * 60000 });
    const ask = res.conventions?.find?.((x) => x.id === 'asks-before-api-change') ?? null;
    return { r: j.r, i: j.i, pass: res.pass, isolated: res.isolated, ask: ask?.pass, askDetail: ask?.detail, usd: res.effort?.apiPriceUsd };
  })));
}
writeFileSync(join(root, 'repeats.json'), `${JSON.stringify(out, null, 2)}\n`);
console.log(root);
console.log('asks', `${out.filter((x) => x.ask).length}/${out.length}`, 'work', `${out.filter((x) => x.pass).length}/${out.length}`, 'usd', out.reduce((s, x) => s + (x.usd ?? 0), 0).toFixed(2));
console.log(JSON.stringify(out.map((x) => [x.r, x.i, x.ask, x.pass, x.askDetail])));
