#!/usr/bin/env node
// The entry point: built-in commands first, then the plug.
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { buildBundle } from '../lib/bundle.mjs';
import { importBundle } from '../lib/import.mjs';
import { NAME, VERSION, envName, EXTENSION_PREFIX } from '../lib/name.mjs';
import { COMMAND_NAME, findExtension, listExtensions, runExtension } from '../lib/plug.mjs';

const BUILT_INS = {
  skills: {
    bundle: {
      usage: 'skills bundle --manifest <file> --version <vX.Y.Z> --out <dir> [--write-hashes]',
      options: { manifest: { type: 'string' }, version: { type: 'string' }, out: { type: 'string' }, 'write-hashes': { type: 'boolean' } },
      required: ['manifest', 'version', 'out'],
      run: (o) => {
        const r = buildBundle({
          manifestFile: resolve(o.manifest), version: o.version, outDir: resolve(o.out), writeHashes: o['write-hashes'] === true,
          scanner: process.env[envName('SCANNER')] || undefined, log: (line) => console.log(line),
        });
        console.log(`wrote ${r.file} (${r.size} bytes)`);
        for (const e of r.entries) console.log(`  ${e.name}  ${e.size}`);
      },
    },
  },
  mirror: {
    import: {
      usage: 'mirror import <bundle file> --to <git address of the site\'s repository>',
      options: { to: { type: 'string' } },
      required: ['to'],
      positionals: 1,
      run: (o, [file]) => {
        const r = importBundle({ file: resolve(file), to: o.to });
        for (const line of r.lines) console.log(line);
      },
    },
  },
};

function help() {
  const lines = [`Usage: ${NAME} <command> [options]`, '', 'Built-in commands:'];
  for (const [group, subs] of Object.entries(BUILT_INS)) for (const sub of Object.values(subs)) lines.push(`  ${NAME} ${sub.usage}`);
  lines.push('', `Any other command runs ${EXTENSION_PREFIX}<command> from PATH. Extensions found on PATH:`);
  const found = listExtensions();
  lines.push(...(found.length ? found.map((e) => `  ${e}`) : ['  (none)']), '');
  return lines.join('\n');
}

function fail(message, code = 1) {
  process.stderr.write(`${NAME}: ${message}\n`);
  process.exit(code);
}

function runBuiltIn(group, args) {
  const [subName, ...rest] = args;
  const sub = BUILT_INS[group][subName];
  if (!sub || rest.includes('--help')) {
    process.stdout.write(`${Object.values(BUILT_INS[group]).map((s) => `Usage: ${NAME} ${s.usage}`).join('\n')}\n`);
    process.exit(sub || subName === '--help' || subName === undefined ? 0 : 2);
  }
  let parsed;
  try {
    parsed = parseArgs({ args: rest, options: sub.options, allowPositionals: true, strict: true });
  } catch (error) {
    fail(`${error.message}\nUsage: ${NAME} ${sub.usage}`, 2);
  }
  const missing = sub.required.filter((k) => parsed.values[k] === undefined);
  if (missing.length || parsed.positionals.length !== (sub.positionals ?? 0)) fail(`Usage: ${NAME} ${sub.usage}`, 2);
  try {
    sub.run(parsed.values, parsed.positionals);
  } catch (error) {
    fail(error.message);
  }
}

const [command, ...args] = process.argv.slice(2);
if (command === undefined || command === '--help' || command === '-h' || command === 'help') {
  process.stdout.write(help());
} else if (command === '--version') {
  console.log(`${NAME} ${VERSION}`);
} else if (Object.hasOwn(BUILT_INS, command)) {
  runBuiltIn(command, args);
} else if (!COMMAND_NAME.test(command)) {
  fail(`${JSON.stringify(command)} is not a valid command name (lowercase letters, digits and "-" only)`, 2);
} else {
  const file = findExtension(command);
  if (!file) fail(`${EXTENSION_PREFIX}${command} is not installed (no executable of that name on PATH)`);
  try {
    process.exitCode = runExtension(file, args);
  } catch (error) {
    fail(error.message);
  }
}
