import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { useProfiles, useServerInfo } from './lib/queries';
import { useProfile } from './store';
import { Navbar } from './components/Navbar';
import { DetailsModal } from './components/DetailsModal';
import { Spinner } from './components/States';
import ProfilePicker from './pages/ProfilePicker';
import Home from './pages/Home';
import Movies from './pages/Movies';
import MyList from './pages/MyList';
import Search from './pages/Search';
import Watch from './pages/Watch';
import Closed from './pages/Closed';

const AdminApp = lazy(() => import('./pages/admin/AdminApp'));

function useAccent() {
  const { data } = useServerInfo();
  useEffect(() => {
    if (data?.accentColor) document.documentElement.style.setProperty('--accent', data.accentColor);
    if (data?.name) document.title = data.name;
  }, [data?.accentColor, data?.name]);
}

/** Guests must pick a profile first; a deleted profile sends them back to the picker. */
function ProfileGate() {
  const { profileId, setProfile } = useProfile();
  const { data: profiles, isSuccess, isFetching } = useProfiles();
  useEffect(() => {
    // only trust a settled list — a stale cache must not kick out a just-created profile
    if (isSuccess && !isFetching && profileId && !profiles.some((p) => p.id === profileId)) setProfile(null);
  }, [isSuccess, isFetching, profiles, profileId, setProfile]);
  if (!profileId) return <Navigate to="/profiles" replace />;
  return <Outlet />;
}

/** a fresh player per title: "Next up" navigates /watch/5 → /watch/6 on the same route */
function WatchKeyed() {
  const { id } = useParams();
  return <Watch key={id} />;
}

function GuestLayout() {
  const loc = useLocation();
  return (
    <>
      <Navbar />
      <AnimatePresence mode="wait">
        <motion.main key={loc.pathname} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }}>
          <Outlet />
        </motion.main>
      </AnimatePresence>
      <DetailsModal />
      <footer className="px-4 pb-10 pt-6 text-xs text-muted/70 sm:px-8 lg:px-12">Streaming from the host PC on your local network.</footer>
    </>
  );
}

export default function App() {
  useAccent();
  const loc = useLocation();
  const { data: info } = useServerInfo();
  const isAdmin = loc.pathname.startsWith('/admin');

  if (!isAdmin && info && !info.open) return <Closed />;

  return (
    <Routes>
      <Route
        path="/admin/*"
        element={
          <Suspense
            fallback={
              <div className="flex min-h-dvh items-center justify-center">
                <Spinner />
              </div>
            }
          >
            <AdminApp />
          </Suspense>
        }
      />
      <Route path="/profiles" element={<ProfilePicker />} />
      <Route element={<ProfileGate />}>
        <Route path="/watch/:id" element={<WatchKeyed />} />
        <Route element={<GuestLayout />}>
          <Route path="/browse" element={<Home />} />
          <Route path="/movies" element={<Movies type="movie" />} />
          <Route path="/shows" element={<Movies type="series" />} />
          <Route path="/my-list" element={<MyList />} />
          <Route path="/search" element={<Search />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/browse" replace />} />
    </Routes>
  );
}
