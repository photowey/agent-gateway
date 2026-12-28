import fs from 'node:fs';
import path from 'node:path';

const MAX_BYTES = 16 * 1024 * 1024;

function tail(file: string, limit: number): string[] {
  let fd: number;
  try { fd = fs.openSync(file, 'r'); }
  catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
  try {
    const size = fs.fstatSync(fd).size;
    const length = Math.min(size, MAX_BYTES);
    const data = Buffer.alloc(length);
    const bytes = fs.readSync(fd, data, 0, length, size - length);
    const lines = data.subarray(0, bytes).toString('utf8').trimEnd().split('\n');
    if (size > length) lines.shift();
    return lines.filter(Boolean).slice(-limit);
  } finally { fs.closeSync(fd); }
}

function createRotatingLog(file: string, getLimit: () => number) {
  const previous = file + '.1';
  let entries: number | undefined;
  let bytes = 0;
  let reported = false;

  function write(line: string) {
    try {
      if (entries === undefined) {
        fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
        bytes = fs.statSync(file, { throwIfNoEntry: false })?.size || 0;
        entries = tail(file, getLimit()).length;
      }
      const chunk = line + '\n';
      const size = Buffer.byteLength(chunk);
      if (bytes && (entries >= getLimit() || bytes + size > MAX_BYTES)) {
        fs.renameSync(file, previous);
        entries = 0;
        bytes = 0;
      }
      fs.appendFileSync(file, chunk, { mode: 0o600 });
      entries += 1;
      bytes += size;
      reported = false;
    } catch (err) {
      entries = undefined;
      if (!reported) console.error('[gateway] Could not write log ' + file + ' (' + (err as NodeJS.ErrnoException).code + ')');
      reported = true;
    }
  }

  function recent() {
    try {
      const current = tail(file, getLimit());
      const remaining = getLimit() - current.length;
      return remaining > 0 ? [...tail(previous, remaining), ...current] : current;
    } catch { return []; }
  }

  return { write, recent };
}

export { createRotatingLog };
