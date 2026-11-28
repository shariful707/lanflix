/**
 * Dev tool: measures time-to-first-HLS-segment for every encoder strategy on a file.
 *   pnpm --filter @lanflix/server exec tsx scripts/bench-hls.ts <file> [seekSeconds] [quality]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ClientCaps, type Quality } from '@lanflix/shared';
import { probeFile } from '../src/media/probe.js';
import { decidePlayback } from '../src/media/decide.js';
import { buildHlsArgs, hwLadder } from '../src/media/transcoder.js';
import { hasNvenc } from '../src/media/ffmpeg.js';
import { killTree } from '../src/utils/proc.js';

const SAMPLE_MS = 20_000; // measure encoding speed for this long, then stop

const [file, seekArg = '60', quality = 'original'] = process.argv.slice(2);
if (!file) {
  console.error('usage: bench-hls <file> [seek] [quality]');
  process.exit(1);
}

const chrome = ClientCaps.parse({ video: { h264: true, vp9: true, av1: true }, audio: { aac: true, opus: true }, containers: { mp4: true, webm: true } });

const probe = await probeFile('ffprobe', file);
const decision = decidePlayback(probe, chrome, { quality: quality as Quality, guestMaxQuality: 'original' });
console.log('decision:', decision.mode, decision.reasons.join('; '));
const nvenc = await hasNvenc('ffmpeg');
const ladder = decision.video === 'copy' ? (['cpu'] as const) : hwLadder(probe, decision, nvenc, true);

for (const hw of ladder) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'lanflix-bench-'));
  const args = buildHlsArgs({ input: file, probe, decision, startTime: Number(seekArg), outDir: out, hw, surround: false });
  const t0 = Date.now();
  const p = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  p.stderr.on('data', (d) => (err += d));
  const first = await new Promise<number | null>((resolve) => {
    const iv = setInterval(() => {
      const pl = path.join(out, 'index.m3u8');
      if (fs.existsSync(pl) && fs.readFileSync(pl, 'utf8').includes('.ts')) {
        clearInterval(iv);
        resolve(Date.now() - t0);
      }
    }, 50);
    p.on('exit', () => setTimeout(() => {
      clearInterval(iv);
      resolve(fs.existsSync(path.join(out, 'index.m3u8')) ? Date.now() - t0 : null);
    }, 100));
  });
  const tStart = Date.now();
  await new Promise<void>((r) => {
    if (p.exitCode !== null) return r();
    const timer = setTimeout(() => { killTree(p); r(); }, first == null ? 0 : SAMPLE_MS);
    p.on('exit', () => { clearTimeout(timer); r(); });
  });
  const done = Date.now() - t0;
  const sampled = (Date.now() - tStart) / 1000;
  const segs = fs.readdirSync(out).filter((f) => f.endsWith('.ts')).length;
  const speed = sampled > 0 ? ((segs * 6) / ((done) / 1000)).toFixed(1) : '?';
  console.log(`${hw.padEnd(11)} first segment: ${first ?? 'FAILED'} ms   ran: ${done} ms   segments: ${segs}  speed≈${speed}x realtime${err ? '  stderr: ' + err.trim().slice(0, 300) : ''}`);
  fs.rmSync(out, { recursive: true, force: true });
}
