// The scripted developer. Each answer may name a pattern the agent's last
// message must match; the first unused answer that fits is the reply. No
// fitting answer means the developer has nothing to say, and the step ends.

export function pickAnswer(answers, used, text) {
  return answers.findIndex((a, i) => !used.has(i) && (!a.when || new RegExp(a.when, 'i').test(text)));
}

/** Fill {name} placeholders (the reports folder) in an answer. */
export function fill(template, vars) {
  return template.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
}
