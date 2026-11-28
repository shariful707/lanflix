import { cx } from '../lib/format';

export const AVATAR_COLORS: Record<string, [string, string]> = {
  red: ['#ff4d5a', '#a80d1a'],
  blue: ['#4da3ff', '#1747b8'],
  green: ['#3ddc84', '#11804a'],
  yellow: ['#ffd447', '#c27c00'],
  purple: ['#b07bff', '#5a23b8'],
  teal: ['#3fe0d0', '#0b7f78'],
  orange: ['#ff9a4d', '#c24a00'],
  pink: ['#ff7ac6', '#b81a74'],
};

/** Original geometric face avatar (no third-party artwork). */
export function Avatar({ color, size = 96, className }: { color: string; size?: number; className?: string }) {
  const [a, b] = AVATAR_COLORS[color] ?? AVATAR_COLORS.red;
  const id = `av-${color}`;
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" className={cx('rounded-[14%] shrink-0', className)} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={a} />
          <stop offset="1" stopColor={b} />
        </linearGradient>
      </defs>
      <rect width="100" height="100" rx="14" fill={`url(#${id})`} />
      <circle cx="34" cy="40" r="6" fill="#0b0b0f" />
      <circle cx="66" cy="40" r="6" fill="#0b0b0f" />
      <path d="M28 62c6 10 14 15 22 15s16-5 22-15" stroke="#0b0b0f" strokeWidth="6" fill="none" strokeLinecap="round" />
    </svg>
  );
}
