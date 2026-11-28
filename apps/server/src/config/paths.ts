import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function findRoot(): string {
  if (process.env.LANFLIX_ROOT) return path.resolve(process.env.LANFLIX_ROOT);
  let d = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(d, 'pnpm-workspace.yaml'))) return d;
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  return process.cwd();
}

export interface Paths {
  root: string;
  data: string;
  images: string;
  logs: string;
  db: string;
  webDist: string;
  defaultCache: string;
}

export function resolvePaths(dataDir?: string): Paths {
  const root = findRoot();
  const customData = dataDir ?? process.env.LANFLIX_DATA;
  const data = path.resolve(customData ?? path.join(root, 'data'));
  const p: Paths = {
    root,
    data,
    images: path.join(data, 'images'),
    logs: path.join(data, 'logs'),
    db: path.join(data, 'lanflix.db'),
    webDist: path.join(root, 'apps', 'web', 'dist'),
    defaultCache: customData ? path.join(data, 'cache') : path.join(root, 'cache'),
  };
  for (const d of [p.data, p.images, p.logs]) fs.mkdirSync(d, { recursive: true });
  return p;
}

export function cachePaths(cacheDir: string) {
  const c = {
    root: cacheDir,
    transcodes: path.join(cacheDir, 'transcodes'),
    sprites: path.join(cacheDir, 'sprites'),
    subs: path.join(cacheDir, 'subs'),
    optimized: path.join(cacheDir, 'optimized'),
  };
  for (const d of Object.values(c)) fs.mkdirSync(d, { recursive: true });
  return c;
}
export type CachePaths = ReturnType<typeof cachePaths>;
