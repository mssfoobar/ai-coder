// A run must test the kit, not the developer's own set-up. The baseline is
// what a session with the run's flags loads in an empty folder: Claude Code's
// bundled skills. A run's session may load those, the kit's and the sample's,
// nothing else; and no personal skill may show even in the baseline.

// `optional`: skills the sample itself holds (a team's own), which may load
// but need not.
export function isolationErrors({ init, baseline, allowed, personal, optional = [] }) {
  const errors = [];
  if (!init) return ['the session printed no init event'];
  if (init.apiKeySource && init.apiKeySource !== 'none') errors.push(`the session used an API key (${init.apiKeySource}); runs use the subscription login only`);
  const skills = init.skills ?? [];
  const bundled = new Set(baseline ?? []);
  const leaked = [...bundled].filter((s) => personal.includes(s));
  if (leaked.length) errors.push(`personal skills load even in an empty folder: ${leaked.join(', ')}`);
  const outside = skills.filter((s) => !bundled.has(s) && !allowed.includes(s) && !optional.includes(s));
  if (outside.length) errors.push(`skills outside the kit and the sample loaded: ${outside.join(', ')}`);
  const missing = allowed.filter((s) => !skills.includes(s));
  if (missing.length) errors.push(`kit skills did not load: ${missing.join(', ')}`);
  return errors;
}
