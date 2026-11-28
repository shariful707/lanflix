import { useEffect, useMemo, useState } from 'react';
import { Reorder, useDragControls } from 'framer-motion';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, patch, post, put } from '../../lib/api';
import { Button, Card, Input, PageHeader, Toggle } from '../../components/admin/ui';
import { GripIcon, PlusIcon, TrashIcon, XIcon } from '../../components/Icons';
import { Img } from '../../components/Img';
import type { AdminMovie } from './MoviesAdmin';

interface Collection {
  id: number;
  name: string;
  sortOrder: number;
  visible: boolean;
  movieIds: number[];
}

export default function Collections() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['admin', 'collections'], queryFn: () => get<Collection[]>('/admin/collections') });
  const { data: movies } = useQuery({ queryKey: ['admin', 'movies', 'all'], queryFn: () => get<AdminMovie[]>('/admin/movies?filter=all') });
  const [order, setOrder] = useState<Collection[]>([]);
  const [name, setName] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => setOrder(data ?? []), [data]);
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin', 'collections'] });

  const create = async () => {
    if (!name.trim()) return;
    const c = await post<Collection>('/admin/collections', { name });
    setName('');
    setOpen(c.id);
    await refresh();
  };
  const saveOrder = async () => {
    await put('/admin/collections/order', { ids: order.map((c) => c.id) });
    await refresh();
  };

  return (
    <>
      <PageHeader title="Collections" sub="Custom rows on the home page (e.g. “Weekend Picks”, “Bangla Movies”). Drag to reorder rows." />
      <Card className="mb-5">
        <div className="flex gap-2">
          <Input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && create()} placeholder="New collection name" maxLength={60} />
          <Button variant="primary" onClick={create} disabled={!name.trim()}>
            <PlusIcon size={16} /> Create
          </Button>
        </div>
      </Card>
      <Reorder.Group axis="y" values={order} onReorder={setOrder} className="space-y-3">
        {order.map((c) => (
          <CollectionItem key={c.id} c={c} movies={movies ?? []} open={open === c.id} onToggle={() => setOpen(open === c.id ? null : c.id)} onDragEnd={saveOrder} onChanged={refresh} />
        ))}
      </Reorder.Group>
      {order.length === 0 && <p className="py-10 text-center text-sm text-muted">No collections yet.</p>}
    </>
  );
}

function CollectionItem({
  c,
  movies,
  open,
  onToggle,
  onDragEnd,
  onChanged,
}: {
  c: Collection;
  movies: AdminMovie[];
  open: boolean;
  onToggle: () => void;
  onDragEnd: () => void;
  onChanged: () => void;
}) {
  const controls = useDragControls();
  const byId = useMemo(() => new Map(movies.map((m) => [m.id, m])), [movies]);
  const [items, setItems] = useState<number[]>(c.movieIds);
  const [q, setQ] = useState('');
  const [rename, setRename] = useState(c.name);
  useEffect(() => setItems(c.movieIds), [c.movieIds]);

  const saveItems = async (ids: number[]) => {
    await patch(`/admin/collections/${c.id}`, { movieIds: ids });
    onChanged();
  };
  const candidates = movies.filter((m) => !items.includes(m.id) && !m.missing && (!q || m.title.toLowerCase().includes(q.toLowerCase()))).slice(0, 8);

  return (
    <Reorder.Item value={c} dragListener={false} dragControls={controls} onDragEnd={onDragEnd} className="rounded-xl border border-line bg-surface">
      <div className="flex items-center gap-3 p-4">
        <button aria-label="Drag to reorder" className="cursor-grab touch-none text-muted active:cursor-grabbing" onPointerDown={(e) => controls.start(e)}>
          <GripIcon size={20} />
        </button>
        <button className="min-w-0 flex-1 text-left" onClick={onToggle}>
          <p className="truncate font-medium">{c.name}</p>
          <p className="text-xs text-muted">{c.movieIds.length} movies</p>
        </button>
        <span className="text-xs text-muted">Visible</span>
        <Toggle checked={c.visible} onChange={async (v) => (await patch(`/admin/collections/${c.id}`, { visible: v }), onChanged())} />
        <Button
          size="sm"
          variant="danger"
          onClick={async () => {
            if (!confirm(`Delete collection "${c.name}"? Movies are not affected.`)) return;
            await del(`/admin/collections/${c.id}`);
            onChanged();
          }}
        >
          <TrashIcon size={14} />
        </Button>
      </div>
      {open && (
        <div className="space-y-4 border-t border-line p-4">
          <div className="flex gap-2">
            <Input value={rename} onChange={(e) => setRename(e.target.value)} maxLength={60} />
            <Button disabled={rename === c.name || !rename.trim()} onClick={async () => (await patch(`/admin/collections/${c.id}`, { name: rename }), onChanged())}>
              Rename
            </Button>
          </div>
          <Reorder.Group axis="x" values={items} onReorder={setItems} className="thin-scroll flex gap-2 overflow-x-auto pb-2">
            {items.map((id) => {
              const m = byId.get(id);
              return (
                <Reorder.Item key={id} value={id} onDragEnd={() => saveItems(items)} className="relative w-24 shrink-0 cursor-grab active:cursor-grabbing">
                  <Img src={m?.poster} alt={m?.title ?? ''} fallbackTitle={m?.title} className="pointer-events-none aspect-[2/3] w-full rounded" />
                  <button
                    aria-label="Remove from collection"
                    onClick={() => {
                      const next = items.filter((x) => x !== id);
                      setItems(next);
                      void saveItems(next);
                    }}
                    className="absolute right-1 top-1 rounded-full bg-black/70 p-0.5 hover:bg-red-500"
                  >
                    <XIcon size={14} />
                  </button>
                  {m && !m.published && <span className="absolute inset-x-0 bottom-0 bg-black/70 py-0.5 text-center text-[10px] text-amber-300">hidden</span>}
                </Reorder.Item>
              );
            })}
            {items.length === 0 && <p className="text-sm text-muted">Empty — add movies below. Drag posters to reorder.</p>}
          </Reorder.Group>
          <div>
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search movies to add…" />
            <div className="mt-2 grid gap-1 sm:grid-cols-2">
              {candidates.map((m) => (
                <button
                  key={m.id}
                  onClick={() => {
                    const next = [...items, m.id];
                    setItems(next);
                    void saveItems(next);
                  }}
                  className="flex items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-white/5"
                >
                  <PlusIcon size={14} className="text-muted" />
                  <span className="truncate">
                    {m.title} {m.year && <span className="text-muted">({m.year})</span>}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </Reorder.Item>
  );
}
