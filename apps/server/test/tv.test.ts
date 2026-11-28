import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { REMOTE, insertMovie, testApp } from './helpers.js';
import { reclassifyLibrary } from '../src/library/classify.js';

let t: Awaited<ReturnType<typeof testApp>>;
beforeEach(async () => {
  t = await testApp();
});
afterEach(async () => {
  await t.cleanup();
});

const get = async (url: string) => (await t.app.inject({ method: 'GET', url, remoteAddress: REMOTE })).json();

function addEpisodes() {
  const ids: number[] = [];
  for (const [s, e, title] of [
    [1, 1, 'Pilot'],
    [1, 2, 'Second'],
    [2, 1, 'Return'],
  ] as const) {
    ids.push(
      insertMovie(t.ctx, {
        file_path: `G:/tv/Test Show/Season ${s}/Test.Show.S0${s}E0${e}.${title}.1080p.mkv`,
        title: 'placeholder',
        published: 1,
      }),
    );
  }
  reclassifyLibrary(t.ctx.db);
  return ids;
}

describe('TV shows', () => {
  it('reclassifies episodes from file names and fixes old parsed titles', () => {
    const [ep] = addEpisodes();
    const movie = insertMovie(t.ctx, { file_path: 'G:/m/(Hi10)_Hello_World_(BD_1080p)_(Beatrice-Pookie).mkv', title: 'Hello World (BD' });
    const manual = insertMovie(t.ctx, { file_path: 'G:/m/Some.Movie.2020.mkv', title: 'My Custom Title', title_source: 'manual' });
    reclassifyLibrary(t.ctx.db);
    const row = (id: number) => t.ctx.db.prepare('SELECT * FROM movies WHERE id = ?').get(id) as any;
    expect(row(ep)).toMatchObject({ media_type: 'episode', series_key: 'test show', series_title: 'Test Show', season: 1, episode: 1, episode_title: 'Pilot' });
    expect(row(movie).title).toBe('Hello World');
    expect(row(manual).title).toBe('My Custom Title'); // manual edits are never overwritten
  });

  it('groups episodes into one show card everywhere guests browse', async () => {
    addEpisodes();
    insertMovie(t.ctx, { title: 'A Movie' });
    const shows = await get('/api/movies?type=series');
    expect(shows).toHaveLength(1);
    expect(shows[0]).toMatchObject({ kind: 'series', title: 'Test Show', episodes: 3, seasons: 2 });
    const movies = await get('/api/movies?type=movie');
    expect(movies.map((m: any) => m.title)).toEqual(['A Movie']);
    const home = await get('/api/home');
    const tvRow = home.rows.find((r: any) => r.id === 'shows');
    expect(tvRow.items).toHaveLength(1);
    const recent = home.rows.find((r: any) => r.id === 'recent');
    expect(recent.items.filter((i: any) => i.kind === 'series')).toHaveLength(1);
    const search = await get('/api/movies?q=second'); // episode title search finds the show
    expect(search[0]).toMatchObject({ kind: 'series', title: 'Test Show' });
  });

  it('detail lists seasons/episodes, next episode, and Play resumes the right episode', async () => {
    const [e1, e2, e3] = addEpisodes();
    const p = (await t.app.inject({ method: 'POST', url: '/api/profiles', remoteAddress: REMOTE, payload: { name: 'Kid' } })).json();
    let d = await get(`/api/movies/${e1}?profileId=${p.id}`);
    expect(d.series.seasons.map((s: any) => [s.season, s.episodes.length])).toEqual([[1, 2], [2, 1]]);
    expect(d.series).toMatchObject({ playId: e1, playLabel: 'Play S1:E1' });
    expect(d.nextEpisode).toMatchObject({ id: e2, label: 'S1:E2', title: 'Second' });
    expect(d.episode).toMatchObject({ season: 1, episode: 1, title: 'Pilot' });

    // half-way through E2 → Play resumes E2
    await t.app.inject({ method: 'PUT', url: `/api/profiles/${p.id}/progress/${e2}`, remoteAddress: REMOTE, payload: { positionSec: 300, durationSec: 1200 } });
    d = await get(`/api/movies/${e1}?profileId=${p.id}`);
    expect(d.series).toMatchObject({ playId: e2, playLabel: 'Resume S1:E2' });
    const home = await get(`/api/home?profileId=${p.id}`);
    const cont = home.rows.find((r: any) => r.id === 'continue');
    expect(cont.items[0]).toMatchObject({ id: e2, title: 'Test Show', episodeLabel: 'S1:E2' });

    // finished E2 → Play goes to the next episode (S2:E1)
    await t.app.inject({ method: 'PUT', url: `/api/profiles/${p.id}/progress/${e2}`, remoteAddress: REMOTE, payload: { positionSec: 1190, durationSec: 1200 } });
    d = await get(`/api/movies/${e1}?profileId=${p.id}`);
    expect(d.series).toMatchObject({ playId: e3, playLabel: 'Play S2:E1' });
  });

  it('My List holds a show once; removing it removes the show', async () => {
    const [e1, e2] = addEpisodes();
    const p = (await t.app.inject({ method: 'POST', url: '/api/profiles', remoteAddress: REMOTE, payload: { name: 'Kid' } })).json();
    for (const id of [e1, e2]) await t.app.inject({ method: 'POST', url: `/api/profiles/${p.id}/list`, remoteAddress: REMOTE, payload: { movieId: id } });
    expect(await get(`/api/profiles/${p.id}/list`)).toHaveLength(1);
    expect((await get(`/api/movies/${e2}?profileId=${p.id}`)).inList).toBe(true);
    await t.app.inject({ method: 'DELETE', url: `/api/profiles/${p.id}/list/${e2}`, remoteAddress: REMOTE });
    expect(await get(`/api/profiles/${p.id}/list`)).toHaveLength(0);
  });

  it('shows guests one card for duplicate versions of a movie, preferring quality over CAM rips', async () => {
    const probe = (h: number) =>
      JSON.stringify({ container: 'matroska,webm', duration: 100, bitrate: 1, video: { index: 0, codec: 'h264', bitDepth: 8, width: h * 1.77, height: h, hdr: false }, audio: [], subtitles: [] });
    insertMovie(t.ctx, { file_path: 'F:/Godzilla.Minus.Zero.2026.camrip.1080p.mkv', title: 'Godzilla Minus Zero', year: 2026, probe: probe(1080) });
    const good = insertMovie(t.ctx, { file_path: 'F:/Godzilla.Minus.Zero.2026.720p.WEB.mkv', title: 'Godzilla Minus Zero', year: 2026, probe: probe(720) });
    insertMovie(t.ctx, { file_path: 'F:/Godzilla.Minus.Zero.2026.480p.mkv', title: 'Godzilla Minus Zero', year: 2026, probe: probe(480) });
    const list = await get('/api/movies');
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(good);
  });

  it('admin can publish / rename a whole show', async () => {
    addEpisodes();
    t.ctx.db.prepare('UPDATE movies SET published = 0').run();
    const setup = await t.app.inject({ method: 'POST', url: '/api/admin/setup', remoteAddress: '127.0.0.1', payload: { password: 'secret123' } });
    const cookie = String(setup.headers['set-cookie']).split(';')[0];
    const r = await t.app.inject({ method: 'PATCH', url: '/api/admin/series/test%20show', remoteAddress: '127.0.0.1', headers: { cookie }, payload: { published: true, title: 'The Test Show' } });
    expect(r.statusCode).toBe(200);
    const shows = await get('/api/movies?type=series');
    expect(shows[0]).toMatchObject({ title: 'The Test Show', episodes: 3 });
    reclassifyLibrary(t.ctx.db); // renamed show must survive re-classification
    expect((await get('/api/movies?type=series'))[0].title).toBe('The Test Show');
  });
});
