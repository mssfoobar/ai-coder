#!/usr/bin/env node
// The known-good solution, as a stand-in for `claude -p`: the minimum run,
// deciding each item as this case's answer key says (see lib/minimum-oracle.mjs).
import { minimumOracle } from '../../../lib/minimum-oracle.mjs';

await minimumOracle(new URL('../tests/answer-key.json', import.meta.url));
