import type { ReactNode } from 'react';
import { FilmIcon } from './Icons';

export function RowSkeleton({ count = 7, wide }: { count?: number; wide?: boolean }) {
  return (
    <div className="my-8">
      <div className="shimmer mx-4 mb-3 h-5 w-48 rounded sm:mx-8 lg:mx-12" />
      <div className="flex gap-2 overflow-hidden px-4 sm:px-8 lg:px-12">
        {Array.from({ length: count }).map((_, i) => (
          <div key={i} className={`shimmer shrink-0 rounded-md ${wide ? 'aspect-video w-[clamp(220px,28vw,360px)]' : 'aspect-[2/3] w-[clamp(112px,15vw,215px)]'}`} />
        ))}
      </div>
    </div>
  );
}

export function HeroSkeleton() {
  return (
    <div className="shimmer relative h-[78vh] min-h-[460px] md:h-[92vh]">
      <div className="absolute bottom-[22vh] left-4 space-y-4 sm:left-8 lg:left-12">
        <div className="h-20 w-[min(70vw,460px)] rounded bg-white/5" />
        <div className="h-4 w-[min(80vw,520px)] rounded bg-white/5" />
        <div className="h-4 w-[min(60vw,420px)] rounded bg-white/5" />
        <div className="flex gap-3">
          <div className="h-11 w-32 rounded bg-white/10" />
          <div className="h-11 w-40 rounded bg-white/5" />
        </div>
      </div>
    </div>
  );
}

export function EmptyState({ title, body, action, icon }: { title: string; body?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center px-6 text-center">
      <div className="relative mb-6">
        <div className="absolute inset-0 rounded-full bg-accent/25 blur-2xl" />
        <div className="relative rounded-2xl border border-line bg-surface-2 p-5 text-accent">{icon ?? <FilmIcon size={44} />}</div>
      </div>
      <h2 className="mb-2 text-2xl font-semibold">{title}</h2>
      {body && <div className="max-w-md text-muted">{body}</div>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

export function Spinner({ size = 56 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 50 50" className="animate-spin" aria-label="Loading">
      <circle cx="25" cy="25" r="20" fill="none" stroke="rgba(255,255,255,.15)" strokeWidth="4" />
      <path d="M25 5a20 20 0 0 1 20 20" fill="none" stroke="var(--accent)" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}
