import { useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { MovieCard } from '@lanflix/shared';
import { get } from '../lib/api';
import { PosterGrid } from '../components/PosterGrid';
import { EmptyState } from '../components/States';
import { SearchIcon } from '../components/Icons';

export default function Search() {
  const [params] = useSearchParams();
  const q = params.get('q') ?? '';
  const { data, isFetching } = useQuery({
    queryKey: ['search', q],
    queryFn: () => get<MovieCard[]>(`/movies?q=${encodeURIComponent(q)}`),
    enabled: !!q,
    placeholderData: keepPreviousData,
  });
  return (
    <div className="px-4 pb-16 pt-24 sm:px-8 lg:px-12">
      {q && (
        <p className="mb-6 text-muted">
          Results for <span className="text-ink">“{q}”</span> {isFetching && <span className="ml-2 text-xs">searching…</span>}
        </p>
      )}
      {!q ? (
        <EmptyState icon={<SearchIcon size={44} />} title="Search the cinema" body="Find movies by title, actor, director, genre or year." />
      ) : data?.length ? (
        <PosterGrid items={data} gridId="search" />
      ) : !isFetching ? (
        <EmptyState icon={<SearchIcon size={44} />} title={`No matches for “${q}”`} body="Try a different title, a person's name, a genre or a year." />
      ) : null}
    </div>
  );
}
