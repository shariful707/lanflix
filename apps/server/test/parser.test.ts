import { describe, it, expect } from 'vitest';
import { parseMovieFilename, parseEpisode, isVideoFile, sidecarLanguage } from '../src/library/parser.js';

const P = (p: string) => parseMovieFilename(p);

describe('parseMovieFilename', () => {
  it.each([
    ['D:/Movies/Movie.Name.2019.1080p.BluRay.x264-GROUP.mkv', 'Movie Name', 2019],
    ['D:/Movies/Movie Name (2019).mkv', 'Movie Name', 2019],
    ['D:/Movies/Movie Name [2019] [1080p].mp4', 'Movie Name', 2019],
    ['D:/Movies/Movie Name (2019)/movie.mkv', 'Movie Name', 2019],
    ['D:/Movies/The.Dark.Knight.2008.2160p.UHD.BluRay.x265.10bit.HDR.mkv', 'The Dark Knight', 2008],
    ['D:/Movies/Blade_Runner_2049_2017_1080p.mkv', 'Blade Runner 2049', 2017],
    ['D:/Movies/1917.2019.1080p.WEBRip.mp4', '1917', 2019],
    ['D:/Movies/2012 (2009).mkv', '2012', 2009],
    ['D:/Movies/Inception.mkv', 'Inception', null],
    ['D:/Movies/Spirited.Away.1080p.BluRay.mkv', 'Spirited Away', null],
    ['D:/Movies/Mad Max - Fury Road (2015) [BluRay] [1080p] [YTS.AG].mp4', 'Mad Max - Fury Road', 2015],
    ['D:/Movies/Avengers Endgame (2019)/Avengers.Endgame.2019.1080p.mkv', 'Avengers Endgame', 2019],
    ['D:/Movies/Interstellar (2014)/video.mp4', 'Interstellar', 2014],
    ['D:/Movies/hindi_movie_name_2020_720p_hdrip.avi', 'Hindi Movie Name', 2020],
    // titles whose first word looks like a release tag
    ['D:/Movies/HEVC Ten Bit (2021).mkv', 'HEVC Ten Bit', 2021],
    ['D:/Movies/Remux Movie (2019)/movie.mkv', 'Remux Movie', 2019],
    ['D:/Movies/Cam.2018.1080p.WEB.mkv', 'Cam', 2018],
    ['D:/Movies/Extended Family.mkv', 'Extended Family', null],
  ])('%s → %s (%s)', (path, title, year) => {
    const r = P(path);
    expect(r.title).toBe(title);
    expect(r.year).toBe(year);
  });

  it('strips leading release tags like (Hi10) and [4K]', () => {
    expect(P('G:/x/1 Hello World/(Hi10)_Hello_World_(BD_1080p)_(Beatrice-Pookie)_(42E85B29).mkv')).toMatchObject({ title: 'Hello World', year: null });
    expect(P('F:/Movie/[4K] Kung Fu Panda「Edit」(SDP Interlude).mkv').title).toBe('Kung Fu Panda「Edit」');
    expect(P('F:/Movie/[YTS] Apollo 13 (1995).mp4')).toMatchObject({ title: 'Apollo 13', year: 1995 });
  });

  it('handles backslash windows paths and parent folder fallback', () => {
    expect(P('C:\\Films\\Parasite (2019)\\movie.mkv')).toMatchObject({ title: 'Parasite', year: 2019 });
  });

  it('detects samples', () => {
    expect(P('D:/Movies/Movie.2019.1080p-sample.mkv').isSample).toBe(true);
    expect(P('D:/Movies/Movie (2019)/Sample/movie.mkv').isSample).toBe(true);
    expect(P('D:/Movies/Movie (2019)/sample.mkv').isSample).toBe(true);
    expect(P('D:/Movies/Sampler Story (2019).mkv').isSample).toBe(false);
    expect(P('D:/Movies/Movie.2019.mkv').isSample).toBe(false);
  });

  it('never returns an empty title', () => {
    expect(P('D:/Movies/2019.mkv').title.length).toBeGreaterThan(0);
  });
});

