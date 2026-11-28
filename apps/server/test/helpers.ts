import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../src/app.js';

export const LOCAL = '127.0.0.1';
export const REMOTE = '192.168.1.50';

export async function testApp() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanflix-test-'));
  const { app, ctx } = await buildApp({
    dataDir,
    logger: false,
    ffmpegInfo: { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe', source: 'system', version: 'test', nvenc: false, gpuName: null },
    background: false,
  });
  await app.ready();
  const cleanup = async () => {
    await app.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  };
  return { app, ctx, dataDir, cleanup };
}

export function cookieFrom(res: { headers: Record<string, unknown> }): string {
  const sc = res.headers['set-cookie'];
  const first = Array.isArray(sc) ? sc[0] : String(sc ?? '');
  return first.split(';')[0];
}

export function insertMovie(ctx: Awaited<ReturnType<typeof testApp>>['ctx'], over: Record<string, unknown> = {}) {
  const now = new Date().toISOString();
  const probe = {
    container: 'mov,mp4,m4a,3gp,3g2,mj2',
    duration: 120,
    bitrate: 1_000_000,
    video: { index: 0, codec: 'h264', bitDepth: 8, width: 1920, height: 1080, hdr: false },
    audio: [{ index: 1, codec: 'aac', channels: 2, default: true }],
    subtitles: [],
  };
  const row = {
    file_path: `C:/secret/movies/${Math.random().toString(36).slice(2)}.mp4`,
    file_size: 1000,
    mtime: 1,
    title: 'Test Movie',
    year: 2020,
    genres: '["Drama"]',
    probe: JSON.stringify(probe),
    published: 1,
    added_at: now,
    updated_at: now,
    ...over,
  };
  const cols = Object.keys(row);
  const info = ctx.db
    .prepare(`INSERT INTO movies (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`)
    .run(...Object.values(row));
  return Number(info.lastInsertRowid);
}
