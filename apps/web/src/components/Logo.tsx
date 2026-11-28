import { useServerInfo } from '../lib/queries';
import { cx } from '../lib/format';

export function Logo({ className }: { className?: string }) {
  const { data } = useServerInfo();
  const name = data?.name ?? 'LANFlix';
  return (
    <span className={cx('font-display tracking-wide text-accent select-none leading-none', className)} style={{ textShadow: '0 2px 18px rgba(0,0,0,.45)' }}>
      {name}
    </span>
  );
}
