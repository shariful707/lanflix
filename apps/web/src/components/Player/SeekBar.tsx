import { useRef, useState } from 'react';
import type { SpriteCue } from '../../lib/vtt';
import { fmtTime } from '../../lib/format';

interface Props {
  duration: number;
  current: number;
  /** [start, end] of what can be played without a restart (absolute seconds) */
  available: [number, number];
  sprites: SpriteCue[];
  onSeek: (t: number) => void;
  onScrub?: (active: boolean) => void;
}

export function SeekBar({ duration, current, available, sprites, onSeek, onScrub }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ x: number; t: number } | null>(null);
  const [drag, setDragState] = useState<number | null>(null);
  const dragRef = useRef<number | null>(null);
  const setDrag = (v: number | null) => {
    dragRef.current = v;
    setDragState(v);
  };

  const timeAt = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    return { x: f * r.width, t: f * duration, w: r.width };
  };

  const pct = (t: number) => (duration ? `${Math.min(100, Math.max(0, (t / duration) * 100))}%` : '0%');
  const shown = drag ?? current;
  const preview = hover ?? (drag != null ? { x: (drag / duration) * (ref.current?.clientWidth ?? 0), t: drag } : null);
  const sprite = preview && sprites.length ? sprites.find((s) => preview.t >= s.start && preview.t < s.end) ?? null : null;
  const width = ref.current?.clientWidth ?? 0;
  const tipW = sprite ? sprite.w : 64;
  const tipLeft = preview ? Math.min(Math.max(preview.x - tipW / 2, 0), Math.max(0, width - tipW)) : 0;

  return (
    <div
      ref={ref}
      className="group/seek relative flex h-6 cursor-pointer touch-none items-center"
      onPointerMove={(e) => {
        const { x, t } = timeAt(e.clientX);
        if (e.pointerType === 'mouse') setHover({ x, t });
        if (dragRef.current != null) setDrag(t);
      }}
      onPointerLeave={() => setHover(null)}
      onPointerDown={(e) => {
        (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
        setDrag(timeAt(e.clientX).t);
        onScrub?.(true);
      }}
      onPointerUp={(e) => {
        if (dragRef.current != null) onSeek(timeAt(e.clientX).t);
        setDrag(null);
        onScrub?.(false);
      }}
      onPointerCancel={() => {
        setDrag(null);
        onScrub?.(false);
      }}
      role="slider"
      aria-label="Seek"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(shown)}
      tabIndex={-1}
    >
      <div className="relative h-[5px] w-full rounded-full bg-white/25 transition-[height] group-hover/seek:h-[7px]">
        <div className="absolute inset-y-0 rounded-full bg-white/35" style={{ left: pct(available[0]), width: `calc(${pct(available[1])} - ${pct(available[0])})` }} />
        <div className="absolute inset-y-0 left-0 rounded-full bg-accent" style={{ width: pct(shown) }} />
        <div
          className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 scale-0 rounded-full bg-accent shadow transition-transform group-hover/seek:scale-100"
          style={{ left: pct(shown), transform: drag != null ? 'translate(-50%,-50%) scale(1.15)' : undefined }}
        />
      </div>
      {preview && (
        <div className="pointer-events-none absolute bottom-7 flex flex-col items-center" style={{ left: tipLeft, width: tipW }}>
          {sprite && (
            <div
              className="mb-1.5 overflow-hidden rounded border-2 border-ink/90 shadow-2xl"
              style={{
                width: sprite.w,
                height: sprite.h,
                backgroundImage: `url("${sprite.url}")`,
                backgroundPosition: `-${sprite.x}px -${sprite.y}px`,
                backgroundRepeat: 'no-repeat',
              }}
            />
          )}
          <span className="rounded bg-black/80 px-1.5 py-0.5 text-xs font-semibold tabular-nums">{fmtTime(preview.t)}</span>
        </div>
      )}
    </div>
  );
}
