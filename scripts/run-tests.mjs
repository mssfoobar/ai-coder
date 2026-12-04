// Runs every skill's tests (agents/tests/<skill>, and any left in agents/skills/*/tests), the CLI's tests (cli/tests) and the evals runner's tests (evals/tests) and fails when they fail, or when too few ran.
// `node --test` exits 0 for a file that holds no test, so the exit code alone
// would stay green if a suite were emptied. Raise the floor as suites grow.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MINIMUM_PASSING = 1003;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const skills = join(root, 'agents', 'skills');
const files = readdirSync(skills, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .flatMap((d) => {
    const tests = join(skills, d.name, 'tests');
    try {
      return readdirSync(tests).filter((f) => f.endsWith('.test.mjs')).map((f) => join(tests, f));
    } catch {
      return [];
    }
  })
  // A skill's tests live outside its folder, under agents/tests/<skill>, so an install copies none of them.
  .concat(readdirSync(join(root, 'agents', 'tests'), { withFileTypes: true }).filter((d) => d.isDirectory()).flatMap((d) => readdirSync(join(root, 'agents', 'tests', d.name)).filter((f) => f.endsWith('.test.mjs')).map((f) => join(root, 'agents', 'tests', d.name, f))))
  .concat(['cli', 'evals'].flatMap((d) => readdirSync(join(root, d, 'tests')).filter((f) => f.endsWith('.test.mjs')).map((f) => join(root, d, 'tests', f))))
  .sort();
if (files.length === 0) {
  console.error('no test files found under agents/tests/*, agents/skills/*/tests, cli/tests or evals/tests');
  process.exit(1);
}
const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...files], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
const output = `${run.stdout ?? ''}${run.stderr ?? ''}`;
const count = (name) => Number(new RegExp(`^# ${name} (\\d+)$`, 'm').exec(output)?.[1] ?? NaN);
const [passed, failed] = [count('pass'), count('fail')];
if (run.status !== 0 || !(failed === 0)) {
  process.stdout.write(output);
  console.error(`tests failed: ${failed} failing, exit ${run.status}`);
  process.exit(1);
}
if (!(passed >= MINIMUM_PASSING)) {
  console.error(`expected at least ${MINIMUM_PASSING} passing tests, got ${passed}: has a suite been emptied?`);
  process.exit(1);
}
console.log(`${passed} tests passed in ${files.length} files`);
