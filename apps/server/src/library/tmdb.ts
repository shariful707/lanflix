import fs from 'node:fs';
import path from 'node:path';

const API = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p';

export interface TmdbSearchResult {
  id: number;
  title: string;
  original_title?: string;
  release_date?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  popularity?: number;
  vote_count?: number;
}

export function normalizeTitle(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(the|a|an)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  const t = s.replace(/\s/g, '');
  for (let i = 0; i < t.length - 1; i++) {
    const g = t.slice(i, i + 2);
    m.set(g, (m.get(g) ?? 0) + 1);
  }
  return m;
}
export function similarity(a: string, b: string): number {
  const x = normalizeTitle(a);
  const y = normalizeTitle(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const A = bigrams(x);
  const B = bigrams(y);
  let inter = 0;
  for (const [g, n] of A) inter += Math.min(n, B.get(g) ?? 0);
  const total = [...A.values()].reduce((s, n) => s + n, 0) + [...B.values()].reduce((s, n) => s + n, 0);
  return total ? (2 * inter) / total : 0;
}

export function scoreCandidate(title: string, year: number | null, c: TmdbSearchResult): number {
  const t = Math.max(similarity(title, c.title), c.original_title ? similarity(title, c.original_title) : 0);
  const cy = c.release_date ? Number(c.release_date.slice(0, 4)) : null;
  let y = 0.85;
  if (year && cy) y = year === cy ? 1 : Math.abs(year - cy) === 1 ? 0.9 : 0.45;
  else if (year && !cy) y = 0.7;
  return t * y;
}

export const MATCH_THRESHOLD = 0.6;

export function pickBestMatch(
  title: string,
  year: number | null,
  results: TmdbSearchResult[],
): { result: TmdbSearchResult; confidence: number } | null {
  let best: { result: TmdbSearchResult; confidence: number; tie: number } | null = null;
  for (const r of results.slice(0, 20)) {
    const confidence = scoreCandidate(title, year, r);
    const tie = Math.log10(1 + (r.vote_count ?? 0)) * 0.001;
    if (!best || confidence + tie > best.confidence + best.tie) best = { result: r, confidence, tie };
  }
  return best ? { result: best.result, confidence: Math.round(best.confidence * 1000) / 1000 } : null;
}

export class Tmdb {
  constructor(
    private apiKey: string,
    private language: string,
  ) {}

  private async get<T>(p: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
    const url = new URL(API + p);
    const bearer = this.apiKey.length > 40;
    if (!bearer) url.searchParams.set('api_key', this.apiKey);
    url.searchParams.set('language', this.language);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
    const res = await fetch(url, {
      headers: { Accept: 'application/json', ...(bearer ? { Authorization: `Bearer ${this.apiKey}` } : {}) },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`TMDB ${res.status} ${res.statusText}`);
    return (await res.json()) as T;
  }

  async search(query: string, year?: number | null): Promise<TmdbSearchResult[]> {
    const r = await this.get<{ results: TmdbSearchResult[] }>('/search/movie', {
      query,
      year: year ?? undefined,
      include_adult: 'false',
    });
    if (r.results.length === 0 && year) return this.search(query, null);
    return r.results;
  }

  /** TV search, mapped onto the movie result shape so pickBestMatch works unchanged. */
  async searchTv(query: string, year?: number | null): Promise<TmdbSearchResult[]> {
    const r = await this.get<{ results: any[] }>('/search/tv', { query, first_air_date_year: year ?? undefined, include_adult: 'false' });
    if (r.results.length === 0 && year) return this.searchTv(query, null);
    return r.results.map((t) => ({
      id: t.id,
      title: t.name,
      original_title: t.original_name,
      release_date: t.first_air_date,
      overview: t.overview,
      poster_path: t.poster_path,
      backdrop_path: t.backdrop_path,
      popularity: t.popularity,
      vote_count: t.vote_count,
    }));
  }

  tvDetails(id: number) {
    return this.get<any>(`/tv/${id}`, {
      append_to_response: 'credits,videos,images,content_ratings',
      include_image_language: `${this.language.slice(0, 2)},en,null`,
    });
  }

  details(id: number) {
    return this.get<any>(`/movie/${id}`, {
      append_to_response: 'credits,videos,images,release_dates',
      include_image_language: `${this.language.slice(0, 2)},en,null`,
    });
  }

  async download(remotePath: string, size: string, dir: string, name: string): Promise<string | null> {
    const ext = path.extname(remotePath) || '.jpg';
    const file = `${name}${ext}`;
    const full = path.join(dir, file);
    if (fs.existsSync(full)) return file;
    const res = await fetch(`${IMG}/${size}${remotePath}`, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) return null;
    fs.writeFileSync(full, Buffer.from(await res.arrayBuffer()));
    return file;
  }
}

/** Same as mapDetails, for a TMDB TV show payload. Pure. */
export function mapTvDetails(d: any, language: string) {
  const asMovie = {
    ...d,
    title: d.name,
    original_title: d.original_name,
    release_date: d.first_air_date,
    runtime: Array.isArray(d.episode_run_time) ? d.episode_run_time[0] : undefined,
    release_dates: undefined,
  };
  const m = mapDetails(asMovie, language);
  const region = language.split('-')[1] ?? 'US';
  const ratings: any[] = d.content_ratings?.results ?? [];
  const cert = ratings.find((r) => r.iso_3166_1 === region)?.rating ?? ratings.find((r) => r.iso_3166_1 === 'US')?.rating ?? null;
  return { ...m, maturity_rating: cert || null, director: d.created_by?.[0]?.name ?? m.director };
}

/** Extract the fields we store from a TMDB details payload. Pure. */
export function mapDetails(d: any, language: string) {
  const year = d.release_date ? Number(String(d.release_date).slice(0, 4)) : null;
  const cast = (d.credits?.cast ?? []).slice(0, 12).map((c: any) => ({ name: c.name, character: c.character || undefined }));
  const director = (d.credits?.crew ?? []).find((c: any) => c.job === 'Director')?.name ?? null;
  const vids: any[] = d.videos?.results ?? [];
  const trailer =
    vids.find((v) => v.site === 'YouTube' && v.type === 'Trailer' && v.official) ??
    vids.find((v) => v.site === 'YouTube' && v.type === 'Trailer') ??
    vids.find((v) => v.site === 'YouTube' && v.type === 'Teaser');
  const region = language.split('-')[1] ?? 'US';
  const rel: any[] = d.release_dates?.results ?? [];
  const cert = (r?: any) => r?.release_dates?.find((x: any) => x.certification)?.certification as string | undefined;
  const maturity = cert(rel.find((r) => r.iso_3166_1 === region)) ?? cert(rel.find((r) => r.iso_3166_1 === 'US')) ?? null;
  const logos: any[] = d.images?.logos ?? [];
  const lang2 = language.slice(0, 2);
  const logo =
    logos.find((l) => l.iso_639_1 === lang2 && String(l.file_path).endsWith('.png')) ??
    logos.find((l) => l.iso_639_1 === 'en' && String(l.file_path).endsWith('.png')) ??
    logos.find((l) => String(l.file_path).endsWith('.png'));
  return {
    title: d.title as string,
    original_title: (d.original_title as string) ?? null,
    year,
    overview: (d.overview as string) || null,
    tagline: (d.tagline as string) || null,
    runtime_min: (d.runtime as number) || null,
    genres: (d.genres ?? []).map((g: any) => g.name as string),
    cast,
    director,
    rating: typeof d.vote_average === 'number' && d.vote_count > 0 ? Math.round(d.vote_average * 10) / 10 : null,
    maturity_rating: maturity,
    trailer_url: trailer ? `https://www.youtube-nocookie.com/embed/${trailer.key}` : null,
    poster: d.poster_path as string | null,
    backdrop: d.backdrop_path as string | null,
    logo: (logo?.file_path as string) ?? null,
  };
}
