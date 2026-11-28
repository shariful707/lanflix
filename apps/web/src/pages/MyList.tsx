import { Link } from 'react-router-dom';
import { useMyList } from '../lib/queries';
import { PosterGrid } from '../components/PosterGrid';
import { EmptyState } from '../components/States';
import { PlusIcon } from '../components/Icons';

export default function MyList() {
  const { data, isLoading } = useMyList();
  return (
    <div className="px-4 pb-16 pt-24 sm:px-8 lg:px-12">
      <h1 className="mb-8 text-3xl font-semibold md:text-4xl">My List</h1>
      {isLoading ? (
        <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="shimmer aspect-[2/3] rounded-md" />
          ))}
        </div>
      ) : data?.length ? (
        <PosterGrid items={data} gridId="mylist" />
      ) : (
        <EmptyState
          icon={<PlusIcon size={44} />}
          title="Your list is empty"
          body="Tap + on any movie to save it here for later."
          action={
            <Link to="/browse" className="rounded bg-ink px-6 py-2 font-semibold text-black">
              Browse movies
            </Link>
          }
        />
      )}
    </div>
  );
}
