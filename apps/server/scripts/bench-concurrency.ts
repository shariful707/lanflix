/**
 * Dev tool: how many simultaneous transcodes can this PC keep up with?
 * Runs 1, 2, 3, ... parallel HLS transcodes of the same file (each from a different
 * position) with the encoder strategy the server would pick, and reports the speed
 * of the slowest stream. A stream needs >= 1.0x realtime to play without buffering;
 * we treat >= 1.2x as "comfortable".
 *
 *   pnpm --filter @lanflix/server exec tsx scripts/bench-concurrency.ts <file> [maxStreams] [quality]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execSync } from 'node:child_process';
import { ClientCaps, type Quality } from '@lanflix/shared';
import { probeFile } from '../src/media/probe.js';
import { decidePlayback } from '../src/media/decide.js';
import { buildHlsArgs, hwLadder } from '../src/media/transcoder.js';
import { hasNvenc } from '../src/media/ffmpeg.js';
import { killTree } from '../src/utils/proc.js';

const RUN_MS = 30_000;
const [file, maxArg = '8', quality = 'original'] = process.argv.slice(2);
if (!file) {
  console.error('usage: bench-concurrency <file> [maxStreams] [quality]');
  process.exit(1);
}

// a browser without HEVC/HDR support (like most Android phones / Chrome) -> forces a transcode
const caps = ClientCaps.parse({ video: { h264: true }, audio: { aac: true }, containers: { mp4: true } });
const probe = await probeFile('ffprobe', file);
const decision = decidePlayback(probe, caps, { quality: quality as Quality, guestMaxQuality: 'original' });
console.log(
  `file: ${path.basename(file)}  ${probe.video?.width}x${probe.video?.height} ${probe.video?.codec} hdr=${probe.video?.hdr}`,
);
console.log('decision:', decision.mode, '-', decision.reasons.join('; '));
if (decision.mode !== 'transcode') process.exit(0);

const nvenc = await hasNvenc('ffmpeg');
const ladder = hwLadder(probe, decision, nvenc, true);
const duration = probe.duration || 3600;

function gpuUtil(): string {
  try {
    return execSync(
      'nvidia-smi --query-gpu=utilization.gpu,utilization.encoder,utilization.decoder --format=csv,noheader',
      { encoding: 'utf8' },
    ).trim();
  } catch {
    return '?';
  }
}

/** run n parallel transcodes for RUN_MS; returns per-stream speed (x realtime), or null if any failed */
async function run(hw: (typeof ladder)[number], n: number) {
  const streams = Array.from({ length: n }, (_, i) => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'lanflix-bc-'));
    const start = Math.floor((duration * (i + 1)) / (n + 2));
    const args = buildHlsArgs({
      input: file,
      probe,
      decision,
      startTime: start,
      outDir: out,
      hw,
      surround: false,
    });
    const segLen = Number(args[args.indexOf('-hls_time') + 1]) || 6;
    const p = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    return { out, p, segLen, err: () => err };
  });
  const t0 = Date.now();
  await new Promise((r) => setTimeout(r, RUN_MS / 2));
  const util = gpuUtil();
  await new Promise((r) => setTimeout(r, RUN_MS / 2));
  const secs = (Date.now() - t0) / 1000;
  const speeds: number[] = [];
  let failed = false;
  for (const s of streams) {
    const exited = s.p.exitCode !== null;
    killTree(s.p);
    const segs = fs.readdirSync(s.out).filter((f) => f.endsWith('.ts')).length;
    // the newest segment may be half-written: count completed ones only
    speeds.push((Math.max(0, segs - 1) * s.segLen) / secs);
    if (exited && segs === 0) failed = true;
    setTimeout(() => fs.rmSync(s.out, { recursive: true, force: true }), 2000);
  }
  await new Promise((r) => setTimeout(r, 2500)); // let processes die and the GPU settle
  return { speeds, failed, util, err: streams[0].err().trim().slice(0, 200) };
}

// pick the first strategy that works, like the server does
let hw = ladder[0];
for (const h of ladder) {
  const r = await run(h, 1);
  if (!r.failed && r.speeds[0] > 0) {
    hw = h;
    console.log(`strategy: ${h}`);
    console.log(`  1 stream : ${r.speeds[0].toFixed(2)}x   gpu/enc/dec: ${r.util}`);
    break;
  }
  console.log(`strategy ${h} failed: ${r.err}`);
}

for (let n = 2; n <= Number(maxArg); n++) {
  const r = await run(hw, n);
  const min = Math.min(...r.speeds);
  const verdict = min >= 1.2 ? 'OK' : min >= 1.0 ? 'tight' : 'TOO SLOW (buffering)';
  console.log(
    `  ${n} streams: slowest ${min.toFixed(2)}x  avg ${(r.speeds.reduce((a, b) => a + b, 0) / n).toFixed(2)}x   gpu/enc/dec: ${r.util}   ${verdict}`,
  );
  if (min < 1.0) break;
}
