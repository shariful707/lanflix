import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import type { PlaybackDecision, ProbeInfo, StreamStart, StreamStartResponse } from '@lanflix/shared';
import type { Ctx } from '../context.js';
import { nowIso } from '../db/index.js';
import { killTree } from '../utils/proc.js';
import { rmrf, sleep, waitForFile } from '../utils/fs.js';
import { decidePlayback } from './decide.js';
import { buildHlsArgs, hwLadder, outputHeight, targetKbps, type HwProfile } from './transcoder.js';
import { getPublishedMovie, probeOf, subtitlesOf, type MovieRow } from '../library/movies.js';
import { deviceFromUA } from '../utils/net.js';
import { parseProbe } from './probe.js';

export const PING_TIMEOUT_MS = 60_000;

export class BusyError extends Error {
  constructor() {
    super('The server is busy with other transcodes right now. Try again in a little while, or pick a lower quality.');
  }
}
export class StreamError extends Error {}

export interface Session {
  id: string;
  movieId: number;
  movieTitle: string;
  profileId: number | null;
  profileName: string | null;
  mode: PlaybackDecision['mode'];
  quality: string;
  decision: PlaybackDecision;
  dir: string | null;
  proc: ChildProcess | null;
  hw: HwProfile | null;
  offset: number;
  durationSec: number;
  position: number;
  clientIp: string;
  device: string;
  userAgent: string;
  startedAt: number;
  lastPing: number;
  failed: string | null;
  finished: boolean;
  ended: boolean;
  endReason: string | null;
  bitrateKbps: number;
  directFile: string | null;
}

export interface ClientInfo {
  ip: string;
  userAgent: string;
}

export class StreamManager {
  private sessions = new Map<string, Session>();
  private sweeper: NodeJS.Timeout | null = null;

  constructor(private ctx: Ctx) {}

  startSweeper() {
    this.sweeper = setInterval(() => this.sweep(), 10_000);
    this.sweeper.unref();
  }

  get(id: string) {
    return this.sessions.get(id);
  }

  activeTranscodes() {
    return [...this.sessions.values()].filter((s) => !s.ended && s.mode === 'transcode' && !s.finished).length;
  }

  activeDirs() {
    return new Set([...this.sessions.values()].filter((s) => !s.ended && s.dir).map((s) => s.dir!));
  }

