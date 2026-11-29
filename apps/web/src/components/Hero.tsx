import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import type { MovieDetail } from '@lanflix/shared';
import { InfoIcon, PlayIcon } from './Icons';
import { useModal } from '../store';
import { fmtRuntime } from '../lib/format';
import { onMobileData } from '../lib/caps';

export function Hero({ movie }: { movie: MovieDetail }) {
  const nav = useNavigate();
  const open = useModal((s) => s.open);
  const reduce = useReducedMotion();
  const [trailer, setTrailer] = useState(false);
  const [trailerReady, setTrailerReady] = useState(false);

  useEffect(() => {
    setTrailer(false);
    setTrailerReady(false);
    if (!movie.trailerUrl || reduce || !navigator.onLine || onMobileData() || window.innerWidth < 768) return;
    const t = setTimeout(() => setTrailer(true), 3000);
    return () => clearTimeout(t);
  }, [movie.id, movie.trailerUrl, reduce]);

  const ytKey = movie.trailerUrl?.split('/embed/')[1];
  const resume = movie.progress && movie.progress.positionSec > 30;

  return (
    <section className="relative h-[78vh] min-h-[460px] w-full overflow-hidden md:h-[92vh] md:max-h-[980px]">
      <motion.div
        key={movie.id}
        initial={{ opacity: 0, scale: 1.06 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 1.4, ease: [0.16, 1, 0.3, 1] }}
        className="absolute inset-0"
      >
        {movie.backdrop ? (
          <img src={movie.backdrop} alt="" className="h-full w-full object-cover object-[center_20%]" />
        ) : (
          <div className="h-full w-full bg-gradient-to-br from-surface-3 via-surface to-bg" />
        )}
      </motion.div>

      <AnimatePresence>
        {trailer && ytKey && (
          <motion.div
            className="absolute inset-0"
            initial={{ opacity: 0 }}
            animate={{ opacity: trailerReady ? 1 : 0 }}
            transition={{ duration: 1.2 }}
          >
            <iframe
              title="Trailer"
              src={`${movie.trailerUrl}?autoplay=1&mute=1&controls=0&loop=1&playlist=${ytKey}&modestbranding=1&playsinline=1&rel=0&iv_load_policy=3&disablekb=1`}
              allow="autoplay; encrypted-media"
              onLoad={() => setTimeout(() => setTrailerReady(true), 1200)}
              className="pointer-events-none absolute left-1/2 top-1/2 h-[56.25vw] min-h-full w-[177.78vh] min-w-full -translate-x-1/2 -translate-y-1/2 scale-[1.15]"
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* gradients */}
      <div className="absolute inset-0 bg-gradient-to-r from-bg via-bg/55 to-transparent md:via-bg/35" />
      <div className="absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-bg via-bg/70 to-transparent" />
      <div className="absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-black/60 to-transparent" />

      <div className="relative flex h-full max-w-3xl flex-col justify-end px-4 pb-[16vh] sm:px-8 md:pb-[22vh] lg:px-12">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.9, delay: 0.25, ease: [0.16, 1, 0.3, 1] }}
        >
          {movie.logo ? (
            <img
              src={movie.logo}
              alt={movie.title}
              className="mb-5 max-h-36 w-auto max-w-[min(80vw,520px)] object-contain object-left drop-shadow-[0_6px_24px_rgba(0,0,0,.6)] md:max-h-44"
            />
          ) : (
            <h1 className="text-shadow mb-4 font-display text-6xl leading-[0.9] tracking-wide sm:text-7xl md:text-8xl lg:text-[7.5rem]">
              {movie.title}
            </h1>
          )}
          <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink/85">
            {movie.rating != null && (
              <span className="font-semibold text-emerald-400">{Math.round(movie.rating * 10)}% match</span>
            )}
            {movie.year && <span>{movie.year}</span>}
            {movie.maturityRating && (
              <span className="rounded-sm border border-ink/40 px-1.5 text-xs">{movie.maturityRating}</span>
            )}
            {movie.series ? (
              <span>
                {movie.series.seasons.length > 1
                  ? `${movie.series.seasons.length} Seasons`
                  : `${movie.series.seasons[0]?.episodes.length ?? 0} Episodes`}
              </span>
            ) : movie.runtimeMin ? (
              <span>{fmtRuntime(movie.runtimeMin)}</span>
            ) : null}
            {movie.quality && (
              <span className="rounded-sm border border-ink/40 px-1 text-[10px] font-bold">
                {movie.quality}
              </span>
            )}
          </div>
          {movie.overview && (
            <p className="text-shadow mb-6 line-clamp-3 max-w-xl text-sm text-ink/90 sm:text-base md:text-lg">
              {movie.overview}
            </p>
          )}
          <div className="flex gap-3">
            <button
              onClick={() => nav(`/watch/${movie.series?.playId ?? movie.id}`)}
              className="flex items-center gap-1.5 whitespace-nowrap rounded-md bg-ink px-4 py-2.5 text-sm font-bold text-black transition hover:bg-ink/80 sm:px-8 sm:text-lg"
            >
              <PlayIcon size={22} /> {movie.series ? movie.series.playLabel : resume ? 'Resume' : 'Play'}
            </button>
            <button
              onClick={() => open(movie.id)}
              className="flex items-center gap-1.5 whitespace-nowrap rounded-md bg-white/20 px-4 py-2.5 text-sm font-semibold backdrop-blur-sm transition hover:bg-white/30 sm:px-7 sm:text-lg"
            >
              <InfoIcon size={20} /> More Info
            </button>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
