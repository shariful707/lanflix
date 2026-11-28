import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, get, post } from '../../lib/api';
import { Spinner } from '../../components/States';
import { Logo } from '../../components/Logo';
import { ExternalIcon, LockIcon } from '../../components/Icons';
import { useAdminSocket, useLive } from './hooks';
import { cx } from '../../lib/format';
import Login from './Login';
import Setup from './Setup';
import Dashboard from './Dashboard';
import Libraries from './Libraries';
import MoviesAdmin from './MoviesAdmin';
import Collections from './Collections';
import Guests from './Guests';
import SettingsPage from './Settings';

interface Status {
  setupDone: boolean;
  authenticated: boolean;
  serverName: string;
}

const NAV = [
  ['', 'Dashboard'],
  ['libraries', 'Libraries'],
  ['movies', 'Movies & TV'],
  ['collections', 'Collections'],
  ['guests', 'Guests'],
  ['settings', 'Settings'],
] as const;

export default function AdminApp() {
  const qc = useQueryClient();
  const { data, error, isLoading, refetch } = useQuery({
    queryKey: ['admin-status'],
    queryFn: () => get<Status>('/admin/status'),
    retry: false,
  });
  const authed = !!data?.authenticated;
  useAdminSocket(authed);
  const connected = useLive((s) => s.connected);

  if (isLoading)
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <Spinner />
      </div>
    );
  if (error instanceof ApiError && error.status === 403)
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
        <div className="rounded-2xl border border-line bg-surface p-5 text-accent">
          <LockIcon size={44} />
        </div>
        <h1 className="text-2xl font-semibold">Admin is only available on the host PC</h1>
        <p className="max-w-md text-muted">Open this page on the computer that runs the server (http://localhost:8080/admin). The host can change this in Settings.</p>
        <a href="/browse" className="mt-2 rounded bg-ink px-5 py-2 font-semibold text-black">
          Go to the cinema
        </a>
      </div>
    );
  if (!data)
    return (
      <div className="flex min-h-dvh items-center justify-center text-muted">
        Can't reach the server. <button className="ml-2 underline" onClick={() => refetch()}>Retry</button>
      </div>
    );
  if (!data.setupDone) return <Setup onDone={() => qc.invalidateQueries({ queryKey: ['admin-status'] })} />;
  if (!authed) return <Login onDone={() => qc.invalidateQueries({ queryKey: ['admin-status'] })} />;

  const logout = async () => {
    await post('/admin/logout');
    await qc.invalidateQueries({ queryKey: ['admin-status'] });
  };

  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <aside className="sticky top-0 z-30 flex shrink-0 items-center gap-1 overflow-x-auto border-b border-line bg-surface/95 px-3 py-2 backdrop-blur md:h-dvh md:w-60 md:flex-col md:items-stretch md:gap-1 md:border-b-0 md:border-r md:px-4 md:py-6">
        <div className="mr-3 flex items-center gap-2 md:mb-8 md:mr-0 md:px-2">
          <Logo className="text-3xl" />
          <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted">Admin</span>
        </div>
        {NAV.map(([to, label]) => (
          <NavLink
            key={to}
            to={`/admin${to ? `/${to}` : ''}`}
            end={to === ''}
            className={({ isActive }) => cx('whitespace-nowrap rounded-md px-3 py-2 text-sm transition', isActive ? 'bg-white/10 font-semibold text-ink' : 'text-muted hover:bg-white/5 hover:text-ink')}
          >
            {label}
          </NavLink>
        ))}
        <div className="ml-auto flex items-center gap-1 md:ml-0 md:mt-auto md:flex-col md:items-stretch">
          <a href="/browse" target="_blank" rel="noreferrer" className="flex items-center gap-2 whitespace-nowrap rounded-md px-3 py-2 text-sm text-muted hover:bg-white/5 hover:text-ink">
            Guest view <ExternalIcon size={14} />
          </a>
          <button onClick={logout} className="whitespace-nowrap rounded-md px-3 py-2 text-left text-sm text-muted hover:bg-white/5 hover:text-ink">
            Log out
          </button>
          <span className="hidden items-center gap-2 px-3 pt-2 text-xs text-muted md:flex">
            <span className={cx('h-2 w-2 rounded-full', connected ? 'bg-emerald-400' : 'bg-amber-400')} /> {connected ? 'Live' : 'Reconnecting…'}
          </span>
        </div>
      </aside>
      <main className="min-w-0 flex-1 px-4 py-6 sm:px-8 md:py-10">
        <Routes>
          <Route index element={<Dashboard />} />
          <Route path="libraries" element={<Libraries />} />
          <Route path="movies" element={<MoviesAdmin />} />
          <Route path="collections" element={<Collections />} />
          <Route path="guests" element={<Guests />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Routes>
      </main>
    </div>
  );
}
