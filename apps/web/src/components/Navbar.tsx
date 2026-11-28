import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Logo } from './Logo';
import { Avatar } from './Avatar';
import { SearchIcon, XIcon, ChevronDown } from './Icons';
import { useProfiles } from '../lib/queries';
import { useProfile } from '../store';
import { cx } from '../lib/format';

const links = [
  { to: '/browse', label: 'Home' },
  { to: '/shows', label: 'TV Shows' },
  { to: '/movies', label: 'Movies' },
  { to: '/my-list', label: 'My List' },
];

export function Navbar() {
  const [solid, setSolid] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const loc = useLocation();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const inputRef = useRef<HTMLInputElement>(null);
  const { data: profiles } = useProfiles();
  const { profileId, setProfile } = useProfile();
  const me = profiles?.find((p) => p.id === profileId);

  useEffect(() => {
    const onScroll = () => setSolid(window.scrollY > 40);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (loc.pathname === '/search') setSearchOpen(true);
  }, [loc.pathname]);

  // debounced search navigation
  useEffect(() => {
    if (!searchOpen) return;
    const t = setTimeout(() => {
      if (q.trim()) nav(`/search?q=${encodeURIComponent(q.trim())}`, { replace: loc.pathname === '/search' });
      else if (loc.pathname === '/search') nav('/browse', { replace: true });
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  return (
    <header
      className={cx(
        'fixed inset-x-0 top-0 z-40 transition-colors duration-500',
        solid ? 'bg-bg/95 shadow-[0_8px_30px_rgba(0,0,0,.45)] backdrop-blur-md' : 'bg-gradient-to-b from-black/75 to-transparent',
      )}
    >
      <nav className="mx-auto flex h-16 items-center gap-4 px-4 sm:px-8 lg:px-12 md:h-[68px]">
        <Link to="/browse" className="shrink-0">
          <Logo className="text-3xl md:text-[2.1rem]" />
        </Link>
        <ul className="ml-4 hidden items-center gap-5 text-sm md:flex">
          {links.map((l) => (
            <li key={l.to}>
              <NavLink
                to={l.to}
                className={({ isActive }) => cx('transition-colors hover:text-ink/80', isActive ? 'font-semibold text-ink' : 'text-ink/75')}
              >
                {l.label}
              </NavLink>
            </li>
          ))}
        </ul>
        <div className="ml-auto flex items-center gap-3">
          <div className={cx('flex items-center rounded border transition-all duration-300', searchOpen ? 'border-ink/60 bg-black/70' : 'border-transparent')}>
            <button
              aria-label="Search"
              className="p-2"
              onClick={() => {
                setSearchOpen(true);
                setTimeout(() => inputRef.current?.focus(), 30);
              }}
            >
              <SearchIcon size={20} />
            </button>
            <input
              ref={inputRef}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onBlur={() => !q && setSearchOpen(false)}
              placeholder="Titles, people, genres"
              className={cx('bg-transparent text-sm outline-none transition-all duration-300 placeholder:text-muted', searchOpen ? 'w-36 pr-2 sm:w-56' : 'w-0')}
              aria-label="Search titles"
            />
            {searchOpen && q && (
              <button aria-label="Clear search" className="pr-2" onClick={() => setQ('')}>
                <XIcon size={16} />
              </button>
            )}
          </div>
          <div className="relative" onMouseLeave={() => setMenu(false)}>
            <button className="flex items-center gap-1.5" onClick={() => setMenu((m) => !m)} onMouseEnter={() => setMenu(true)} aria-label="Profile menu">
              {me && <Avatar color={me.avatar} size={32} />}
              <ChevronDown size={14} className={cx('transition-transform', menu && 'rotate-180')} />
            </button>
            <AnimatePresence>
              {menu && (
                <motion.div
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.15 }}
                  className="absolute right-0 top-full w-56 pt-3"
                >
                  <div className="overflow-hidden rounded-md border border-line bg-black/95 py-2 text-sm shadow-2xl">
                    {profiles
                      ?.filter((p) => p.id !== profileId)
                      .slice(0, 5)
                      .map((p) => (
                        <button
                          key={p.id}
                          className="flex w-full items-center gap-3 px-4 py-2 hover:bg-white/5"
                          onClick={() => {
                            setProfile(p.id);
                            setMenu(false);
                            nav('/browse');
                          }}
                        >
                          <Avatar color={p.avatar} size={28} /> {p.name}
                        </button>
                      ))}
                    <Link to="/profiles" className="block px-4 py-2 hover:bg-white/5" onClick={() => setMenu(false)}>
                      Manage profiles
                    </Link>
                    <div className="mx-4 my-1 border-t border-line md:hidden" />
                    {links.map((l) => (
                      <Link key={l.to} to={l.to} className="block px-4 py-2 hover:bg-white/5 md:hidden" onClick={() => setMenu(false)}>
                        {l.label}
                      </Link>
                    ))}
                    <div className="mx-4 my-1 border-t border-line" />
                    <button
                      className="block w-full px-4 py-2 text-left text-muted hover:bg-white/5"
                      onClick={() => {
                        setProfile(null);
                        nav('/profiles');
                      }}
                    >
                      Switch profile
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </nav>
    </header>
  );
}
