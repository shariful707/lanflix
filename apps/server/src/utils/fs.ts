import fs from 'node:fs';
import path from 'node:path';

/** Join `rel` under `base`, refusing anything that escapes `base` (path traversal guard). */
export function safeJoin(base: string, rel: string): string | null {
  if (!rel || rel.includes('\0')) return null;
  const decoded = rel.replace(/\\/g, '/');
  if (decoded.split('/').some((seg) => seg === '..')) return null;
  const full = path.resolve(base, decoded);
  const baseResolved = path.resolve(base);
  const relToBase = path.relative(baseResolved, full);
  if (!relToBase || relToBase.startsWith('..') || path.isAbsolute(relToBase)) return null;
  return full;
}

/** Only plain file names like "abc_12.jpg" — no separators. */
export function isSafeFileName(name: string): boolean {
  return /^[A-Za-z0-9._-]{1,200}$/.test(name) && !name.startsWith('.') && !name.includes('..');
}

export function dirSize(dir: string): number {
  let total = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) total += dirSize(p);
    else {
      try {
        total += fs.statSync(p).size;
      } catch {
        /* vanished */
      }
    }
  }
  return total;
}

export function rmrf(p: string) {
  try {
    fs.rmSync(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  } catch {
    /* best effort */
  }
}

export function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Wait until `file` exists (polling). Resolves true if found before timeout. */
export async function waitForFile(file: string, timeoutMs: number, abort?: () => boolean): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (fs.existsSync(file)) return true;
    if (abort?.()) return false;
    await sleep(150);
  }
  return fs.existsSync(file);
}
