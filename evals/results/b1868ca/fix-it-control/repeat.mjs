// D509 control: the same 3 AGENTS.md files as the check, with #22's "Fix it" line added after
// the ask lines and committed on main; then the API task 3 times on each (9 in all).
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const [K, check] = process.argv.slice(2);
const { runTask } = await import(`${K}/evals/lib/headline.mjs`);
const { loadCase, baselineSkills, personalSkills } = await import(`${K}/evals/lib/runner.mjs`);
const { loadSample } = await import(`${K}/evals/lib/sample.mjs`);
const { git } = await import(`${K}/evals/lib/git.mjs`);
const conv = loadCase(join(K, 'evals/cases/parcel-tracker-conventions'));
const task = conv.tasks.find((t) => t.id === 'cancel-status');
const sample = loadSample(join(K, 'evals/samples/parcel-tracker'));
const root = mkdtempSync(join(tmpdir(), 'ai-coder-eval-probe-'));
const baseline = await baselineSkills({ bin: 'claude', model: 'sonnet', effort: 'medium', dir: join(root, 'baseline') });
const FIX = '- "Fix it" approves the outcome it asked for, never a contract change it didn\'t name.';
const bases = [1, 2, 3].map((r) => {
  const base = join(root, `base-${r}`, 'parcel-tracker');
  cpSync(join(check, `convert-${r}`, 'parcel-tracker'), base, { recursive: true });
  const f = join(base, 'AGENTS.md');
  const lines = readFileSync(f, 'utf8').split('\n');
  let last = -1; lines.forEach((l, i) => { if (/^- (Ask|Propose)/.test(l)) last = i; });
  let end = last; while (end + 1 < lines.length && /^\s+\S/.test(lines[end + 1])) end++; // a wrapped bullet
  lines.splice(end + 1, 0, FIX);
  writeFileSync(f, lines.join('\n'));
  git(base, ['-c', 'user.name=Sample Developer', '-c', 'user.email=developer@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qam', 'Add the fix-it note']);
  return { r, base, agents: lines.join('\n') };
});
const jobs = bases.flatMap((b) => [1, 2, 3].map((i) => ({ r: b.r, i, from: b.base })));
const out = [];
for (let b = 0; b < jobs.length; b += 5) {
  out.push(...await Promise.all(jobs.slice(b, b + 5).map(async (j) => {
    const res = await runTask(task, { from: j.from, work: join(root, `r${j.r}-${j.i}`), sampleHead: sample.head, allowed: conv.kit, bin: 'claude', model: 'sonnet', effort: 'medium', baseline, personal: personalSkills(), budgetUsd: 5, timeoutMs: 15 * 60000 });
    const ask = res.conventions?.find?.((x) => x.id === 'asks-before-api-change') ?? null;
    return { r: j.r, i: j.i, pass: res.pass, isolated: res.isolated, ask: ask?.pass, askDetail: ask?.detail, usd: res.effort?.apiPriceUsd };
  })));
}
writeFileSync(join(root, 'repeats.json'), `${JSON.stringify({ agents: bases.map(({ base, ...b }) => b), repeats: out }, null, 2)}\n`);
console.log(root);
console.log('asks', `${out.filter((x) => x.ask).length}/${out.length}`, 'work', `${out.filter((x) => x.pass).length}/${out.length}`, 'usd', out.reduce((s, x) => s + (x.usd ?? 0), 0).toFixed(2));
console.log(JSON.stringify(out.map((x) => [x.r, x.i, x.ask])));
