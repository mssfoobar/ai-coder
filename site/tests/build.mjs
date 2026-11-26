// Shared helpers for the tests: they read the built site in site/build/, so run `npm run build` first.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const site = join(dirname(fileURLToPath(import.meta.url)), '..');
export const build = join(site, 'build');

export function requireBuild() {
  if (!existsSync(join(build, 'index.html'))) {
    throw new Error(`no build in ${build}: run \`npm run build\` before \`npm test\``);
  }
}

export function builtFiles(extension) {
  return readdirSync(build, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(extension))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

export const read = (file) => readFileSync(file, 'utf8');
export const shown = (file) => relative(build, file);
