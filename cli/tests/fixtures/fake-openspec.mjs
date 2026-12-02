#!/usr/bin/env node
// Stands in for `npx -y @fission-ai/openspec@<v> init ...` in init's tests: it
// writes what OpenSpec's set-up writes (its settings, an .agents skill and a
// link to it from .claude/skills). FAKE_OPENSPEC_LOG receives the argv and
// OPENSPEC_TELEMETRY; FAKE_OPENSPEC_MODE=fail makes it fail.
import { appendFileSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
if (process.env.FAKE_OPENSPEC_LOG) appendFileSync(process.env.FAKE_OPENSPEC_LOG, `${JSON.stringify({ args, telemetry: process.env.OPENSPEC_TELEMETRY ?? null })}\n`);
if (process.env.FAKE_OPENSPEC_MODE === 'fail') {
  console.error('npm error 404 Not Found');
  process.exit(1);
}
const cwd = process.cwd();
mkdirSync(join(cwd, 'openspec', 'specs'), { recursive: true });
writeFileSync(join(cwd, 'openspec', 'config.yaml'), 'schema: spec-driven\n');
writeFileSync(join(cwd, 'openspec', 'specs', '.gitkeep'), '');
mkdirSync(join(cwd, '.agents', 'skills', 'openspec-explore'), { recursive: true });
writeFileSync(join(cwd, '.agents', 'skills', 'openspec-explore', 'SKILL.md'), '---\nname: openspec-explore\ndescription: Explore.\n---\n\nbody\n');
mkdirSync(join(cwd, '.claude', 'skills'), { recursive: true });
symlinkSync('../../.agents/skills/openspec-explore', join(cwd, '.claude', 'skills', 'openspec-explore'));
console.log('OpenSpec Setup Complete');