  async start(body: StreamStart, client: ClientInfo): Promise<StreamStartResponse> {
    const { db, settings } = this.ctx;
    const movie = getPublishedMovie(db, body.movieId);
    if (!movie) throw new StreamError('Movie not found');
    if (!fs.existsSync(movie.file_path)) throw new StreamError('The movie file is not available right now');
    const probe = probeOf(movie);
    if (!probe) throw new StreamError('Movie has not been analysed yet');

    // one stream per profile+movie+client — replace an older one
    for (const s of this.sessions.values())
      if (!s.ended && s.movieId === movie.id && s.clientIp === client.ip && s.profileId === (body.profileId ?? null))
        this.stop(s.id, 'replaced');

    let burnIndex: number | null = null;
    if (body.subtitleTrack != null) {
      const sub = subtitlesOf(db, movie.id).find((s) => s.id === body.subtitleTrack);
      if (sub?.image && sub.source === 'embedded') burnIndex = Number(sub.path_or_index);
    }

    const opts = {
      quality: body.quality,
      guestMaxQuality: settings.get('guestMaxQuality'),
      audioIndex: body.audioTrack ?? null,
      burnSubtitleIndex: burnIndex,
      ext: path.extname(movie.file_path).toLowerCase(),
    };
    let decision = decidePlayback(probe, body.caps, opts);
    let directFile: string | null = null;

    // a pre-transcoded web-optimized copy can turn a transcode into direct play
    if (decision.mode !== 'direct' && movie.optimized_path && fs.existsSync(movie.optimized_path) && burnIndex == null) {
      const optProbe = optimizedProbe(probe);
      const d2 = decidePlayback(optProbe, body.caps, { ...opts, audioIndex: null, ext: '.mp4' });
      if (d2.mode === 'direct' && (body.audioTrack == null || body.audioTrack === probe.audio[0]?.index)) {
        decision = { ...d2, reasons: ['web-optimized copy'] };
        directFile = movie.optimized_path;
      }
    }

    if (decision.mode === 'transcode' && this.activeTranscodes() >= settings.get('maxConcurrentTranscodes')) {
      // fall back to a cheaper mode if the client could take it
      const relaxed = decidePlayback(probe, body.caps, { ...opts, quality: 'original', guestMaxQuality: 'original', burnSubtitleIndex: null });
      if (relaxed.mode !== 'transcode') decision = { ...relaxed, reasons: ['server busy – using original quality', ...relaxed.reasons] };
      else throw new BusyError();
    }

    const id = crypto.randomBytes(12).toString('hex');
    const profile = body.profileId
      ? (db.prepare('SELECT name FROM profiles WHERE id = ?').get(body.profileId) as { name: string } | undefined)
      : undefined;
    const startTime = decision.mode === 'direct' ? 0 : Math.max(0, Math.min(body.startTime, Math.max(0, probe.duration - 5)));
    const s: Session = {
      id,
      movieId: movie.id,
      movieTitle: movie.title,
      profileId: body.profileId ?? null,
      profileName: profile?.name ?? null,
      mode: decision.mode,
      quality: body.quality,
      decision,
      dir: null,
      proc: null,
      hw: null,
      offset: startTime,
      durationSec: probe.duration,
      position: body.startTime,
      clientIp: client.ip,
      device: deviceFromUA(client.userAgent),
      userAgent: client.userAgent,
      startedAt: Date.now(),
      lastPing: Date.now(),
      failed: null,
      finished: false,
      ended: false,
      endReason: null,
      bitrateKbps:
        decision.mode === 'transcode' ? targetKbps(outputHeight(probe, decision)) : Math.round((probe.bitrate || 0) / 1000),
      directFile: directFile ?? movie.file_path,
    };
    this.sessions.set(id, s);
    db.prepare(
      'INSERT INTO stream_sessions (id, movie_id, profile_id, mode, quality, client_ip, user_agent, started_at, last_ping_at) VALUES (?,?,?,?,?,?,?,?,?)',
    ).run(id, movie.id, s.profileId, s.mode, s.quality, s.clientIp, s.userAgent, nowIso(), nowIso());

    let url: string;
    if (decision.mode === 'direct') {
      url = `/api/stream/direct/${movie.id}?sid=${id}`;
    } else {
      s.dir = path.join(this.ctx.cache.transcodes, id);
      fs.mkdirSync(s.dir, { recursive: true });
      const ladder: HwProfile[] =
        decision.video === 'copy' ? ['cpu'] : hwLadder(probe, decision, this.ctx.ffmpeg.nvenc, settings.get('hwAccel'));
      this.spawnLadder(s, movie, probe, ladder);
      url = `/api/stream/${id}/index.m3u8`;
    }
    this.changed();
    this.ctx.log.info({ sid: id, movie: movie.title, mode: decision.mode, reasons: decision.reasons, device: s.device }, 'stream started');
    return { mode: decision.mode, sessionId: id, url, offset: s.offset, durationSec: probe.duration, decision };
  }

