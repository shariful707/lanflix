import { motion } from 'framer-motion';
import { Logo } from '../components/Logo';

export default function Closed() {
  return (
    <div className="relative flex min-h-dvh items-center justify-center overflow-hidden px-6 text-center">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(229,9,20,.18),transparent_60%)]" />
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8 }} className="relative">
        <Logo className="mb-10 block text-5xl" />
        <div className="mx-auto mb-8 flex w-fit gap-3">
          {[0, 1, 2].map((i) => (
            <motion.span
              key={i}
              className="block h-16 w-3 rounded-full bg-accent/70"
              animate={{ opacity: [0.25, 1, 0.25] }}
              transition={{ duration: 2.4, repeat: Infinity, delay: i * 0.4 }}
            />
          ))}
        </div>
        <h1 className="mb-3 font-display text-6xl tracking-wide sm:text-7xl">The cinema is closed</h1>
        <p className="mx-auto max-w-md text-muted">The host has paused the server for now. Check back a little later — this page refreshes on its own.</p>
      </motion.div>
    </div>
  );
}
