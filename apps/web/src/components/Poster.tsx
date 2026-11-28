import type { MovieCard } from '@lanflix/shared';
import { Img } from './Img';

/** Auto-grabbed video frames carry no title, so we print one on them (real/uploaded posters stay clean). */
export const isFramePoster = (url: string | null | undefined) => !!url && /\/frame_\d+_/.test(url);

export function Poster({ movie }: { movie: MovieCard }) {
  const caption = isFramePoster(movie.poster);
  return (
    <div className="relative">
      <Img src={movie.poster} alt={movie.title} fallbackTitle={movie.title} className="aspect-[2/3] w-full" />
      {caption && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/60 to-transparent px-2.5 pb-2.5 pt-12">
          {movie.kind === 'series' && <span className="mb-1 inline-block rounded-sm bg-accent px-1 text-[9px] font-bold uppercase tracking-widest text-white">Series</span>}
          <p className="line-clamp-3 font-display text-[clamp(1.05rem,1.7vw,1.6rem)] leading-[0.95] tracking-wide text-white drop-shadow">{movie.title}</p>
        </div>
      )}
    </div>
  );
}
