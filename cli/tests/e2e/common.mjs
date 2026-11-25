// Shared by the two phases of the air-gap test.
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const offlineCacheDir = (dir) => join(dir, 'npm-cache');

// Bytes under a folder.
export function du(path) {
  const s = statSync(path);
  if (!s.isDirectory()) return s.size;
  return readdirSync(path).reduce((sum, name) => sum + du(join(path, name)), 0);
}