describe('parseEpisode', () => {
  it.each([
    ['G:/movie/Record of Ragnarok - Season 3/Record of Ragnarok - S03E15 - A Clash of Souls.mkv', 'Record of Ragnarok', 3, 15, 'A Clash of Souls'],
    ['G:/movie/House.of.the.Dragon.S03.2160p.10bit.HDR.DV.WEBRip.6CH.x265-PSA/House.of.the.Dragon.S03E08.2160p.10bit.HDR.DV.WEBRip.6CH.x265.HEVC-PSA.mkv', 'House of the Dragon', 3, 8, null],
    ['G:/movie/Grand.Blue.Dreaming.S03.1080p.CR.WEB-DL/Grand.Blue.Dreaming.S03E12.Back.in.Okinawa.B-Side.1080p.CR.WEB-DL.AAC2.0.H.264-S3NKU.mkv', 'Grand Blue Dreaming', 3, 12, 'Back in Okinawa B-Side'],
    ['F:/anime/2 Another World/(Hi10)_Another_World_-_03_(BD_806p)_(Beatrice-Pookie)_(591124CE).mkv', 'Another World', 1, 3, null],
    ['D:/TV/Breaking Bad/Season 2/Breaking.Bad.2x05.Breakage.mkv', 'Breaking Bad', 2, 5, 'Breakage'],
    ['D:/TV/The Office/Season 04/S04E02.mkv', 'The Office', 4, 2, null],
    ['D:/Anime/[SubsPlease] Frieren - 12 (1080p) [ABCD1234].mkv', 'Frieren', 1, 12, null],
    ['D:/Anime/Frieren/Season 2/[SubsPlease] Frieren - 05 (1080p).mkv', 'Frieren', 2, 5, null],
  ])('%s', (p, show, season, episode, epTitle) => {
    expect(parseEpisode(p)).toEqual({ show, season, episode, episodeTitle: epTitle });
  });

  it.each([
    'F:/Movie/Spider-Man.Brand.New.Day.2026.2160p.iT.WEB-DL.mkv',
    'F:/Movie/2012 (2009).mkv',
    'F:/Movie/Zakir Khan - Haq Se Single (2017) (1080p).mkv',
    'F:/Movie/Apollo.13.1995.1080p.BluRay.x264.YIFY.mp4',
    'F:/Movie/Ocean\'s 11 (2001).mkv',
    'F:/Movie/Dabbe 4 - 2013.mkv',
    'F:/Movie/Siccin.7.2024.1080p.mkv',
  ])('movies are not episodes: %s', (p) => {
    expect(parseEpisode(p)).toBeNull();
  });
});

describe('isVideoFile', () => {
  it('accepts supported extensions case-insensitively', () => {
    for (const e of ['mp4', 'MKV', 'avi', 'mov', 'm4v', 'webm', 'ts', 'wmv']) expect(isVideoFile(`a.${e}`)).toBe(true);
    expect(isVideoFile('a.srt')).toBe(false);
    expect(isVideoFile('a.jpg')).toBe(false);
  });
});

describe('sidecarLanguage', () => {
  it('reads language codes from sidecar names', () => {
    expect(sidecarLanguage('Movie.mkv', 'Movie.en.srt')).toEqual({ match: true, language: 'en', forced: false });
    expect(sidecarLanguage('Movie.mkv', 'Movie.bn.srt')).toEqual({ match: true, language: 'bn', forced: false });
    expect(sidecarLanguage('Movie.mkv', 'Movie.srt')).toEqual({ match: true, language: null, forced: false });
    expect(sidecarLanguage('Movie.mkv', 'Movie.en.forced.srt')).toEqual({ match: true, language: 'en', forced: true });
    expect(sidecarLanguage('Movie.mkv', 'Other.en.srt').match).toBe(false);
    expect(sidecarLanguage('Movie.mkv', 'movie.EN.vtt')).toEqual({ match: true, language: 'en', forced: false });
  });
});
