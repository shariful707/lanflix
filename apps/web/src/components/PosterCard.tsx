import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import type { MovieCard } from '@lanflix/shared';
import { Img } from './Img';
import { Poster } from './Poster';
import { CheckIcon, ChevronDown, PlayIcon, PlusIcon } from './Icons';
import { useModal } from '../store';
import { useMyList, useToggleList } from '../lib/queries';
import { cx, fmtRuntime } from '../lib/format';

const canHover = () => typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches;

export function PosterCard({ movie, rowId, kind = 'poster' }: { movie: MovieCard; rowId: string; kind?: 'poster' | 'continue' }) {
  const open = useModal((s) => s.open);
  const nav = useNavigate();
  const ref = useRef<HTMLDivElement>(null);
  const timer = useRef<number>();
  const [hoverRect, setHoverRect] = useState<DOMRect | null>(null);
  const layoutId = `card-${rowId}-${movie.id}`;

  const enter = () => {
    if (!canHover()) return;
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => ref.current && setHoverRect(ref.current.getBoundingClientRect()), 400);
  };
  const leave = () => clearTimeout(timer.current);
  useEffect(() => () => clearTimeout(timer.current), []);

  const pct = movie.progress && movie.progress.durationSec ? Math.min(100, (movie.progress.positionSec / movie.progress.durationSec) * 100) : 0;

  return (
    <>
      <motion.div
        ref={ref}
        layoutId={layoutId}
        onMouseEnter={enter}
        onMouseLeave={leave}
        onClick={() => (kind === 'continue' ? nav(`/watch/${movie.id}`) : open(movie.id, layoutId))}
        whileHover={{ scale: 1.08, zIndex: 10, boxShadow: '0 18px 40px rgba(0,0,0,.6)' }}
        transition={{ type: 'spring', stiffness: 300, damping: 26 }}
        className={cx(
          'relative shrink-0 cursor-pointer snap-start overflow-hidden rounded-md bg-surface',
          kind === 'continue' ? 'w-[clamp(220px,28vw,360px)]' : 'w-[clamp(112px,15vw,215px)]',
        )}
        role="button"
        tabIndex={0}
        aria-label={movie.title}
        onKeyDown={(e) => e.key === 'Enter' && (kind === 'continue' ? nav(`/watch/${movie.id}`) : open(movie.id, layoutId))}
      >
        {kind === 'continue' ? (
          <>
            <Img src={movie.backdrop ?? movie.poster} alt={movie.title} className="aspect-video w-full" />
            <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-transparent" />
            <div className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity hover:opacity-100">
              <span className="rounded-full border-2 border-ink/90 bg-black/40 p-3">
                <PlayIcon size={26} />
              </span>
            </div>
            <div className="absolute inset-x-3 bottom-3">
              <p className="mb-2 truncate text-sm font-semibold">
                {movie.title}
                {movie.episodeLabel && <span className="ml-2 font-normal text-ink/70">{movie.episodeLabel}</span>}
              </p>
              <div className="h-[3px] overflow-hidden rounded-full bg-white/30">
                <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
              </div>
            </div>
          </>
        ) : (
          <>
            <Poster movie={movie} />
            {pct > 0 && (
              <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/25">
                <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
              </div>
            )}
          </>
        )}
      </motion.div>
      {createPortal(
        <AnimatePresence>
          {hoverRect && <HoverCard movie={movie} rect={hoverRect} layoutId={layoutId} onClose={() => setHoverRect(null)} />}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}

function HoverCard({ movie, rect, layoutId, onClose }: { movie: MovieCard; rect: DOMRect; layoutId: string; onClose: () => void }) {
  const nav = useNavigate();
  const open = useModal((s) => s.open);
  const { data: list } = useMyList();
  const toggle = useToggleList();
  const inList = !!list?.some((m) => m.id === movie.id);
  const w = Math.max(rect.width * 1.55, 300);
  const left = Math.min(Math.max(8, rect.left + rect.width / 2 - w / 2), window.innerWidth - w - 8);
  const top = Math.max(8, rect.top + window.scrollY - 24);

  useEffect(() => {
    const onScroll = () => onClose();
    window.addEventListener('scroll', onScroll, { passive: true, once: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [onClose]);

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.72, y: 10 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.8, transition: { duration: 0.15 } }}
      transition={{ type: 'spring', stiffness: 320, damping: 28 }}
      onMouseLeave={onClose}
      style={{ position: 'absolute', left, top, width: w, zIndex: 45 }}
      className="overflow-hidden rounded-lg bg-surface-2 shadow-[0_24px_60px_rgba(0,0,0,.75)]"
    >
      <div className="relative cursor-pointer" onClick={() => nav(`/watch/${movie.playId ?? movie.id}`)}>
        <Img src={movie.backdrop ?? movie.poster} alt={movie.title} className="aspect-video w-full" eager />
        <div className="absolute inset-0 bg-gradient-to-t from-surface-2 via-transparent to-transparent" />
        {movie.logo ? (
          <img src={movie.logo} alt="" className="absolute bottom-2 left-3 max-h-12 max-w-[60%] object-contain" />
        ) : (
          <p className="absolute bottom-2 left-3 right-3 font-display text-2xl leading-none">{movie.title}</p>
        )}
      </div>
      <div className="space-y-2.5 p-3.5">
        <div className="flex items-center gap-2">
          <button aria-label="Play" onClick={() => nav(`/watch/${movie.playId ?? movie.id}`)} className="rounded-full bg-ink p-2 text-black transition hover:bg-ink/80">
            <PlayIcon size={18} />
          </button>
          <button
            aria-label={inList ? 'Remove from My List' : 'Add to My List'}
            onClick={() => toggle.mutate({ movieId: movie.id, add: !inList })}
            className="rounded-full border-2 border-ink/50 p-1.5 transition hover:border-ink"
          >
            {inList ? <CheckIcon size={18} /> : <PlusIcon size={18} />}
          </button>
          <button
            aria-label="More info"
            onClick={() => {
              onClose();
              open(movie.id, layoutId);
            }}
            className="ml-auto rounded-full border-2 border-ink/50 p-1.5 transition hover:border-ink"
          >
            <ChevronDown size={18} />
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink/85">
          {movie.rating != null && <span className="font-semibold text-emerald-400">{Math.round(movie.rating * 10)}% match</span>}
          {movie.maturityRating && <span className="border border-ink/40 px-1">{movie.maturityRating}</span>}
          {movie.year && <span>{movie.year}</span>}
          {movie.kind === 'series' ? (
            <span>{seriesMeta(movie)}</span>
          ) : movie.runtimeMin ? (
            <span>{fmtRuntime(movie.runtimeMin)}</span>
          ) : null}
          {movie.quality && <span className="rounded-sm border border-ink/40 px-1 text-[10px] font-bold">{movie.quality}</span>}
        </div>
        {movie.genres.length > 0 && (
          <p className="text-xs text-ink/90">
            {movie.genres.slice(0, 3).map((g, i) => (
              <span key={g}>
                {i > 0 && <span className="mx-1.5 text-muted">•</span>}
                {g}
              </span>
            ))}
          </p>
        )}
      </div>
    </motion.div>
  );
}

export function seriesMeta(m: { seasons?: number; episodes?: number }): string {
  if (!m.episodes) return 'Series';
  if ((m.seasons ?? 1) > 1) return `${m.seasons} Seasons`;
  return `${m.episodes} Episode${m.episodes === 1 ? '' : 's'}`;
}
