import fs from 'node:fs/promises';
import crypto from 'node:crypto';

const CHUNK = 1024 * 1024;

/** sha1 of first + last 1 MB plus the size — stable across renames/moves. */
export async function partialHash(file: string, size: number): Promise<string> {
  const fh = await fs.open(file, 'r');
  try {
    const h = crypto.createHash('sha1');
    const len = Math.min(CHUNK, size);
    const a = Buffer.alloc(len);
    await fh.read(a, 0, len, 0);
    h.update(a);
    if (size > CHUNK) {
      const b = Buffer.alloc(len);
      await fh.read(b, 0, len, Math.max(0, size - len));
      h.update(b);
    }
    h.update(String(size));
    return h.digest('hex');
  } finally {
    await fh.close();
  }
}
