// The cases install the kit by folder name, so a case that still named an old
// skill would install the pointer left at the old name and measure that.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { readRenamedTo } from '../../cli/lib/manifest.mjs';

const EVALS = join(import.meta.dirname, '..');
const SKILLS = join(EVALS, '..', 'agents', 'skills');

test('no case\'s kit or step installs names a pointer left at a renamed skill\'s old name', () => {
  let checked = 0;
  for (const name of readdirSync(join(EVALS, 'cases'))) {
    const file = join(EVALS, 'cases', name, 'case.json');
    if (!existsSync(file)) continue;
    const c = JSON.parse(readFileSync(file, 'utf8'));
    for (const skill of [...(c.kit ?? []), ...(c.steps ?? []).flatMap((s) => s.installs ?? [])]) {
      const own = join(SKILLS, skill);
      if (!existsSync(join(own, 'SKILL.md'))) continue;
      checked++;
      const now = readRenamedTo(own);
      assert.equal(now, null, `${name} installs ${skill}, which was renamed to ${now}`);
    }
  }
  assert.ok(checked > 0, 'no case names one of the kit\'s own skills');
});
