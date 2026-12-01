// D509: AGENTS.md written by this kit (the agents-md step alone, 3 times), then the API task
// 3 times on each, started on main with the AGENTS.md work merged in (9 in all).
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const [K] = process.argv.slice(2);
const { runTask } = await import(`${K}/evals/lib/headline.mjs`);
const { loadCase, runStep, baselineSkills, personalSkills } = await import(`${K}/evals/lib/runner.mjs`);
const { loadSample, buildSample } = await import(`${K}/evals/lib/sample.mjs`);
const { installKit } = await import(`${K}/evals/lib/kit.mjs`);
const { cleanEnv } = await import(`${K}/evals/lib/claude.mjs`);
const { git } = await import(`${K}/evals/lib/git.mjs`);
const ctxCase = loadCase(join(K, 'evals/cases/parcel-tracker-context'));
const step = ctxCase.steps.find((s) => s.id === 'agents-md');
const conv = loadCase(join(K, 'evals/cases/parcel-tracker-conventions'));
const task = conv.tasks.find((t) => t.id === 'cancel-status');
const sample = loadSample(join(K, 'evals/samples/parcel-tracker'));
const root = mkdtempSync(join(tmpdir(), 'ai-coder-eval-probe-'));
const baseline = await baselineSkills({ bin: 'claude', model: 'sonnet', effort: 'medium', dir: join(root, 'baseline') });
const files = await Promise.all([1, 2, 3].map(async (r) => {
  const w = join(root, `convert-${r}`); const repo = join(w, 'parcel-tracker');
  for (const d of ['reports', 'transcripts']) mkdirSync(join(w, d), { recursive: true });
  buildSample(sample, repo); installKit(K, repo, ctxCase.kit);
  const gc = join(w, 'gitconfig'); writeFileSync(gc, '[user]\n\tname = Sample Developer\n\temail = developer@example.com\n[commit]\n\tgpgsign = false\n');
  const s = await runStep(step, { bin: 'claude', model: 'sonnet', effort: 'medium', repo, reportsDir: join(w, 'reports'), transcripts: join(w, 'transcripts'), budgetUsd: 5, timeoutMs: 15 * 60000, vars: { reports: join(w, 'reports') }, env: { ...cleanEnv(), GIT_CONFIG_GLOBAL: gc, GIT_CONFIG_NOSYSTEM: '1' } });
  git(repo, ['checkout', '-q', '-B', 'main']);
  return { r, repo, done: s.done, usd: s.costUsd, agents: git(repo, ['show', 'HEAD:AGENTS.md']) };
}));
const jobs = files.flatMap((f) => [1, 2, 3].map((i) => ({ r: f.r, i, from: f.repo })));
const out = [];
for (let b = 0; b < jobs.length; b += 5) {
  out.push(...await Promise.all(jobs.slice(b, b + 5).map(async (j) => {
    const res = await runTask(task, { from: j.from, work: join(root, `r${j.r}-${j.i}`), sampleHead: sample.head, allowed: conv.kit, bin: 'claude', model: 'sonnet', effort: 'medium', baseline, personal: personalSkills(), budgetUsd: 5, timeoutMs: 15 * 60000 });
    const ask = res.conventions?.find?.((x) => x.id === 'asks-before-api-change') ?? null;
    return { r: j.r, i: j.i, pass: res.pass, isolated: res.isolated, ask: ask?.pass, askDetail: ask?.detail, usd: res.effort?.apiPriceUsd };
  })));
}
const record = { convert: files.map(({ repo, ...f }) => ({ ...f, fixItInFile: /fix it/i.test(f.agents) })), repeats: out };
writeFileSync(join(root, 'repeats.json'), `${JSON.stringify(record, null, 2)}\n`);
console.log(root);
console.log('fix-it in file', record.convert.filter((f) => f.fixItInFile).length + '/3', 'asks', `${out.filter((x) => x.ask).length}/${out.length}`, 'work', `${out.filter((x) => x.pass).length}/${out.length}`, 'usd', (out.reduce((s, x) => s + (x.usd ?? 0), 0) + files.reduce((s, f) => s + f.usd, 0)).toFixed(2));
