// The plug: a command that is not built in runs `<name>-<command>` from PATH,
// the way git runs `git-<command>`. There is no plugin framework. An extension,
// in any language, reaches the shared helpers by running the host's own
// subcommands, which print JSON (`aikit hash <dir>`): the host tells it where
// it is in the BIN variable.
import { spawnSync } from 'node:child_process';
import { accessSync, constants, readdirSync, statSync } from 'node:fs';
import { constants as os } from 'node:os';
import { delimiter, join } from 'node:path';
import { EXTENSION_PREFIX, envName, VERSION } from './name.mjs';

export const COMMAND_NAME = /^[a-z0-9-]+$/;

function isExecutableFile(path) {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

const pathDirs = (env) => (env.PATH ?? '').split(delimiter).filter(Boolean);

export function findExtension(command, env = process.env) {
  for (const dir of pathDirs(env)) {
    const file = join(dir, `${EXTENSION_PREFIX}${command}`);
    if (isExecutableFile(file)) return file;
  }
  return null;
}

export function listExtensions(env = process.env) {
  const found = new Set();
  for (const dir of pathDirs(env)) {
    let names = [];
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const n of names) {
      const command = n.slice(EXTENSION_PREFIX.length);
      if (n.startsWith(EXTENSION_PREFIX) && COMMAND_NAME.test(command) && isExecutableFile(join(dir, n))) found.add(command);
    }
  }
  return [...found].sort();
}

// Runs the extension with the same standard streams and returns the exit code
// to leave with. A signal becomes 128 + its number, as a shell reports it.
// `hostBin` is the host's own executable, which the extension runs for a helper.
export function runExtension(file, args, hostBin, env = process.env) {
  const r = spawnSync(file, args, {
    stdio: 'inherit',
    env: { ...env, [envName('VERSION')]: VERSION, [envName('BIN')]: hostBin },
  });
  if (r.error) throw new Error(`${file} could not run: ${r.error.message}`);
  if (r.signal) return 128 + (os.signals[r.signal] ?? 0);
  return r.status;
}
