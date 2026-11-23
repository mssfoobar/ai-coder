// Scores and levels (spec: Scoring and levels, table 2.0).
//
// A criterion's score is the fraction of its counted entries that passed. An
// entry is counted unless it was skipped as does-not-apply; an unreachability
// skip is counted as not passing, so an audit that cannot see a criterion never
// gains from it. A pass rate is the mean of criterion scores, kept as an exact
// fraction: the level and every displayed percentage come from the fraction,
// never from a floating-point mean, so a rate cannot land on the wrong side of
// a band edge because of summation order.

import { displayOf } from './report-text.mjs';

export { displayOf } from './report-text.mjs';
/** The one score a report carries. Table 1.0 has no second axis. */
export const AXES = Object.freeze(['general']);
const TAGS = ['tree', 'history', 'forge'];

const gcd = (a, b) => {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y) [x, y] = [y, x % y];
  return x;
};

/** One percentage, rounded half-up to one decimal place, from pass and fail counts. */
export function displayScore(pass, fail) {
  const total = pass + fail;
  if (total === 0) return null;
  return displayOf(BigInt(pass), BigInt(total));
}

/** The level for an exact rate: 1 below 20%, 2 from 20%, 3 from 40%, 4 from 60%, 5 from 80%. */
export function levelFor(num, den) {
  return Math.min(5, Number((BigInt(num) * 5n) / BigInt(den)) + 1);
}

/** Mean of criterion scores ({passed, counted}) as an exact, reduced rate with its display string. */
export function meanRate(scores) {
  if (scores.length === 0) return null;
  let num = 0n;
  let den = 1n;
  for (const { passed, counted } of scores) {
    num = num * BigInt(counted) + BigInt(passed) * den;
    den *= BigInt(counted);
    const g = gcd(num, den) || 1n;
    num /= g;
    den /= g;
  }
  den *= BigInt(scores.length);
  const g = gcd(num, den) || 1n;
  num /= g;
  den /= g;
  return { num: Number(num), den: Number(den), display: displayOf(num, den) };
}

/** The entries a report expects: one per repo criterion, one per selected app per app criterion. */
export function expectedEntries(table, selected) {
  const out = [];
  for (const c of table.criteria) {
    if (c.scope === 'repo') out.push({ criterion: c.id, app: null });
    else for (const app of selected) out.push({ criterion: c.id, app });
  }
  return out;
}

/** Identity of one verdict entry: a criterion, and its application for application scope. */
export const entryKey = (criterion, app) => `${criterion}::${app ?? ''}`;

const bytes = (x) => Buffer.from(x ?? '');
const byEntry = (a, b) => Buffer.compare(bytes(a.criterion), bytes(b.criterion)) || Buffer.compare(bytes(a.app), bytes(b.app));

/** Adds one verdict entry to the running tallies. */
function count(t, c, e, v) {
  const entry = t.perCriterion.get(c.id) ?? { passed: 0, counted: 0 };
  t.perCriterion.set(c.id, entry);
  if (v?.result === 'PASS' || v?.result === 'FAIL') {
    const field = v.result === 'PASS' ? 'pass' : 'fail';
    t.counts[field] += 1;
    t.counts[c.scope][field] += 1;
    entry.counted += 1;
    if (field === 'pass') entry.passed += 1;
    t.tags[c.tag] += 1;
    return;
  }
  if (v?.result === 'SKIP') countSkip(t, c, e, entry, v.skip ?? {});
}

/** A skip is listed; an unreachability skip is also counted, as not passing. */
function countSkip(t, c, e, entry, skip) {
  const kind = skip.kind ?? null;
  const system = skip.system ?? null;
  t.skips.push({ criterion: e.criterion, app: e.app, kind, system });
  if (kind !== 'unreachability') return;
  entry.counted += 1;
  t.tags[c.tag] += 1;
  const seen = t.unreachable.get(c.id) ?? { criterion: c.id, entries: 0, system };
  seen.entries += 1;
  t.unreachable.set(c.id, seen);
}

/** Tallies the verdicts: per-criterion passed/counted, entry counts, skips, tags, unreachable criteria. */
function tally(table, selected, verdicts) {
  const byKey = new Map(verdicts.map((v) => [entryKey(v.criterion, v.app), v]));
  const criteria = new Map(table.criteria.map((c) => [c.id, c]));
  const t = {
    perCriterion: new Map(),
    counts: { pass: 0, fail: 0, repo: { pass: 0, fail: 0 }, app: { pass: 0, fail: 0 } },
    tags: Object.fromEntries(TAGS.map((tag) => [tag, 0])),
    skips: [],
    unreachable: new Map(),
  };
  for (const e of expectedEntries(table, selected)) count(t, criteria.get(e.criterion), e, byKey.get(entryKey(e.criterion, e.app)));
  return t;
}

const rateOver = (ids, perCriterion) => meanRate(ids.map((id) => perCriterion.get(id)).filter((s) => s && s.counted > 0));

function partOf(scope, axisCriteria, t) {
  const ids = axisCriteria.filter((c) => c.scope === scope).map((c) => c.id);
  return {
    rate: rateOver(ids, t.perCriterion),
    criteria: ids.filter((id) => t.perCriterion.get(id)?.counted > 0).length,
    pass: t.counts[scope].pass,
    fail: t.counts[scope].fail,
  };
}

/**
 * Score the verdicts. Returns null when no criterion has a counted entry: no
 * pass rate, no level.
 */
export function scoreAxis({ table, selected, verdicts }) {
  const t = tally(table, selected, verdicts);
  const axisCriteria = table.criteria;
  const scored = axisCriteria.filter((c) => t.perCriterion.get(c.id)?.counted > 0);
  if (scored.length === 0) return null;
  const rate = rateOver(scored.map((c) => c.id), t.perCriterion);
  const groups = [...new Set(axisCriteria.map((c) => c.group))];
  const over = (pick) => rateOver(axisCriteria.filter(pick).map((c) => c.id), t.perCriterion);
  const score = {
    rate,
    level: levelFor(rate.num, rate.den),
    criteria: Object.fromEntries(scored.map((c) => [c.id, t.perCriterion.get(c.id)])),
    categories: Object.fromEntries(groups.map((g) => [g, over((c) => c.group === g)])),
    couldNotCheck: [...t.unreachable.values()].sort(byEntry),
    pass: t.counts.pass,
    fail: t.counts.fail,
    skips: t.skips.sort(byEntry),
    tags: t.tags,
  };
  score.parts = { repo: partOf('repo', axisCriteria, t), app: partOf('app', axisCriteria, t) };
  return score;
}

const SELECTED = new Set(['all-sampleable', 'developer-selected']);

/**
 * The report's scores: `{ general }`.
 * `selected` defaults to the report's own labels; validation passes the
 * helper's recomputed selection so a relabelled inventory cannot move a score.
 */
export function scoreReport(report, table, selected = report.inventory.filter((a) => SELECTED.has(a.selection)).map((a) => a.id)) {
  return { general: scoreAxis({ table, selected, verdicts: report.verdicts }) };
}
