#!/usr/bin/env node
// The case's graders, in Harbor's shape: given a finished run's folder, run
// the checks and write the score to reward.json there (see lib/regrade.mjs).
//
//   node evals/cases/<case>/tests/test.mjs <run folder> [--result <file>]
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { regrade } from '../../../lib/regrade.mjs';

process.exit(await regrade(resolve(dirname(fileURLToPath(import.meta.url)), '..'), process.argv.slice(2)));