  private spawnLadder(s: Session, movie: MovieRow, probe: ProbeInfo, ladder: HwProfile[]) {
    const [hw, ...rest] = ladder;
    if (!hw || s.ended) return;
    const surround = false;
    const args = buildHlsArgs({ input: movie.file_path, probe, decision: s.decision, startTime: s.offset, outDir: s.dir!, hw, surround });
    s.hw = hw;
    let stderr = '';
    const proc = spawn(this.ctx.ffmpeg.ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    s.proc = proc;
    proc.stderr?.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-4000);
    });
    proc.on('error', (e) => {
      stderr += String(e);
    });
    proc.on('exit', (code) => {
      if (s.proc !== proc) return;
      s.proc = null;
      if (s.ended) return;
      if (code === 0) {
        s.finished = true;
        this.changed();
        return;
      }
      const produced = fs.existsSync(path.join(s.dir!, 'index.m3u8'));
      if (!produced && rest.length) {
        this.ctx.log.warn({ sid: s.id, hw, code, stderr: stderr.slice(-800) }, `ffmpeg (${hw}) failed – falling back to ${rest[0]}`);
        rmrf(s.dir!);
        fs.mkdirSync(s.dir!, { recursive: true });
        this.spawnLadder(s, movie, probe, rest);
        this.changed();
      } else {
        s.failed = stderr.trim().split('\n').slice(-3).join(' ') || `ffmpeg exited with code ${code}`;
        this.ctx.log.error({ sid: s.id, hw, code, stderr: stderr.slice(-1500) }, 'ffmpeg failed');
        this.changed();
      }
    });
  }

  /** true = alive, false = unknown, string = ended with that reason */
  ping(id: string, position?: number): boolean | string {
    const s = this.sessions.get(id);
    if (!s) return false;
    if (s.ended) return s.endReason ?? 'ended';
    s.lastPing = Date.now();
    if (typeof position === 'number' && Number.isFinite(position)) s.position = position;
    this.ctx.db.prepare('UPDATE stream_sessions SET last_ping_at = ? WHERE id = ?').run(nowIso(), id);
    return true;
  }

  stop(id: string, reason = 'stopped') {
    const s = this.sessions.get(id);
    if (!s || s.ended) return false;
    s.ended = true;
    s.endReason = reason;
    killTree(s.proc);
    s.proc = null;
    this.ctx.db.prepare('UPDATE stream_sessions SET ended_at = ? WHERE id = ?').run(nowIso(), id);
    const dir = s.dir;
    if (dir) setTimeout(() => rmrf(dir), 800).unref();
    setTimeout(() => this.sessions.delete(id), 30_000).unref();
    this.ctx.log.info({ sid: id, reason }, 'stream ended');
    this.changed();
    return true;
  }

  sweep() {
    const now = Date.now();
    for (const s of this.sessions.values()) if (!s.ended && now - s.lastPing > PING_TIMEOUT_MS) this.stop(s.id, 'heartbeat timeout');
  }

  stopAll() {
    for (const s of this.sessions.values()) this.stop(s.id, 'shutdown');
    if (this.sweeper) clearInterval(this.sweeper);
  }

  /** Wait for the playlist to have at least one segment. */
  async playlist(id: string): Promise<string> {
    const s = this.sessions.get(id);
    if (!s || s.ended || !s.dir) throw new StreamError('Stream not found');
    const file = path.join(s.dir, 'index.m3u8');
    const end = Date.now() + 30_000;
    while (Date.now() < end) {
      if (s.failed) throw new StreamError(`Transcode failed: ${s.failed}`);
      if (s.ended) throw new StreamError('Stream ended');
      if (fs.existsSync(file)) {
        try {
          const txt = fs.readFileSync(file, 'utf8');
          if (txt.includes('.ts')) return txt;
        } catch {
          /* being renamed */
        }
      }
      await sleep(150);
    }
    throw new StreamError('Timed out waiting for the stream to start');
  }

  async segment(id: string, name: string): Promise<string | null> {
    const s = this.sessions.get(id);
    if (!s || s.ended || !s.dir || !/^seg_\d{5}\.ts$/.test(name)) return null;
    s.lastPing = Date.now(); // segment fetches count as activity
    const file = path.join(s.dir, name);
    const ok = await waitForFile(file, 20_000, () => s.ended || !!s.failed);
    return ok ? file : null;
  }

  list() {
    return [...this.sessions.values()]
      .filter((s) => !s.ended)
      .map((s) => ({
        id: s.id,
        movieId: s.movieId,
        movieTitle: s.movieTitle,
        profileName: s.profileName ?? 'Guest',
        device: s.device,
        clientIp: s.clientIp,
        mode: s.mode,
        quality: s.quality,
        hw: s.hw,
        position: s.position,
        durationSec: s.durationSec,
        bitrateKbps: s.bitrateKbps,
        startedAt: new Date(s.startedAt).toISOString(),
        failed: s.failed,
        reasons: s.decision.reasons,
      }));
  }

  private changed() {
    this.ctx.hub.emit({ type: 'streams', data: this.list() });
  }
}

/** The optimized copy is always H.264 8-bit + stereo AAC in MP4. */
function optimizedProbe(src: ProbeInfo): ProbeInfo {
  const h = Math.min(src.video?.height ?? 1080, 1080);
  const w = src.video ? Math.round((src.video.width * h) / src.video.height / 2) * 2 : 1920;
  return parseProbe({
    format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: src.duration, bit_rate: 6_000_000 },
    streams: [
      { index: 0, codec_type: 'video', codec_name: 'h264', width: w, height: h, pix_fmt: 'yuv420p', profile: 'High' },
      { index: 1, codec_type: 'audio', codec_name: 'aac', channels: 2, disposition: { default: 1 } },
    ],
  });
}
