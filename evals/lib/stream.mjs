// Reads the events `claude -p --output-format stream-json --verbose` prints,
// one JSON object a line.

export function parseStream(text) {
  const events = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      // a line that is not JSON (a warning) is not an event
    }
  }
  const init = events.find((e) => e.type === 'system' && e.subtype === 'init') ?? null;
  const result = events.findLast((e) => e.type === 'result') ?? null;
  const toolUses = events
    .filter((e) => e.type === 'assistant')
    .flatMap((e) => e.message?.content ?? [])
    .filter((c) => c.type === 'tool_use')
    .map((c) => ({ name: c.name, input: c.input ?? {} }));
  const texts = events.filter((e) => e.type === 'assistant').flatMap((e) => e.message?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text);
  return { events, init, result, toolUses, text: result?.result ?? texts.at(-1) ?? '' };
}

const ZERO = Object.freeze({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });

/** The tokens one invocation used, from its result event. */
export function tokensOf(result) {
  const u = result?.usage ?? {};
  return { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0 };
}

/**
 * The tokens of an invocation that printed no result (it timed out or was
 * killed): the sum of the usage its assistant messages report. It can only
 * count what was printed, so the run marks its tokens incomplete.
 */
export function partialTokens(events) {
  const seen = new Set();
  const usages = events.filter((e) => e.type === 'assistant' && e.message?.usage).filter((e) => {
    const id = e.message.id ?? Symbol('message');
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  return addTokens(...usages.map((e) => tokensOf({ usage: e.message.usage })));
}

export function addTokens(...all) {
  return all.reduce((a, b) => ({ input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite }), { ...ZERO });
}
