import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { get } from '../../lib/api';
import { Button, Input, Modal } from './ui';
import { ChevronLeft, FolderIcon } from '../Icons';

interface Listing {
  path: string | null;
  parent: string | null;
  dirs: { name: string; path: string }[];
  home: string;
}

export function FolderBrowser({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (path: string) => void }) {
  const [path, setPath] = useState<string | null>(null);
  const [manual, setManual] = useState('');
  const { data, isLoading, error } = useQuery({
    queryKey: ['admin', 'browse', path],
    queryFn: () => get<Listing>(`/admin/fs/browse${path ? `?path=${encodeURIComponent(path)}` : ''}`),
    enabled: open,
  });
  return (
    <Modal open={open} onClose={onClose} title="Choose a movie folder">
      <div className="mb-3 flex items-center gap-2">
        <Button size="sm" variant="ghost" disabled={!data?.path} onClick={() => setPath(data?.parent ?? null)} aria-label="Up one level">
          <ChevronLeft size={16} />
        </Button>
        <code className="flex-1 truncate rounded bg-bg px-2 py-1 text-xs text-muted">{data?.path ?? 'This PC'}</code>
      </div>
      <div className="thin-scroll h-72 overflow-y-auto rounded-md border border-line bg-bg">
        {isLoading && <p className="p-4 text-sm text-muted">Loading…</p>}
        {error && <p className="p-4 text-sm text-red-300">{(error as Error).message}</p>}
        {data?.dirs.map((d) => (
          <button key={d.path} onClick={() => setPath(d.path)} className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-white/5">
            <FolderIcon size={18} className="text-amber-300/80" /> {d.name}
          </button>
        ))}
        {data && !data.dirs.length && <p className="p-4 text-sm text-muted">No sub-folders here.</p>}
      </div>
      <div className="mt-4 flex items-center gap-2">
        <Input placeholder="…or paste a path, e.g. D:\Movies" value={manual} onChange={(e) => setManual(e.target.value)} />
        <Button onClick={() => manual && setPath(manual)} disabled={!manual}>
          Go
        </Button>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="primary"
          disabled={!data?.path}
          onClick={() => {
            if (data?.path) onPick(data.path);
            onClose();
          }}
        >
          Use this folder
        </Button>
      </div>
    </Modal>
  );
}
