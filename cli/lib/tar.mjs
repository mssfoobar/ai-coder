// The bundle file: a ustar archive of regular files only, written in one
// canonical form (mode 0644, owner 0, time 0). The reader accepts only that form:
// it parses the archive, writes it again and requires the same bytes, so a
// changed byte anywhere, padding included, is refused.
import { isInsidePath } from './manifest.mjs';

const BLOCK = 512;

function header(name, size) {
  const h = Buffer.alloc(BLOCK);
  const nameBytes = Buffer.from(name, 'utf8');
  if (nameBytes.length > 100) throw new Error(`tar: name too long: ${name}`);
  nameBytes.copy(h, 0);
  h.write('0000644\0', 100, 'ascii');
  h.write('0000000\0', 108, 'ascii');
  h.write('0000000\0', 116, 'ascii');
  h.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 'ascii');
  h.write('00000000000\0', 136, 'ascii');
  h.write('        ', 148, 'ascii');
  h.write('0', 156, 'ascii');
  h.write('ustar\0', 257, 'ascii');
  h.write('00', 263, 'ascii');
  let sum = 0;
  for (const byte of h) sum += byte;
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
  return h;
}

// entries: [{ name, data: Buffer }] in the order given.
export function writeTar(entries) {
  const parts = [];
  for (const { name, data } of entries) {
    parts.push(header(name, data.length), data);
    const pad = (BLOCK - (data.length % BLOCK)) % BLOCK;
    if (pad) parts.push(Buffer.alloc(pad));
  }
  parts.push(Buffer.alloc(BLOCK * 2));
  return Buffer.concat(parts);
}

export function readTar(buffer) {
  const entries = [];
  const names = new Set();
  let at = 0;
  while (at + BLOCK <= buffer.length) {
    const h = buffer.subarray(at, at + BLOCK);
    if (h.every((b) => b === 0)) break;
    const name = h.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '');
    const size = Number.parseInt(h.subarray(124, 136).toString('ascii'), 8);
    if (!Number.isSafeInteger(size) || size < 0 || at + BLOCK + size > buffer.length) throw new Error('bundle: damaged archive');
    if (!isInsidePath(name) || names.has(name)) throw new Error(`bundle: refused entry name ${JSON.stringify(name)}`);
    names.add(name);
    entries.push({ name, data: Buffer.from(buffer.subarray(at + BLOCK, at + BLOCK + size)) });
    at += BLOCK + size + ((BLOCK - (size % BLOCK)) % BLOCK);
  }
  if (!writeTar(entries).equals(buffer)) throw new Error('bundle: the archive is changed or damaged');
  return entries;
}
