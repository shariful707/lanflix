import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { useQueryClient } from '@tanstack/react-query';
import { AVATARS, type Profile } from '@lanflix/shared';
import { Avatar } from '../components/Avatar';
import { Logo } from '../components/Logo';
import { PencilIcon, PlusIcon, TrashIcon } from '../components/Icons';
import { useProfiles } from '../lib/queries';
import { useProfile } from '../store';
import { del, patch, post } from '../lib/api';
import { cx } from '../lib/format';

export default function ProfilePicker() {
  const { data: profiles, isLoading } = useProfiles();
  const setProfile = useProfile((s) => s.setProfile);
  const current = useProfile((s) => s.profileId);
  const nav = useNavigate();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<{ id?: number; name: string; avatar: string } | null>(null);
  const [err, setErr] = useState('');

  const pick = (p: Profile) => {
    if (editing) return setForm({ id: p.id, name: p.name, avatar: p.avatar });
    setProfile(p.id);
    nav('/browse');
  };

  const save = async () => {
    if (!form?.name.trim()) return setErr('Please enter a name');
    try {
      if (form.id) await patch(`/profiles/${form.id}`, { name: form.name, avatar: form.avatar });
      else {
        const p = await post<Profile>('/profiles', { name: form.name, avatar: form.avatar });
        await qc.refetchQueries({ queryKey: ['profiles'] });
        if (!editing) {
          setProfile(p.id);
          nav('/browse');
        }
      }
      await qc.invalidateQueries({ queryKey: ['profiles'] });
      setForm(null);
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const remove = async () => {
    if (!form?.id) return;
    if (!confirm(`Delete "${form.name}"? Their watch history and My List will be removed.`)) return;
    await del(`/profiles/${form.id}`);
    if (current === form.id) setProfile(null);
    await qc.invalidateQueries({ queryKey: ['profiles'] });
    setForm(null);
  };

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-bg px-4 py-16">
      <Logo className="fixed left-6 top-5 text-4xl md:left-12" />
      <AnimatePresence mode="wait">
        {!form ? (
          <motion.div key="grid" initial={{ opacity: 0, scale: 1.04 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }} transition={{ duration: 0.35 }} className="text-center">
            <h1 className="mb-10 text-3xl font-medium sm:text-5xl">{editing ? 'Manage Profiles' : "Who's watching?"}</h1>
            <div className="flex max-w-4xl flex-wrap justify-center gap-5 sm:gap-8">
              {isLoading &&
                Array.from({ length: 3 }).map((_, i) => <div key={i} className="shimmer h-28 w-28 rounded-xl sm:h-36 sm:w-36" />)}
              {profiles?.map((p, i) => (
                <motion.button
                  key={p.id}
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.05, duration: 0.4 }}
                  onClick={() => pick(p)}
                  className="group flex w-28 flex-col items-center gap-3 sm:w-36"
                >
                  <div className="relative rounded-[14%] outline-2 outline-offset-4 outline-transparent transition-all group-hover:outline-ink group-focus-visible:outline-ink">
                    <Avatar color={p.avatar} size={144} className="h-28 w-28 sm:h-36 sm:w-36" />
                    {editing && (
                      <div className="absolute inset-0 flex items-center justify-center rounded-[14%] bg-black/55">
                        <PencilIcon size={34} />
                      </div>
                    )}
                  </div>
                  <span className="max-w-full truncate text-muted transition group-hover:text-ink">{p.name}</span>
                </motion.button>
              ))}
              {!isLoading && (
                <motion.button
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: (profiles?.length ?? 0) * 0.05, duration: 0.4 }}
                  onClick={() => setForm({ name: '', avatar: AVATARS[(profiles?.length ?? 0) % AVATARS.length] })}
                  className="group flex w-28 flex-col items-center gap-3 sm:w-36"
                >
                  <div className="flex h-28 w-28 items-center justify-center rounded-[14%] border-2 border-transparent text-muted transition group-hover:border-ink group-hover:bg-ink/5 group-hover:text-ink sm:h-36 sm:w-36">
                    <PlusIcon size={64} strokeWidth={1.5} />
                  </div>
                  <span className="text-muted transition group-hover:text-ink">Add Profile</span>
                </motion.button>
              )}
            </div>
            {!!profiles?.length && (
              <button
                onClick={() => setEditing((e) => !e)}
                className={cx('mt-14 border px-7 py-2 tracking-[0.2em] transition', editing ? 'border-ink bg-ink font-semibold text-black' : 'border-muted text-muted hover:border-ink hover:text-ink')}
              >
                {editing ? 'DONE' : 'MANAGE PROFILES'}
              </button>
            )}
          </motion.div>
        ) : (
          <motion.div key="form" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} className="w-full max-w-xl">
            <h1 className="mb-2 text-4xl font-medium">{form.id ? 'Edit Profile' : 'Add Profile'}</h1>
            <p className="mb-6 text-muted">{form.id ? 'Change the name or picture.' : 'Add a profile for another person watching on this Wi-Fi.'}</p>
            <div className="flex items-start gap-6 border-y border-line py-6">
              <Avatar color={form.avatar} size={112} />
              <div className="flex-1 space-y-4">
                <input
                  autoFocus
                  value={form.name}
                  maxLength={24}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  onKeyDown={(e) => e.key === 'Enter' && save()}
                  placeholder="Name"
                  className="w-full rounded bg-surface-3 px-4 py-2.5 outline-none ring-ink/60 focus:ring-2"
                />
                <div className="flex flex-wrap gap-2">
                  {AVATARS.map((a) => (
                    <button key={a} onClick={() => setForm({ ...form, avatar: a })} aria-label={`Avatar ${a}`} className={cx('rounded-lg p-0.5 transition', form.avatar === a ? 'ring-2 ring-ink' : 'opacity-70 hover:opacity-100')}>
                      <Avatar color={a} size={40} />
                    </button>
                  ))}
                </div>
                {err && <p className="text-sm text-red-400">{err}</p>}
              </div>
            </div>
            <div className="mt-6 flex flex-wrap gap-3">
              <button onClick={save} className="bg-ink px-7 py-2 font-semibold tracking-wider text-black hover:bg-accent hover:text-white">
                {form.id ? 'SAVE' : 'CONTINUE'}
              </button>
              <button onClick={() => setForm(null)} className="border border-muted px-7 py-2 tracking-wider text-muted hover:border-ink hover:text-ink">
                CANCEL
              </button>
              {form.id && (
                <button onClick={remove} className="ml-auto flex items-center gap-2 border border-muted px-5 py-2 tracking-wider text-muted hover:border-red-400 hover:text-red-400">
                  <TrashIcon size={16} /> DELETE PROFILE
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
