import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, patch } from '../../lib/api';
import { Button, PageHeader } from '../../components/admin/ui';
import { Avatar } from '../../components/Avatar';
import { fmtTime, timeAgo } from '../../lib/format';

interface Guest {
  id: number;
  name: string;
  avatar: string;
  createdAt: string;
  lastSeenAt: string | null;
  watched: number;
  listed: number;
}
interface History {
  movieId: number;
  title: string;
  year: number | null;
  positionSec: number;
  durationSec: number;
  completed: boolean;
  updatedAt: string;
}

export default function Guests() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['admin', 'guests'], queryFn: () => get<Guest[]>('/admin/profiles') });
  const [open, setOpen] = useState<number | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin', 'guests'] });

  return (
    <>
      <PageHeader title="Guests" sub="Profiles created by people on your Wi-Fi. No passwords — profiles only keep progress and My List." />
      <div className="space-y-3">
        {data?.length === 0 && <p className="py-10 text-center text-sm text-muted">No guest profiles yet.</p>}
        {data?.map((g) => (
          <div key={g.id} className="rounded-xl border border-line bg-surface">
            <div className="flex flex-wrap items-center gap-4 p-4">
              <Avatar color={g.avatar} size={44} />
              <button className="min-w-0 flex-1 text-left" onClick={() => setOpen(open === g.id ? null : g.id)}>
                <p className="font-medium">{g.name}</p>
                <p className="text-xs text-muted">
                  Last seen {timeAgo(g.lastSeenAt)} · {g.watched} watched · {g.listed} in My List
                </p>
              </button>
              <Button
                size="sm"
                onClick={async () => {
                  const n = prompt('New name', g.name);
                  if (n && n.trim()) {
                    await patch(`/admin/profiles/${g.id}`, { name: n.trim() });
                    await refresh();
                  }
                }}
              >
                Rename
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={async () => {
                  if (!confirm(`Delete ${g.name}'s profile and history?`)) return;
                  await del(`/admin/profiles/${g.id}`);
                  await refresh();
                }}
              >
                Delete
              </Button>
            </div>
            {open === g.id && <HistoryList id={g.id} />}
          </div>
        ))}
      </div>
    </>
  );
}

function HistoryList({ id }: { id: number }) {
  const { data } = useQuery({ queryKey: ['admin', 'history', id], queryFn: () => get<History[]>(`/admin/profiles/${id}/history`) });
  return (
    <div className="border-t border-line p-4">
      {!data?.length ? (
        <p className="text-sm text-muted">Nothing watched yet.</p>
      ) : (
        <ul className="space-y-2 text-sm">
          {data.map((h) => (
            <li key={h.movieId} className="flex items-center justify-between gap-4">
              <span className="truncate">
                {h.title} {h.year && <span className="text-muted">({h.year})</span>}
              </span>
              <span className="shrink-0 text-xs text-muted">
                {h.completed ? 'Watched' : `${fmtTime(h.positionSec)} / ${fmtTime(h.durationSec)}`} · {timeAgo(h.updatedAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
