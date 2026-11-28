import { motion } from 'framer-motion';
import type { MovieCard } from '@lanflix/shared';
import { Poster } from './Poster';
import { useModal } from '../store';

export function PosterGrid({ items, gridId }: { items: MovieCard[]; gridId: string }) {
  const open = useModal((s) => s.open);
  return (
    <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7 2xl:grid-cols-8">
      {items.map((m, i) => {
        const layoutId = `grid-${gridId}-${m.id}`;
        return (
          <motion.button
            key={m.id}
            layoutId={layoutId}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: Math.min(i, 24) * 0.02, duration: 0.35 }}
            whileHover={{ scale: 1.06, zIndex: 5 }}
            onClick={() => open(m.id, layoutId)}
            className="relative overflow-hidden rounded-md bg-surface text-left shadow-lg"
            aria-label={m.title}
          >
            <Poster movie={m} />
          </motion.button>
        );
      })}
    </div>
  );
}
