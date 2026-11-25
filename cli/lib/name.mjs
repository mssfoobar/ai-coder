// The tool's name. Not yet confirmed (the alternative is `aikit`), so the program
// name, the extension prefix and the environment variable prefix all derive from
// this one constant, and a rename is this one edit.
export const NAME = 'aic';
export const VERSION = '0.0.0';

export const EXTENSION_PREFIX = `${NAME}-`;
export const ENV_PREFIX = `${NAME.toUpperCase()}_`;
export const envName = (key) => `${ENV_PREFIX}${key}`;
