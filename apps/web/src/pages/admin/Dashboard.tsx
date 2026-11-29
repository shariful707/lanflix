import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, patch } from '../../lib/api';
import { Badge, Button, Card, Meter, PageHeader, Toggle } from '../../components/admin/ui';
import { useLive, type ScanProgress, type StreamInfo, type SystemStats } from './hooks';
import { fmtBytes, fmtTime } from '../../lib/format';

interface DashboardData {
  serverName: string;
  version: string;
  uptimeSec: number;
  port: number;
  lan: { name: string; address: string; url: string; qr: string }[];
  localUrl?: string;
  ffmpeg: { source: string; version: string | null; nvenc: boolean; gpuName: string | null };
  hwAccel: boolean;
  cinemaOpen: boolean;
  counts: {
    movies: number;
    published: number;
    unmatched: number;
    missing: number;
    hidden: number;
    profiles: number;
    libraries: number;
    shows: number;
    episodes: number;
    tmdbConfigured: boolean;
  };
  streams: StreamInfo[];
  scans: ScanProgress[];
  jobs: { meta: number; heavy: number };
}

export default function Dashboard() {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['admin', 'dashboard'],
    queryFn: () => get<DashboardData>('/admin/dashboard'),
    refetchInterval: 15_000,
  });
  const { data: polled } = useQuery({
    queryKey: ['admin', 'stats'],
    queryFn: () => get<SystemStats>('/admin/system-stats'),
    refetchInterval: 10_000,
  });
  const live = useLive();
  const stats = live.stats ?? polled;
  const streams = live.streams ?? data?.streams ?? [];
  const scans = Object.values(live.scans).filter((s) => s.status === 'running');
  const [copied, setCopied] = useState(false);

  if (!data) return <div className="shimmer h-96 rounded-xl" />;

  const setOpen = async (open: boolean) => {
    await patch('/admin/settings', { cinemaOpen: open });
    await qc.invalidateQueries({ queryKey: ['admin', 'dashboard'] });
    await qc.invalidateQueries({ queryKey: ['server-info'] });
  };
  const primary = data.lan[0];

  return (
    <>
      <PageHeader
        title={data.serverName}
        sub={`Running for ${fmtTime(data.uptimeSec)} · v${data.version} · port ${data.port}`}
        actions={
          <div className="flex items-center gap-3 rounded-lg border border-line bg-surface px-4 py-2">
            <span className="text-sm">{data.cinemaOpen ? 'Cinema open' : 'Cinema closed'}</span>
            <Toggle checked={data.cinemaOpen} onChange={setOpen} label="Cinema open for guests" />
          </div>
        }
      />

      {data.counts.libraries === 0 && (
        <div className="mb-6 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm">
          No movie folders yet.{' '}
          <Link className="font-semibold underline" to="/admin/libraries">
            Add a library
          </Link>{' '}
          to get started.
        </div>
      )}
      {!data.counts.tmdbConfigured && data.counts.movies > 0 && (
        <div className="mb-6 rounded-xl border border-line bg-surface p-4 text-sm">
          <b>Tip:</b> add a free TMDB API key in{' '}
          <Link className="font-semibold underline" to="/admin/settings">
            Settings
          </Link>{' '}
          to replace the video-frame posters with real posters, descriptions, cast, genres and trailers. Genre
          rows on the guest home page need it too.
        </div>
      )}
      {data.counts.hidden > 0 && (
        <div className="mb-6 rounded-xl border border-sky-500/30 bg-sky-500/10 p-4 text-sm">
          {data.counts.hidden} movie{data.counts.hidden > 1 ? 's are' : ' is'} hidden from guests.{' '}
          <Link className="font-semibold underline" to="/admin/movies?filter=unpublished">
            Review & publish
          </Link>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Guest link" className="lg:row-span-2">
          {primary ? (
            <div className="flex flex-col items-center text-center">
              <img
                src={primary.qr}
                alt={`QR code for ${primary.url}`}
                className="mb-4 w-full max-w-[260px] rounded-xl bg-white p-2"
              />
              <p className="mb-1 text-2xl font-semibold tracking-tight">
                {primary.url.replace('http://', '')}
              </p>
              <p className="mb-4 text-xs text-muted">
                Scan with a phone on the same Wi-Fi, or type the address in any browser.
              </p>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(primary.url);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  } catch {
                    /* insecure context */
                  }
                }}
              >
                {copied ? 'Copied!' : 'Copy link'}
              </Button>
              {data.localUrl && (
                <p className="mt-4 text-xs text-muted">
                  Also works without the number (iPhone, Mac, Windows, newer Android):{' '}
                  <span className="font-semibold text-ink">{data.localUrl.replace('http://', '')}</span>
                </p>
              )}
              {data.lan.length > 1 && (
                <div className="mt-5 w-full border-t border-line pt-3 text-left text-xs text-muted">
                  Other addresses:
                  {data.lan.slice(1).map((l) => (
                    <div key={l.address} className="mt-1 flex justify-between">
                      <span>{l.url}</span>
                      <span>{l.name}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted">
              No network adapter found. Connect this PC to Wi-Fi or Ethernet.
            </p>
          )}
        </Card>

        <Card title="Hardware">
          <div className="mb-4 flex items-center gap-2">
            {data.ffmpeg.nvenc ? (
              <Badge tone="green">NVENC ON</Badge>
            ) : (
              <Badge tone="yellow">CPU encoding</Badge>
            )}
            <span className="truncate text-sm">
              {data.ffmpeg.gpuName ?? (data.ffmpeg.nvenc ? 'NVIDIA GPU' : 'No NVIDIA GPU detected')}
            </span>
          </div>
          <div className="space-y-3">
            <Meter label="CPU" value={stats?.cpu} />
            <Meter
              label="RAM"
              value={stats?.memory.used}
              max={stats?.memory.total ?? 1}
              detail={stats ? `${fmtBytes(stats.memory.used)} / ${fmtBytes(stats.memory.total)}` : undefined}
            />
            <Meter
              label="GPU"
              value={stats?.gpu?.utilization ?? null}
              detail={
                stats?.gpu
                  ? `${stats.gpu.utilization ?? 0}%${stats.gpu.temperatureC ? ` · ${stats.gpu.temperatureC}°C` : ''}`
                  : 'n/a'
              }
            />
            {stats?.gpu?.encoder != null && <Meter label="NVENC encoder" value={stats.gpu.encoder} />}
            <Meter
              label="GPU memory"
              value={stats?.gpu?.memoryUsedMB ?? null}
              max={stats?.gpu?.memoryTotalMB ?? 1}
              detail={stats?.gpu ? `${stats.gpu.memoryUsedMB} / ${stats.gpu.memoryTotalMB} MB` : 'n/a'}
            />
          </div>
          {!data.ffmpeg.version && (
            <p className="mt-4 rounded bg-red-500/10 p-2 text-xs text-red-300">
              FFmpeg not found — install it with: winget install Gyan.FFmpeg
            </p>
          )}
        </Card>

        <Card title="Library">
          <div className="grid grid-cols-2 gap-3 text-center">
            {(
              [
                ['Movies', data.counts.movies - data.counts.episodes, '/admin/movies?filter=movies'],
                ['TV shows', data.counts.shows, '/admin/movies?filter=shows'],
                ['Hidden', data.counts.hidden, '/admin/movies?filter=unpublished'],
                data.counts.tmdbConfigured
                  ? ['Unmatched', data.counts.unmatched, '/admin/movies?filter=unmatched']
                  : ['Missing files', data.counts.missing, '/admin/movies?filter=missing'],
              ] as [string, number, string][]
            ).map(([l, n, to]) => (
              <Link
                key={l as string}
                to={to as string}
                className="rounded-lg bg-bg p-3 transition hover:bg-surface-3"
              >
                <p className="text-2xl font-semibold tabular-nums">{n}</p>
                <p className="text-xs text-muted">{l}</p>
              </Link>
            ))}
          </div>
          <div className="mt-4 space-y-3">
            <Meter
              label="Transcode cache"
              value={stats?.cache.bytes ?? 0}
              max={stats?.cache.limitBytes ?? 1}
              detail={
                stats ? `${fmtBytes(stats.cache.bytes)} / ${fmtBytes(stats.cache.limitBytes)}` : undefined
              }
            />
            {stats?.cache.disk && (
              <p className="text-xs text-muted">{fmtBytes(stats.cache.disk.free)} free on the cache drive</p>
            )}
            {(data.jobs.meta > 0 || data.jobs.heavy > 0) && (
              <p className="text-xs text-muted">
                Background jobs: {data.jobs.meta + data.jobs.heavy} queued (posters, thumbnails)
              </p>
            )}
          </div>
          {scans.map((s) => (
            <div key={s.libraryId} className="mt-4 text-xs">
              <p className="mb-1 truncate text-muted">Scanning {s.path}…</p>
              <Meter
                label={s.current ?? ''}
                value={s.processed}
                max={Math.max(1, s.found)}
                detail={`${s.processed}/${s.found}`}
              />
            </div>
          ))}
        </Card>

        <Card title={`Now watching (${streams.length})`} className="lg:col-span-2">
          {streams.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">Nobody is watching right now.</p>
          ) : (
            <div className="-mx-2 overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="text-xs uppercase tracking-wider text-muted">
                  <tr>
                    <th className="px-2 py-2 font-medium">Who</th>
                    <th className="px-2 py-2 font-medium">Movie</th>
                    <th className="px-2 py-2 font-medium">Progress</th>
                    <th className="px-2 py-2 font-medium">Mode</th>
                    <th className="px-2 py-2 font-medium">Bitrate</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {streams.map((s) => (
                    <tr key={s.id} className="border-t border-line">
                      <td className="px-2 py-2.5">
                        <p className="font-medium">{s.profileName}</p>
                        <p className="text-xs text-muted">
                          {s.device} · {s.clientIp.replace('::ffff:', '')}
                        </p>
                      </td>
                      <td className="px-2 py-2.5">{s.movieTitle}</td>
                      <td className="px-2 py-2.5 tabular-nums">
                        {fmtTime(s.position)} / {fmtTime(s.durationSec)}
                        <div className="mt-1 h-1 w-28 overflow-hidden rounded-full bg-surface-3">
                          <div
                            className="h-full bg-accent"
                            style={{ width: `${(s.position / Math.max(1, s.durationSec)) * 100}%` }}
                          />
                        </div>
                      </td>
                      <td className="px-2 py-2.5" title={s.reasons.join('\n')}>
                        <Badge tone={s.mode === 'direct' ? 'green' : s.mode === 'remux' ? 'blue' : 'accent'}>
                          {s.mode}
                        </Badge>
                        {s.mode === 'transcode' && s.hw && (
                          <span className="ml-1 text-xs text-muted">{s.hw === 'cpu' ? 'CPU' : 'NVENC'}</span>
                        )}
                        {s.failed && (
                          <p className="mt-1 max-w-[200px] truncate text-xs text-red-300">{s.failed}</p>
                        )}
                      </td>
                      <td className="px-2 py-2.5 tabular-nums text-muted">
                        {s.bitrateKbps ? `${(s.bitrateKbps / 1000).toFixed(1)} Mbps` : '—'}
                      </td>
                      <td className="px-2 py-2.5 text-right">
                        <Button size="sm" variant="danger" onClick={() => del(`/admin/streams/${s.id}`)}>
                          Stop
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
