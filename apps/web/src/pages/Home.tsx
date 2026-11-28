import { useHome } from '../lib/queries';
import { Hero } from '../components/Hero';
import { Row } from '../components/Row';
import { EmptyState, HeroSkeleton, RowSkeleton } from '../components/States';

export default function Home() {
  const { data, isLoading, isError, refetch } = useHome();

  if (isLoading)
    return (
      <>
        <HeroSkeleton />
        <div className="-mt-28 relative">
          <RowSkeleton />
          <RowSkeleton />
        </div>
      </>
    );
  if (isError)
    return (
      <div className="pt-24">
        <EmptyState
          title="Can't reach the cinema"
          body="The host PC might be off or the server stopped. Check you're on the same Wi-Fi."
          action={
            <button onClick={() => refetch()} className="rounded bg-ink px-6 py-2 font-semibold text-black">
              Try again
            </button>
          }
        />
      </div>
    );
  if (!data?.hero && !data?.rows.length)
    return (
      <div className="pt-24">
        <EmptyState title="The host hasn't added movies yet" body="Once the host publishes some movies, they'll appear right here. Grab the popcorn in the meantime." />
      </div>
    );

  return (
    <>
      {data.hero && <Hero movie={data.hero} />}
      <div className="relative z-10 -mt-[12vh] pb-16 md:-mt-[16vh]">
        {data.rows.map((r, i) => (
          <Row key={r.id} row={r} index={i} />
        ))}
      </div>
    </>
  );
}
