import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, patch, post } from '../../lib/api';
import { Badge, Button, Card, Meter, PageHeader, Toggle } from '../../components/admin/ui';
import { FolderBrowser } from '../../components/admin/FolderBrowser';
import { FolderIcon, RefreshIcon, TrashIcon } from '../../components/Icons';
import { useLive } from './hooks';
import { timeAgo } from '../../lib/format';

interface Lib {
  id: number;
  path: string;
  enabled: boolean;
  lastScanAt: string | null;
  movieCount: number;
  available: boolean;
  scanning: boolean;
}

export default function Libraries() {
  const qc = useQueryClient();
  const { data: libs } = useQuery({ queryKey: ['admin', 'libraries'], queryFn: () => get<Lib[]>('/admin/libraries') });
  const { data: settings } = useQuery({ queryKey: ['admin', 'settings'], queryFn: () => get<any>('/admin/settings') });
  const scans = useLive((s) => s.scans);
  const [browse, setBrowse] = useState(false);
  const [err, setErr] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin'] });

  const add = async (path: string) => {
    setErr('');
    try {
      await post('/admin/libraries', { path });
      await refresh();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const setSetting = async (k: string, v: unknown) => {
    await patch('/admin/settings', { [k]: v });
    await refresh();
  };

  return (
    <>
      <PageHeader
        title="Libraries"
        sub="Folders on this PC that LANFlix scans for movies."
        actions={
          <>
            <Button onClick={() => post('/admin/libraries/scan-all')}>
              <RefreshIcon size={16} /> Scan all
            </Button>
            <Button variant="primary" onClick={() => setBrowse(true)}>
              <FolderIcon size={16} /> Add folder
            </Button>
          </>
        }
      />
      {err && <p className="mb-4 rounded bg-red-500/10 p-3 text-sm text-red-300">{err}</p>}
      <div className="mb-6 space-y-3">
        {libs?.length === 0 && <Card><p className="py-6 text-center text-sm text-muted">No folders yet. Click “Add folder”.</p></Card>}
        {libs?.map((l) => {
          const sc = scans[l.id];
          const running = sc?.status === 'running' || l.scanning;
          return (
            <Card key={l.id}>
              <div className="flex flex-wrap items-center gap-4">
                <FolderIcon size={28} className="text-amber-300/80" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{l.path}</p>
                  <p className="text-xs text-muted">
                    {l.movieCount} movies · last scan {timeAgo(l.lastScanAt)}{' '}
                    {!l.available && <Badge tone="red">folder not found</Badge>}
                  </p>
                </div>
                <div className="flex items-center gap-2 text-sm">
                  <span className="text-muted">Enabled</span>
                  <Toggle checked={l.enabled} onChange={async (v) => (await patch(`/admin/libraries/${l.id}`, { enabled: v }), refresh())} />
                </div>
                <Button size="sm" disabled={running} onClick={async () => (await post(`/admin/libraries/${l.id}/scan`), refresh())}>
                  <RefreshIcon size={14} /> {running ? 'Scanning…' : 'Scan now'}
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={async () => {
                    if (!confirm(`Remove "${l.path}"? Movies stay in the database (marked missing) so watch history is kept.`)) return;
                    await del(`/admin/libraries/${l.id}`);
                    await refresh();
                  }}
                >
                  <TrashIcon size={14} />
                </Button>
              </div>
              {sc && (sc.status === 'running' || sc.status === 'error') && (
                <div className="mt-4">
                  {sc.status === 'error' ? (
                    <p className="text-sm text-red-300">{sc.error}</p>
                  ) : (
                    <Meter label={sc.current ?? 'Scanning…'} value={sc.processed} max={Math.max(1, sc.found)} detail={`${sc.processed}/${sc.found} · +${sc.added}`} />
                  )}
                </div>
              )}
              {sc?.status === 'done' && (
                <p className="mt-3 text-xs text-muted">
                  Last scan: {sc.added} added · {sc.updated} updated · {sc.missing} missing
                </p>
              )}
            </Card>
          );
        })}
      </div>

      {settings && (
        <Card title="Scanning options">
          <div className="space-y-4">
            <Row label="Watch folders for changes" hint="New or removed files are picked up automatically a few seconds later.">
              <Toggle checked={settings.autoScan} onChange={(v) => setSetting('autoScan', v)} />
            </Row>
            <Row label="Auto-publish new movies" hint="Off = new files stay hidden from guests until you publish them.">
              <Toggle checked={settings.autoPublish} onChange={(v) => setSetting('autoPublish', v)} />
            </Row>
            <Row label="Generate seek thumbnails" hint="Builds preview sprites in the background after a scan.">
              <Toggle checked={settings.generateSprites} onChange={(v) => setSetting('generateSprites', v)} />
            </Row>
            <Row label="Ignore files smaller than" hint="Skips samples, extras and trailers.">
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  key={settings.minFileSizeMB}
                  defaultValue={settings.minFileSizeMB}
                  onBlur={(e) => setSetting('minFileSizeMB', Number(e.target.value) || 0)}
                  className="w-20 rounded-md border border-line bg-bg px-2 py-1 text-sm"
                />
                <span className="text-sm text-muted">MB</span>
              </div>
            </Row>
          </div>
        </Card>
      )}
      <FolderBrowser open={browse} onClose={() => setBrowse(false)} onPick={add} />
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
