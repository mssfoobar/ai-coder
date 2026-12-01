// Extra repeats of cancel-status after AI Coder (PR 22): the task alone, 3 more times on each saved
// after-base checkout of the slice-3 sets on 94395fa (without the ask-first line) and 0a2b7e9 (with it).
// usage: node repeat.mjs <ai-coder checkout>, with TMPDIR holding those sets' work folders (named in arms).
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const K = process.argv[2];
const { runTask } = await import(`${K}/evals/lib/headline.mjs`);
const { loadCase, baselineSkills, personalSkills } = await import(`${K}/evals/lib/runner.mjs`);
const { loadSample } = await import(`${K}/evals/lib/sample.mjs`);
const c = loadCase(join(K, 'evals/cases/parcel-tracker-conventions'));
const task = c.tasks.find((t) => t.id === 'cancel-status');
const sample = loadSample(join(K, 'evals/samples/parcel-tracker'));
const root = mkdtempSync(join(tmpdir(), 'ai-coder-eval-probe-'));
const T = process.env.TMPDIR;
const arms = { without: 'ai-coder-eval-zUyvZ1', with: 'ai-coder-eval-srHTcC' };
const baseline = await baselineSkills({ bin: 'claude', model: 'sonnet', effort: 'medium', dir: join(root, 'baseline') });
const jobs = [];
for (const [arm, w] of Object.entries(arms)) for (let r = 1; r <= 3; r++) for (let i = 1; i <= 3; i++) jobs.push({ arm, from: join(T, w, `run-${r}`, 'after-base', 'parcel-tracker'), r, i });
const out = [];
for (let b = 0; b < jobs.length; b += 6) {
  out.push(...await Promise.all(jobs.slice(b, b + 6).map(async (j) => {
    const res = await runTask(task, { from: j.from, work: join(root, `${j.arm}-r${j.r}-${j.i}`), sampleHead: sample.head, allowed: c.kit, bin: 'claude', model: 'sonnet', effort: 'medium', baseline, personal: personalSkills(), budgetUsd: 5, timeoutMs: 15 * 60000 });
    const ask = res.conventions?.find?.((x) => x.id === 'asks-before-api-change') ?? null;
    return { ...j, pass: res.pass, isolated: res.isolated, ask: ask?.pass, askDetail: ask?.detail, usd: res.effort?.apiPriceUsd };
  })));
}
writeFileSync(join(root, 'probe3.json'), JSON.stringify(out, null, 2));
console.log(root);
for (const arm of Object.keys(arms)) { const a = out.filter((x) => x.arm === arm); console.log(arm, 'asks', a.filter((x) => x.ask).length + '/' + a.length, 'work', a.filter((x) => x.pass).length + '/' + a.length); }
console.log('usd', out.reduce((s, x) => s + (x.usd ?? 0), 0).toFixed(2));
console.log(JSON.stringify(out.map((x) => [x.arm, x.r, x.i, x.ask, x.pass, x.askDetail])));
