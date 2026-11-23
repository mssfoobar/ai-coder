// Public API of the agentic readiness helper. Deterministic, Node built-ins
// only; it reads tracked files and never runs the assessed project. Run
// directly, it is the `draft` command, which wraps createReport, the `report`
// command, which wraps finishReport, the `render` command, which re-renders a
// finished report, and the `criteria` command (lib/cli.mjs).
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { main } from './lib/cli.mjs';
import { loadTable, tableSha256 } from './lib/table.mjs';

export { checkTable, loadTable, TABLE_PATH, tableSha256 } from './lib/table.mjs';
export { scopeTree } from './lib/scope.mjs';
export { buildInventory, selectApplications, SelectionError } from './lib/inventory.mjs';
export { AXES, displayScore, expectedEntries, levelFor, meanRate, scoreAxis, scoreReport } from './lib/score.mjs';
export { computeMechanics, createReport, SCHEMA_VERSION } from './lib/report.mjs';
export { validateReport } from './lib/validate.mjs';
export { BAND_RULE, LEVEL_RULE, renderMarkdown } from './lib/render.mjs';
export { finishReport, REPORT_FILES } from './lib/finish.mjs';
export { EMBEDDED_ID, renderHtml } from './lib/html.mjs';
export { renderErrors } from './lib/renderable.mjs';
export { INDEX_FILES } from './lib/history-index.mjs';
export { compareReports } from './lib/compare.mjs';
export { markdownText, redactReport, redactSecrets } from './lib/redact.mjs';
export { normaliseRemote } from './lib/repository.mjs';
export { gitTree } from './lib/tree.mjs';

// realpath both sides: argv[1] is not resolved through a symlinked path, but
// import.meta.url is, and a mismatch would skip the command silently. argv[1]
// is '-' when the module is imported from a stdin script, so a path that does
// not resolve simply means the command was not invoked.
function invokedAsCommand() {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}
const asCommand = invokedAsCommand();

/** The bundled table; run as the command, a table that does not load is an error line, not a stack. */
function bundledTable() {
  try {
    return loadTable();
  } catch (err) {
    if (!asCommand) throw err;
    process.stderr.write(`cannot load the skill's criteria table: ${err.message}\n`);
    process.exit(1);
  }
  return null;
}

/** The bundled criteria table, loaded and frozen. */
export const TABLE = bundledTable();
/** The sha256 of the bundled criteria.json, as a finished report records it in provenance.table.sha256. */
export const TABLE_SHA256 = TABLE ? tableSha256(TABLE) : null;

if (asCommand) process.exitCode = main(process.argv.slice(2));
