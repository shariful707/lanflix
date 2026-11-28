import { useState } from 'react';
import { cx } from '../lib/format';

/** Lazy image with a blur-up fade and a styled fallback when missing. */
export function Img({
  src,
  alt,
  className,
  fallbackTitle,
  eager,
}: {
  src: string | null | undefined;
  alt: string;
  className?: string;
  fallbackTitle?: string;
  eager?: boolean;
}) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div className={cx('flex items-center justify-center bg-gradient-to-br from-surface-3 to-surface p-3 text-center', className)}>
        <span className="font-display text-2xl leading-none text-ink/80 line-clamp-3">{fallbackTitle ?? alt}</span>
      </div>
    );
  }
  return (
    <div className={cx('shimmer overflow-hidden', className)}>
      <img
        src={src}
        alt={alt}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        draggable={false}
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
        className={cx('blur-up h-full w-full object-cover', loaded && 'loaded')}
      />
    </div>
  );
}
