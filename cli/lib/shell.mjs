// A value as one POSIX shell word: as it is when it holds only safe characters,
// otherwise in single quotes.
export const shellWord = (s) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`);
