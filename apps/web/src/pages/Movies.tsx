import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { MovieCard } from '@lanflix/shared';
import { get } from '../lib/api';
import { PosterGrid } from '../components/PosterGrid';
import { EmptyState } from '../components/States';

const SORTS = [
  { v: 'added', l: 'Recently added' },
  { v: 'title', l: 'A–Z' },
  { v: 'year', l: 'Release year' },
  { v: 'rating', l: 'Top rated' },
];

export default function Movies({ type = 'movie' }: { type?: 'movie' | 'series' }) {
  const [params, setParams] = useSearchParams();
  const genre = params.get('genre') ?? '';
  const year = params.get('year') ?? '';
  const sort = params.get('sort') ?? 'added';
  const set = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    setParams(p, { replace: true });
  };

  const { data: facets } = useQuery({ queryKey: ['genres'], queryFn: () => get<{ genres: { name: string; count: number }[]; years: number[] }>('/genres') });
  const qs = new URLSearchParams({ type, ...(genre && { genre }), ...(year && { year }), sort }).toString();
  const { data, isLoading } = useQuery({ queryKey: ['movies', qs], queryFn: () => get<MovieCard[]>(`/movies?${qs}`) });

  const select = 'rounded border border-ink/30 bg-black/80 px-3 py-1.5 text-sm outline-none hover:border-ink focus:border-ink';
  return (
    <div className="px-4 pb-16 pt-24 sm:px-8 lg:px-12">
      <div className="mb-8 flex flex-wrap items-center gap-x-6 gap-y-3">
        <h1 className="text-3xl font-semibold md:text-4xl">{genre || (type === 'series' ? 'TV Shows' : 'Movies')}</h1>
        <select aria-label="Genre" className={select} value={genre} onChange={(e) => set('genre', e.target.value)}>
          <option value="">All genres</option>
          {facets?.genres.map((g) => (
            <option key={g.name} value={g.name}>
              {g.name} ({g.count})
            </option>
          ))}
        </select>
        <select aria-label="Year" className={select} value={year} onChange={(e) => set('year', e.target.value)}>
          <option value="">Any year</option>
          {facets?.years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
        <select aria-label="Sort" className={select} value={sort} onChange={(e) => set('sort', e.target.value)}>
          {SORTS.map((s) => (
            <option key={s.v} value={s.v}>
              {s.l}
            </option>
          ))}
        </select>
      </div>
      {isLoading ? (
        <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7">
          {Array.from({ length: 14 }).map((_, i) => (
            <div key={i} className="shimmer aspect-[2/3] rounded-md" />
          ))}
        </div>
      ) : data?.length ? (
        <PosterGrid items={data} gridId={`movies-${qs}`} />
      ) : (
        <EmptyState title="Nothing here yet" body={type === 'series' ? 'No TV shows match these filters.' : 'No movies match these filters.'} />
      )}
    </div>
  );
}
