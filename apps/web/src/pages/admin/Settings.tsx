import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Settings } from '@lanflix/shared';
import { get, patch, post } from '../../lib/api';
import { Badge, Button, Card, Field, Input, PageHeader, Toggle } from '../../components/admin/ui';

type View = Settings & { tmdbConfigured: boolean; nvenc: boolean; gpuName: string | null; runningPort: number };

const ACCENTS = ['#e50914', '#f5a623', '#22c55e', '#0ea5e9', '#8b5cf6', '#ec4899', '#f97316', '#14b8a6'];

export default function SettingsPage() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['admin', 'settings'], queryFn: () => get<View>('/admin/settings') });
  const [form, setForm] = useState<Partial<View>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pw, setPw] = useState('');
  useEffect(() => {
    if (data) setForm(data);
  }, [data]);
  if (!data) return <div className="shimmer h-96 rounded-xl" />;

  const set = <K extends keyof View>(k: K, v: View[K]) => setForm((f) => ({ ...f, [k]: v }));
  const save = async () => {
    const changed: Record<string, unknown> = {};
    for (const k of Object.keys(form) as (keyof View)[]) {
      if (['tmdbConfigured', 'nvenc', 'gpuName', 'runningPort'].includes(k)) continue;
      if (form[k] !== data[k]) changed[k] = form[k];
    }
    try {
      const r = await patch<{ restartRequired?: boolean }>('/admin/settings', changed);
      setMsg({ ok: true, text: r.restartRequired ? 'Saved. Restart LANFlix for the new port to take effect.' : 'Settings saved.' });
      await qc.invalidateQueries({ queryKey: ['admin'] });
      await qc.invalidateQueries({ queryKey: ['server-info'] });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };

  const num = (k: keyof View) => ({
    type: 'number',
    value: String(form[k] ?? ''),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(k, Number(e.target.value) as never),
  });

  return (
    <>
      <PageHeader
        title="Settings"
        actions={
          <Button variant="primary" onClick={save}>
            Save settings
          </Button>
        }
      />
      {msg && <p className={`mb-4 rounded p-3 text-sm ${msg.ok ? 'bg-emerald-500/10 text-emerald-300' : 'bg-red-500/10 text-red-300'}`}>{msg.text}</p>}
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="General">
          <div className="space-y-4">
            <Field label="Server name" hint="Shown to guests as the logo.">
              <Input value={form.serverName ?? ''} onChange={(e) => set('serverName', e.target.value)} maxLength={60} />
            </Field>
            <Field label="Accent color">
              <div className="flex flex-wrap items-center gap-2">
                {ACCENTS.map((c) => (
                  <button key={c} aria-label={c} onClick={() => set('accentColor', c)} className="h-8 w-8 rounded-full ring-offset-2 ring-offset-surface transition" style={{ background: c, boxShadow: form.accentColor === c ? '0 0 0 2px #fff' : undefined }} />
                ))}
                <input type="color" value={form.accentColor ?? '#e50914'} onChange={(e) => set('accentColor', e.target.value)} className="h-8 w-10 cursor-pointer rounded bg-transparent" aria-label="Custom accent color" />
              </div>
            </Field>
            <Field label="Port" hint={`Currently listening on ${data.runningPort}. Changing this needs a restart.`}>
              <Input {...num('port')} min={1} max={65535} />
            </Field>
            <Row label="Cinema open" hint="Off shows guests a “Cinema is closed” screen.">
              <Toggle checked={!!form.cinemaOpen} onChange={(v) => set('cinemaOpen', v)} />
            </Row>
          </div>
        </Card>

        <Card title="Streaming">
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-sm">
              GPU: {data.nvenc ? <Badge tone="green">NVENC available</Badge> : <Badge tone="yellow">Not available — CPU only</Badge>}
              <span className="truncate text-muted">{data.gpuName}</span>
            </div>
            <Row label="Hardware acceleration" hint="Use the NVIDIA GPU (NVENC) for transcoding.">
              <Toggle checked={!!form.hwAccel} onChange={(v) => set('hwAccel', v)} disabled={!data.nvenc} />
            </Row>
            <Field label="Max simultaneous transcodes" hint="Direct play and remux don't count. 2 is safe for an RTX 3050.">
              <Input {...num('maxConcurrentTranscodes')} min={1} max={16} />
            </Field>
            <Field label="Max quality for guests">
              <select value={form.guestMaxQuality} onChange={(e) => set('guestMaxQuality', e.target.value as View['guestMaxQuality'])} className="w-full rounded-md border border-line bg-bg px-3 py-2 text-sm">
                <option value="original">Original (no limit)</option>
                <option value="1080p">1080p</option>
                <option value="720p">720p</option>
                <option value="480p">480p</option>
              </select>
            </Field>
          </div>
        </Card>

        <Card title="Cache">
          <div className="space-y-4">
            <Field label="Cache folder" hint="Transcode segments, thumbnails and pre-transcoded MP4s. Use a fast drive with free space.">
              <Input value={form.cacheDir ?? ''} onChange={(e) => set('cacheDir', e.target.value)} />
            </Field>
            <Field label="Cache size limit (GB)" hint="Oldest thumbnails / extracted subtitles are removed first.">
              <Input {...num('cacheLimitGB')} min={1} />
            </Field>
            <Button size="sm" onClick={async () => (await post('/admin/cache/clean'), setMsg({ ok: true, text: 'Cache cleaned.' }))}>
              Clean cache now
            </Button>
          </div>
        </Card>

        <Card title="Metadata (TMDB)">
          <div className="space-y-4">
            <Field label="TMDB API key" hint={data.tmdbConfigured ? 'A key is saved. Type a new one to replace it, or clear it to go offline-only.' : 'Optional. Free at themoviedb.org.'}>
              <Input value={form.tmdbApiKey ?? ''} onChange={(e) => set('tmdbApiKey', e.target.value)} placeholder="Not set" />
            </Field>
            <Field label="Metadata language" hint="e.g. en-US, bn-BD, hi-IN">
              <Input value={form.tmdbLanguage ?? ''} onChange={(e) => set('tmdbLanguage', e.target.value)} maxLength={16} />
            </Field>
          </div>
        </Card>

        <Card title="Security" className="lg:col-span-2">
          <div className="space-y-4">
            <Row label="Allow admin only from this PC" hint="Recommended. When on, the admin panel refuses any device other than this computer, even with the right password.">
              <Toggle checked={!!form.adminLocalOnly} onChange={(v) => set('adminLocalOnly', v)} />
            </Row>
            <div className="flex flex-wrap items-end gap-2">
              <div className="w-full max-w-xs">
                <Field label="Change admin password">
                  <Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="New password (min 6)" autoComplete="new-password" />
                </Field>
              </div>
              <Button
                disabled={pw.length < 6}
                onClick={async () => {
                  await post('/admin/password', { password: pw });
                  setPw('');
                  setMsg({ ok: true, text: 'Password changed.' });
                }}
              >
                Update password
              </Button>
            </div>
          </div>
        </Card>
      </div>
    </>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <p className="text-sm font-medium">{label}</p>
        {hint && <p className="text-xs text-muted">{hint}</p>}
      </div>
      {children}
    </div>
  );
}
