// The README's install commands, which copy the assessment, turned into the commands that copy
// other skills of the kit: the same lines, with one copy line for each skill named. The line that
// removes a skill's own tests, when the README has one, is kept only for a skill that has a tests folder.
//
// It throws, which stops the build, when the README's commands change shape: when the copy line
// is gone, or when another line names the assessment. So a page never prints
// a command the kit does not give. It imports nothing, so a test can call it directly.

const ASSESSMENT = 'agent-readiness';
const COPY = `cp -R "$kit/agents/skills/${ASSESSMENT}" .claude/skills/`;
const CLEAN = `rm -rf .claude/skills/${ASSESSMENT}/tests`;

export function installCommandsFor(commands: string, skills: Record<string, { tests: boolean }>, names: string[]): string {
  const lines = commands.split('\n');
  // The line that removes the copy's tests is optional: a skill whose tests live outside its folder needs none.
  if (!lines.includes(COPY)) {
    throw new Error(`install commands: the README no longer holds the line "${COPY}"`);
  }
  const other = lines.find((line) => line !== COPY && line !== CLEAN && line.includes(ASSESSMENT));
  if (other) throw new Error(`install commands: the README has another line that names ${ASSESSMENT}: "${other}"`);
  if (names.length === 0) throw new Error('install commands: no skill was named');
  for (const name of names) {
    if (!Object.hasOwn(skills, name)) throw new Error(`install commands: "${name}" is not a skill of the kit`);
  }
  return lines
    .flatMap((line) => {
      if (line === COPY) return names.map((name) => COPY.replace(ASSESSMENT, name));
      if (line === CLEAN) return names.filter((name) => skills[name].tests).map((name) => CLEAN.replace(ASSESSMENT, name));
      return [line];
    })
    .join('\n');
}
