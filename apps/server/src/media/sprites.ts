import fs from 'node:fs';
import path from 'node:path';
import type { ProbeInfo } from '@lanflix/shared';
import { run } from '../utils/proc.js';
import { rmrf } from '../utils/fs.js';

export const SPRITE_INTERVAL = 10;
export const SPRITE_COLS = 10;
export const SPRITE_ROWS = 10;
export const THUMB_W = 160;

export function thumbHeight(p: ProbeInfo): number {
  const v = p.video;
  if (!v || !v.width) return 90;
  return Math.max(2, Math.round((THUMB_W * v.height) / v.width / 2) * 2);
}

function ts(sec: number) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${s.toFixed(3).padStart(6, '0')}`;
}

/** Build the WebVTT thumbnail map for sprite sheets. Pure. */
export function spriteVtt(duration: number, th: number): string {
  const n = Math.max(1, Math.ceil(duration / SPRITE_INTERVAL));
  const per = SPRITE_COLS * SPRITE_ROWS;
  const lines = ['WEBVTT', ''];
  for (let k = 0; k < n; k++) {
    const start = k * SPRITE_INTERVAL;
    const end = Math.min((k + 1) * SPRITE_INTERVAL, duration || (k + 1) * SPRITE_INTERVAL);
    const sheet = Math.floor(k / per) + 1;
    const pos = k % per;
    const x = (pos % SPRITE_COLS) * THUMB_W;
    const y = Math.floor(pos / SPRITE_COLS) * th;
    lines.push(`${ts(start)} --> ${ts(end)}`, `sprites/sheet_${String(sheet).padStart(3, '0')}.jpg#xywh=${x},${y},${THUMB_W},${th}`, '');
  }
  return lines.join('\n');
}

export async function generateSprites(ffmpeg: string, input: string, probe: ProbeInfo, outDir: string): Promise<void> {
  const tmp = outDir + '.tmp';
  rmrf(tmp);
  fs.mkdirSync(tmp, { recursive: true });
  const th = thumbHeight(probe);
  const r = await run(
    ffmpeg,
    [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-skip_frame', 'nokey',
      '-i', input,
      '-map', `0:${probe.video?.index ?? 0}`,
      '-vf', `fps=1/${SPRITE_INTERVAL},scale=${THUMB_W}:${th},tile=${SPRITE_COLS}x${SPRITE_ROWS}`,
      '-q:v', '6', '-an', '-sn',
      path.join(tmp, 'sheet_%03d.jpg'),
    ],
    { timeoutMs: 30 * 60_000 },
  );
  if (r.code !== 0) {
    rmrf(tmp);
    throw new Error(`sprite generation failed: ${r.stderr.slice(0, 300)}`);
  }
  fs.writeFileSync(path.join(tmp, 'sprites.vtt'), spriteVtt(probe.duration, th));
  rmrf(outDir);
  fs.renameSync(tmp, outDir);
}
