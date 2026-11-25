// The tool's name, `aikit` (AI Kit). The program name, the extension prefix and
// the environment variable prefix all derive from this one constant.
export const NAME = 'aikit';
export const VERSION = '0.0.0';

export const EXTENSION_PREFIX = `${NAME}-`;
export const ENV_PREFIX = `${NAME.toUpperCase()}_`;
export const envName = (key) => `${ENV_PREFIX}${key}`;
