import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { post } from '../../lib/api';
import { Logo } from '../../components/Logo';
import { Button, Field, Input } from '../../components/admin/ui';
import { FolderBrowser } from '../../components/admin/FolderBrowser';
import { CheckIcon, FolderIcon, TrashIcon } from '../../components/Icons';
import { useAdminSocket, useLive } from './hooks';
import { cx } from '../../lib/format';

const STEPS = ['Password', 'Movie folders', 'Metadata', 'First scan'];

export default function Setup({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(0);
  const [name, setName] = useState('LANFlix');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [folders, setFolders] = useState<string[]>([]);
  const [browse, setBrowse] = useState(false);
  const [tmdb, setTmdb] = useState('');
  const [err, setErr] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [finished, setFinished] = useState(false);
  useAdminSocket(finished);
  const scans = Object.values(useLive((s) => s.scans));

  const nextFromPassword = () => {
    if (pw.length < 6) return setErr('Use at least 6 characters.');
    if (pw !== pw2) return setErr("The passwords don't match.");
    setErr('');
    setStep(1);
  };

  const finish = async () => {
    setSubmitting(true);
    setErr('');
    try {
      await post('/admin/setup', { password: pw, libraries: folders, tmdbApiKey: tmdb.trim() || undefined, serverName: name.trim() || undefined });
      setFinished(true);
      setStep(3);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const done = scans.length > 0 && scans.every((s) => s.status !== 'running');

  return (
    <div className="relative flex min-h-dvh items-center justify-center px-4 py-12">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(229,9,20,.18),transparent_55%)]" />
      <div className="relative w-full max-w-xl">
        <div className="mb-8 text-center">
          <Logo className="text-5xl" />
          <p className="mt-2 text-muted">Let's set up your home cinema.</p>
        </div>
        <ol className="mb-6 flex items-center justify-between gap-2">
          {STEPS.map((s, i) => (
            <li key={s} className="flex flex-1 items-center gap-2">
              <span className={cx('flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold', i < step ? 'bg-emerald-500 text-black' : i === step ? 'bg-accent text-white' : 'bg-surface-3 text-muted')}>
                {i < step ? <CheckIcon size={14} /> : i + 1}
              </span>
              <span className={cx('hidden text-xs sm:inline', i === step ? 'text-ink' : 'text-muted')}>{s}</span>
              {i < STEPS.length - 1 && <span className="h-px flex-1 bg-line" />}
            </li>
          ))}
        </ol>
        <div className="rounded-2xl border border-line bg-surface/90 p-6 shadow-2xl backdrop-blur sm:p-8">
          <AnimatePresence mode="wait">
            <motion.div key={step} initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} transition={{ duration: 0.2 }}>
              {step === 0 && (
                <div className="space-y-4">
                  <h2 className="text-xl font-semibold">Name your cinema & protect the admin panel</h2>
                  <Field label="Cinema name" hint="Shown to guests in the top-left corner.">
                    <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
                  </Field>
                  <Field label="Admin password" hint="Only you need this. Guests never log in.">
                    <Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" autoFocus />
                  </Field>
                  <Field label="Confirm password">
                    <Input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" onKeyDown={(e) => e.key === 'Enter' && nextFromPassword()} />
                  </Field>
                  {err && <p className="text-sm text-red-300">{err}</p>}
                  <div className="flex justify-end">
                    <Button variant="primary" onClick={nextFromPassword}>
                      Continue
                    </Button>
                  </div>
                </div>
              )}
              {step === 1 && (
                <div className="space-y-4">
                  <h2 className="text-xl font-semibold">Where are your movies?</h2>
                  <p className="text-sm text-muted">Add one or more folders. Sub-folders are included. You can change this later.</p>
                  <div className="space-y-2">
                    {folders.map((f) => (
                      <div key={f} className="flex items-center gap-3 rounded-md border border-line bg-bg px-3 py-2 text-sm">
                        <FolderIcon size={18} className="text-amber-300/80" />
                        <span className="flex-1 truncate">{f}</span>
                        <button aria-label="Remove folder" onClick={() => setFolders(folders.filter((x) => x !== f))} className="text-muted hover:text-red-300">
                          <TrashIcon size={16} />
                        </button>
                      </div>
                    ))}
                    <Button onClick={() => setBrowse(true)} className="w-full">
                      <FolderIcon size={16} /> Add a folder…
                    </Button>
                  </div>
                  <div className="flex justify-between">
                    <Button variant="ghost" onClick={() => setStep(0)}>
                      Back
                    </Button>
                    <Button variant="primary" onClick={() => setStep(2)}>
                      {folders.length ? 'Continue' : 'Skip for now'}
                    </Button>
                  </div>
                  <FolderBrowser open={browse} onClose={() => setBrowse(false)} onPick={(p) => !folders.includes(p) && setFolders([...folders, p])} />
                </div>
              )}
              {step === 2 && (
                <div className="space-y-4">
                  <h2 className="text-xl font-semibold">Posters & details (optional)</h2>
                  <p className="text-sm text-muted">
                    With a free TMDB API key, LANFlix downloads posters, backdrops, cast and trailers once and keeps them on this PC. Without one, it uses
                    the file names and grabs frames from the video, so everything still works offline.
                  </p>
                  <Field label="TMDB API key (v3 key or v4 read token)" hint="Create one at themoviedb.org → Settings → API.">
                    <Input value={tmdb} onChange={(e) => setTmdb(e.target.value)} placeholder="Leave empty to skip" />
                  </Field>
                  {err && <p className="text-sm text-red-300">{err}</p>}
                  <div className="flex justify-between">
                    <Button variant="ghost" onClick={() => setStep(1)}>
                      Back
                    </Button>
                    <Button variant="primary" onClick={finish} disabled={submitting}>
                      {submitting ? 'Saving…' : folders.length ? 'Finish & scan' : 'Finish'}
                    </Button>
                  </div>
                </div>
              )}
              {step === 3 && (
                <div className="space-y-5">
                  <h2 className="text-xl font-semibold">{folders.length ? (done ? 'Scan complete' : 'Scanning your library…') : "You're all set"}</h2>
                  {scans.map((s) => (
                    <div key={s.libraryId} className="rounded-md border border-line bg-bg p-3 text-sm">
                      <p className="mb-2 truncate text-muted">{s.path}</p>
                      <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-surface-3">
                        <motion.div className="h-full bg-accent" animate={{ width: s.status === 'running' ? `${s.found ? (s.processed / s.found) * 100 : 5}%` : '100%' }} />
                      </div>
                      <p className="text-xs text-muted">
                        {s.status === 'error' ? <span className="text-red-300">{s.error}</span> : `${s.processed} files checked · ${s.added} movies added`}
                        {s.current && s.status === 'running' ? ` · ${s.current}` : ''}
                      </p>
                    </div>
                  ))}
                  <p className="text-sm text-muted">New movies start <b className="text-ink">hidden</b> — publish the ones guests should see from the Movies page.</p>
                  <div className="flex justify-end">
                    <Button variant="primary" onClick={onDone}>
                      Open the dashboard
                    </Button>
                  </div>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
