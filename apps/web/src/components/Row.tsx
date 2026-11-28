import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import type { HomeRow } from '@lanflix/shared';
import { PosterCard } from './PosterCard';
import { ChevronLeft, ChevronRight } from './Icons';
import { cx } from '../lib/format';

export function Row({ row, index = 0 }: { row: HomeRow; index?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [atStart, setAtStart] = useState(true);
  const [atEnd, setAtEnd] = useState(false);

  const update = () => {
    const el = ref.current;
    if (!el) return;
    setAtStart(el.scrollLeft < 8);
    setAtEnd(el.scrollLeft + el.clientWidth >= el.scrollWidth - 8);
  };
  useEffect(() => {
    update();
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [row.items.length]);

  const scroll = (dir: 1 | -1) => {
    const el = ref.current;
    if (!el) return;
    el.scrollBy({ left: dir * el.clientWidth * 0.86, behavior: 'smooth' });
  };

  return (
    <motion.section
      initial={{ opacity: 0, y: 26 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-40px' }}
      transition={{ duration: 0.6, delay: Math.min(index, 3) * 0.05, ease: [0.16, 1, 0.3, 1] }}
      className="group/row relative my-5 md:my-8"
    >
      <h2 className="mb-2 px-4 text-lg font-semibold tracking-tight text-ink/95 sm:px-8 md:text-[1.35rem] lg:px-12">{row.title}</h2>
      <div className="relative">
        <button
          aria-label="Scroll left"
          onClick={() => scroll(-1)}
          className={cx(
            'absolute inset-y-0 left-0 z-20 hidden w-10 items-center justify-center bg-gradient-to-r from-bg/90 to-transparent opacity-0 transition-opacity md:flex lg:w-12',
            !atStart && 'group-hover/row:opacity-100',
          )}
        >
          <ChevronLeft size={34} />
        </button>
        <div
          ref={ref}
          onScroll={update}
          className="no-scrollbar flex snap-x snap-mandatory gap-2 overflow-x-auto scroll-px-4 px-4 py-4 sm:scroll-px-8 sm:px-8 md:gap-2.5 lg:scroll-px-12 lg:px-12"
          style={{ scrollBehavior: 'smooth' }}
        >
          {row.items.map((m) => (
            <PosterCard key={m.id} movie={m} rowId={row.id} kind={row.kind} />
          ))}
        </div>
        <button
          aria-label="Scroll right"
          onClick={() => scroll(1)}
          className={cx(
            'absolute inset-y-0 right-0 z-20 hidden w-10 items-center justify-center bg-gradient-to-l from-bg/90 to-transparent opacity-0 transition-opacity md:flex lg:w-12',
            !atEnd && 'group-hover/row:opacity-100',
          )}
        >
          <ChevronRight size={34} />
        </button>
      </div>
    </motion.section>
  );
}
