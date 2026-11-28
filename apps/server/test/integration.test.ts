import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOCAL, REMOTE, cookieFrom, testApp } from './helpers.js';
import { ClientCaps } from '@lanflix/shared';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const d = hasFfmpeg ? describe : describe.skip;

function makeClip(out: string, args: string[]) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=14', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=14', ...args, out]);
  if (r.status !== 0) throw new Error(String(r.stderr));
}

d('library scan + playback (real ffmpeg)', () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  let lib: string;
  let cookie: string;

  beforeAll(async () => {
    t = await testApp();
    t.ctx.settings.patch({ minFileSizeMB: 0, generateSprites: false });
    lib = path.join(t.dataDir, 'Movies');
    fs.mkdirSync(path.join(lib, 'Big Buck Test (2008)'), { recursive: true });
    makeClip(path.join(lib, 'Sample.Movie.2019.1080p.WEB.mp4'), ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart']);
    makeClip(path.join(lib, 'Big Buck Test (2008)', 'movie.mkv'), ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'ac3', '-shortest']);
    fs.writeFileSync(path.join(lib, 'Big Buck Test (2008)', 'movie.en.srt'), '1\n00:00:01,000 --> 00:00:03,000\nHello\n');
    const s = await t.app.inject({ method: 'POST', url: '/api/admin/setup', remoteAddress: LOCAL, payload: { password: 'secret123', libraries: [] } });
    cookie = cookieFrom(s);
  }, 60_000);

  afterAll(async () => {
    await t.cleanup();
  });

  it('scans a folder into the DB with probe data and sidecar subs', async () => {
    const r = await t.app.inject({ method: 'POST', url: '/api/admin/libraries', remoteAddress: LOCAL, headers: { cookie }, payload: { path: lib } });
    expect(r.statusCode).toBe(201);
    await t.ctx.scanner.scanLibrary(r.json().id);
    const movies = (await t.app.inject({ method: 'GET', url: '/api/admin/movies', remoteAddress: LOCAL, headers: { cookie } })).json();
    expect(movies).toHaveLength(1); // "Sample.Movie..." is ignored as a sample
    const m = movies[0];
    expect(m).toMatchObject({ title: 'Big Buck Test', year: 2008, published: false });
    const detail = (await t.app.inject({ method: 'GET', url: `/api/admin/movies/${m.id}`, remoteAddress: LOCAL, headers: { cookie } })).json();
    expect(detail.probe.video.codec).toBe('h264');
    expect(detail.probe.audio[0].codec).toBe('ac3');
    expect(detail.subtitles).toHaveLength(1);
    expect(detail.predictions.find((p: { browser: string }) => p.browser === 'Chrome').mode).toBe('remux');
  });

  it('keeps identity when a file is moved', async () => {
    const before = (await t.app.inject({ method: 'GET', url: '/api/admin/movies', remoteAddress: LOCAL, headers: { cookie } })).json()[0];
    const newDir = path.join(lib, 'Renamed');
    fs.mkdirSync(newDir);
    fs.renameSync(path.join(lib, 'Big Buck Test (2008)', 'movie.mkv'), path.join(newDir, 'Big.Buck.Test.2008.mkv'));
    fs.renameSync(path.join(lib, 'Big Buck Test (2008)', 'movie.en.srt'), path.join(newDir, 'Big.Buck.Test.2008.en.srt'));
    await t.ctx.scanner.scanLibrary(before.libraryId);
    const after = (await t.app.inject({ method: 'GET', url: '/api/admin/movies', remoteAddress: LOCAL, headers: { cookie } })).json();
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(before.id);
    expect(after[0].filePath).toContain('Renamed');
    expect(after[0].missing).toBe(false);
  });

  it('publishes, direct-plays with Range and remuxes MKV into HLS', async () => {
    // add an mp4 that direct-plays
    makeClip(path.join(lib, 'Direct Play (2020).mp4'), ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart']);
    const libId = (await t.app.inject({ method: 'GET', url: '/api/admin/libraries', remoteAddress: LOCAL, headers: { cookie } })).json()[0].id;
    await t.ctx.scanner.scanLibrary(libId);
    const all = (await t.app.inject({ method: 'GET', url: '/api/admin/movies', remoteAddress: LOCAL, headers: { cookie } })).json();
    await t.app.inject({ method: 'POST', url: '/api/admin/movies/bulk', remoteAddress: LOCAL, headers: { cookie }, payload: { ids: all.map((m: { id: number }) => m.id), action: 'publish' } });

    const direct = all.find((m: { title: string }) => m.title === 'Direct Play');
    const mkv = all.find((m: { title: string }) => m.title === 'Big Buck Test');
    const caps = ClientCaps.parse({});

    const s1 = await t.app.inject({ method: 'POST', url: '/api/stream/start', remoteAddress: REMOTE, payload: { movieId: direct.id, caps } });
    expect(s1.statusCode).toBe(200);
    expect(s1.json().mode).toBe('direct');
    const range = await t.app.inject({ method: 'GET', url: s1.json().url, remoteAddress: REMOTE, headers: { range: 'bytes=0-99' } });
    expect(range.statusCode).toBe(206);
    expect(range.headers['content-range']).toMatch(/^bytes 0-99\/\d+$/);
    expect(range.rawPayload.length).toBe(100);

    const s2 = await t.app.inject({ method: 'POST', url: '/api/stream/start', remoteAddress: REMOTE, payload: { movieId: mkv.id, caps, startTime: 0 } });
    expect(s2.json().mode).toBe('remux');
    const pl = await t.app.inject({ method: 'GET', url: s2.json().url, remoteAddress: REMOTE });
    expect(pl.statusCode).toBe(200);
    expect(pl.body).toContain('#EXTM3U');
    const seg = pl.body.split('\n').find((l) => l.endsWith('.ts'))!;
    const sr = await t.app.inject({ method: 'GET', url: `/api/stream/${s2.json().sessionId}/${seg}`, remoteAddress: REMOTE });
    expect(sr.statusCode).toBe(200);
    expect(sr.rawPayload.length).toBeGreaterThan(1000);

    // bad segment names are refused
    const bad = await t.app.inject({ method: 'GET', url: `/api/stream/${s2.json().sessionId}/..%2F..%2Flanflix.db`, remoteAddress: REMOTE });
    expect(bad.statusCode).toBe(404);

    // subtitles converted to VTT
    const det = (await t.app.inject({ method: 'GET', url: `/api/movies/${mkv.id}`, remoteAddress: REMOTE })).json();
    const vtt = await t.app.inject({ method: 'GET', url: `/api/movies/${mkv.id}/subtitles/${det.subtitles[0].id}.vtt`, remoteAddress: REMOTE });
    expect(vtt.body).toContain('WEBVTT');
    expect(vtt.body).toContain('00:00:01.000 --> 00:00:03.000');

    // stop kills ffmpeg and session
    const stop = await t.app.inject({ method: 'POST', url: `/api/stream/${s2.json().sessionId}/stop`, remoteAddress: REMOTE });
    expect(stop.statusCode).toBe(200);
    expect(t.ctx.streams.list().find((s) => s.id === s2.json().sessionId)).toBeUndefined();
  }, 60_000);

  it('profiles, my list and progress (watched at 90%)', async () => {
    const p = (await t.app.inject({ method: 'POST', url: '/api/profiles', remoteAddress: REMOTE, payload: { name: 'Mia', avatar: 'blue' } })).json();
    const movies = (await t.app.inject({ method: 'GET', url: '/api/movies', remoteAddress: REMOTE })).json();
    const id = movies[0].id;
    await t.app.inject({ method: 'POST', url: `/api/profiles/${p.id}/list`, remoteAddress: REMOTE, payload: { movieId: id } });
    const list = (await t.app.inject({ method: 'GET', url: `/api/profiles/${p.id}/list`, remoteAddress: REMOTE })).json();
    expect(list.map((m: { id: number }) => m.id)).toEqual([id]);

    await t.app.inject({ method: 'PUT', url: `/api/profiles/${p.id}/progress/${id}`, remoteAddress: REMOTE, payload: { positionSec: 60, durationSec: 100 } });
    // continue watching only shows > 30s
    let home = (await t.app.inject({ method: 'GET', url: `/api/home?profileId=${p.id}`, remoteAddress: REMOTE })).json();
    expect(home.rows.find((r: { id: string }) => r.id === 'continue').items[0].progress.positionSec).toBe(60);
    // resume across devices
    const det = (await t.app.inject({ method: 'GET', url: `/api/movies/${id}?profileId=${p.id}`, remoteAddress: '192.168.1.77' })).json();
    expect(det.progress.positionSec).toBe(60);

    const done = (await t.app.inject({ method: 'PUT', url: `/api/profiles/${p.id}/progress/${id}`, remoteAddress: REMOTE, payload: { positionSec: 91, durationSec: 100 } })).json();
    expect(done.completed).toBe(true);
    home = (await t.app.inject({ method: 'GET', url: `/api/home?profileId=${p.id}`, remoteAddress: REMOTE })).json();
    expect(home.rows.find((r: { id: string }) => r.id === 'continue')).toBeUndefined();

    const del = await t.app.inject({ method: 'DELETE', url: `/api/profiles/${p.id}`, remoteAddress: REMOTE });
    expect(del.statusCode).toBe(200);
  });
});
